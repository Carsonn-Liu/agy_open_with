import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const CACHE_TTL_MS = 60_000;
const appListCache = new Map(); // cacheKey -> { expiresAt, result }
const approvedAppTargets = new Set(); // validated app paths / desktop IDs

const MAC_NOISE_PATTERNS = [
  /\/Library\/Caches\//i,
  /\/node_modules\//i,
  /Google Chrome for Testing\.app$/i,
  /Helper(?:\s*\([^)]+\))?\.app$/i,
  /\/\.Trash\//i,
];

const IGNORED_TREE_ENTRIES = new Set([
  '.git',
  'node_modules',
  '.DS_Store',
  'Thumbs.db',
  '__pycache__',
  '.venv',
]);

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
  return { path: canon, isDirectory: st.isDirectory(), size: st.size, mtimeMs: st.mtimeMs };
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

/**
 * Extract and cache a 32x32 PNG data URL for a macOS .app bundle using AppKit.
 */
async function extractMacAppIcons(apps) {
  if (!apps.length) return apps;
  const cacheDir = join(tmpdir(), 'agy-open-with-icons');
  mkdirSync(cacheDir, { recursive: true });

  const missing = [];
  const fileMap = new Map();
  for (const app of apps) {
    let mtime = 0;
    try {
      mtime = Math.floor(statSync(app.path).mtimeMs);
    } catch {}
    const hash = createHash('sha256').update(`${app.path}:${mtime}`).digest('hex').slice(0, 16);
    const pngPath = join(cacheDir, `${hash}.png`);
    fileMap.set(app.path, pngPath);
    if (!existsSync(pngPath)) {
      missing.push([app.path, pngPath]);
    }
  }

  if (missing.length > 0) {
    const jxa = [
      'ObjC.import("AppKit");',
      'function run(argv) {',
      '  const ws = $.NSWorkspace.sharedWorkspace;',
      '  const pairs = JSON.parse(argv[0]);',
      '  for (const [appPath, outPath] of pairs) {',
      '    try {',
      '      const img = ws.iconForFile(appPath);',
      '      if (!img) continue;',
      '      const size = $.NSMakeSize(32, 32);',
      '      const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 32, 32, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);',
      '      $.NSGraphicsContext.saveGraphicsState;',
      '      const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);',
      '      $.NSGraphicsContext.setCurrentContext(ctx);',
      '      img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, 32, 32), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1.0);',
      '      $.NSGraphicsContext.restoreGraphicsState;',
      '      const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));',
      '      if (png) png.writeToFileAtomically(outPath, true);',
      '    } catch (e) {}',
      '  }',
      '  return "ok";',
      '}',
    ].join('\n');

    try {
      await execFileAsync('osascript', ['-l', 'JavaScript', '-e', jxa, JSON.stringify(missing)], {
        timeout: 6000,
      });
    } catch {
      // Icons are purely cosmetic; ignore extraction failures.
    }
  }

  return apps.map((app) => {
    const pngPath = fileMap.get(app.path);
    if (pngPath && existsSync(pngPath)) {
      try {
        const b64 = readFileSync(pngPath).toString('base64');
        return { ...app, iconDataUrl: `data:image/png;base64,${b64}` };
      } catch {}
    }
    return app;
  });
}

async function discoverMacApps(filePath, { includeIcons = false } = {}) {
  const jxa = [
    'ObjC.import("AppKit");',
    'function run(argv) {',
    '  const filePath = argv[0];',
    '  const ws = $.NSWorkspace.sharedWorkspace;',
    '  const url = $.NSURL.fileURLWithPath(filePath);',
    '  const defUrl = ws.URLForApplicationToOpenURL(url);',
    '  const defPath = defUrl ? ObjC.unwrap(defUrl.path) : "";',
    '  const urls = ws.URLsForApplicationsToOpenURL(url);',
    '  const out = [];',
    '  const count = urls ? urls.count : 0;',
    '  for (let i = 0; i < count; i++) {',
    '    const p = ObjC.unwrap(urls.objectAtIndex(i).path);',
    '    const seg = p.split("/").pop() || p;',
    '    out.push({ name: seg.replace(/\\.app$/i, ""), path: p, isDefault: p === defPath });',
    '  }',
    '  return JSON.stringify(out);',
    '}',
  ].join('\n');

  const { stdout } = await execFileAsync('osascript', ['-l', 'JavaScript', '-e', jxa, filePath], {
    timeout: 6000,
  });
  const parsed = JSON.parse((stdout || '[]').trim() || '[]');
  let apps = filterMacApps(parsed);
  if (includeIcons && apps.length > 0) {
    apps = await extractMacAppIcons(apps);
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
  const psScript = `
param([string]$Ext)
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
foreach ($pid in $progIds) {
  $cmd = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\\$pid\\shell\\open\\command").'(default)'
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
    isDefault = ($pid -eq $defaultProgId)
  }
}
$results | ConvertTo-Json -Compress
`;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript, '-Ext', ext],
      { timeout: 6000, windowsHide: true }
    );
    const trimmed = (stdout || '').trim();
    const parsed = trimmed ? JSON.parse(trimmed) : [];
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const apps = list
      .filter((a) => a && a.path)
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
        args: ['-NoProfile', '-NonInteractive', '-Command', 'param($p) Start-Process -LiteralPath $p', filePath],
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
    const { stdout } = await execFileAsync(pickerCmd.command, pickerCmd.args, { timeout: 60_000 });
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
  await execFileAsync(cmd.command, cmd.args, { timeout: 10_000, windowsHide: platform === 'win32' && mode === 'default' });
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

/**
 * Safely list direct children of a directory within allowedRoots for the MCP App file browser.
 */
export function listDirectoryEntries(dirPath, { allowedRoots = [], showHidden = false } = {}) {
  const validated = validateTargetPath(dirPath, { allowedRoots, allowDirectory: true });
  if (!validated.isDirectory) {
    throw new Error(`Not a directory: ${validated.path}`);
  }
  const entries = readdirSync(validated.path, { withFileTypes: true });
  const items = [];
  for (const entry of entries) {
    if (!showHidden && (entry.name.startsWith('.') || IGNORED_TREE_ENTRIES.has(entry.name))) {
      continue;
    }
    const fullPath = join(validated.path, entry.name);
    let size = 0;
    let mtimeMs = 0;
    try {
      const st = statSync(fullPath);
      size = st.size;
      mtimeMs = st.mtimeMs;
    } catch {}
    items.push({
      name: entry.name,
      path: fullPath,
      isDirectory: entry.isDirectory(),
      ext: entry.isDirectory() ? '' : extname(entry.name).toLowerCase(),
      size,
      mtimeMs,
    });
  }
  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  return { dir: validated.path, items };
}

export function clearAppDiscoveryCache() {
  appListCache.clear();
  approvedAppTargets.clear();
}
