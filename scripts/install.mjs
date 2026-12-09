#!/usr/bin/env node
/**
 * Zero-dependency install & dev sync CLI for agy-open-with.
 *
 * Usage:
 *   node scripts/install.mjs [options]
 *
 * Options:
 *   --copy             Clean-copy runtime files to ~/.local/share/agy-open-with (default)
 *   --link             Symlink ~/.local/share/agy-open-with -> this repo (instant dev sync)
 *   --no-service       Skip installing/restarting the background LaunchAgent service
 *   --restart          Restart the background service without re-copying files
 *   --status           Show install and background service status
 *   --uninstall        Uninstall background service and remove installed files
 *   --target <path>    Override target runtime directory
 *   --json             Output JSON summary
 */
import { execFileSync } from 'node:child_process';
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

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const DEFAULT_TARGET =
  process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agy-open-with')
    : join(homedir(), '.local', 'share', 'agy-open-with');

const RUNTIME_ENTRIES = [
  'package.json',
  'LICENSE',
  'README.md',
  'README.zh-CN.md',
  'assets',
  'src',
];

function parseArgs(argv) {
  const opts = {
    mode: 'copy',
    service: true,
    restartOnly: false,
    status: false,
    uninstall: false,
    json: false,
    target: DEFAULT_TARGET,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--link') opts.mode = 'link';
    else if (a === '--copy') opts.mode = 'copy';
    else if (a === '--no-service') opts.service = false;
    else if (a === '--restart') opts.restartOnly = true;
    else if (a === '--status') opts.status = true;
    else if (a === '--uninstall') opts.uninstall = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--target' && argv[i + 1]) {
      opts.target = resolve(argv[++i]);
    } else if (a === '-h' || a === '--help') {
      console.log(
        'Usage: node scripts/install.mjs [--copy|--link] [--no-service] [--restart] [--status] [--uninstall] [--target <dir>] [--json]'
      );
      process.exit(0);
    }
  }
  return opts;
}

function inspectTarget(targetDir) {
  if (!existsSync(targetDir)) {
    try {
      const lst = lstatSync(targetDir);
      if (lst.isSymbolicLink()) {
        return { installed: true, mode: 'broken-symlink', linkTarget: readlinkSync(targetDir) };
      }
    } catch {}
    return { installed: false, mode: 'none' };
  }
  const lst = lstatSync(targetDir);
  if (lst.isSymbolicLink()) {
    const linkTarget = readlinkSync(targetDir);
    return {
      installed: true,
      mode: 'symlink',
      linkTarget,
      pointsToRepo: resolve(dirname(targetDir), linkTarget) === REPO_ROOT,
    };
  }
  return {
    installed: true,
    mode: 'copy',
    hasDaemon: existsSync(join(targetDir, 'src', 'bridge', 'bridge_daemon.mjs')),
  };
}

function runBridgeInstaller(installDir, action) {
  const installer = join(installDir, 'src', 'bridge', 'install.mjs');
  if (!existsSync(installer)) {
    return { ok: false, error: `Installer not found: ${installer}` };
  }
  const out = execFileSync(process.execPath, [installer, action, '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    return JSON.parse(out.trim());
  } catch {
    return { ok: true, raw: out.trim() };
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
  if (readdirSync(resolved).length === 0) return;
  try {
    const pkg = JSON.parse(readFileSync(join(resolved, 'package.json'), 'utf8'));
    if (pkg?.name === 'agy-open-with') return;
  } catch {}
  throw new Error(`Refusing to overwrite non-empty directory that is not an agy-open-with install: ${resolved}`);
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
  const result = {
    ok: true,
    repoRoot: REPO_ROOT,
    targetDir: opts.target,
  };

  if (opts.status) {
    result.install = inspectTarget(opts.target);
    const bridgeDir = existsSync(join(opts.target, 'src', 'bridge', 'install.mjs')) ? opts.target : REPO_ROOT;
    try {
      result.service = runBridgeInstaller(bridgeDir, 'status');
    } catch (err) {
      result.service = { ok: false, error: err?.message || String(err) };
    }
    console.log(opts.json ? JSON.stringify(result, null, 2) : JSON.stringify(result));
    return;
  }

  if (opts.restartOnly) {
    const bridgeDir = existsSync(join(opts.target, 'src', 'bridge', 'install.mjs')) ? opts.target : REPO_ROOT;
    result.action = 'restart';
    result.service = runBridgeInstaller(bridgeDir, 'restart');
    console.log(opts.json ? JSON.stringify(result, null, 2) : `[agy-open-with] Service restarted (pid ${result.service?.pid ?? 'n/a'})`);
    return;
  }

  if (opts.uninstall) {
    if (opts.service) {
      const bridgeDir = existsSync(join(opts.target, 'src', 'bridge', 'install.mjs')) ? opts.target : REPO_ROOT;
      result.service = runBridgeInstaller(bridgeDir, 'uninstall');
    }
    assertSafeTarget(opts.target);
    rmSync(opts.target, { recursive: true, force: true });
    result.action = 'uninstall';
    result.install = inspectTarget(opts.target);
    console.log(opts.json ? JSON.stringify(result, null, 2) : `[agy-open-with] Uninstalled from ${opts.target}`);
    return;
  }

  if (opts.mode === 'link') {
    linkRepo(opts.target);
    result.action = 'link';
  } else {
    result.copied = copyRuntimeFiles(opts.target);
    result.action = 'copy';
  }
  result.install = inspectTarget(opts.target);

  if (opts.service) {
    result.service = runBridgeInstaller(opts.target, 'install');
  }

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const modeLabel = result.action === 'link' ? `symlink -> ${REPO_ROOT}` : `clean copy (${result.copied.length} entries)`;
    console.log(`[agy-open-with] Installed (${modeLabel}) at ${opts.target}`);
    if (result.service?.running) {
      console.log(`[agy-open-with] Bridge service running (pid ${result.service.pid})`);
    }
  }
}

try {
  main();
} catch (err) {
  console.error(`[agy-open-with] ${err?.message || String(err)}`);
  process.exit(1);
}
