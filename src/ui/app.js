import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

const $ = (id) => document.getElementById(id);

const app = new App({ name: 'Open With', version: '0.1.0' }, {});

const state = {
  rootDir: '',
  platform: 'darwin',
  showHidden: false,
  filterText: '',
  selectedPath: null,
};

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2400);
}

const ICONS = {
  '.pdf': '📕',
  '.png': '🖼', '.jpg': '🖼', '.jpeg': '🖼', '.webp': '🖼', '.gif': '🖼', '.svg': '🖼',
  '.psd': '🎨', '.pcraft': '🎨', '.fig': '🎨', '.figcraft': '🎨',
  '.doc': '📘', '.docx': '📘',
  '.xls': '📗', '.xlsx': '📗', '.csv': '📗',
  '.ppt': '📙', '.pptx': '📙',
  '.md': '📝', '.txt': '📄', '.tex': '📜',
  '.js': '🟨', '.mjs': '🟨', '.ts': '🟦', '.py': '🐍', '.json': '⚙',
};

function fileIcon(item, expanded = false) {
  if (item.isDirectory) return expanded ? '📂' : '📁';
  return ICONS[item.ext] || '📄';
}

function toFileUri(absPath) {
  const normalized = absPath.replace(/\\/g, '/');
  const encoded = normalized.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  return encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
}

function parentDirOf(dirPath) {
  const clean = dirPath.replace(/[\\/]+$/, '');
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (idx <= 0) return clean.startsWith('/') ? '/' : clean;
  return clean.slice(0, idx);
}

async function callTool(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const text = res.content?.find((c) => c.type === 'text')?.text || 'Tool call failed';
    throw new Error(text);
  }
  return res?.structuredContent || {};
}

async function openInAntigravityTab(filePath) {
  try {
    await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri: toFileUri(filePath) },
      },
      { timeout: 4000 }
    );
  } catch (err) {
    showToast(`Could not open in tab: ${err?.message || err}`);
  }
}

function closeContextMenu() {
  const menu = $('ctx-menu');
  menu.hidden = true;
  menu.innerHTML = '';
}

