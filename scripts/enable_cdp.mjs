#!/usr/bin/env node
/**
 * One-time, opt-in helper that makes Antigravity start with Chromium remote debugging
 * (`--remote-debugging-port=0`), which agy-open-with needs to extend Antigravity's menus.
 *
 * Nothing here runs in the background and nothing restarts Antigravity on its own:
 *   macOS   creates ~/Applications/Antigravity (Open With).app, a launcher that opens Antigravity
 *           with the flag (and, only if you confirm in a dialog, quits and reopens a running copy).
 *   Windows adds the flag to your own Antigravity shortcuts (Desktop + Start Menu).
 *   Linux   writes a user-level antigravity.desktop override whose Exec line includes the flag.
 *
 * Usage:
 *   node scripts/enable_cdp.mjs            # enable
 *   node scripts/enable_cdp.mjs --status   # show what is set up
 *   node scripts/enable_cdp.mjs --remove   # undo
 *   Options: --app <path to Antigravity.app / Antigravity.exe>  --force (even if Chuanban is installed)  --json
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isChuanbanInstalled } from '../src/bridge/runtime.mjs';

export const CDP_FLAG = '--remote-debugging-port=0';
export const MAC_LAUNCHER_NAME = 'Antigravity (Open With).app';
export const LINUX_MARKER = 'X-AgyOpenWith-CDP=true';

/** AppleScript for the macOS launcher. All dynamic values are embedded as AppleScript string literals. */
export function buildMacLauncherScript({ appPath, bundleId }) {
  const lit = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return [
    'on run',
    `  set appPath to ${lit(appPath)}`,
    `  set bundleId to ${lit(bundleId)}`,
    '  set mainBin to appPath & "/Contents/MacOS/"',
    '  set cmdLine to do shell script "/bin/ps -axo args= | /usr/bin/grep -F " & quoted form of mainBin & " | /usr/bin/grep -v grep | /usr/bin/head -1 || true"',
    `  if cmdLine is not "" and cmdLine does not contain "--remote-debugging-port" then`,
    '    display dialog "Antigravity is running without remote debugging, so Open With cannot extend its menus. Quit Antigravity and reopen it with remote debugging enabled?" buttons {"Cancel", "Quit & Reopen"} default button 2 cancel button 1 with title "Antigravity (Open With)"',
    '    tell application id bundleId to quit',
    '    repeat 120 times',
    '      if (do shell script "/bin/ps -axo args= | /usr/bin/grep -F " & quoted form of mainBin & " | /usr/bin/grep -v grep >/dev/null && echo yes || echo no") is "no" then exit repeat',
    '      delay 0.5',
    '    end repeat',
    '  end if',
    `  do shell script "/usr/bin/open -a " & quoted form of appPath & " --args ${CDP_FLAG}"`,
    'end run',
  ].join('\n');
}

