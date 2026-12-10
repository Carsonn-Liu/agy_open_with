#!/usr/bin/env node
/**
 * Zero-dependency, zero-open-port CDP bridge daemon for agy-open-with.
 * Connects over Antigravity's local DevToolsActivePort via Runtime.addBinding('__agOpenWithRpc')
 * to enhance:
 *   1. Chat & file-link right-click "Open In >" menu with OS-registered external apps
 *   2. Side-pane file viewer three-dot (⋮) menu with "Open With" external apps
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listAppsForFile,
  openFileExternally,
  revealInFileManager,
} from '../core/open_with.mjs';
import { isPluginActive, liveDaemonLock, releaseLock, writeLock } from './runtime.mjs';
import { createWebSocket } from './ws_client.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(process.env.AGY_OW_PLUGIN_ROOT || resolve(HERE, '..', '..'));
const ENHANCER_JS = readFileSync(join(HERE, 'menu_enhancer.js'), 'utf8');
const ENHANCER_CSS = readFileSync(join(HERE, 'menu_enhancer.css'), 'utf8');
const STYLE_ID = 'ag-open-with-enhancer-style';
const POLL_IDLE_MS = 3500;
const POLL_ATTACHED_MS = 15000;
// Exit shortly after Antigravity closes (long enough to survive a restart/reload);
// the next SessionStart hook starts us again automatically.
const IDLE_EXIT_MS = Math.max(5_000, Number(process.env.AGY_OW_IDLE_EXIT_MS) || 2 * 60_000);
const VERSION = JSON.parse(readFileSync(join(HERE, '..', '..', 'package.json'), 'utf8')).version;
const WS_OPEN = 1;

export function findDevToolsPorts() {
  const candidates = [
    process.env.AG_CDP_PORT ? { directPort: process.env.AG_CDP_PORT } : null,
    join(homedir(), 'Library/Application Support/Antigravity/DevToolsActivePort'),
    join(homedir(), 'Library/Application Support/Antigravity Insiders/DevToolsActivePort'),
    join(process.env.APPDATA || '', 'Antigravity/DevToolsActivePort'),
    join(process.env.APPDATA || '', 'Antigravity Insiders/DevToolsActivePort'),
    join(homedir(), '.config/Antigravity/DevToolsActivePort'),
  ].filter(Boolean);

  const ports = new Set();
  for (const c of candidates) {
    if (typeof c === 'object' && c.directPort) {
      ports.add(String(c.directPort).trim());
      continue;
    }
    if (existsSync(c)) {
      try {
        const line = readFileSync(c, 'utf8').split(/\r?\n/)[0].trim();
        if (/^\d+$/.test(line)) ports.add(line);
      } catch {}
    }
  }
  return Array.from(ports);
}

const attachedTargets = new Map(); // wsUrl -> { ws, sendCdp }

async function handleRpcPayload(sendCdp, rawPayload) {
  let req;
  try {
    req = JSON.parse(rawPayload);
  } catch {
    return;
  }
  const { id, action } = req;
  if (!id) return;

  let response;
  try {
    if (action === 'listApps') {
      try {
        response = await listAppsForFile(req.path, { includeIcons: Boolean(req.includeIcons) });
      } catch (err) {
        if (/Expected a file, got a directory/i.test(err?.message || '')) {
          response = { isDirectory: true, apps: [], supportsSystemPicker: false };
        } else {
          throw err;
        }
      }
    } else if (action === 'open') {
      response = await openFileExternally(req.path, {
        mode: req.mode || 'default',
        appTarget: req.appTarget || '',
      });
    } else if (action === 'reveal') {
      response = await revealInFileManager(req.path);
    } else {
      response = { error: `Unknown action: ${action}` };
    }
  } catch (err) {
    response = { error: err?.message || String(err) };
  }

  sendCdp('Runtime.evaluate', {
    expression: `window.__agOpenWithResolve && window.__agOpenWithResolve(${JSON.stringify(id)}, ${JSON.stringify(response)})`,
  });
}

function injectEnhancer(sendCdp) {
  const injectCss = `(() => {
    let st = document.getElementById(${JSON.stringify(STYLE_ID)});
    if (!st) {
      st = document.createElement('style');
      st.id = ${JSON.stringify(STYLE_ID)};
      (document.head || document.documentElement).appendChild(st);
    }
    if (st.textContent !== ${JSON.stringify(ENHANCER_CSS)}) {
      st.textContent = ${JSON.stringify(ENHANCER_CSS)};
    }
  })();`;
  sendCdp('Runtime.evaluate', { expression: injectCss });
  sendCdp('Runtime.evaluate', { expression: ENHANCER_JS });
}

export function isAntigravityPageTarget(t) {
  if (!t || t.type !== 'page' || typeof t.url !== 'string' || !t.webSocketDebuggerUrl) return false;
  if (/^(devtools|chrome-devtools|chrome-extension|about|data):/i.test(t.url)) return false;
  // IDE workbench windows.
  if (t.url.startsWith('vscode-file://')) return true;
  // Antigravity 2.0 desktop windows are served from loopback and titled "... - Antigravity".
  // Requiring BOTH keeps the RPC binding out of the user's own localhost dev pages in the built-in browser.
  const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(t.url);
  const titledAntigravity = /(^|[-\u2013\u2014|]\s*)Antigravity(\s+Insiders)?\s*$/i.test(t.title || '');
  return isLoopback && titledAntigravity;
}

function attachTarget(target) {
  const wsUrl = target.webSocketDebuggerUrl;
  if (!wsUrl || attachedTargets.has(wsUrl)) return;

  const ws = createWebSocket(wsUrl);

  let msgId = 0;
  let frameTreeReqId = 0;
  let mainFrameId = null;
  let mainContextId = null;
  const defaultContextByFrame = new Map(); // frameId -> executionContextId
  let reinjectTimer = null;

  const sendCdp = (method, params = {}) => {
    if (ws.readyState !== WS_OPEN) return 0;
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params }));
    return id;
  };
  attachedTargets.set(wsUrl, { ws, sendCdp });

  const scheduleReinject = () => {
    if (reinjectTimer) return;
    reinjectTimer = setTimeout(() => {
      reinjectTimer = null;
      sendCdp('Runtime.addBinding', { name: '__agOpenWithRpc' });
      injectEnhancer(sendCdp);
    }, 250);
  };

  ws.addEventListener('open', () => {
    console.log(`[agy-open-with] Attached to target: ${target.title || '(untitled)'} (${target.url})`);
    frameTreeReqId = sendCdp('Page.getFrameTree');
    sendCdp('Runtime.enable');
    sendCdp('Runtime.addBinding', { name: '__agOpenWithRpc' });
    injectEnhancer(sendCdp);
  });

  ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.id && msg.id === frameTreeReqId) {
      mainFrameId = msg.result?.frameTree?.frame?.id || null;
      if (mainFrameId && defaultContextByFrame.has(mainFrameId)) {
        mainContextId = defaultContextByFrame.get(mainFrameId);
      }
      return;
    }
    if (msg.result?.exceptionDetails) {
      const ex = msg.result.exceptionDetails;
      console.error('[agy-open-with] CDP eval exception:', ex.text || ex.exception?.description || JSON.stringify(ex));
    }
    if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === '__agOpenWithRpc') {
      // Only honour calls from the main frame's default world (not iframes or isolated worlds).
      if (mainContextId === null || msg.params.executionContextId !== mainContextId) return;
      handleRpcPayload(sendCdp, msg.params.payload);
    } else if (msg.method === 'Runtime.executionContextsCleared') {
      defaultContextByFrame.clear();
      mainContextId = null;
    } else if (msg.method === 'Runtime.executionContextDestroyed') {
      const deadId = msg.params?.executionContextId;
      if (deadId === mainContextId) mainContextId = null;
      for (const [fid, cid] of defaultContextByFrame) {
        if (cid === deadId) defaultContextByFrame.delete(fid);
      }
    } else if (msg.method === 'Runtime.executionContextCreated') {
      const ctx = msg.params?.context;
      const aux = ctx?.auxData;
      if (aux?.isDefault && aux.frameId) {
        defaultContextByFrame.set(aux.frameId, ctx.id);
        // Only re-inject when the MAIN page frame reloads/recreates its default context (ignore iframes!)
        if (mainFrameId && aux.frameId === mainFrameId) {
          mainContextId = ctx.id;
          scheduleReinject();
        }
      }
    }
  });

  const cleanup = (ev) => {
    if (reinjectTimer) {
      clearTimeout(reinjectTimer);
      reinjectTimer = null;
    }
    if (ev?.type === 'error') {
      console.error(`[agy-open-with] WebSocket error for ${target.url}:`, ev.message || 'error');
    }
    attachedTargets.delete(wsUrl);
  };
  ws.addEventListener('close', cleanup);
  ws.addEventListener('error', cleanup);
}

async function scanTargets() {
  const ports = findDevToolsPorts();
  for (const port of ports) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) continue;
      const targets = await res.json();
      for (const t of targets) {
        if (isAntigravityPageTarget(t)) {
          attachTarget(t);
        }
      }
    } catch {}
  }
}

async function evalOnce(wsUrl, expression) {
  return new Promise((resolve) => {
    const ws = createWebSocket(wsUrl);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      resolve({ error: 'timeout' });
    }, 3000);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id !== 1) return;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve(msg.result?.result?.value ?? { raw: msg });
    });
    ws.addEventListener('error', (ev) => {
      clearTimeout(timer);
      resolve({ error: ev?.message || 'ws_error' });
    });
  });
}

async function diagnose() {
  const ports = findDevToolsPorts();
  const report = { version: VERSION, daemon: liveDaemonLock(), ports, targets: [] };
  for (const port of ports) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) {
        report.targets.push({ port, error: `HTTP ${res.status}` });
        continue;
      }
      const list = await res.json();
      for (const t of list) {
        const matched = isAntigravityPageTarget(t);
        const entry = { port, type: t.type, title: t.title, url: t.url, matched };
        if (matched && t.webSocketDebuggerUrl) {
          entry.pageState = await evalOnce(
            t.webSocketDebuggerUrl,
            `(() => ({
              href: location.href,
              hasEnhancer: Boolean(window.__agOpenWithEnhancer),
              enhancerVersion: window.__agOpenWithEnhancer?.version ?? null,
              debugState: window.__agOpenWithEnhancer?.debugState ?? null,
              hasRpcBinding: typeof window.__agOpenWithRpc,
              hasEnhancerStyle: Boolean(document.getElementById(${JSON.stringify(STYLE_ID)})),
              portalCount: document.querySelectorAll('[data-base-ui-portal]').length,
            }))()`
          );
        }
        report.targets.push(entry);
      }
    } catch (err) {
      report.targets.push({ port, error: err?.message || String(err) });
    }
  }
  console.log(JSON.stringify(report, null, 2));
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--diagnose')) {
    await diagnose();
    process.exit(0);
  }
  const other = liveDaemonLock();
  if (other) {
    console.log(`[agy-open-with] Another bridge daemon is already running (pid ${other.pid}); exiting.`);
    process.exit(0);
  }
  writeLock({ script: fileURLToPath(import.meta.url), pluginRoot: PLUGIN_ROOT, version: VERSION });
  process.on('exit', releaseLock);
  console.log(`[agy-open-with] Native menu bridge daemon v${VERSION} started (pid ${process.pid})`);
  let timer = null;
  let stopped = false;
  let lastSeenAt = Date.now();

  const cleanupAndExit = (reason, removeFromPages = false) => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    if (reason) console.log(`[agy-open-with] ${reason}; exiting.`);
    if (removeFromPages && attachedTargets.size > 0) {
      const expr = `window.__agOpenWithEnhancer?.cleanup?.(); document.getElementById(${JSON.stringify(STYLE_ID)})?.remove();`;
      for (const { sendCdp } of attachedTargets.values()) {
        try {
          sendCdp('Runtime.evaluate', { expression: expr });
        } catch {}
      }
      setTimeout(() => {
        for (const { ws } of attachedTargets.values()) {
          try {
            ws.close();
          } catch {}
        }
        process.exit(0);
      }, 150);
      return;
    }
    for (const { ws } of attachedTargets.values()) {
      try {
        ws.close();
      } catch {}
    }
    process.exit(0);
  };

  const loop = async () => {
    if (stopped) return;
    const status = isPluginActive(PLUGIN_ROOT);
    if (!status.active) {
      cleanupAndExit(`Plugin ${status.reason}, removing page hooks`, true);
      return;
    }
    await scanTargets();
    if (stopped) return;
    if (attachedTargets.size > 0) lastSeenAt = Date.now();
    else if (Date.now() - lastSeenAt > IDLE_EXIT_MS) {
      cleanupAndExit(`No Antigravity window for ${Math.round(IDLE_EXIT_MS / 1000)}s`);
      return;
    }
    const delay = attachedTargets.size > 0 ? POLL_ATTACHED_MS : POLL_IDLE_MS;
    timer = setTimeout(loop, delay);
  };
  loop();
  const shutdown = () => cleanupAndExit('');
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