function positionMenu(menu, x, y) {
  menu.hidden = false;
  const rect = menu.getBoundingClientRect();
  const left = Math.max(6, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(6, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function addMenuItem(menu, { lead = '', iconUrl = '', label, badge = '', disabled = false, onClick }) {
  const btn = document.createElement('button');
  btn.className = 'ctx-item';
  btn.type = 'button';
  btn.disabled = disabled;

  const leadEl = document.createElement('span');
  leadEl.className = 'ctx-lead';
  if (iconUrl) {
    const img = document.createElement('img');
    img.src = iconUrl;
    img.alt = '';
    leadEl.appendChild(img);
  } else {
    leadEl.textContent = lead;
  }

  const labelEl = document.createElement('span');
  labelEl.className = 'ctx-label';
  labelEl.textContent = label;

  btn.append(leadEl, labelEl);
  if (badge) {
    const badgeEl = document.createElement('span');
    badgeEl.className = 'ctx-badge';
    badgeEl.textContent = badge;
    btn.appendChild(badgeEl);
  }

  if (onClick && !disabled) {
    btn.addEventListener('click', () => {
      closeContextMenu();
      onClick();
    });
  }
  menu.appendChild(btn);
  return btn;
}

function addSep(menu) {
  const sep = document.createElement('div');
  sep.className = 'ctx-sep';
  menu.appendChild(sep);
}

let menuRequestSeq = 0;

async function openContextMenu(item, x, y) {
  const seq = ++menuRequestSeq;
  const menu = $('ctx-menu');
  menu.innerHTML = '';

  const hdr = document.createElement('div');
  hdr.className = 'ctx-header';
  hdr.textContent = item.name;
  hdr.title = item.path;
  menu.appendChild(hdr);
  addSep(menu);

  const revealLabel =
    state.platform === 'darwin'
      ? 'Reveal in Finder'
      : state.platform === 'win32'
        ? 'Show in File Explorer'
        : 'Show in File Manager';

  if (item.isDirectory) {
    addMenuItem(menu, {
      lead: '📂',
      label: 'Set as Root Folder',
      onClick: () => loadRoot(item.path),
    });
    addMenuItem(menu, {
      lead: '🔍',
      label: revealLabel,
      onClick: async () => {
        try {
          await callTool('reveal_in_file_manager', { targetPath: item.path });
        } catch (err) {
          showToast(err.message);
        }
      },
    });
    addSep(menu);
    addMenuItem(menu, {
      lead: '📋',
      label: 'Copy Path',
      onClick: () => copyPath(item.path),
    });
    positionMenu(menu, x, y);
    return;
  }

  addMenuItem(menu, {
    lead: '↗',
    label: 'Open in Antigravity Tab',
    onClick: () => openInAntigravityTab(item.path),
  });
  addMenuItem(menu, {
    lead: '🚀',
    label: 'Open with Default App',
    onClick: async () => {
      try {
        await callTool('open_file_externally', { filePath: item.path, mode: 'default' });
        showToast(`Opened ${item.name}`);
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  addSep(menu);
  const appsSection = document.createElement('div');
  appsSection.className = 'ctx-section';
  appsSection.textContent = 'Open With';
  menu.appendChild(appsSection);

  const appsContainer = document.createElement('div');
  const loadingItem = document.createElement('button');
  loadingItem.className = 'ctx-item';
  loadingItem.disabled = true;
  loadingItem.innerHTML = '<span class="ctx-lead">…</span><span class="ctx-label">Discovering installed apps…</span>';
  appsContainer.appendChild(loadingItem);
  menu.appendChild(appsContainer);

  addSep(menu);
  addMenuItem(menu, {
    lead: '🔍',
    label: revealLabel,
    onClick: async () => {
      try {
        await callTool('reveal_in_file_manager', { targetPath: item.path });
      } catch (err) {
        showToast(err.message);
      }
    },
  });
  addMenuItem(menu, {
    lead: '📋',
    label: 'Copy Path',
    onClick: () => copyPath(item.path),
  });

  positionMenu(menu, x, y);

  // Hydrate OS-registered apps asynchronously
  try {
    const data = await callTool('list_open_with_apps', { filePath: item.path, includeIcons: true });
    if (seq !== menuRequestSeq || menu.hidden) return;
    appsContainer.innerHTML = '';

    const apps = Array.isArray(data.apps) ? data.apps : [];
    if (apps.length === 0) {
      addMenuItem(appsContainer, { lead: '•', label: 'No registered apps found', disabled: true });
    } else {
      for (const appInfo of apps) {
        addMenuItem(appsContainer, {
          lead: '▫',
          iconUrl: appInfo.iconDataUrl || '',
          label: appInfo.name,
          badge: appInfo.isDefault ? 'Default' : '',
          onClick: async () => {
            try {
              await callTool('open_file_externally', {
                filePath: item.path,
                mode: 'app',
                appTarget: appInfo.id,
              });
              showToast(`Opened in ${appInfo.name}`);
            } catch (err) {
              showToast(err.message);
            }
          },
        });
      }
    }

    if (data.supportsSystemPicker) {
      addMenuItem(appsContainer, {
        lead: '＋',
        label: 'Choose Other App…',
        onClick: async () => {
          try {
            const res = await callTool('open_file_externally', { filePath: item.path, mode: 'picker' });
            if (!res.cancelled) showToast(`Opened ${item.name}`);
          } catch (err) {
            showToast(err.message);
          }
        },
      });
    }

    positionMenu(menu, x, y);
  } catch (err) {
    if (seq !== menuRequestSeq) return;
    appsContainer.innerHTML = '';
    addMenuItem(appsContainer, { lead: '!', label: err.message || 'Failed to load apps', disabled: true });
  }
}

async function copyPath(p) {
  try {
    await navigator.clipboard.writeText(p);
    showToast('Path copied');
  } catch {
    showToast(p);
  }
}

function createNode(item, depth = 0) {
  const wrap = document.createElement('div');
  wrap.className = 'node-wrap';
  wrap.dataset.name = item.name.toLowerCase();
  wrap.dataset.path = item.path;

  const row = document.createElement('div');
  row.className = 'row';
  row.style.paddingLeft = `${depth * 14 + 6}px`;
  row.title = item.path;

  const twisty = document.createElement('span');
  twisty.className = 'twisty';
  twisty.textContent = item.isDirectory ? '▶' : '';

  const icon = document.createElement('span');
  icon.className = 'ficon';
  icon.textContent = fileIcon(item, false);

  const nameEl = document.createElement('span');
  nameEl.className = 'fname';
  nameEl.textContent = item.name;

  const actions = document.createElement('span');
  actions.className = 'row-actions';
  if (!item.isDirectory) {
    const openDefaultBtn = document.createElement('button');
    openDefaultBtn.className = 'row-btn';
    openDefaultBtn.title = 'Open with Default App';
    openDefaultBtn.textContent = '🚀';
    openDefaultBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await callTool('open_file_externally', { filePath: item.path, mode: 'default' });
        showToast(`Opened ${item.name}`);
      } catch (err) {
        showToast(err.message);
      }
    });
    actions.appendChild(openDefaultBtn);
  }

  const moreBtn = document.createElement('button');
  moreBtn.className = 'row-btn';
  moreBtn.title = 'Open With…';
  moreBtn.textContent = '⋯';
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const r = moreBtn.getBoundingClientRect();
    openContextMenu(item, r.right, r.bottom + 4);
  });
  actions.appendChild(moreBtn);

  row.append(twisty, icon, nameEl, actions);

  const children = document.createElement('div');
  children.className = 'children';
  children.hidden = true;

  let loaded = false;
  let expanded = false;

  async function toggleDir() {
    expanded = !expanded;
    row.classList.toggle('expanded', expanded);
    icon.textContent = fileIcon(item, expanded);
    children.hidden = !expanded;

    if (expanded && !loaded) {
      children.innerHTML = '<div class="empty-msg" style="padding:4px 24px">Loading…</div>';
      try {
        const res = await callTool('list_workspace_dir', {
          dirPath: item.path,
          showHidden: state.showHidden,
        });
        children.innerHTML = '';
        if (!res.items?.length) {
          children.innerHTML = '<div class="empty-msg" style="padding:4px 24px">(Empty)</div>';
        } else {
          for (const child of res.items) {
            children.appendChild(createNode(child, depth + 1));
          }
        }
        loaded = true;
        applyFilter();
      } catch (err) {
        children.innerHTML = `<div class="empty-msg" style="padding:4px 24px">${err.message}</div>`;
      }
    }
  }

  row.addEventListener('click', () => {
    closeContextMenu();
    for (const r of document.querySelectorAll('.row.selected')) r.classList.remove('selected');
    row.classList.add('selected');
    state.selectedPath = item.path;
    if (item.isDirectory) {
      toggleDir();
    }
  });

  row.addEventListener('dblclick', () => {
    if (!item.isDirectory) {
      openInAntigravityTab(item.path);
    }
  });

  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    for (const r of document.querySelectorAll('.row.selected')) r.classList.remove('selected');
    row.classList.add('selected');
    state.selectedPath = item.path;
    openContextMenu(item, e.clientX, e.clientY);
  });

  wrap.append(row, children);
  return wrap;
}