/** Add the flag right after the executable token of a .desktop Exec= value (idempotent). */
export function addCdpFlagToExec(execValue) {
  const value = String(execValue || '').trim();
  if (!value || /--remote-debugging-port(=|\s|$)/.test(value)) return value;
  const m = value.match(/^("[^"]*"|\S+)(.*)$/);
  return m ? `${m[1]} ${CDP_FLAG}${m[2]}` : value;
}

export function removeCdpFlagFromExec(execValue) {
  return String(execValue || '').replace(/\s+--remote-debugging-port(=\S*)?/g, '');
}

/** PowerShell that adds/removes the flag on the user's Antigravity shortcuts. Paths come from env, never from script text. */
export function buildWindowsShortcutScript(mode) {
  const add = mode !== 'remove';
  return `
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject WScript.Shell
$dirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('StartMenu'))
$changed = @()
foreach ($d in $dirs) {
  if (-not (Test-Path $d)) { continue }
  Get-ChildItem -Path $d -Filter *.lnk -Recurse | ForEach-Object {
    $lnk = $shell.CreateShortcut($_.FullName)
    if ($lnk.TargetPath -notmatch '(?i)\\\\Antigravity\\.exe$') { return }
    $lnkArgs = [string]$lnk.Arguments
    $has = $lnkArgs -match '(^|\\s)--remote-debugging-port(=|\\s|$)'
    ${add
      ? `if ($has) { return }
    $lnk.Arguments = ($lnkArgs.Trim() + ' ${CDP_FLAG}').Trim()`
      : `if (-not $has) { return }
    $lnk.Arguments = ($lnkArgs -replace '\\s*--remote-debugging-port(=\\S*)?', '').Trim()`}
    $lnk.Save()
    $changed += $_.FullName
  }
}
$changed | ConvertTo-Json -Compress
`;
}

function findMacApp(explicit) {
  const candidates = [explicit, '/Applications/Antigravity.app', join(homedir(), 'Applications', 'Antigravity.app')].filter(Boolean);
  return candidates.find((p) => existsSync(join(p, 'Contents', 'Info.plist'))) || null;
}

function plistValue(plist, key) {
  try {
    return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function macLauncherPath() {
  return join(homedir(), 'Applications', MAC_LAUNCHER_NAME);
}

function enableMac(opts) {
  const appPath = findMacApp(opts.app);
  if (!appPath) throw new Error('Antigravity.app not found. Pass --app /path/to/Antigravity.app');
  const plist = join(appPath, 'Contents', 'Info.plist');
  const bundleId = plistValue(plist, 'CFBundleIdentifier') || 'com.google.antigravity';
  const launcher = macLauncherPath();
  mkdirSync(join(homedir(), 'Applications'), { recursive: true });
  rmSync(launcher, { recursive: true, force: true });

  const scriptFile = join(tmpdir(), `agy-open-with-launcher-${process.pid}.applescript`);
  writeFileSync(scriptFile, buildMacLauncherScript({ appPath, bundleId }));
  try {
    execFileSync('/usr/bin/osacompile', ['-o', launcher, scriptFile], { stdio: 'pipe' });
  } finally {
    rmSync(scriptFile, { force: true });
  }

  // Reuse Antigravity's own icon so the launcher looks like the real app in the Dock.
  const iconName = plistValue(plist, 'CFBundleIconFile') || 'icon.icns';
  const icon = join(appPath, 'Contents', 'Resources', iconName.endsWith('.icns') ? iconName : `${iconName}.icns`);
  if (existsSync(icon)) {
    try {
      copyFileSync(icon, join(launcher, 'Contents', 'Resources', 'applet.icns'));
      execFileSync('/usr/bin/touch', [launcher]);
    } catch {}
  }
  return {
    platform: 'darwin',
    launcher,
    appPath,
    next: `Open "${launcher}" (or drag it to the Dock) instead of Antigravity.app.`,
  };
}

function runPowerShell(script) {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

const LINUX_APP_DIRS = () => [
  join(homedir(), '.local/share/applications'),
  ...String(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share')
    .split(':')
    .filter(Boolean)
    .map((d) => join(d, 'applications')),
];
const LINUX_DESKTOP_NAMES = ['antigravity.desktop', 'Antigravity.desktop', 'google-antigravity.desktop'];

function linuxOverridePath(name) {
  return join(homedir(), '.local/share/applications', name);
}

function enableLinux() {
  for (const dir of LINUX_APP_DIRS()) {
    for (const name of LINUX_DESKTOP_NAMES) {
      const src = join(dir, name);
      if (!existsSync(src)) continue;
      const original = readFileSync(src, 'utf8');
      if (original.includes(LINUX_MARKER)) return { platform: 'linux', desktopFile: src, alreadyEnabled: true };
      const patched = original
        .split('\n')
        .map((line) => (line.startsWith('Exec=') ? `Exec=${addCdpFlagToExec(line.slice(5))}` : line))
        .join('\n')
        .replace(/\[Desktop Entry\]\n?/, (m) => `${m.endsWith('\n') ? m : `${m}\n`}${LINUX_MARKER}\n`);
      const dest = linuxOverridePath(name);
      mkdirSync(join(homedir(), '.local/share/applications'), { recursive: true });
      writeFileSync(dest, patched);
      return { platform: 'linux', desktopFile: dest, basedOn: src, next: 'Launch Antigravity from your app menu.' };
    }
  }
  throw new Error('No Antigravity .desktop entry found. Start it manually with --remote-debugging-port=0');
}

function removeLinux() {
  const removed = [];
  for (const name of LINUX_DESKTOP_NAMES) {
    const p = linuxOverridePath(name);
    if (existsSync(p) && readFileSync(p, 'utf8').includes(LINUX_MARKER)) {
      rmSync(p, { force: true });
      removed.push(p);
    }
  }
  return { platform: 'linux', removed };
}

function status() {
  const result = { platform: process.platform, chuanbanInstalled: isChuanbanInstalled() };
  if (process.platform === 'darwin') {
    result.launcher = existsSync(macLauncherPath()) ? macLauncherPath() : null;
  } else if (process.platform === 'linux') {
    result.overrides = LINUX_DESKTOP_NAMES.map(linuxOverridePath).filter(
      (p) => existsSync(p) && readFileSync(p, 'utf8').includes(LINUX_MARKER)
    );
  }
  return result;
}

function parseArgs(argv) {
  const opts = { action: 'enable', app: '', force: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--remove' || a === '--disable') opts.action = 'remove';
    else if (a === '--status') opts.action = 'status';
    else if (a === '--force') opts.force = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--app' && argv[i + 1]) opts.app = resolve(argv[++i]);
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node scripts/enable_cdp.mjs [--status|--remove] [--app <path>] [--force] [--json]');
      process.exit(0);
    }
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  let result;
  if (opts.action === 'status') {
    result = status();
  } else if (opts.action === 'remove') {
    if (process.platform === 'darwin') {
      const launcher = macLauncherPath();
      const existed = existsSync(launcher);
      rmSync(launcher, { recursive: true, force: true });
      result = { platform: 'darwin', removed: existed ? [launcher] : [] };
    } else if (process.platform === 'win32') {
      result = { platform: 'win32', updatedShortcuts: runPowerShell(buildWindowsShortcutScript('remove')) };
    } else {
      result = removeLinux();
    }
  } else {
    if (isChuanbanInstalled() && !opts.force) {
      result = {
        platform: process.platform,
        skipped: true,
        reason: 'The Chuanban theme patch is installed and already starts Antigravity with remote debugging. Nothing to do (use --force to set up anyway).',
      };
    } else if (process.platform === 'darwin') {
      result = enableMac(opts);
    } else if (process.platform === 'win32') {
      const updated = runPowerShell(buildWindowsShortcutScript('add'));
      result = {
        platform: 'win32',
        updatedShortcuts: updated,
        next: updated.length
          ? 'Quit Antigravity, then start it again from one of these shortcuts.'
          : 'No Antigravity shortcut found on the Desktop or Start Menu. Start Antigravity.exe with --remote-debugging-port=0.',
      };
    } else {
      result = enableLinux();
    }
  }
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`[agy-open-with] ${JSON.stringify(result, null, 2)}`);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(`[agy-open-with] ${err?.message || String(err)}`);
    process.exit(1);
  }
}
