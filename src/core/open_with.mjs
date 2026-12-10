import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const CACHE_TTL_MS = 300_000;
const appListCache = new Map(); // cacheKey -> { expiresAt, result }
const approvedAppTargets = new Set(); // validated app paths / desktop IDs

// File types that would execute code (or install software) when handed to the OS launcher.
// These are never launched via Open With; users can still Reveal them in the file manager.
const RISKY_EXTENSIONS_COMMON = ['.sh', '.bash', '.zsh', '.csh', '.ksh', '.fish', '.command', '.jar'];
const RISKY_EXTENSIONS_BY_PLATFORM = {
  darwin: [
    '.app', '.tool', '.terminal', '.workflow', '.action', '.scpt', '.scptd', '.applescript',
    '.pkg', '.mpkg', '.prefpane', '.webloc', '.inetloc', '.fileloc',
  ],
  win32: [
    '.exe', '.com', '.bat', '.cmd', '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh',
    '.hta', '.msi', '.msp', '.msc', '.scr', '.pif', '.lnk', '.url', '.reg', '.cpl', '.appref-ms',
  ],
  linux: ['.desktop', '.appimage', '.run'],
};

/**
 * Whether launching this file through the OS would run code instead of opening a document.
 */
export function isRiskyLaunchTarget(targetPath, { platform = process.platform, fileMode } = {}) {
  const ext = extname(String(targetPath || '')).toLowerCase();
  if (ext) {
    if (RISKY_EXTENSIONS_COMMON.includes(ext)) return true;
    const extra = RISKY_EXTENSIONS_BY_PLATFORM[platform] || RISKY_EXTENSIONS_BY_PLATFORM.linux;
    return extra.includes(ext);
  }
  // Extension-less executables: macOS `open` runs them in Terminal.
  return platform !== 'win32' && typeof fileMode === 'number' && (fileMode & 0o111) !== 0;
}

/**
 * Spawn a GUI launcher fully detached so execFile timeouts can never kill the opened app.
 */
function launchDetached(command, args, { env } = {}) {
  return new Promise((resolvePromise, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        detached: true,
        stdio: 'ignore',
        env: env ? { ...process.env, ...env } : process.env,
      });
    } catch (err) {
      reject(err);
      return;
    }
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolvePromise();
    });
  });
}

const MAC_NOISE_PATTERNS = [
  /\/Library\/Caches\//i,
  /\/node_modules\//i,
  /Google Chrome for Testing\.app$/i,
  /Helper(?:\s*\([^)]+\))?\.app$/i,
  /\/\.Trash\//i,
];

/**
 * Convert a file:// URI or filesystem path to a normalized absolute path.
 */
export function normalizePath(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('Path must be a non-empty string');
  }
  const raw = input.trim();
  if (raw.startsWith('file://')) {
    try {
      return resolve(fileURLToPath(raw));
    } catch {
      return resolve(decodeURIComponent(raw.replace(/^file:\/\//, '')));
    }
  }
  if (raw.startsWith('~/')) {
    return resolve(join(homedir(), raw.slice(2)));
  }
  return resolve(raw);
}

/**
 * Resolve symlinks when possible so boundary checks cannot be bypassed via symlinks.
 */
export function canonicalizePath(targetPath) {
  const abs = normalizePath(targetPath);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

/**
 * Check whether targetPath is strictly inside at least one allowed root.
 */
export function isPathInsideRoots(targetPath, allowedRoots = []) {
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) return true;
  const canonTarget = canonicalizePath(targetPath);
  for (const root of allowedRoots) {
    if (!root) continue;
    const canonRoot = canonicalizePath(root);
    const rel = relative(canonRoot, canonTarget);
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
      return true;
    }
  }
  return false;
}

/**
 * Validate that a target file or directory exists and respects optional root boundaries.
 */
export function validateTargetPath(targetPath, { allowedRoots = [], allowDirectory = false } = {}) {
  const abs = normalizePath(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`Path does not exist: ${abs}`);
  }
  const canon = canonicalizePath(abs);
  if (allowedRoots.length > 0 && !isPathInsideRoots(canon, allowedRoots)) {
    throw new Error('Access denied: path is outside allowed workspace roots');
  }
  const st = statSync(canon);
  if (!allowDirectory && st.isDirectory()) {
    throw new Error(`Expected a file, got a directory: ${canon}`);
  }
  return { path: canon, isDirectory: st.isDirectory(), size: st.size, mtimeMs: st.mtimeMs, mode: st.mode };
}

