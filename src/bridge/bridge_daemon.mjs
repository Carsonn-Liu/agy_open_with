#!/usr/bin/env node
/**
 * Zero-dependency, zero-open-port CDP bridge daemon for agy-open-with.
 * Connects over Antigravity's local DevToolsActivePort via Runtime.addBinding('__agOpenWithRpc')
 * to enhance:
 *   1. Chat & file-link right-click menu with OS-registered external apps
 *   2. Side-pane file viewer three-dot (⋮) menu with "Open With" external apps
 *
 * Normally launched as an Antigravity headless sidecar (`sidecars/bridge/sidecar.json`),
 * so its lifecycle follows Antigravity directly. Can also be run standalone via Node >= 18.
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
import {
  isChuanbanInstalled,
  isPluginActive,
  isProcessAlive,
  liveDaemonLock,
  markCdpNoticeShown,
  nextUnreachableDelay,
  notifyUser,
  releaseLock,
  removeLegacyLaunchAgent,
  shouldShowCdpNotice,
  sleepMs,
  writeLock,
} from './runtime.mjs';
import { createWebSocket } from './ws_client.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PLUGIN_ROOT = resolve(HERE, '..', '..');
const ENHANCER_JS = readFileSync(join(HERE, 'menu_enhancer.js'), 'utf8');
const ENHANCER_CSS = readFileSync(join(HERE, 'menu_enhancer.css'), 'utf8');
const STYLE_ID = 'ag-open-with-enhancer-style';
const POLL_IDLE_MS = 3500;
const POLL_ATTACHED_MS = 15000;
// Standalone mode only: exit quickly if Antigravity has no DevTools port at startup.
const STARTUP_GRACE_MS = Math.max(3_000, Number(process.env.AGY_OW_STARTUP_GRACE_MS) || 15_000);
// Sidecar mode: how long the DevTools endpoint must stay unreachable before we tell the user once.
const CDP_NOTICE_GRACE_MS = Math.max(5_000, Number(process.env.AGY_OW_CDP_NOTICE_GRACE_MS) || 20_000);
const VERSION = JSON.parse(readFileSync(join(DEFAULT_PLUGIN_ROOT, 'package.json'), 'utf8')).version;
const WS_OPEN = 1;

export function parseDevToolsPortFile(raw) {
  const lines = String(raw || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines[0] || !/^\d+$/.test(lines[0])) return null;
  const port = lines[0];
  const browserPath = lines[1]?.startsWith('/') ? lines[1] : null;
  return { port, browserWsUrl: browserPath ? `ws://127.0.0.1:${port}${browserPath}` : null };
}

export function findDevToolsEndpoints() {
  const candidates = [
    process.env.AG_CDP_PORT ? { directPort: process.env.AG_CDP_PORT } : null,
    join(homedir(), 'Library/Application Support/Antigravity/DevToolsActivePort'),
    join(homedir(), 'Library/Application Support/Antigravity Insiders/DevToolsActivePort'),
    join(process.env.APPDATA || '', 'Antigravity/DevToolsActivePort'),
    join(process.env.APPDATA || '', 'Antigravity Insiders/DevToolsActivePort'),
    join(homedir(), '.config/Antigravity/DevToolsActivePort'),
  ].filter(Boolean);

  const byPort = new Map();
  for (const c of candidates) {
    if (typeof c === 'object' && c.directPort) {
      const port = String(c.directPort).trim();
      if (/^\d+$/.test(port) && !byPort.has(port)) byPort.set(port, { port, browserWsUrl: null });
      continue;
    }
    if (existsSync(c)) {
      try {
        const parsed = parseDevToolsPortFile(readFileSync(c, 'utf8'));
        if (parsed && !byPort.has(parsed.port)) byPort.set(parsed.port, parsed);
      } catch {}
    }
  }
  return Array.from(byPort.values());
}

export function findDevToolsPorts() {
  return findDevToolsEndpoints().map((e) => e.port);
}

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

async function evalOnce(wsUrl, expression) {
  return new Promise((resolvePromise) => {
    const ws = createWebSocket(wsUrl);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      resolvePromise({ error: 'timeout' });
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
      resolvePromise(msg.result?.result?.value ?? { raw: msg });
    });
    ws.addEventListener('error', (ev) => {
      clearTimeout(timer);
      resolvePromise({ error: ev?.message || 'ws_error' });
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

export function startBridge({ managedBySidecar = false, pluginRoot = DEFAULT_PLUGIN_ROOT } = {}) {
  const resolvedPluginRoot = resolve(process.env.AGY_OW_PLUGIN_ROOT || pluginRoot);
  const originalPpid = process.ppid;

  removeLegacyLaunchAgent();

  const other = liveDaemonLock();
  if (other) {
    if (managedBySidecar) {
      // Sidecar takes precedence over any leftover detached v0.1–v0.3 daemon.
      try {
        process.kill(other.pid, 'SIGTERM');
      } catch {}
      for (let i = 0; i < 20 && isProcessAlive(other.pid); i++) sleepMs(100);
    } else {
      console.log(`[agy-open-with] Another bridge daemon is already running (pid ${other.pid}); exiting.`);
      process.exit(0);
    }
  }

  writeLock({
    script: fileURLToPath(import.meta.url),
    pluginRoot: resolvedPluginRoot,
    version: VERSION,
    managedBy: managedBySidecar ? 'sidecar' : 'standalone',
  });
  process.on('exit', releaseLock);

  const attachedTargets = new Map(); // page wsUrl -> { ws, sendCdp }
  const browserSockets = new Map(); // browser wsUrl -> WebSocket
  let everConnectedBrowser = false;
  let timer = null;
  let stopped = false;
  const startedAt = Date.now();

  const cleanupAndExit = (reason, removeFromPages = false) => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    if (reason) console.log(`[agy-open-with] ${reason}; exiting.`);

    const closeAll = () => {
      for (const { ws } of attachedTargets.values()) {
        try { ws.close(); } catch {}
      }
      for (const ws of browserSockets.values()) {
        try { ws.close(); } catch {}
      }
      process.exit(0);
    };

    if (removeFromPages && attachedTargets.size > 0) {
      const expr = `window.__agOpenWithEnhancer?.cleanup?.(); document.getElementById(${JSON.stringify(STYLE_ID)})?.remove();`;
      for (const { sendCdp } of attachedTargets.values()) {
        try { sendCdp('Runtime.evaluate', { expression: expr }); } catch {}
      }
      setTimeout(closeAll, 80);
      return;
    }
    closeAll();
  };

  const attachBrowserSocket = (browserWsUrl) => {
    if (!browserWsUrl || browserSockets.has(browserWsUrl)) return;
    const ws = createWebSocket(browserWsUrl);
    browserSockets.set(browserWsUrl, ws);

    ws.addEventListener('open', () => {
      everConnectedBrowser = true;
    });
    const onDisconnect = () => {
      browserSockets.delete(browserWsUrl);
      if (stopped) return;
      // In standalone mode, exit immediately when the Antigravity browser process quits.
      if (!managedBySidecar && everConnectedBrowser && browserSockets.size === 0) {
        cleanupAndExit('Antigravity exited');
      }
    };
    ws.addEventListener('close', onDisconnect);
    ws.addEventListener('error', onDisconnect);
  };

  const attachTarget = (target) => {
    const wsUrl = target.webSocketDebuggerUrl;
    if (!wsUrl || attachedTargets.has(wsUrl)) return;

    const ws = createWebSocket(wsUrl);

    let msgId = 0;
    let frameTreeReqId = 0;
    let mainFrameId = null;
    let mainContextId = null;
    const defaultContextByFrame = new Map();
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
      if (ev?.type === 'error' && !stopped) {
        console.error(`[agy-open-with] WebSocket error for ${target.url}:`, ev.message || 'error');
      }
      attachedTargets.delete(wsUrl);
    };
    ws.addEventListener('close', cleanup);
    ws.addEventListener('error', cleanup);
  };

  const scanTargets = async () => {
    let reachable = false;
    const endpoints = findDevToolsEndpoints();
    for (const ep of endpoints) {
      try {
        let browserWsUrl = ep.browserWsUrl;
        if (!browserWsUrl) {
          const vRes = await fetch(`http://127.0.0.1:${ep.port}/json/version`, { signal: AbortSignal.timeout(1500) });
          if (vRes.ok) browserWsUrl = (await vRes.json())?.webSocketDebuggerUrl || null;
        }
        const res = await fetch(`http://127.0.0.1:${ep.port}/json/list`, {
          signal: AbortSignal.timeout(1500),
        });
        if (!res.ok) continue;
        reachable = true;
        if (browserWsUrl) attachBrowserSocket(browserWsUrl);
        const targets = await res.json();
        for (const t of targets) {
          if (isAntigravityPageTarget(t)) {
            attachTarget(t);
          }
        }
      } catch {}
    }
    return reachable;
  };

  console.log(
    `[agy-open-with] Native menu bridge v${VERSION} started (${managedBySidecar ? 'sidecar' : 'standalone'}, pid ${process.pid})`
  );

  let unreachableDelay = 0;
  let unreachableSince = null;
  let noticeChecked = false;

  const maybeNotifyCdpOff = () => {
    if (!managedBySidecar || noticeChecked) return;
    if (unreachableSince === null || Date.now() - unreachableSince < CDP_NOTICE_GRACE_MS) return;
    noticeChecked = true;
    // Chuanban relaunches Antigravity with the flag by itself; don't nag its users.
    if (isChuanbanInstalled() || !shouldShowCdpNotice()) return;
    const zh = /^zh/i.test(Intl.DateTimeFormat().resolvedOptions().locale || process.env.LANG || '');
    const cmd = `node "${join(resolvedPluginRoot, 'scripts', 'enable_cdp.mjs')}"`;
    const title = zh ? 'Open With 未生效' : 'Open With is inactive';
    const body = zh
      ? `Antigravity 未开启远程调试。运行 ${cmd} 一次即可启用。`
      : `Antigravity is running without remote debugging. Run ${cmd} once to enable it.`;
    if (notifyUser(title, body)) markCdpNoticeShown();
    console.log(`[agy-open-with] ${body}`);
  };

  const loop = async () => {
    if (stopped) return;
    // Orphan guard: if Antigravity's language_server died abruptly (SIGKILL/crash), exit immediately.
    if (managedBySidecar && originalPpid > 1) {
      if (!isProcessAlive(originalPpid) || (process.platform !== 'win32' && process.ppid !== originalPpid)) {
        cleanupAndExit('Parent language_server exited');
        return;
      }
    }
    if (!managedBySidecar) {
      const status = isPluginActive(resolvedPluginRoot);
      if (!status.active) {
        cleanupAndExit(`Plugin ${status.reason}, removing page hooks`, true);
        return;
      }
    }

    const reachable = await scanTargets();
    if (stopped) return;

    if (!managedBySidecar) {
      if (!everConnectedBrowser && attachedTargets.size === 0 && Date.now() - startedAt > STARTUP_GRACE_MS) {
        cleanupAndExit('No Antigravity DevTools target found');
        return;
      }
      if (everConnectedBrowser && browserSockets.size === 0 && attachedTargets.size === 0) {
        cleanupAndExit('Antigravity exited');
        return;
      }
    }

    let delay;
    if (reachable) {
      unreachableDelay = 0;
      unreachableSince = null;
      delay = attachedTargets.size > 0 ? POLL_ATTACHED_MS : POLL_IDLE_MS;
    } else {
      // Remote debugging is off (or Antigravity is still starting): back off instead of spinning.
      if (unreachableSince === null) unreachableSince = Date.now();
      maybeNotifyCdpOff();
      unreachableDelay = nextUnreachableDelay(unreachableDelay);
      delay = unreachableDelay;
    }
    timer = setTimeout(loop, delay);
  };
  loop();

  // Orphan guard that does not depend on the (possibly backed-off) scan interval.
  if (managedBySidecar && originalPpid > 1) {
    setInterval(() => {
      if (stopped) return;
      if (!isProcessAlive(originalPpid) || (process.platform !== 'win32' && process.ppid !== originalPpid)) {
        cleanupAndExit('Parent language_server exited');
      }
    }, 5_000);
  }

  // In sidecar mode, SIGTERM means Antigravity is quitting or the plugin was disabled/uninstalled:
  // clean up injected page hooks before exiting so disabling takes effect immediately.
  const shutdown = () => cleanupAndExit('Stopping bridge', managedBySidecar);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--diagnose')) {
    await diagnose();
    process.exit(0);
  }
  startBridge({ managedBySidecar: false });
}
