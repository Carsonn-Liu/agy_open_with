#!/usr/bin/env node
/**
 * Zero-dependency install / dev-sync CLI for the agy-open-with Antigravity plugin.
 * Antigravity automatically starts and stops the plugin's headless sidecar (`sidecars/bridge`).
 *
 * Usage:
 *   node scripts/install.mjs [options]
 *
 * Options:
 *   --copy             Clean-copy the plugin into ~/.gemini/config/plugins/agy-open-with (default)
 *   --link             Symlink the plugin directory -> this repo (live development)
 *   --no-start         Skip waiting for Antigravity to start the sidecar
 *   --status           Show install and bridge status
 *   --uninstall        Remove the installed plugin and stop any leftover daemon
 *   --target <path>    Override the plugin directory
 *   --json             Output JSON summary
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LEGACY_PLIST_PATH,
  isProcessAlive,
  readLock,
  removeLegacyLaunchAgent,
  sleepMs,
} from '../src/bridge/runtime.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const DEFAULT_TARGET = join(homedir(), '.gemini', 'config', 'plugins', 'agy-open-with');
// v0.1.x runtime location (LaunchAgent era); cleaned up on install.
const LEGACY_RUNTIME_DIR = join(homedir(), '.local', 'share', 'agy-open-with');

const RUNTIME_ENTRIES = [
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'README.zh-CN.md',
  'assets',
  'scripts',
  'sidecars',
  'src',
];

function parseArgs(argv) {
  const opts = { mode: 'copy', wait: true, status: false, uninstall: false, json: false, target: DEFAULT_TARGET };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--link') opts.mode = 'link';
    else if (a === '--copy') opts.mode = 'copy';
    else if (a === '--no-start' || a === '--no-wait') opts.wait = false;
    else if (a === '--status') opts.status = true;
    else if (a === '--uninstall') opts.uninstall = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--target' && argv[i + 1]) opts.target = resolve(argv[++i]);
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node scripts/install.mjs [--copy|--link] [--no-start] [--status] [--uninstall] [--target <dir>] [--json]');
      process.exit(0);
    }
  }
  return opts;
}

function isOurInstall(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))?.name === 'agy-open-with';
  } catch {
    return false;
  }
}

/**
 * Guard every destructive rm against wiping the repo, $HOME, or an unrelated directory
 * (e.g. a typo in --target).
 */
function assertSafeTarget(targetDir) {
  const resolved = resolve(targetDir);
  const forbidden = new Set([REPO_ROOT, homedir(), dirname(homedir()), resolve('/')]);
  if (forbidden.has(resolved)) {
    throw new Error(`Refusing to use ${resolved} as the install target`);
  }
  let lst;
  try {
    lst = lstatSync(resolved);
  } catch {
    return; // does not exist yet
  }
  if (lst.isSymbolicLink()) return; // previous --link install; removing it only removes the link
  if (!lst.isDirectory()) {
    throw new Error(`Install target exists and is not a directory: ${resolved}`);
  }
  if (readdirSync(resolved).length === 0 || isOurInstall(resolved)) return;
  throw new Error(`Refusing to overwrite non-empty directory that is not an agy-open-with install: ${resolved}`);
}

function inspectTarget(targetDir) {
  let lst;
  try {
    lst = lstatSync(targetDir);
  } catch {
    return { installed: false, mode: 'none' };
  }
  if (lst.isSymbolicLink()) {
    const linkTarget = readlinkSync(targetDir);
    return {
      installed: existsSync(targetDir),
      mode: existsSync(targetDir) ? 'symlink' : 'broken-symlink',
      linkTarget,
      pointsToRepo: resolve(dirname(targetDir), linkTarget) === REPO_ROOT,
    };
  }
  return {
    installed: true,
    mode: 'copy',
    hasManifest: existsSync(join(targetDir, 'plugin.json')),
    hasSidecar: existsSync(join(targetDir, 'sidecars', 'bridge', 'sidecar.json')),
  };
}