/**
 * Filter and deduplicate macOS .app bundles discovered via LaunchServices.
 */
export function filterMacApps(rawApps) {
  const seen = new Set();
  const clean = [];
  for (const item of rawApps) {
    if (!item || typeof item.path !== 'string' || !item.path.endsWith('.app')) continue;
    if (MAC_NOISE_PATTERNS.some((re) => re.test(item.path))) continue;
    const key = item.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({
      id: item.path,
      name: item.name || basename(item.path, '.app'),
      path: item.path,
      isDefault: Boolean(item.isDefault),
      iconDataUrl: item.iconDataUrl || null,
    });
  }
  clean.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  return clean;
}

/**
 * Register app targets in the server-side execution allowlist.
 */
export function approveAppTargets(apps) {
  for (const app of apps) {
    if (app?.id) approvedAppTargets.add(app.id);
    if (app?.path) approvedAppTargets.add(app.path);
  }
}

export function isApprovedAppTarget(appTarget) {
  return typeof appTarget === 'string' && appTarget.length > 0 && approvedAppTargets.has(appTarget);
}

async function discoverMacApps(filePath, { includeIcons = false } = {}) {
  const cacheDir = includeIcons ? join(tmpdir(), 'agy-open-with-icons') : '';
  if (includeIcons) {
    mkdirSync(cacheDir, { recursive: true });
  }

  // Single JXA call discovers OS-registered apps AND extracts any uncached 32x32 PNG icons.
  const jxa = [
    'ObjC.import("AppKit");',
    'ObjC.import("Foundation");',
    'function run(argv) {',
    '  const filePath = argv[0];',
    '  const cacheDir = argv[1] || "";',
    '  const ws = $.NSWorkspace.sharedWorkspace;',
    '  const fm = $.NSFileManager.defaultManager;',
    '  const url = $.NSURL.fileURLWithPath(filePath);',
    '  const defUrl = ws.URLForApplicationToOpenURL(url);',
    '  const defPath = defUrl ? ObjC.unwrap(defUrl.path) : "";',
    '  const urls = ws.URLsForApplicationsToOpenURL(url);',
    '  const out = [];',
    '  const count = urls ? urls.count : 0;',
    '  for (let i = 0; i < count; i++) {',
    '    const p = ObjC.unwrap(urls.objectAtIndex(i).path);',
    '    const seg = p.split("/").pop() || p;',
    '    const entry = { name: seg.replace(/\\.app$/i, ""), path: p, isDefault: p === defPath };',
    '    if (cacheDir && p.endsWith(".app") && !/\\/Library\\/Caches\\/|\\/node_modules\\/|Google Chrome for Testing\\.app$|Helper(?:\\s*\\([^)]+\\))?\\.app$|\\/\\.Trash\\//i.test(p)) {',
    '      try {',
    '        const attrs = fm.attributesOfItemAtPathError(p, null);',
    '        const mod = attrs ? Math.floor(attrs.objectForKey($.NSFileModificationDate).timeIntervalSince1970) : 0;',
    '        const key = (p + ":" + mod).replace(/[^A-Za-z0-9._-]/g, "_").slice(-120);',
    '        const outPath = cacheDir + "/" + key + ".png";',
    '        if (!fm.fileExistsAtPath(outPath)) {',
    '          const img = ws.iconForFile(p);',
    '          if (img) {',
    '            const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 32, 32, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);',
    '            $.NSGraphicsContext.saveGraphicsState;',
    '            const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);',
    '            $.NSGraphicsContext.setCurrentContext(ctx);',
    '            img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, 32, 32), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1.0);',
    '            $.NSGraphicsContext.restoreGraphicsState;',
    '            const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));',
    '            if (png) png.writeToFileAtomically(outPath, true);',
    '          }',
    '        }',
    '        if (fm.fileExistsAtPath(outPath)) entry.iconFile = outPath;',
    '      } catch (e) {}',
    '    }',
    '    out.push(entry);',
    '  }',
    '  return JSON.stringify(out);',
    '}',
  ].join('\n');

  const { stdout } = await execFileAsync('osascript', ['-l', 'JavaScript', '-e', jxa, filePath, cacheDir], {
    timeout: 6000,
  });
  const parsed = JSON.parse((stdout || '[]').trim() || '[]');
  const iconFileByPath = new Map();
  for (const item of parsed) {
    if (item?.path && item?.iconFile) iconFileByPath.set(item.path.toLowerCase(), item.iconFile);
  }
  let apps = filterMacApps(parsed);
  if (includeIcons && apps.length > 0) {
    apps = apps.map((app) => {
      const pngPath = iconFileByPath.get(app.path.toLowerCase());
      if (pngPath && existsSync(pngPath)) {
        try {
          const b64 = readFileSync(pngPath).toString('base64');
          return { ...app, iconDataUrl: `data:image/png;base64,${b64}` };
        } catch {}
      }
      return app;
    });
  }
  return {
    platform: 'darwin',
    apps,
    supportsSystemPicker: true,
  };
}

