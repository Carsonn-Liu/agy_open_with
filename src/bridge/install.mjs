#!/usr/bin/env node
/**
 * Background service installer/uninstaller for agy-open-with.
 * macOS: registers a lightweight LaunchAgent running bridge_daemon.mjs.
 * Usage:
 *   node src/bridge/install.mjs <install|restart|uninstall|status> [--json]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DAEMON_SCRIPT = join(HERE, 'bridge_daemon.mjs');
const LABEL = 'com.agy-open-with.native-menu-bridge';
const PLIST_DIR = join(homedir(), 'Library', 'LaunchAgents');
const PLIST_PATH = join(PLIST_DIR, `${LABEL}.plist`);
const LOG_DIR = join(homedir(), '.gemini', 'cache', 'agy-open-with');

function nodeMajor(bin) {
  try {
    const out = execFileSync(bin, ['-p', 'process.versions.node.split(".")[0]'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    });
    return Number(out.trim()) || 0;
  } catch {
    return 0;
  }
}

// Prefer a stable (non-version-manager) Node path, but only if it is new enough for global WebSocket.
function resolveStableNodeBin() {
  const candidates = [
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    process.execPath,
  ];
  for (const c of candidates) {
    if (c && existsSync(c) && nodeMajor(c) >= 22) return c;
  }
  return process.execPath;
}

function buildLaunchAgentPlist(nodeBin) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${esc(LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(nodeBin)}</string>
    <string>${esc(DAEMON_SCRIPT)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${esc(join(LOG_DIR, 'bridge.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${esc(join(LOG_DIR, 'bridge.err.log'))}</string>
</dict>
</plist>
`;
}

function getUid() {
  return typeof process.getuid === 'function' ? process.getuid() : '';
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isServiceLoaded(domain) {
  try {
    execFileSync('launchctl', ['print', `${domain}/${LABEL}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function queryDarwinStatus() {
  const installed = existsSync(PLIST_PATH);
  let running = false;
  let pid = null;
  try {
    const out = execFileSync('launchctl', ['print', `gui/${getUid()}/${LABEL}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = out.match(/\bpid = (\d+)/);
    if (m) {
      running = true;
      pid = Number(m[1]);
    }
  } catch {}
  return { platform: 'darwin', installed, running, pid, plistPath: PLIST_PATH, daemonScript: DAEMON_SCRIPT };
}

function installDarwin() {
  mkdirSync(PLIST_DIR, { recursive: true });
  mkdirSync(LOG_DIR, { recursive: true });
  const nodeBin = resolveStableNodeBin();
  writeFileSync(PLIST_PATH, buildLaunchAgentPlist(nodeBin), 'utf8');
  const domain = `gui/${getUid()}`;
  try {
    execFileSync('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' });
  } catch {}
  for (let i = 0; i < 15; i++) {
    if (!isServiceLoaded(domain)) break;
    sleepMs(150);
  }
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      execFileSync('launchctl', ['bootstrap', domain, PLIST_PATH], { stdio: 'pipe' });
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      sleepMs(250);
    }
  }
  if (lastErr) throw lastErr;
  for (let i = 0; i < 10; i++) {
    const st = queryDarwinStatus();
    if (st.running) return { ok: true, action: 'install', ...st };
    sleepMs(100);
  }
  return { ok: true, action: 'install', ...queryDarwinStatus() };
}

function restartDarwin() {
  const domain = `gui/${getUid()}`;
  if (existsSync(PLIST_PATH) && isServiceLoaded(domain)) {
    try {
      execFileSync('launchctl', ['kickstart', '-k', `${domain}/${LABEL}`], { stdio: 'pipe' });
      for (let i = 0; i < 10; i++) {
        const st = queryDarwinStatus();
        if (st.running) return { ok: true, action: 'restart', ...st };
        sleepMs(100);
      }
      return { ok: true, action: 'restart', ...queryDarwinStatus() };
    } catch {}
  }
  return installDarwin();
}

function uninstallDarwin() {
  const domain = `gui/${getUid()}`;
  try {
    execFileSync('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' });
  } catch {}
  if (existsSync(PLIST_PATH)) {
    unlinkSync(PLIST_PATH);
  }
  return { ok: true, action: 'uninstall', ...queryDarwinStatus() };
}

const cmd = process.argv[2] || 'status';
const asJson = process.argv.includes('--json');

if (process.platform !== 'darwin') {
  const msg = {
    ok: false,
    platform: process.platform,
    message: `Auto-service installer currently supports macOS LaunchAgent; on ${process.platform}, run: node "${DAEMON_SCRIPT}"`,
  };
  console.log(asJson ? JSON.stringify(msg, null, 2) : msg.message);
  process.exit(0);
}

let res;
if (cmd === 'install') res = installDarwin();
else if (cmd === 'restart') res = restartDarwin();
else if (cmd === 'uninstall') res = uninstallDarwin();
else res = queryDarwinStatus();

console.log(asJson ? JSON.stringify(res, null, 2) : JSON.stringify(res));
