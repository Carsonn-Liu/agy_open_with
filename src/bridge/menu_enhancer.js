(() => {
  const VERSION = 10;
  if (window.__agOpenWithEnhancer?.version === VERSION) return;
  if (window.__agOpenWithEnhancer?.cleanup) {
    try {
      window.__agOpenWithEnhancer.cleanup();
    } catch {}
  }

  const pendingRpc = new Map();
  let rpcSeq = 0;

  window.__agOpenWithResolve = (id, payload) => {
    const entry = pendingRpc.get(id);
    if (!entry) return;
    pendingRpc.delete(id);
    clearTimeout(entry.timer);
    if (payload && payload.error) {
      entry.reject(new Error(payload.error));
    } else {
      entry.resolve(payload);
    }
  };

  function callBridge(action, params = {}) {
    if (typeof window.__agOpenWithRpc !== 'function') {
      return Promise.reject(new Error('agy-open-with bridge not connected'));
    }
    const id = `ow_${++rpcSeq}_${Date.now()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        reject(new Error('Open With bridge timed out'));
      }, 8000);
      pendingRpc.set(id, { resolve, reject, timer });
      try {
        window.__agOpenWithRpc(JSON.stringify({ id, action, ...params }));
      } catch (err) {
        clearTimeout(timer);
        pendingRpc.delete(id);
        reject(err);
      }
    });
  }

  function looksLikeFilePath(raw) {
    if (typeof raw !== 'string') return false;
    const s = raw.trim();
    if (!s) return false;
    return (
      s.startsWith('file://') ||
      s.startsWith('/') ||
      s.startsWith('~/') ||
      /^[A-Za-z]:[\\/]/.test(s)
    );
  }

  function basenameOf(raw) {
    if (typeof raw !== 'string') return '';
    let s = raw.trim();
    if (s.startsWith('file://')) {
      try {
        s = decodeURIComponent(s.replace(/^file:\/\//, ''));
      } catch {}
    }
    s = s.replace(/[\\/]+$/, '');
    const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return idx >= 0 ? s.slice(idx + 1) : s;
  }

  function extractPathFromElement(startEl) {
    let el = startEl instanceof Element ? startEl : null;
    let depth = 0;
    while (el && depth < 10) {
      const dataUri = el.getAttribute('data-uri');
      if (looksLikeFilePath(dataUri)) return dataUri.trim();

      const href = el.getAttribute('href');
      // Only file:// hrefs: plain "/c/..." hrefs are in-app routes, not filesystem paths.
      if (typeof href === 'string' && href.trim().startsWith('file://')) return href.trim();

      const dataPath = el.getAttribute('data-path') || el.getAttribute('data-file-path');
      if (looksLikeFilePath(dataPath)) return dataPath.trim();

      const title = el.getAttribute('title');
      if (looksLikeFilePath(title)) return title.trim();

      el = el.parentElement;
      depth++;
    }
    return '';
  }

  function getActiveTabFileUri() {
    try {
      const tab = new URL(window.location.href).searchParams.get('tab') || '';
      if (tab.startsWith('file__')) {
        const uri = tab.slice('file__'.length);
        if (looksLikeFilePath(uri)) return uri;
      }
    } catch {}
    return '';
  }

  function isSubmenuEl(el) {
    if (!(el instanceof Element)) return false;
    return el.id === 'ag-custom-context-submenu' || el.id === 'ag-ctx-submenu';
  }

  function isMainMenuEl(el) {
    if (!(el instanceof Element)) return false;
    if (el.id === 'ag-custom-context-menu' || el.id === 'ag-ctx-menu') return true;
    return el.classList?.contains('ag-ctx-card') && !isSubmenuEl(el);
  }

  function findActiveMainMenu() {
    return (
      document.getElementById('ag-custom-context-menu') ||
      document.getElementById('ag-ctx-menu') ||
      Array.from(document.querySelectorAll('.ag-ctx-card')).find((el) => !isSubmenuEl(el)) ||
      null
    );
  }

  function isZhUi(scopeEl) {
    const scope = scopeEl || findActiveMainMenu();
    if (scope) {
      const labels = Array.from(scope.querySelectorAll('.ag-ctx-label, [role="menuitem"], button'))
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean);
      if (labels.length > 0) {
        return labels.some((txt) => /[\u4e00-\u9fff]/.test(txt));
      }
    }
    const htmlLang = (document.documentElement.lang || '').toLowerCase();
    return htmlLang.startsWith('zh');
  }

  function str(scopeEl) {
    const zh = isZhUi(scopeEl);
    return {
      sectionTitle: zh ? '系统打开方式' : 'System Apps',
      openWithSection: zh ? '打开方式' : 'Open With',
      openDefault: zh ? '使用默认应用打开' : 'Default App',
      chooseOther: zh ? '选择其他应用…' : 'Choose Other App…',
      loading: zh ? '正在读取可用应用…' : 'Loading apps…',
      defaultBadge: zh ? '默认' : 'Default',
      openWith: zh ? '更多打开方式' : 'Open With',
      moreApps: (n) => (zh ? `显示其余 ${n} 个应用…` : `Show ${n} more…`),
      reveal: navigator.platform.toLowerCase().includes('mac')
        ? (zh ? '在访达中显示' : 'Reveal in Finder')
        : (zh ? '在文件管理器中显示' : 'Show in Explorer'),
      copyPath: zh ? '复制路径' : 'Copy Path',
      open: zh ? '打开' : 'Open',
      refusedExec: zh
        ? '出于安全策略，已拒绝启动可执行文件或脚本'
        : 'Refused to launch an executable or script file',
    };
  }

  let toastTimer = null;
  function showToast(message) {
    if (!message) return;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    let el = document.getElementById('ag-ow-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ag-ow-toast';
      el.className = 'ag-ow-toast';
      el.setAttribute('role', 'status');
      el.addEventListener('click', () => el.remove());
      document.body.appendChild(el);
    }
    el.textContent = String(message);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      document.getElementById('ag-ow-toast')?.remove();
    }, 3500);
  }

  function runBridgeAction(action, params, scopeEl) {
    callBridge(action, params).catch((err) => {
      const msg = err?.message || String(err);
      if (/Enhancer unloaded/i.test(msg)) return;
      const t = str(scopeEl);
      showToast(/Refusing to launch/i.test(msg) ? t.refusedExec : msg);
    });
  }

  // Chuanban's theme patch replaces Antigravity's right-click menu with its own DOM menu.
  // When it is active we extend that menu; otherwise we provide our own (see onTakeoverContextMenu).
  function isChuanbanMenuActive() {
    return window.__ag_core_context_menu_active === true;
  }

  function findFilePill(target) {
    const el = target instanceof Element ? target.closest('.inline-pill[data-uri^="file:"]') : null;
    if (!el) return null;
    const uri = el.getAttribute('data-uri') || '';
    return looksLikeFilePath(uri) ? { el, uri: uri.trim() } : null;
  }

  // Short-lived per-file promise cache (30s) so hovering/clicking menus feels instant
  const appsCache = new Map(); // filePath -> { ts, promise }
  const CACHE_TTL_MS = 30_000;

  function fetchAppsFor(filePath) {
    if (!filePath) return Promise.resolve({ apps: [], supportsSystemPicker: false });
    const cached = appsCache.get(filePath);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.promise;
    }
    const promise = callBridge('listApps', { path: filePath, includeIcons: true }).catch((err) => ({
      apps: [],
      supportsSystemPicker: false,
      error: err?.message || String(err),
    }));
    appsCache.set(filePath, { ts: Date.now(), promise });
    if (appsCache.size > 32) {
      const oldestKey = appsCache.keys().next().value;
      if (oldestKey) appsCache.delete(oldestKey);
    }
    return promise;
  }

  // Capture right-clicked file path BEFORE Chuanban's contextmenu handler runs
  let lastCapturedPath = '';
  let lastCapturedAt = 0;

  function onCaptureContextMenu(e) {
    const p = extractPathFromElement(e.target);
    if (p) {
      lastCapturedPath = p;
      lastCapturedAt = Date.now();
    }
  }

  // Capture side-pane file path when user clicks the ⋮ header button
  let lastMoreTriggerPath = '';
  let lastMoreTriggerAt = 0;
  const debugState = {
    lastMoreTriggerPath: '',
    lastMoreScan: 'none',
  };

  function findHeaderFileUriNear(el) {
    let cur = el instanceof Element ? el : null;
    for (let i = 0; i < 6 && cur && cur !== document.body && cur.id !== 'root'; i++) {
      const uriNodes = cur.querySelectorAll?.('[data-uri^="file:"]:not(.inline-pill)');
      if (uriNodes && uriNodes.length > 0) {
        // Breadcrumbs put ancestor folders first ("file:///Users", ...); the leaf file is the LAST node.
        const lastUri = uriNodes[uriNodes.length - 1].getAttribute('data-uri') || '';
        if (looksLikeFilePath(lastUri)) return lastUri.trim();
      }
      cur = cur.parentElement;
    }
    return '';
  }

  function resolveSidePaneFilePath() {
    const fromTab = getActiveTabFileUri();
    const fromTrigger =
      lastMoreTriggerPath && Date.now() - lastMoreTriggerAt < 8000 ? lastMoreTriggerPath : '';

    if (fromTrigger && fromTab) {
      return fromTrigger.length >= fromTab.length ? fromTrigger : fromTab;
    }
    if (fromTrigger) return fromTrigger;
    if (fromTab) return fromTab;

    // Fallback: visible non-pill [data-uri^="file:"] in the top header area (pick the LAST / leaf breadcrumb)
    const candidates = Array.from(document.querySelectorAll('[data-uri^="file:"]')).filter((el) => {
      if (el.classList?.contains('inline-pill') || el.closest('.inline-pill')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < 200;
    });
    if (candidates.length > 0) {
      const uri = candidates[candidates.length - 1].getAttribute('data-uri') || '';
      if (looksLikeFilePath(uri)) return uri.trim();
    }
    return '';
  }

  // Active context-menu path while Chuanban menu is open
  let activeMenuFilePath = '';

  function extractFilePathFromMenu(mainMenu) {
    if (mainMenu) {
      const hdr = mainMenu.querySelector('.ag-ctx-header');
      const hdrTitle = hdr?.getAttribute('title') || '';
      if (looksLikeFilePath(hdrTitle)) return hdrTitle.trim();

      const fromAttrs =
        mainMenu.getAttribute('data-uri') ||
        mainMenu.getAttribute('data-path') ||
        mainMenu.getAttribute('data-file-path') ||
        '';
      if (looksLikeFilePath(fromAttrs)) return fromAttrs.trim();

      if (lastCapturedPath && Date.now() - lastCapturedAt < 5000) {
        const hdrText = (hdr?.textContent || '').trim();
        if (!hdrText || basenameOf(lastCapturedPath) === hdrText || hdrText.endsWith(basenameOf(lastCapturedPath))) {
          return lastCapturedPath;
        }
      }
    }
    if (activeMenuFilePath) return activeMenuFilePath;
    if (lastCapturedPath && Date.now() - lastCapturedAt < 5000) return lastCapturedPath;
    return '';
  }

  function dismissMenus(targetEl = document) {
    try {
      const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true });
      (targetEl || document).dispatchEvent(ev);
      if (targetEl !== document) document.dispatchEvent(ev);
    } catch {}
    for (const id of [
      'ag-custom-context-submenu',
      'ag-custom-context-menu',
      'ag-ctx-submenu',
      'ag-ctx-menu',
      'ag-ow-standalone-menu',
    ]) {
      const el = document.getElementById(id);
      if (el) el.remove();
    }
  }

  function normalizeAppKey(name) {
    const lower = String(name || '').trim().toLowerCase();
    if (lower === 'visual studio code' || lower === 'vs code' || lower === 'vscode') return 'vscode';
    if (lower === 'visual studio code - insiders' || lower === 'vs code insiders') return 'vscode-insiders';
    return lower;
  }

  function createChuanbanItem({ label, iconUrl, fallbackIcon = '↗', badge = '', disabled = false, onSelect }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-ctx-item';
    btn.setAttribute('role', 'menuitem');
    btn.dataset.agOwItem = '1';
    if (disabled) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    }

    const lead = document.createElement('span');
    lead.className = 'ag-ctx-lead';

    if (iconUrl) {
      const img = document.createElement('img');
      img.className = 'ag-ow-icon ag-ctx-icon';
      img.src = iconUrl;
      img.alt = '';
      lead.appendChild(img);
    } else {
      const ic = document.createElement('span');
      ic.className = 'ag-ctx-icon ag-ow-fallback-icon';
      ic.textContent = fallbackIcon;
      lead.appendChild(ic);
    }

    const labelEl = document.createElement('span');
    labelEl.className = 'ag-ctx-label';
    labelEl.textContent = label;
    lead.appendChild(labelEl);

    btn.appendChild(lead);

    if (badge) {
      const b = document.createElement('span');
      b.className = 'ag-ow-badge';
      b.textContent = badge;
      btn.appendChild(b);
    }

    if (onSelect && !disabled) {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dismissMenus();
        onSelect();
      });
    }
    return btn;
  }

  function clampCardToViewport(card) {
    if (!card || !card.isConnected) return;
    const r = card.getBoundingClientRect();
    let left = r.left;
    let top = r.top;
    let changed = false;
    if (r.right > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - r.width - 8);
      changed = true;
    }
    if (r.bottom > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - r.height - 8);
      changed = true;
    }
    if (changed) {
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
    }
  }

  function isOpenInSubmenu(mainMenu) {
    if (!mainMenu) return true;
    const openTrigger = mainMenu.querySelector('.ag-ctx-item[data-sub-open="1"]');
    if (!openTrigger) return true;
    const txt = (openTrigger.textContent || '').trim();
    return /open\s*(in|with)|打开方式|外部打开|用.+打开/i.test(txt);
  }

  // ---------------------------------------------------------------------------
  // Surface 1: Chuanban / Chat File Link Right-Click ("Open In >" Submenu)
  // ---------------------------------------------------------------------------

  async function enhanceChuanbanSubmenu(subMenu) {
    if (!subMenu || !subMenu.isConnected) return;
    if (subMenu.querySelector('[data-ag-ow-container="1"]')) return;

    const mainMenu = findActiveMainMenu();
    if (!isOpenInSubmenu(mainMenu)) return;

    const filePath = extractFilePathFromMenu(mainMenu);
    if (!filePath || !/[\\/]/.test(filePath)) return;

    const t = str(mainMenu);

    const existingKeys = new Set(
      Array.from(subMenu.querySelectorAll('.ag-ctx-label')).map((el) => normalizeAppKey(el.textContent || ''))
    );

    subMenu.style.maxHeight = 'calc(100vh - 16px)';
    subMenu.style.overflowY = 'auto';

    const container = document.createElement('div');
    container.dataset.agOwContainer = '1';

    const sep = document.createElement('div');
    sep.className = 'ag-ctx-sep ag-ow-sep';
    const section = document.createElement('div');
    section.className = 'ag-ow-section';
    section.textContent = t.sectionTitle;

    const loadingBtn = createChuanbanItem({
      label: t.loading,
      fallbackIcon: '…',
      disabled: true,
    });
    container.append(sep, section, loadingBtn);
    subMenu.appendChild(container);
    requestAnimationFrame(() => clampCardToViewport(subMenu));

    const data = await fetchAppsFor(filePath);
    if (!subMenu.isConnected || !container.isConnected) return;

    if (data.isDirectory) {
      container.remove();
      return;
    }

    container.innerHTML = '';
    container.append(sep, section);

    const apps = Array.isArray(data.apps) ? data.apps : [];
    let addedCount = 0;

    for (const appInfo of apps) {
      const key = normalizeAppKey(appInfo.name);
      if (existingKeys.has(key)) continue;
      addedCount++;
      container.appendChild(
        createChuanbanItem({
          label: appInfo.name,
          iconUrl: appInfo.iconDataUrl || '',
          fallbackIcon: '▪',
          badge: appInfo.isDefault ? t.defaultBadge : '',
          onSelect: () => {
            runBridgeAction('open', { path: filePath, mode: 'app', appTarget: appInfo.id }, mainMenu);
          },
        })
      );
    }

    if (addedCount === 0 && !data.error) {
      container.appendChild(
        createChuanbanItem({
          label: t.openDefault,
          fallbackIcon: '↗',
          onSelect: () => {
            runBridgeAction('open', { path: filePath, mode: 'default' }, mainMenu);
          },
        })
      );
    }

    if (data.supportsSystemPicker) {
      container.appendChild(
        createChuanbanItem({
          label: t.chooseOther,
          fallbackIcon: '＋',
          onSelect: () => {
            runBridgeAction('open', { path: filePath, mode: 'picker' }, mainMenu);
          },
        })
      );
    }

    if (container.querySelectorAll('.ag-ctx-item').length === 0) {
      container.remove();
      return;
    }

    requestAnimationFrame(() => clampCardToViewport(subMenu));
  }

  function enhanceChuanbanMainMenu(mainMenu, attempt = 0) {
    if (!mainMenu || !mainMenu.isConnected) return;
    if (mainMenu.dataset.agOwPrepared === '1') return;

    const items = mainMenu.querySelectorAll('.ag-ctx-item');
    if (items.length === 0 && attempt < 4) {
      requestAnimationFrame(() => enhanceChuanbanMainMenu(mainMenu, attempt + 1));
      return;
    }

    const filePath = extractFilePathFromMenu(mainMenu);
    if (!filePath || !/[\\/]/.test(filePath)) return;

    mainMenu.dataset.agOwPrepared = '1';
    activeMenuFilePath = filePath;
    fetchAppsFor(filePath);

    // If Chuanban rendered no "Open In >" submenu (e.g. 0 or 1 code editor installed),
    // add a dedicated "Open With" row that opens a submenu with OS apps.
    const hasSubmenuTrigger = Array.from(mainMenu.querySelectorAll('.ag-ctx-item')).some(
      (btn) => btn.querySelector('.ag-ctx-chevron') !== null
    );
    if (!hasSubmenuTrigger) {
      const t = str(mainMenu);
      const row = createChuanbanItem({
        label: t.openWith,
        fallbackIcon: '↗',
        onSelect: () => {
          const rect = row.getBoundingClientRect();
          openStandaloneMenu(filePath, rect.right + 4, rect.top);
        },
      });
      const revealBtn = Array.from(mainMenu.querySelectorAll('.ag-ctx-item')).find((btn) =>
        /Finder|Explorer|File Manager|访达|资源管理器/i.test(btn.textContent || '')
      );
      if (revealBtn && revealBtn.parentNode) {
        revealBtn.parentNode.insertBefore(row, revealBtn);
      } else {
        mainMenu.appendChild(row);
      }
      requestAnimationFrame(() => clampCardToViewport(mainMenu));
    }
  }

  // ---------------------------------------------------------------------------
  // Surface 2: Side-Pane File Viewer Three-Dot (⋮) Dropdown Menu
  // ---------------------------------------------------------------------------

  const REVEAL_ITEM_RE =
    /^(Reveal in Finder|Reveal in File Explorer|Show in Explorer|Show in File Manager|在访达中显示|在文件资源管理器中显示|在访达中打开)$/i;
  const FILE_MORE_SIBLING_RE =
    /^(Copy Path|Download|Search|复制路径|下载|搜索)$/i;

  function findSidePaneMoreMenu(rootEl) {
    if (!(rootEl instanceof Element)) return null;
    if (rootEl.closest('.ag-ctx-card, #ag-custom-context-menu, #ag-custom-context-submenu, #ag-ow-standalone-menu')) {
      return null;
    }

    const candidates = rootEl.querySelectorAll('[role="menuitem"], button, div[tabindex]');
    let revealItem = null;
    for (const el of candidates) {
      if (el.closest('.ag-ctx-card, #ag-custom-context-menu, #ag-custom-context-submenu, #ag-ow-standalone-menu')) {
        continue;
      }
      if (el.dataset.agOwMoreItem === '1') continue;
      const txt = (el.textContent || '').trim();
      if (REVEAL_ITEM_RE.test(txt)) {
        revealItem = el;
        break;
      }
    }
    if (!revealItem) return null;

    const menuBox = revealItem.closest('[role="menu"]') || revealItem.parentElement;
    if (!menuBox || menuBox === document.body || menuBox === document.documentElement) return null;
    if (menuBox.querySelector('[data-ag-ow-more-container="1"]')) return null;

    const siblingTexts = Array.from(menuBox.querySelectorAll('[role="menuitem"], button, div[tabindex]'))
      .map((el) => (el.textContent || '').trim());
    if (!siblingTexts.some((txt) => FILE_MORE_SIBLING_RE.test(txt))) {
      return null;
    }

    return { menuBox, revealItem };
  }

  function createNativeMoreItem(revealTemplate, { label, iconUrl, fallbackIcon = '↗', badge = '', disabled = false, keepOpen = false, onSelect }) {
    const tag = revealTemplate?.tagName === 'BUTTON' ? 'button' : 'div';
    const el = document.createElement(tag);
    if (tag === 'button') el.type = 'button';
    el.setAttribute('role', 'menuitem');
    el.tabIndex = disabled ? -1 : 0;
    el.dataset.agOwMoreItem = '1';

    // Inherit Antigravity's native menu item classes for pixel-matched padding/font/radius
    const baseCls = String(revealTemplate?.className || '')
      .replace(/\bdata-\[highlighted\]:[^\s]+/g, (m) => m);
    el.className = `${baseCls} ag-ow-more-item`.trim();

    if (disabled) {
      el.setAttribute('aria-disabled', 'true');
      if (tag === 'button') el.disabled = true;
    }

    if (iconUrl) {
      const img = document.createElement('img');
      img.className = 'ag-ow-more-icon';
      img.src = iconUrl;
      img.alt = '';
      el.appendChild(img);
    } else {
      const ic = document.createElement('span');
      ic.className = 'ag-ow-more-fallback-icon';
      ic.textContent = fallbackIcon;
      el.appendChild(ic);
    }

    const lbl = document.createElement('span');
    lbl.className = 'ag-ow-more-label';
    lbl.textContent = label;
    el.appendChild(lbl);

    if (badge) {
      const b = document.createElement('span');
      b.className = 'ag-ow-badge';
      b.textContent = badge;
      el.appendChild(b);
    }

    if (!disabled) {
      el.addEventListener('pointerenter', () => {
        el.dataset.highlighted = '';
      });
      el.addEventListener('pointerleave', () => {
        delete el.dataset.highlighted;
      });
      const activate = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!keepOpen) {
          dismissMenus(el.closest('[role="menu"]') || document);
        }
        if (onSelect) onSelect();
      };
      el.addEventListener('click', activate);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') activate(e);
      });
    }

    return el;
  }

  async function enhanceSidePaneMoreMenu(menuBox, revealItem) {
    if (!menuBox || !menuBox.isConnected) return;
    if (menuBox.querySelector('[data-ag-ow-more-container="1"]')) return;

    const filePath = resolveSidePaneFilePath();
    if (!filePath || !/[\\/]/.test(filePath)) return;

    const t = str(menuBox);
    menuBox.style.maxHeight = 'calc(100vh - 24px)';
    menuBox.style.overflowY = 'auto';

    const container = document.createElement('div');
    container.className = 'ag-ow-more-container';
    container.dataset.agOwMoreContainer = '1';

    const sep = document.createElement('div');
    sep.className = 'ag-ow-more-sep';
    const section = document.createElement('div');
    section.className = 'ag-ow-more-section';
    section.textContent = t.openWithSection;

    const loadingItem = createNativeMoreItem(revealItem, {
      label: t.loading,
      fallbackIcon: '…',
      disabled: true,
    });
    container.append(sep, section, loadingItem);

    // Insert directly after Reveal in Finder's parent slot (or at the bottom of menuBox)
    const targetParent = revealItem.parentElement || menuBox;
    targetParent.appendChild(container);

    const data = await fetchAppsFor(filePath);
    if (!menuBox.isConnected || !container.isConnected) return;

    if (data.isDirectory) {
      container.remove();
      return;
    }

    const apps = Array.isArray(data.apps) ? data.apps : [];
    const MAX_INITIAL = 6;

    const renderApps = (showAll) => {
      container.innerHTML = '';
      container.append(sep, section);

      const visibleApps = showAll ? apps : apps.slice(0, MAX_INITIAL);
      if (visibleApps.length === 0 && !data.error) {
        container.appendChild(
          createNativeMoreItem(revealItem, {
            label: t.openDefault,
            fallbackIcon: '↗',
            onSelect: () => {
              runBridgeAction('open', { path: filePath, mode: 'default' }, menuBox);
            },
          })
        );
      } else {
        for (const appInfo of visibleApps) {
          container.appendChild(
            createNativeMoreItem(revealItem, {
              label: appInfo.name,
              iconUrl: appInfo.iconDataUrl || '',
              fallbackIcon: '▪',
              badge: appInfo.isDefault ? t.defaultBadge : '',
              onSelect: () => {
                runBridgeAction('open', { path: filePath, mode: 'app', appTarget: appInfo.id }, menuBox);
              },
            })
          );
        }
      }

      if (!showAll && apps.length > MAX_INITIAL) {
        container.appendChild(
          createNativeMoreItem(revealItem, {
            label: t.moreApps(apps.length - MAX_INITIAL),
            fallbackIcon: '⋯',
            keepOpen: true,
            onSelect: () => renderApps(true),
          })
        );
      }

      if (data.supportsSystemPicker) {
        container.appendChild(
          createNativeMoreItem(revealItem, {
            label: t.chooseOther,
            fallbackIcon: '＋',
            onSelect: () => {
              runBridgeAction('open', { path: filePath, mode: 'picker' }, menuBox);
            },
          })
        );
      }

      if (container.querySelectorAll('[data-ag-ow-more-item="1"]').length === 0) {
        container.remove();
      }
    };

    renderApps(false);
  }

  function scanForMoreMenu(rootEl) {
    const found = findSidePaneMoreMenu(rootEl);
    if (found) {
      debugState.lastMoreScan = `matched:${resolveSidePaneFilePath() || 'no-path'}`;
      enhanceSidePaneMoreMenu(found.menuBox, found.revealItem);
      return true;
    }
    return false;
  }

  function scanOpenMenusNow() {
    const menus = document.querySelectorAll('[role="menu"], [data-base-ui-portal], [data-radix-popper-content-wrapper]');
    for (const m of menus) {
      if (scanForMoreMenu(m)) return true;
    }
    return false;
  }

  let moreScanTimers = [];
  function scheduleMoreMenuScan() {
    for (const t of moreScanTimers) clearTimeout(t);
    moreScanTimers = [];
    requestAnimationFrame(() => {
      if (scanOpenMenusNow()) return;
      moreScanTimers.push(
        setTimeout(() => {
          if (scanOpenMenusNow()) return;
          moreScanTimers.push(setTimeout(() => scanOpenMenusNow(), 140));
        }, 60)
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Fallback standalone menu (for users without Chuanban)
  // ---------------------------------------------------------------------------

  const LINE_ICONS = {
    open: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  };

  async function openStandaloneMenu(filePath, x, y, { pillEl = null } = {}) {
    dismissMenus();
    const t = str(null);
    const menu = document.createElement('div');
    menu.id = 'ag-ow-standalone-menu';
    menu.className = 'ag-ow-standalone-menu';
    menu.setAttribute('role', 'menu');
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;

    const addItem = ({ label, iconUrl, svg = '', fallback = '▪', badge = '', disabled = false, keepOpen = false, onClick }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-ow-standalone-item';
      btn.setAttribute('role', 'menuitem');
      btn.disabled = disabled;
      if (iconUrl) {
        const img = document.createElement('img');
        img.className = 'ag-ow-icon';
        img.src = iconUrl;
        img.alt = '';
        btn.appendChild(img);
      } else if (svg) {
        const sp = document.createElement('span');
        sp.className = 'ag-ow-line-icon';
        sp.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svg}</svg>`;
        btn.appendChild(sp);
      } else {
        const sp = document.createElement('span');
        sp.textContent = fallback;
        sp.style.width = '15px';
        sp.style.textAlign = 'center';
        btn.appendChild(sp);
      }
      const lbl = document.createElement('span');
      lbl.textContent = label;
      lbl.style.flex = '1';
      lbl.style.overflow = 'hidden';
      lbl.style.textOverflow = 'ellipsis';
      lbl.style.whiteSpace = 'nowrap';
      btn.appendChild(lbl);
      if (badge) {
        const b = document.createElement('span');
        b.className = 'ag-ow-badge';
        b.textContent = badge;
        btn.appendChild(b);
      }
      if (onClick && !disabled) {
        btn.addEventListener('click', () => {
          if (!keepOpen) menu.remove();
          onClick();
        });
      }
      menu.appendChild(btn);
    };

    const header = document.createElement('div');
    header.className = 'ag-ow-standalone-header';
    header.textContent = basenameOf(filePath);
    header.title = filePath;
    const topSep = document.createElement('div');
    topSep.className = 'ag-ow-sep';

    const addCommonTop = () => {
      menu.append(header, topSep);
      if (pillEl && pillEl.isConnected) {
        addItem({ label: t.open, svg: LINE_ICONS.open, onClick: () => pillEl.click() });
        const sep = document.createElement('div');
        sep.className = 'ag-ow-sep';
        menu.appendChild(sep);
      }
    };

    const section = document.createElement('div');
    section.className = 'ag-ow-section';
    section.textContent = t.sectionTitle;
    addCommonTop();
    menu.appendChild(section);
    addItem({ label: t.loading, fallback: '…', disabled: true });
    document.body.appendChild(menu);
    clampCardToViewport(menu);

    const data = await fetchAppsFor(filePath);
    if (!menu.isConnected) return;

    const apps = Array.isArray(data.apps) ? data.apps : [];
    const MAX_INITIAL = 6;
    const renderMenu = (showAll) => {
      menu.innerHTML = '';
      addCommonTop();
      menu.appendChild(section);
      if (!data.isDirectory) {
        const visibleApps = showAll ? apps : apps.slice(0, MAX_INITIAL);
        if (visibleApps.length === 0 && !data.error) {
          addItem({
            label: t.openDefault,
            fallback: '↗',
            onClick: () => runBridgeAction('open', { path: filePath, mode: 'default' }, null),
          });
        } else {
          for (const appInfo of visibleApps) {
            addItem({
              label: appInfo.name,
              iconUrl: appInfo.iconDataUrl || '',
              badge: appInfo.isDefault ? t.defaultBadge : '',
              onClick: () => runBridgeAction('open', { path: filePath, mode: 'app', appTarget: appInfo.id }, null),
            });
          }
        }
        if (!showAll && apps.length > MAX_INITIAL) {
          addItem({
            label: t.moreApps(apps.length - MAX_INITIAL),
            fallback: '⋯',
            keepOpen: true,
            onClick: () => renderMenu(true),
          });
        }
        if (data.supportsSystemPicker) {
          addItem({
            label: t.chooseOther,
            fallback: '＋',
            onClick: () => runBridgeAction('open', { path: filePath, mode: 'picker' }, null),
          });
        }
        const sep = document.createElement('div');
        sep.className = 'ag-ow-sep';
        menu.appendChild(sep);
      }
      addItem({
        label: t.reveal,
        svg: LINE_ICONS.folder,
        onClick: () => runBridgeAction('reveal', { path: filePath }, null),
      });
      addItem({
        label: t.copyPath,
        svg: LINE_ICONS.copy,
        onClick: () => navigator.clipboard?.writeText(filePath).catch(() => {}),
      });
      clampCardToViewport(menu);
    };
    renderMenu(false);
  }

  function onFallbackContextMenu(e) {
    if (e.defaultPrevented || e.shiftKey) return;
    // Keep the native Copy menu when the user right-clicks a text selection.
    if (String(window.getSelection?.() || '').trim()) return;
    const rawPath = extractPathFromElement(e.target);
    if (!rawPath) return;
    e.preventDefault();
    openStandaloneMenu(rawPath, e.clientX, e.clientY);
  }

  // Without Chuanban, Antigravity shows file-link menus through a frozen native
  // `electronNative.showContextMenu` bridge that cannot be extended. Take over file-link
  // right-clicks with our own menu instead; Shift+right-click still opens the native one.
  function onTakeoverContextMenu(e) {
    onCaptureContextMenu(e);
    if (isChuanbanMenuActive() || e.shiftKey || e.defaultPrevented) return;
    const pill = findFilePill(e.target);
    if (!pill) return;
    e.preventDefault();
    e.stopPropagation();
    openStandaloneMenu(pill.uri, e.clientX, e.clientY, { pillEl: pill.el });
  }

  function handleTopHeaderButtonInteract(e) {
    // O(1) fast path: ignore all interactions below the top file-viewer header band
    if (typeof e.clientY === 'number' && e.clientY > 180) return;

    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (!btn || btn.closest('.ag-ctx-card, #ag-ow-standalone-menu, [role="menu"]')) return;

    const headerUri = findHeaderFileUriNear(btn);
    if (headerUri) {
      lastMoreTriggerPath = headerUri;
      lastMoreTriggerAt = Date.now();
      debugState.lastMoreTriggerPath = headerUri;
      fetchAppsFor(headerUri);
      scheduleMoreMenuScan();
      return;
    }

    // Also handle menu trigger buttons (e.g. aria-haspopup="menu") when a file tab is active
    if (btn.getAttribute('aria-haspopup') === 'menu' || btn.getAttribute('aria-expanded') !== null) {
      const tabUri = getActiveTabFileUri();
      if (tabUri) {
        lastMoreTriggerPath = tabUri;
        lastMoreTriggerAt = Date.now();
        debugState.lastMoreTriggerPath = tabUri;
        fetchAppsFor(tabUri);
      }
      scheduleMoreMenuScan();
    }
  }

  function onGlobalPointerDown(e) {
    const standalone = document.getElementById('ag-ow-standalone-menu');
    if (standalone && !standalone.contains(e.target)) {
      standalone.remove();
    }
    if (e.button === 2) {
      // Warm the app list while the user is still pressing the right button.
      const p = findFilePill(e.target)?.uri || extractPathFromElement(e.target);
      if (p) fetchAppsFor(p);
    }
    handleTopHeaderButtonInteract(e);
  }

  function onGlobalClick(e) {
    handleTopHeaderButtonInteract(e);
  }

  function onGlobalKeyDown(e) {
    if (e.key === 'Escape') {
      const standalone = document.getElementById('ag-ow-standalone-menu');
      if (standalone) standalone.remove();
    }
  }

  function inspectAddedNode(node) {
    if (!(node instanceof Element)) return;
    if (isSubmenuEl(node)) {
      enhanceChuanbanSubmenu(node);
      return;
    }
    if (isMainMenuEl(node)) {
      enhanceChuanbanMainMenu(node);
      return;
    }
    const nestedSub = node.querySelector?.('#ag-custom-context-submenu, #ag-ctx-submenu');
    if (nestedSub) enhanceChuanbanSubmenu(nestedSub);
    const nestedMain = node.querySelector?.('#ag-custom-context-menu, #ag-ctx-menu');
    if (nestedMain) enhanceChuanbanMainMenu(nestedMain);

    // One-shot check on newly added portal/menu containers (zero subtree MutationObserver overhead!)
    if (node.id !== 'root') {
      if (!scanForMoreMenu(node)) {
        // Base UI may populate the portal on the next frame
        if (
          node.hasAttribute('data-base-ui-portal') ||
          node.hasAttribute('data-radix-popper-content-wrapper') ||
          node.getAttribute('role') === 'menu'
        ) {
          requestAnimationFrame(() => {
            if (node.isConnected) scanForMoreMenu(node);
          });
        }
      }
    }
  }

  // Observe ONLY direct children of document.body (ZERO subtree MutationObservers anywhere in the document!)
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        inspectAddedNode(node);
      }
      for (const node of m.removedNodes) {
        if (node instanceof Element && isMainMenuEl(node)) {
          activeMenuFilePath = '';
        }
      }
    }
  });
  observer.observe(document.body, { childList: true });

  window.addEventListener('contextmenu', onTakeoverContextMenu, true);
  window.addEventListener('contextmenu', onFallbackContextMenu, false);
  window.addEventListener('pointerdown', onGlobalPointerDown, true);
  window.addEventListener('click', onGlobalClick, true);
  window.addEventListener('keydown', onGlobalKeyDown, true);

  const enhancerApi = {
    version: VERSION,
    debugState,
    cleanup() {
      observer.disconnect();
      for (const t of moreScanTimers) clearTimeout(t);
      moreScanTimers = [];
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      window.removeEventListener('contextmenu', onTakeoverContextMenu, true);
      window.removeEventListener('contextmenu', onFallbackContextMenu, false);
      window.removeEventListener('pointerdown', onGlobalPointerDown, true);
      window.removeEventListener('click', onGlobalClick, true);
      window.removeEventListener('keydown', onGlobalKeyDown, true);
      document.getElementById('ag-ow-standalone-menu')?.remove();
      document.getElementById('ag-ow-toast')?.remove();
      for (const { timer, reject } of pendingRpc.values()) {
        clearTimeout(timer);
        reject(new Error('Enhancer unloaded'));
      }
      pendingRpc.clear();
      if (window.__agOpenWithEnhancer === enhancerApi) {
        delete window.__agOpenWithEnhancer;
      }
    },
  };
  window.__agOpenWithEnhancer = enhancerApi;
})();