async function discoverWindowsApps(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (!ext) {
    return { platform: 'win32', apps: [], supportsSystemPicker: true };
  }
  // The extension is passed via an environment variable: `-Command` concatenates extra argv into
  // the script text, so positional params would never bind (and would be an injection vector).
  const psScript = `
$Ext = $env:AGY_OW_EXT
$ErrorActionPreference = 'SilentlyContinue'
$progIds = New-Object System.Collections.Generic.HashSet[string]
$paths = @(
  "Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$Ext\\OpenWithProgids",
  "Registry::HKEY_CLASSES_ROOT\\$Ext\\OpenWithProgids"
)
foreach ($p in $paths) {
  if (Test-Path $p) {
    (Get-Item $p).GetValueNames() | Where-Object { $_ } | ForEach-Object { [void]$progIds.Add($_) }
  }
}
$defaultProgId = (Get-ItemProperty "Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$Ext\\UserChoice").ProgId
if ($defaultProgId) { [void]$progIds.Add($defaultProgId) }

$results = @()
$seen = New-Object System.Collections.Generic.HashSet[string]
foreach ($progId in $progIds) {
  $cmd = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\\$progId\\shell\\open\\command").'(default)'
  if (-not $cmd) { continue }
  $exe = $null
  if ($cmd -match '^"([^"]+\\.exe)"') { $exe = $matches[1] }
  elseif ($cmd -match '^([^\\s]+\\.exe)') { $exe = $matches[1] }
  if (-not $exe -or -not (Test-Path $exe)) { continue }
  $norm = $exe.ToLowerInvariant()
  if ($seen.Contains($norm)) { continue }
  [void]$seen.Add($norm)
  $friendly = (Get-Item $exe).VersionInfo.FileDescription
  if (-not $friendly) { $friendly = [System.IO.Path]::GetFileNameWithoutExtension($exe) }
  $results += [PSCustomObject]@{
    id = $exe
    name = $friendly
    path = $exe
    isDefault = ($progId -eq $defaultProgId)
  }
}
$results | ConvertTo-Json -Compress
`;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 6000, windowsHide: true, env: { ...process.env, AGY_OW_EXT: ext } }
    );
    const trimmed = (stdout || '').trim();
    const parsed = trimmed ? JSON.parse(trimmed) : [];
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const apps = list
      .filter((a) => a && a.path)
      .map((a) => ({ ...a, name: String(a.name || a.path), iconDataUrl: null }))
      .sort((a, b) => (a.isDefault !== b.isDefault ? (a.isDefault ? -1 : 1) : a.name.localeCompare(b.name)));
    return { platform: 'win32', apps, supportsSystemPicker: true };
  } catch {
    return { platform: 'win32', apps: [], supportsSystemPicker: true };
  }
}

