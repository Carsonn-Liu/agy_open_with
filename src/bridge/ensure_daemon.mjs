#!/usr/bin/env node
/**
 * SessionStart hook entry point: make sure exactly one up-to-date bridge daemon is running.
 * Always prints `{}` (no context is injected into the conversation) and never fails the session.
 */
import { spawn } from 'node:child_process';
import { openSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ERR_LOG_PATH,
  LOG_PATH,
  ensureStateDir,
  isProcessAlive,
  liveDaemonLock,
  removeLegacyLaunchAgent,
  sleepMs,
} from './runtime.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DAEMON_SCRIPT = join(HERE, 'bridge_daemon.mjs');
const VERSION = JSON.parse(readFileSync(join(HERE, '..', '..', 'package.json'), 'utf8')).version;

function finish() {
  process.stdout.write('{}');
  process.exit(0);
}

try {
  // Global WebSocket (Node >= 22) is required by the daemon; skip quietly on older Node.
  if (typeof globalThis.WebSocket !== 'function') finish();

  ensureStateDir();
  removeLegacyLaunchAgent();

  const running = liveDaemonLock();
  if (running && running.script === DAEMON_SCRIPT && running.version === VERSION) finish();

  if (running) {
    // A different install or an older version: hand over to this one.
    try {
      process.kill(running.pid, 'SIGTERM');
    } catch {}
    for (let i = 0; i < 20 && isProcessAlive(running.pid); i++) sleepMs(100);
  }

  const out = openSync(LOG_PATH, 'a');
  const err = openSync(ERR_LOG_PATH, 'a');
  const child = spawn(process.execPath, [DAEMON_SCRIPT], {
    detached: true,
    stdio: ['ignore', out, err],
    windowsHide: true,
    env: { ...process.env, AGY_OW_VERSION: VERSION },
  });
  child.unref();
} catch {}

finish();
