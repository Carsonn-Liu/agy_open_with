#!/usr/bin/env node
/**
 * Zero-dependency Stdio MCP Server & MCP App host for agy-open-with.
 * Implements MCP JSON-RPC 2.0 over stdin/stdout + SEP-1865 ui:// resource.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  listAppsForFile,
  listDirectoryEntries,
  normalizePath,
  openFileExternally,
  revealInFileManager,
} from '../core/open_with.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(HERE, '..', '..');
const APP_URI = 'ui://open-with/app.html';
const APP_HTML_PATH = join(PLUGIN_ROOT, 'dist', 'app.html');
const SERVER_INFO = { name: 'agy-open-with', version: '0.1.0' };

const TOOLS = [
  {
    name: 'open_with_panel',
    title: 'Open With',
    description:
      'Open the interactive Open With side panel to browse workspace files and launch any file in OS-registered external applications (e.g. PdfCraft, Preview, PhotoCraft, Word).',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceDir: {
          type: 'string',
          description: 'Optional workspace root directory path to display.',
        },
        focusPath: {
          type: 'string',
          description: 'Optional file path to highlight and inspect apps for.',
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Open With' },
          { type: 'global', title: 'Open With' },
        ],
      },
    },
  },
  {
    name: 'list_open_with_apps',
    title: 'List External Apps for File',
    description:
      'Discover OS-registered external applications capable of opening a given local file path (e.g. PdfCraft, Preview, Word).',
    inputSchema: {
      type: 'object',
      required: ['filePath'],
      properties: {
        filePath: { type: 'string', description: 'Absolute path or file:// URI of the target file.' },
        includeIcons: { type: 'boolean', description: 'Include cached 32x32 PNG data URLs for app icons (macOS).' },
        bypassCache: { type: 'boolean', description: 'Force refresh OS app discovery cache.' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['model', 'app'] },
    },
  },
  {
    name: 'open_file_externally',
    title: 'Open File in External App',
    description:
      'Open a local file using the OS default app, a specific OS-registered application (by name or app path from list_open_with_apps), or the native OS app picker.',
    inputSchema: {
      type: 'object',
      required: ['filePath'],
      properties: {
        filePath: { type: 'string', description: 'Absolute path or file:// URI of the target file.' },
        mode: {
          type: 'string',
          enum: ['default', 'app', 'picker'],
          description: 'Launch mode: "default" (OS default app), "app" (specific appTarget), or "picker" (native OS picker).',
        },
        appTarget: {
          type: 'string',
          description: 'Application name, .app bundle path, executable path, or .desktop ID (required when mode="app").',
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['model', 'app'] },
    },
  },
  {
    name: 'reveal_in_file_manager',
    title: 'Reveal in File Manager',
    description: 'Reveal a local file or directory in macOS Finder, Windows File Explorer, or Linux file manager.',
    inputSchema: {
      type: 'object',
      required: ['targetPath'],
      properties: {
        targetPath: { type: 'string', description: 'Absolute path or file:// URI to reveal.' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['model', 'app'] },
    },
  },
  {
    name: 'list_workspace_dir',
    title: 'List Directory (App Only)',
    description: 'List direct children of a directory for the Open With MCP App file browser.',
    inputSchema: {
      type: 'object',
      properties: {
        dirPath: { type: 'string', description: 'Directory path to list (defaults to workspace root or home directory).' },
        showHidden: { type: 'boolean', description: 'Whether to include dotfiles and common build folders.' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
];

function getDefaultRootDir() {
  const candidates = [
    process.env.ANTIGRAVITY_WORKSPACE_ROOT,
    process.env.WORKSPACE_ROOT,
    process.cwd(),
    homedir(),
  ];
  for (const c of candidates) {
    if (c && existsSync(c)) {
      return resolve(c);
    }
  }
  return homedir();
}

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  sendMessage({ jsonrpc: '2.0', id, error: { code, message } });
}

export async function handleToolCall(name, args = {}) {
  if (name === 'open_with_panel') {
    const rootDir = args.workspaceDir ? normalizePath(args.workspaceDir) : getDefaultRootDir();
    const focusPath = args.focusPath ? normalizePath(args.focusPath) : null;
    const initialListing = listDirectoryEntries(rootDir, { showHidden: false });
    return {
      content: [
        {
          type: 'text',
          text: `Opened Open With panel at ${initialListing.dir} (${initialListing.items.length} entries).`,
        },
      ],
      structuredContent: {
        rootDir: initialListing.dir,
        focusPath,
        platform: process.platform,
        items: initialListing.items,
      },
    };
  }

  if (name === 'list_open_with_apps') {
    const res = await listAppsForFile(args.filePath, {
      includeIcons: Boolean(args.includeIcons),
      bypassCache: Boolean(args.bypassCache),
    });
    const summary = res.apps.length
      ? res.apps.map((a) => `${a.name}${a.isDefault ? ' (default)' : ''}`).join(', ')
      : 'No registered apps found';
    return {
      content: [{ type: 'text', text: `Apps for ${res.filePath}: ${summary}` }],
      structuredContent: res,
    };
  }

  if (name === 'open_file_externally') {
    const mode = args.mode || (args.appTarget ? 'app' : 'default');
    const res = await openFileExternally(args.filePath, {
      mode,
      appTarget: args.appTarget || '',
    });
    const desc = res.cancelled
      ? 'User cancelled application selection.'
      : `Opened ${res.filePath} (${res.mode}${res.appTarget ? `: ${res.appTarget}` : ''}).`;
    return {
      content: [{ type: 'text', text: desc }],
      structuredContent: res,
    };
  }

  if (name === 'reveal_in_file_manager') {
    const res = await revealInFileManager(args.targetPath);
    return {
      content: [{ type: 'text', text: `Revealed ${res.path} in file manager.` }],
      structuredContent: res,
    };
  }

  if (name === 'list_workspace_dir') {
    const dir = args.dirPath ? normalizePath(args.dirPath) : getDefaultRootDir();
    const res = listDirectoryEntries(dir, { showHidden: Boolean(args.showHidden) });
    return {
      content: [{ type: 'text', text: `Listed ${res.items.length} entries in ${res.dir}.` }],
      structuredContent: res,
    };
  }

  throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
}

export async function handleJsonRpcRequest(req) {
  const { id, method, params = {} } = req;

  if (method === 'initialize') {
    const clientVersion = params.protocolVersion || '2025-03-26';
    return {
      protocolVersion: clientVersion,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
    };
  }

  if (method === 'ping') {
    return {};
  }

  if (method === 'tools/list') {
    return { tools: TOOLS };
  }

  if (method === 'resources/list') {
    return {
      resources: [
        {
          uri: APP_URI,
          name: 'Open With App',
          description: 'Interactive file browser and OS external application launcher.',
          mimeType: 'text/html;profile=mcp-app',
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    };
  }

  if (method === 'resources/read') {
    if (params.uri !== APP_URI) {
      throw Object.assign(new Error(`Unknown resource URI: ${params.uri}`), { code: -32602 });
    }
    if (!existsSync(APP_HTML_PATH)) {
      throw new Error(`Built MCP App bundle not found at ${APP_HTML_PATH}. Run "npm run build" first.`);
    }
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: readFileSync(APP_HTML_PATH, 'utf8'),
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    };
  }

  if (method === 'tools/call') {
    try {
      return await handleToolCall(params.name, params.arguments || {});
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Error: ${err?.message || String(err)}` }],
      };
    }
  }

  if (id === undefined) return null; // Notification
  throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      sendError(null, -32700, 'Parse error');
      return;
    }
    if (req.id === undefined) {
      // JSON-RPC notification (e.g., notifications/initialized) — no response
      return;
    }
    try {
      const result = await handleJsonRpcRequest(req);
      sendResult(req.id, result);
    } catch (err) {
      sendError(req.id, err?.code || -32603, err?.message || String(err));
    }
  });
}