async function discoverLinuxApps(filePath) {
  try {
    const { stdout: mimeOut } = await execFileAsync('xdg-mime', ['query', 'filetype', filePath], { timeout: 4000 });
    const mime = (mimeOut || '').trim();
    if (!mime) return { platform: 'linux', apps: [], supportsSystemPicker: false };

    let defaultDesktop = '';
    try {
      const { stdout: defOut } = await execFileAsync('xdg-mime', ['query', 'default', mime], { timeout: 4000 });
      defaultDesktop = (defOut || '').trim();
    } catch {}

    const appDirs = [
      join(homedir(), '.local/share/applications'),
      '/usr/local/share/applications',
      '/usr/share/applications',
    ];
    const desktopIds = new Set();
    if (defaultDesktop) desktopIds.add(defaultDesktop);

    for (const dir of appDirs) {
      const cacheFile = join(dir, 'mimeinfo.cache');
      if (!existsSync(cacheFile)) continue;
      const lines = readFileSync(cacheFile, 'utf8').split('\n');
      for (const line of lines) {
        if (line.startsWith(`${mime}=`)) {
          const ids = line.slice(mime.length + 1).split(';').map((s) => s.trim()).filter(Boolean);
          for (const id of ids) desktopIds.add(id);
        }
      }
    }

    const apps = [];
    for (const id of desktopIds) {
      let name = id.replace(/\.desktop$/i, '');
      for (const dir of appDirs) {
        const dp = join(dir, id);
        if (!existsSync(dp)) continue;
        const m = readFileSync(dp, 'utf8').match(/^Name=(.+)$/m);
        if (m) name = m[1].trim();
        break;
      }
      apps.push({
        id,
        name,
        path: id,
        isDefault: id === defaultDesktop,
        iconDataUrl: null,
      });
    }
    apps.sort((a, b) => (a.isDefault !== b.isDefault ? (a.isDefault ? -1 : 1) : a.name.localeCompare(b.name)));
    return { platform: 'linux', apps, supportsSystemPicker: false };
  } catch {
    return { platform: 'linux', apps: [], supportsSystemPicker: false };
  }
}

/**
 * Discover installed OS applications capable of opening the specified file.
 */
export async function listAppsForFile(
  filePath,
  { allowedRoots = [], includeIcons = false, bypassCache = false, platform = process.platform } = {}
) {
  const validated = validateTargetPath(filePath, { allowedRoots, allowDirectory: false });
  const ext = extname(validated.path).toLowerCase() || basename(validated.path).toLowerCase();
  const cacheKey = `${platform}:${ext}:${includeIcons ? 'icons' : 'noicons'}`;

  if (!bypassCache) {
    const cached = appListCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      approveAppTargets(cached.result.apps);
      return { ...cached.result, filePath: validated.path, ext };
    }
  }

  let result;
  if (platform === 'darwin') {
    result = await discoverMacApps(validated.path, { includeIcons });
  } else if (platform === 'win32') {
    result = await discoverWindowsApps(validated.path);
  } else {
    result = await discoverLinuxApps(validated.path);
  }

  approveAppTargets(result.apps);
  appListCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result });
  return { ...result, filePath: validated.path, ext };
}

/**
 * Pure command builder for launching a file with default app, specific app, or OS picker.
 */
export function buildOpenCommand({ platform = process.platform, mode = 'default', filePath, appTarget = '' }) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('filePath is required');
  }

  if (mode === 'default') {
    if (platform === 'darwin') return { command: 'open', args: [filePath] };
    if (platform === 'win32') {
      return {
        command: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -LiteralPath $env:AGY_OW_TARGET'],
        env: { AGY_OW_TARGET: filePath },
      };
    }
    return { command: 'xdg-open', args: [filePath] };
  }

  if (mode === 'app') {
    if (!appTarget) throw new Error('appTarget is required when mode is "app"');
    if (platform === 'darwin') return { command: 'open', args: ['-a', appTarget, filePath] };
    if (platform === 'win32') return { command: appTarget, args: [filePath] };
    return { command: 'gtk-launch', args: [appTarget.replace(/\.desktop$/i, ''), filePath] };
  }

  if (mode === 'picker') {
    if (platform === 'win32') {
      return { command: 'rundll32.exe', args: ['shell32.dll,OpenAs_RunDLL', filePath] };
    }
    if (platform === 'darwin') {
      return {
        command: 'osascript',
        args: ['-e', 'POSIX path of (choose application with prompt "Choose an application to open this file:")'],
      };
    }
    throw new Error(`System app picker is not supported on platform: ${platform}`);
  }

  throw new Error(`Unsupported open mode: ${mode}`);
}

/**
 * Pure command builder for revealing a file or folder in the OS file manager.
 */