function daemonStatus() {
  const lock = readLock();
  const running = !!lock && isProcessAlive(lock.pid);
  return running ? { running, ...lock } : { running: false };
}

function stopDaemon() {
  const lock = readLock();
  if (!lock || !isProcessAlive(lock.pid)) return false;
  try {
    process.kill(lock.pid, 'SIGTERM');
  } catch {}
  for (let i = 0; i < 20 && isProcessAlive(lock.pid); i++) sleepMs(100);
  return true;
}

function waitForSidecar(timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = daemonStatus();
    if (st.running && st.managedBy === 'sidecar') return st;
    sleepMs(150);
  }
  return daemonStatus();
}

function cleanupLegacy() {
  const removed = { launchAgent: removeLegacyLaunchAgent(), runtimeDir: false };
  if (existsSync(LEGACY_RUNTIME_DIR) && resolve(LEGACY_RUNTIME_DIR) !== REPO_ROOT) {
    const lst = lstatSync(LEGACY_RUNTIME_DIR);
    if (lst.isSymbolicLink() || isOurInstall(LEGACY_RUNTIME_DIR)) {
      rmSync(LEGACY_RUNTIME_DIR, { recursive: true, force: true });
      removed.runtimeDir = true;
    }
  }
  return removed;
}

function copyRuntimeFiles(targetDir) {
  assertSafeTarget(targetDir);
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });
  const copied = [];
  for (const rel of RUNTIME_ENTRIES) {
    const src = join(REPO_ROOT, rel);
    if (!existsSync(src)) continue;
    cpSync(src, join(targetDir, rel), { recursive: true });
    copied.push(rel);
  }
  return copied;
}

function linkRepo(targetDir) {
  assertSafeTarget(targetDir);
  mkdirSync(dirname(targetDir), { recursive: true });
  rmSync(targetDir, { recursive: true, force: true });
  symlinkSync(REPO_ROOT, targetDir, process.platform === 'win32' ? 'junction' : 'dir');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const result = { ok: true, repoRoot: REPO_ROOT, targetDir: opts.target };
  const print = (text) => console.log(opts.json ? JSON.stringify(result, null, 2) : text);

  if (opts.status) {
    result.install = inspectTarget(opts.target);
    result.daemon = daemonStatus();
    result.legacyLaunchAgent = existsSync(LEGACY_PLIST_PATH);
    print(JSON.stringify(result));
    return;
  }

  if (opts.uninstall) {
    assertSafeTarget(opts.target);
    result.action = 'uninstall';
    result.daemonStopped = stopDaemon();
    if (opts.target === DEFAULT_TARGET) result.legacy = cleanupLegacy();
    rmSync(opts.target, { recursive: true, force: true });
    result.install = inspectTarget(opts.target);
    print(`[agy-open-with] Uninstalled from ${opts.target}`);
    return;
  }

  const isRealInstall = opts.target === DEFAULT_TARGET;
  if (isRealInstall) stopDaemon();

  if (opts.mode === 'link') {
    linkRepo(opts.target);
    result.action = 'link';
  } else {
    result.copied = copyRuntimeFiles(opts.target);
    result.action = 'copy';
  }
  result.install = inspectTarget(opts.target);
  if (isRealInstall) {
    result.legacy = cleanupLegacy();
    if (opts.wait) result.daemon = waitForSidecar();
  }

  const modeLabel = result.action === 'link' ? `symlink -> ${REPO_ROOT}` : `clean copy (${result.copied.length} entries)`;
  const statusLine = result.daemon?.running
    ? `\n[agy-open-with] Bridge active (${result.daemon.managedBy || 'sidecar'}, pid ${result.daemon.pid})`
    : isRealInstall && opts.wait
      ? '\n[agy-open-with] Installed; Antigravity will start the bridge sidecar automatically when running.'
      : '';
  print(`[agy-open-with] Installed plugin (${modeLabel}) at ${opts.target}${statusLine}`);
}

try {
  main();
} catch (err) {
  console.error(`[agy-open-with] ${err?.message || String(err)}`);
  process.exit(1);
}
