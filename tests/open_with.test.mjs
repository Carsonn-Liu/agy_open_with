import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  approveAppTargets,
  buildOpenCommand,
  buildRevealCommand,
  clearAppDiscoveryCache,
  filterMacApps,
  isApprovedAppTarget,
  isPathInsideRoots,
  listDirectoryEntries,
  normalizePath,
  openFileExternally,
  validateTargetPath,
} from '../src/core/open_with.mjs';

test('normalizePath handles file:// URIs and plain paths', () => {
  const p = normalizePath('file:///tmp/hello%20world.pdf');
  assert.equal(p, '/tmp/hello world.pdf');
  assert.throws(() => normalizePath('   '), /non-empty string/);
});

test('validateTargetPath enforces workspace root boundary and blocks symlink escapes', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-test-'));
  const ws = join(base, 'workspace');
  const outside = join(base, 'outside');
  mkdirSync(ws, { recursive: true });
  mkdirSync(outside, { recursive: true });

  const insideFile = join(ws, 'paper.pdf');
  const outsideFile = join(outside, 'secret.pdf');
  writeFileSync(insideFile, '%PDF-1.4\n');
  writeFileSync(outsideFile, '%PDF-1.4\n');
  const escapeLink = join(ws, 'escape.pdf');
  symlinkSync(outsideFile, escapeLink);

  try {
    const ok = validateTargetPath(insideFile, { allowedRoots: [ws] });
    assert.equal(ok.isDirectory, false);
    assert.equal(isPathInsideRoots(insideFile, [ws]), true);

    assert.throws(
      () => validateTargetPath(outsideFile, { allowedRoots: [ws] }),
      /outside allowed workspace roots/
    );
    assert.throws(
      () => validateTargetPath(escapeLink, { allowedRoots: [ws] }),
      /outside allowed workspace roots/
    );
    assert.throws(
      () => validateTargetPath(ws, { allowedRoots: [ws], allowDirectory: false }),
      /Expected a file/
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('filterMacApps removes cache/helper noise, deduplicates, and places default app first', () => {
  const apps = filterMacApps([
    { name: 'Preview', path: '/System/Applications/Preview.app', isDefault: false },
    { name: 'Google Chrome for Testing', path: '/Users/u/Library/Caches/ms-playwright/Google Chrome for Testing.app', isDefault: false },
    { name: 'PdfCraft', path: '/Applications/PdfCraft.app', isDefault: true },
    { name: 'PdfCraft', path: '/Applications/PdfCraft.app', isDefault: true },
    { name: 'Books', path: '/System/Applications/Books.app', isDefault: false },
    { name: 'Some Helper', path: '/Applications/Foo.app/Contents/Foo Helper.app', isDefault: false },
  ]);

  assert.deepEqual(
    apps.map((a) => [a.name, a.isDefault]),
    [
      ['PdfCraft', true],
      ['Books', false],
      ['Preview', false],
    ]
  );
});

test('buildOpenCommand builds safe execFile args for darwin, win32, and linux', () => {
  assert.deepEqual(
    buildOpenCommand({ platform: 'darwin', mode: 'default', filePath: '/tmp/a b.pdf' }),
    { command: 'open', args: ['/tmp/a b.pdf'] }
  );
  assert.deepEqual(
    buildOpenCommand({ platform: 'darwin', mode: 'app', filePath: '/tmp/a b.pdf', appTarget: '/Applications/PdfCraft.app' }),
    { command: 'open', args: ['-a', '/Applications/PdfCraft.app', '/tmp/a b.pdf'] }
  );
  assert.deepEqual(
    buildOpenCommand({ platform: 'win32', mode: 'picker', filePath: 'C:\\docs\\a.pdf' }),
    { command: 'rundll32.exe', args: ['shell32.dll,OpenAs_RunDLL', 'C:\\docs\\a.pdf'] }
  );
  assert.deepEqual(
    buildOpenCommand({ platform: 'linux', mode: 'app', filePath: '/tmp/a.pdf', appTarget: 'org.gnome.Evince.desktop' }),
    { command: 'gtk-launch', args: ['org.gnome.Evince', '/tmp/a.pdf'] }
  );
});

test('buildRevealCommand builds cross-platform reveal commands', () => {
  assert.deepEqual(
    buildRevealCommand({ platform: 'darwin', targetPath: '/tmp/a.pdf', isDirectory: false }),
    { command: 'open', args: ['-R', '/tmp/a.pdf'] }
  );
  assert.deepEqual(
    buildRevealCommand({ platform: 'win32', targetPath: 'C:\\a\\b.pdf', isDirectory: false }),
    { command: 'explorer.exe', args: ['/select,C:\\a\\b.pdf'] }
  );
  assert.deepEqual(
    buildRevealCommand({ platform: 'linux', targetPath: '/tmp/dir/a.pdf', isDirectory: false }),
    { command: 'xdg-open', args: ['/tmp/dir'] }
  );
});

test('openFileExternally rejects unapproved arbitrary executables in app mode', async () => {
  clearAppDiscoveryCache();
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-allow-'));
  const file = join(base, 'note.txt');
  writeFileSync(file, 'hello');
  try {
    approveAppTargets([{ id: '/Applications/PdfCraft.app', path: '/Applications/PdfCraft.app' }]);
    assert.equal(isApprovedAppTarget('/Applications/PdfCraft.app'), true);
    assert.equal(isApprovedAppTarget('/bin/sh'), false);

    await assert.rejects(
      () => openFileExternally(file, { mode: 'app', appTarget: '/bin/sh', allowedRoots: [base], platform: 'linux' }),
      /not in the discovered allowlist/
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
    clearAppDiscoveryCache();
  }
});

test('listDirectoryEntries sorts folders first and hides dotfiles by default', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-dir-'));
  mkdirSync(join(base, 'sub'));
  writeFileSync(join(base, 'b.pdf'), '%PDF');
  writeFileSync(join(base, 'a.txt'), 'hi');
  writeFileSync(join(base, '.hidden'), 'secret');
  try {
    const res1 = listDirectoryEntries(base, { allowedRoots: [base], showHidden: false });
    assert.deepEqual(res1.items.map((i) => i.name), ['sub', 'a.txt', 'b.pdf']);

    const res2 = listDirectoryEntries(base, { allowedRoots: [base], showHidden: true });
    assert.ok(res2.items.some((i) => i.name === '.hidden'));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

import { handleJsonRpcRequest } from '../src/mcp/server.mjs';

test('MCP server handles initialize, tools/list, resources/list, and resources/read for built UI', async () => {
  const init = await handleJsonRpcRequest({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26' },
  });
  assert.equal(init.serverInfo.name, 'agy-open-with');

  const toolsRes = await handleJsonRpcRequest({ id: 2, method: 'tools/list' });
  const names = toolsRes.tools.map((t) => t.name);
  assert.ok(names.includes('open_with_panel'));
  assert.ok(names.includes('list_open_with_apps'));
  assert.ok(names.includes('open_file_externally'));
  assert.ok(names.includes('reveal_in_file_manager'));
  assert.ok(names.includes('list_workspace_dir'));

  const panelTool = toolsRes.tools.find((t) => t.name === 'open_with_panel');
  assert.equal(panelTool._meta.ui.resourceUri, 'ui://open-with/app.html');

  const resList = await handleJsonRpcRequest({ id: 3, method: 'resources/list' });
  assert.equal(resList.resources[0].uri, 'ui://open-with/app.html');

  const resRead = await handleJsonRpcRequest({
    id: 4,
    method: 'resources/read',
    params: { uri: 'ui://open-with/app.html' },
  });
  assert.equal(resRead.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.ok(resRead.contents[0].text.includes('<!DOCTYPE html>'));
  assert.ok(!resRead.contents[0].text.includes('/* __INLINE_JS__ */'));
});

test('MCP server tools/call handles open_with_panel and list_workspace_dir cleanly', async () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-mcp-'));
  writeFileSync(join(base, 'sample.pdf'), '%PDF-1.4\n');
  try {
    const panelRes = await handleJsonRpcRequest({
      id: 5,
      method: 'tools/call',
      params: { name: 'open_with_panel', arguments: { workspaceDir: base } },
    });
    assert.equal(panelRes.isError, undefined);
    assert.equal(panelRes.structuredContent.items.length, 1);
    assert.equal(panelRes.structuredContent.items[0].name, 'sample.pdf');

    const badRes = await handleJsonRpcRequest({
      id: 6,
      method: 'tools/call',
      params: { name: 'list_workspace_dir', arguments: { dirPath: join(base, 'missing-dir') } },
    });
    assert.equal(badRes.isError, true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