export function buildRevealCommand({ platform = process.platform, targetPath, isDirectory = false }) {
  if (!targetPath || typeof targetPath !== 'string') {
    throw new Error('targetPath is required');
  }
  if (platform === 'darwin') {
    return { command: 'open', args: isDirectory ? [targetPath] : ['-R', targetPath] };
  }
  if (platform === 'win32') {
    return { command: 'explorer.exe', args: isDirectory ? [targetPath] : [`/select,${targetPath}`] };
  }
  return { command: 'xdg-open', args: [isDirectory ? targetPath : dirname(targetPath)] };
}

/**
 * Open a file externally using the default app, a server-approved app, or the native OS picker.
 */
export async function openFileExternally(
  filePath,
  { mode = 'default', appTarget = '', allowedRoots = [], platform = process.platform } = {}
) {
  const validated = validateTargetPath(filePath, { allowedRoots, allowDirectory: false });

  if (isRiskyLaunchTarget(validated.path, { platform, fileMode: validated.mode })) {
    throw new Error(`Refusing to launch an executable or script file: ${basename(validated.path)}`);
  }

  if (mode === 'app') {
    // Ensure allowlist is hydrated for this file type if caller passed an app name/path directly.
    if (!isApprovedAppTarget(appTarget)) {
      const discovered = await listAppsForFile(validated.path, { allowedRoots, platform });
      const byName = discovered.apps.find(
        (a) => a.id === appTarget || a.path === appTarget || a.name.toLowerCase() === String(appTarget).toLowerCase()
      );
      if (byName) {
        appTarget = byName.id;
      }
    }
    if (!isApprovedAppTarget(appTarget)) {
      throw new Error(`Application is not in the discovered allowlist for this file: ${appTarget}`);
    }
  }

  if (mode === 'picker' && platform === 'darwin') {
    const pickerCmd = buildOpenCommand({ platform, mode: 'picker', filePath: validated.path });
    let stdout = '';
    try {
      ({ stdout } = await execFileAsync(pickerCmd.command, pickerCmd.args, { timeout: 300_000 }));
    } catch {
      // User pressed Cancel (osascript exits with -128) or the dialog timed out.
      return { ok: false, cancelled: true };
    }
    const chosen = (stdout || '').trim().replace(/\/+$/, '');
    if (!chosen || !chosen.endsWith('.app') || !existsSync(chosen)) {
      return { ok: false, cancelled: true };
    }
    approveAppTargets([{ id: chosen, path: chosen }]);
    const launch = buildOpenCommand({ platform, mode: 'app', filePath: validated.path, appTarget: chosen });
    await execFileAsync(launch.command, launch.args, { timeout: 10_000 });
    return {
      ok: true,
      mode: 'picker',
      filePath: validated.path,
      app: { id: chosen, path: chosen, name: basename(chosen, '.app') },
    };
  }

  const cmd = buildOpenCommand({ platform, mode, filePath: validated.path, appTarget });
  if (platform === 'darwin') {
    // `open` returns as soon as LaunchServices hands the file off, so errors surface here.
    await execFileAsync(cmd.command, cmd.args, { timeout: 10_000 });
  } else if (platform === 'win32' && mode === 'default') {
    await execFileAsync(cmd.command, cmd.args, {
      timeout: 10_000,
      windowsHide: true,
      env: { ...process.env, ...(cmd.env || {}) },
    });
  } else {
    // Windows app/picker and Linux launchers may block until the app exits; never tie them to a timeout.
    await launchDetached(cmd.command, cmd.args, { env: cmd.env });
  }
  return {
    ok: true,
    mode,
    filePath: validated.path,
    appTarget: mode === 'app' ? appTarget : undefined,
  };
}

/**
 * Reveal a file or folder in Finder / File Explorer / File Manager.
 */
export async function revealInFileManager(targetPath, { allowedRoots = [], platform = process.platform } = {}) {
  const validated = validateTargetPath(targetPath, { allowedRoots, allowDirectory: true });
  const cmd = buildRevealCommand({ platform, targetPath: validated.path, isDirectory: validated.isDirectory });
  try {
    await execFileAsync(cmd.command, cmd.args, { timeout: 10_000 });
  } catch (err) {
    // Windows explorer.exe often exits with code 1 even on success.
    if (!(platform === 'win32' && cmd.command === 'explorer.exe')) {
      throw err;
    }
  }
  return { ok: true, path: validated.path };
}

export function clearAppDiscoveryCache() {
  appListCache.clear();
  approvedAppTargets.clear();
}
