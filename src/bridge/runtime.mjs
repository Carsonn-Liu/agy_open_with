/**
 * Shared runtime helpers for the bridge daemon and the SessionStart hook:
 * state directory, single-instance lock, plugin active-state checks, log cap,
 * and legacy LaunchAgent migration.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export const STATE_DIR = process.env.AGY_OW_STATE_DIR || join(homedir(), '.gemini', 'cache', 'agy-open-with');
export const LOCK_PATH = join(STATE_DIR, 'daemon.json');
export const LOG_PATH = join(STATE_DIR, 'bridge.log');
export const ERR_LOG_PATH = join(STATE_DIR, 'bridge.err.log');
export const MAX_LOG_BYTES = 512 * 1024;

export const LEGACY_LAUNCH_AGENT_LABEL = 'com.agy-open-with.native-menu-bridge';
export const LEGACY_PLIST_PATH = join(homedir(), 'Library', 'LaunchAgents', `${LEGACY_LAUNCH_AGENT_LABEL}.plist`);

export function ensureStateDir() {
  mkdirSync(STATE_DIR, { recursive: true });
}

export function truncateLogIfOversized(filePath, maxBytes = MAX_LOG_BYTES) {
  try {
    if (existsSync(filePath) && statSync(filePath).size > maxBytes) {
      truncateSync(filePath, 0);
    }
  } catch {}
}

/**
 * Check whether the installed plugin still exists and has not been disabled in
 * Antigravity's config.json (read-only). Fails open if config.json is absent or unreadable.
 */
export function isPluginActive(pluginRoot, { configPath } = {}) {
  if (!pluginRoot || !existsSync(join(pluginRoot, 'plugin.json'))) {
    return { active: false, reason: 'uninstalled' };
  }
  const cfgPath = configPath || process.env.AGY_OW_CONFIG_PATH || join(homedir(), '.gemini', 'config', 'config.json');
  try {
    if (existsSync(cfgPath)) {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
      const entry = cfg?.plugins?.[basename(pluginRoot)];
      if (entry && (entry.enabled === false || entry.disabled === true)) {
        return { active: false, reason: 'disabled' };
      }
    }
  } catch {}
  return { active: true };
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function readLock() {
  try {
    const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
    return lock && Number.isInteger(lock.pid) ? lock : null;
  } catch {
    return null;
  }
}

/** Returns the lock of a different, still-running daemon, or null. */
export function liveDaemonLock() {
  const lock = readLock();
  if (!lock || lock.pid === process.pid || !isProcessAlive(lock.pid)) return null;
  return lock;
}

export function writeLock(info) {
  ensureStateDir();
  writeFileSync(LOCK_PATH, JSON.stringify({ ...info, pid: process.pid, startedAt: new Date().toISOString() }, null, 2));
}

export function releaseLock() {
  const lock = readLock();
  if (lock && lock.pid === process.pid) {
    try {
      unlinkSync(LOCK_PATH);
    } catch {}
  }
}

/**
 * v0.1.x shipped a macOS LaunchAgent. The plugin's SessionStart hook replaces it,
 * so stop and remove it to avoid two daemons answering the same RPC.
 */
export function removeLegacyLaunchAgent() {
  if (process.platform !== 'darwin' || !existsSync(LEGACY_PLIST_PATH)) return false;
  const uid = typeof process.getuid === 'function' ? process.getuid() : '';
  try {
    execFileSync('launchctl', ['bootout', `gui/${uid}/${LEGACY_LAUNCH_AGENT_LABEL}`], { stdio: 'ignore' });
  } catch {}
  try {
    unlinkSync(LEGACY_PLIST_PATH);
  } catch {}
  return true;
}

export function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
