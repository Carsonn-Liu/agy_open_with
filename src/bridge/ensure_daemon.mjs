#!/usr/bin/env node
/**
 * SessionStart hook entry point: make sure exactly one up-to-date bridge daemon is running.
 * Always prints `{}` (no context is injected into the conversation) and never fails the session.
 */
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ERR_LOG_PATH,
  LOG_PATH,
  ensureStateDir,
  isPluginActive,
  isProcessAlive,
  liveDaemonLock,
  removeLegacyLaunchAgent,
  sleepMs,
  truncateLogIfOversized,
} from './runtime.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PLUGIN_ROOT = resolve(HERE, '..', '..');
const DAEMON_SCRIPT = join(HERE, 'bridge_daemon.mjs');
const VERSION = JSON.parse(readFileSync(join(SCRIPT_PLUGIN_ROOT, 'package.json'), 'utf8')).version;

function resolvePluginRoot() {
  if (process.env.PLUGIN_ROOT && existsSync(join(process.env.PLUGIN_ROOT, 'plugin.json'))) {
    return resolve(process.env.PLUGIN_ROOT);
  }
  const cwd = process.cwd();
  try {
    if (existsSync(join(cwd, 'plugin.json')) && realpathSync(cwd) === realpathSync(SCRIPT_PLUGIN_ROOT)) {
      return resolve(cwd);
    }
  } catch {}
  return SCRIPT_PLUGIN_ROOT;
}

function finish() {
  process.stdout.write('{}');
  process.exit(0);
}

try {
  const pluginRoot = resolvePluginRoot();
  if (!isPluginActive(pluginRoot).active) finish();

  ensureStateDir();
  removeLegacyLaunchAgent();

  const running = liveDaemonLock();
  if (running && running.script === DAEMON_SCRIPT && running.version === VERSION && (!running.pluginRoot || running.pluginRoot === pluginRoot)) {
    finish();
  }

  if (running) {
    // A different install or an older version: hand over to this one.
    try {
      process.kill(running.pid, 'SIGTERM');
    } catch {}
    for (let i = 0; i < 20 && isProcessAlive(running.pid); i++) sleepMs(100);
  }

  truncateLogIfOversized(LOG_PATH);
  truncateLogIfOversized(ERR_LOG_PATH);
  const out = openSync(LOG_PATH, 'a');
  const err = openSync(ERR_LOG_PATH, 'a');
  const child = spawn(process.execPath, [DAEMON_SCRIPT], {
    detached: true,
    stdio: ['ignore', out, err],
    windowsHide: true,
    env: { ...process.env, AGY_OW_VERSION: VERSION, AGY_OW_PLUGIN_ROOT: pluginRoot },
  });
  child.unref();
} catch {}

finish();
