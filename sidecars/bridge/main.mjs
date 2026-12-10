#!/usr/bin/env node
/**
 * Antigravity headless sidecar entrypoint (`has_web_ui: false`).
 * Lifecycle is managed directly by Antigravity's language_server:
 * starts on app launch and stops immediately on app quit or plugin disable/uninstall.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBridge } from '../../src/bridge/bridge_daemon.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(HERE, '..', '..');

startBridge({ managedBySidecar: true, pluginRoot: PLUGIN_ROOT });