function renderItems(rootDir, items) {
  state.rootDir = rootDir;
  const segs = rootDir.replace(/[\\/]+$/, '').split(/[\\/]/);
  $('root-name').textContent = segs[segs.length - 1] || rootDir;
  $('root-path').textContent = rootDir;

  const tree = $('tree');
  tree.innerHTML = '';
  if (!items || items.length === 0) {
    tree.innerHTML = '<div class="empty-msg">(Empty directory)</div>';
    return;
  }
  for (const item of items) {
    tree.appendChild(createNode(item, 0));
  }
  applyFilter();
}

function applyFilter() {
  const q = state.filterText.trim().toLowerCase();
  const nodes = document.querySelectorAll('#tree .node-wrap');
  for (const n of nodes) {
    if (!q) {
      n.hidden = false;
      continue;
    }
    const nameMatch = (n.dataset.name || '').includes(q);
    const hasChildMatch = Array.from(n.querySelectorAll('.node-wrap')).some((c) =>
      (c.dataset.name || '').includes(q)
    );
    n.hidden = !(nameMatch || hasChildMatch);
  }
}

async function loadRoot(dirPath) {
  closeContextMenu();
  const tree = $('tree');
  tree.innerHTML = '<div class="empty-msg">Loading…</div>';
  try {
    const res = await callTool('list_workspace_dir', {
      dirPath: dirPath || undefined,
      showHidden: state.showHidden,
    });
    renderItems(res.dir, res.items || []);
  } catch (err) {
    tree.innerHTML = `<div class="empty-msg">${err.message}</div>`;
  }
}

// Wire controls
$('path-toggle').addEventListener('click', () => {
  const ed = $('path-editor');
  ed.hidden = !ed.hidden;
  if (!ed.hidden) {
    $('path-input').value = state.rootDir;
    $('path-input').focus();
    $('path-input').select();
  }
});
$('btn-path-cancel').addEventListener('click', () => {
  $('path-editor').hidden = true;
});
$('btn-path-go').addEventListener('click', () => {
  const v = $('path-input').value.trim();
  $('path-editor').hidden = true;
  if (v) loadRoot(v);
});
$('path-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btn-path-go').click();
  if (e.key === 'Escape') $('btn-path-cancel').click();
});
$('btn-up').addEventListener('click', () => {
  if (state.rootDir) loadRoot(parentDirOf(state.rootDir));
});
$('btn-refresh').addEventListener('click', () => loadRoot(state.rootDir));
$('btn-hidden').addEventListener('click', () => {
  state.showHidden = !state.showHidden;
  $('btn-hidden').classList.toggle('active', state.showHidden);
  loadRoot(state.rootDir);
});
$('filter-input').addEventListener('input', (e) => {
  state.filterText = e.target.value;
  $('btn-clear-filter').hidden = !state.filterText;
  applyFilter();
});
$('btn-clear-filter').addEventListener('click', () => {
  state.filterText = '';
  $('filter-input').value = '';
  $('btn-clear-filter').hidden = true;
  applyFilter();
});

window.addEventListener('pointerdown', (e) => {
  const menu = $('ctx-menu');
  if (!menu.hidden && !menu.contains(e.target)) closeContextMenu();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeContextMenu();
});
window.addEventListener('resize', closeContextMenu);

// MCP App lifecycle
app.ontoolresult = (result) => {
  const sc = result?.structuredContent;
  if (sc?.platform) state.platform = sc.platform;
  if (sc?.rootDir && Array.isArray(sc.items)) {
    renderItems(sc.rootDir, sc.items);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (!state.rootDir) {
    loadRoot('');
  }
}

init().catch((err) => {
  $('tree').innerHTML = `<div class="empty-msg">Init error: ${err?.message || err}</div>`;
});
