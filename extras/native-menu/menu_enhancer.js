(() => {
  const VERSION = 1;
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

  function isZhUi() {
    const htmlLang = (document.documentElement.lang || '').toLowerCase();
    if (htmlLang.startsWith('zh')) return true;
    const sample = document.querySelector('#ag-ctx-menu .ag-ctx-label')?.textContent || '';
    return /[\u4e00-\u9fff]/.test(sample);
  }

  function str() {
    const zh = isZhUi();
    return {
      sectionTitle: zh ? '系统打开方式' : 'System Apps',
      openDefault: zh ? '使用默认应用打开' : 'Default App',
      chooseOther: zh ? '选择其他应用…' : 'Choose Other App…',
      loading: zh ? '正在读取可用应用…' : 'Loading apps…',
      defaultBadge: zh ? '默认' : 'Default',
      openWith: zh ? '更多打开方式' : 'Open With',
      reveal: navigator.platform.toLowerCase().includes('mac')
        ? (zh ? '在访达中显示' : 'Reveal in Finder')
        : (zh ? '在文件管理器中显示' : 'Show in Explorer'),
      copyPath: zh ? '复制路径' : 'Copy Path',
    };
  }

  // Per-file promise cache while context menu is open
  let activeMenuFilePath = '';
  let activeAppsPromise = null;

  function fetchAppsFor(filePath) {
    if (!filePath) return Promise.resolve({ apps: [], supportsSystemPicker: false });
    if (activeMenuFilePath === filePath && activeAppsPromise) {
      return activeAppsPromise;
    }
    activeMenuFilePath = filePath;
    activeAppsPromise = callBridge('listApps', { path: filePath, includeIcons: true }).catch(() => ({
      apps: [],
      supportsSystemPicker: false,
    }));
    return activeAppsPromise;
  }

  function dismissMenus() {
    const m = document.getElementById('ag-ctx-menu');
    const s = document.getElementById('ag-ctx-submenu');
    if (s) s.remove();
    if (m) m.remove();
    const standalone = document.getElementById('ag-ow-standalone-menu');
    if (standalone) standalone.remove();
  }

  function createChuanbanItem({ label, iconUrl, fallbackIcon = '↗', badge = '', disabled = false, onSelect }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-ctx-item';
    btn.dataset.agOwItem = '1';
    btn.disabled = disabled;

    const lead = document.createElement('span');
    lead.className = 'ag-ctx-lead';
    if (iconUrl) {
      const img = document.createElement('img');
      img.className = 'ag-ow-icon';
      img.src = iconUrl;
      img.alt = '';
      lead.appendChild(img);
    } else {
      lead.textContent = fallbackIcon;
      lead.style.fontSize = '12px';
    }

    const labelEl = document.createElement('span');
    labelEl.className = 'ag-ctx-label';
    labelEl.textContent = label;

    btn.append(lead, labelEl);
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
    if (r.right > window.innerWidth - 8) left = Math.max(8, window.innerWidth - r.width - 8);
    if (r.bottom > window.innerHeight - 8) top = Math.max(8, window.innerHeight - r.height - 8);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  async function enhanceChuanbanSubmenu(subMenu) {
    if (!subMenu || subMenu.dataset.agOwEnhanced === '1') return;
    const filePath =
      activeMenuFilePath ||
      document.querySelector('#ag-ctx-menu .ag-ctx-header')?.getAttribute('title') ||
      '';
    if (!filePath || !/[\\/]/.test(filePath)) return;

    subMenu.dataset.agOwEnhanced = '1';
    const t = str();

    const existingLabels = new Set(
      Array.from(subMenu.querySelectorAll('.ag-ctx-label')).map((el) =>
        (el.textContent || '').trim().toLowerCase()
      )
    );

    const container = document.createElement('div');
    container.dataset.agOwContainer = '1';

    const sep = document.createElement('div');
    sep.className = 'ag-ow-sep';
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
    clampCardToViewport(subMenu);

    const data = await fetchAppsFor(filePath);
    if (!subMenu.isConnected) return;

    container.innerHTML = '';
    container.append(sep, section);

    const apps = Array.isArray(data.apps) ? data.apps : [];
    let addedCount = 0;

    for (const appInfo of apps) {
      const lower = appInfo.name.toLowerCase();
      if (existingLabels.has(lower)) continue;
      addedCount++;
      container.appendChild(
        createChuanbanItem({
          label: appInfo.name,
          iconUrl: appInfo.iconDataUrl || '',
          fallbackIcon: '▪',
          badge: appInfo.isDefault ? t.defaultBadge : '',
          onSelect: () => {
            callBridge('open', { path: filePath, mode: 'app', appTarget: appInfo.id }).catch(() => {});
          },
        })
      );
    }

    if (addedCount === 0) {
      container.appendChild(
        createChuanbanItem({
          label: t.openDefault,
          fallbackIcon: '↗',
          onSelect: () => {
            callBridge('open', { path: filePath, mode: 'default' }).catch(() => {});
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
            callBridge('open', { path: filePath, mode: 'picker' }).catch(() => {});
          },
        })
      );
    }

    clampCardToViewport(subMenu);
  }

  function enhanceChuanbanMainMenu(mainMenu) {
    if (!mainMenu || mainMenu.dataset.agOwPrepared === '1') return;
    const hdr = mainMenu.querySelector('.ag-ctx-header');
    const filePath = hdr?.getAttribute('title') || '';
    if (!filePath || !/[\\/]/.test(filePath)) return;

    mainMenu.dataset.agOwPrepared = '1';
    // Warm up OS app discovery while the user scans the top-level menu
    fetchAppsFor(filePath);

    // If Chuanban rendered no "Open In >" submenu (e.g. 0 or 1 code editor installed),
    // add a dedicated "Open With" row that opens a submenu with OS apps.
    const hasSubmenuTrigger = Array.from(mainMenu.querySelectorAll('.ag-ctx-item')).some(
      (btn) => btn.querySelector('.ag-ctx-chevron') !== null
    );
    if (!hasSubmenuTrigger) {
      const t = str();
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
      clampCardToViewport(mainMenu);
    }
  }

  async function openStandaloneMenu(filePath, x, y) {
    dismissMenus();
    const t = str();
    const menu = document.createElement('div');
    menu.id = 'ag-ow-standalone-menu';
    menu.className = 'ag-ow-standalone-menu';
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;

    const addItem = ({ label, iconUrl, fallback = '▪', badge = '', disabled = false, onClick }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-ow-standalone-item';
      btn.disabled = disabled;
      if (iconUrl) {
        const img = document.createElement('img');
        img.className = 'ag-ow-icon';
        img.src = iconUrl;
        img.alt = '';
        btn.appendChild(img);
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
          menu.remove();
          onClick();
        });
      }
      menu.appendChild(btn);
    };

    const section = document.createElement('div');
    section.className = 'ag-ow-section';
    section.textContent = t.sectionTitle;
    menu.appendChild(section);
    addItem({ label: t.loading, fallback: '…', disabled: true });
    document.body.appendChild(menu);
    clampCardToViewport(menu);

    const data = await fetchAppsFor(filePath);
    if (!menu.isConnected) return;

    menu.innerHTML = '';
    menu.appendChild(section);
    const apps = Array.isArray(data.apps) ? data.apps : [];
    if (apps.length === 0) {
      addItem({
        label: t.openDefault,
        fallback: '↗',
        onClick: () => callBridge('open', { path: filePath, mode: 'default' }).catch(() => {}),
      });
    } else {
      for (const appInfo of apps) {
        addItem({
          label: appInfo.name,
          iconUrl: appInfo.iconDataUrl || '',
          badge: appInfo.isDefault ? t.defaultBadge : '',
          onClick: () =>
            callBridge('open', { path: filePath, mode: 'app', appTarget: appInfo.id }).catch(() => {}),
        });
      }
    }
    if (data.supportsSystemPicker) {
      addItem({
        label: t.chooseOther,
        fallback: '＋',
        onClick: () => callBridge('open', { path: filePath, mode: 'picker' }).catch(() => {}),
      });
    }
    const sep = document.createElement('div');
    sep.className = 'ag-ow-sep';
    menu.appendChild(sep);
    addItem({
      label: t.reveal,
      fallback: '📂',
      onClick: () => callBridge('reveal', { path: filePath }).catch(() => {}),
    });
    addItem({
      label: t.copyPath,
      fallback: '📋',
      onClick: () => navigator.clipboard?.writeText(filePath).catch(() => {}),
    });
    clampCardToViewport(menu);
  }

  // Fallback contextmenu listener for users without Chuanban
  function onFallbackContextMenu(e) {
    if (e.defaultPrevented || e.shiftKey) return;
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return;
    const link = el.closest('a[href^="file:"], [data-uri^="file:"]');
    if (!link) return;
    const rawUri = link.getAttribute('href') || link.getAttribute('data-uri') || '';
    if (!rawUri.startsWith('file:')) return;
    e.preventDefault();
    openStandaloneMenu(rawUri, e.clientX, e.clientY);
  }

  function onGlobalPointerDown(e) {
    const standalone = document.getElementById('ag-ow-standalone-menu');
    if (standalone && !standalone.contains(e.target)) {
      standalone.remove();
    }
  }

  function onGlobalKeyDown(e) {
    if (e.key === 'Escape') {
      const standalone = document.getElementById('ag-ow-standalone-menu');
      if (standalone) standalone.remove();
    }
  }

  // Watch ONLY direct children of document.body for #ag-ctx-menu / #ag-ctx-submenu (zero subtree overhead)
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.id === 'ag-ctx-menu') {
          enhanceChuanbanMainMenu(node);
        } else if (node.id === 'ag-ctx-submenu') {
          enhanceChuanbanSubmenu(node);
        }
      }
      for (const node of m.removedNodes) {
        if (node instanceof Element && node.id === 'ag-ctx-menu') {
          activeMenuFilePath = '';
          activeAppsPromise = null;
        }
      }
    }
  });
  observer.observe(document.body, { childList: true });

  window.addEventListener('contextmenu', onFallbackContextMenu, false);
  window.addEventListener('pointerdown', onGlobalPointerDown, true);
  window.addEventListener('keydown', onGlobalKeyDown, true);

  window.__agOpenWithEnhancer = {
    version: VERSION,
    cleanup() {
      observer.disconnect();
      window.removeEventListener('contextmenu', onFallbackContextMenu, false);
      window.removeEventListener('pointerdown', onGlobalPointerDown, true);
      window.removeEventListener('keydown', onGlobalKeyDown, true);
      dismissMenus();
      for (const { timer, reject } of pendingRpc.values()) {
        clearTimeout(timer);
        reject(new Error('Enhancer unloaded'));
      }
      pendingRpc.clear();
    },
  };
})();
