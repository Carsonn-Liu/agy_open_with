import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  approveAppTargets,
  buildOpenCommand,
  buildRevealCommand,
  clearAppDiscoveryCache,
  filterMacApps,
  isApprovedAppTarget,
  isPathInsideRoots,
  isRiskyLaunchTarget,
  normalizePath,
  openFileExternally,
  validateTargetPath,
} from '../src/core/open_with.mjs';
import { isAntigravityPageTarget } from '../src/bridge/bridge_daemon.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

test('win32 default open passes the path via env, never inside the PowerShell script text', () => {
  const evil = 'C:\\docs\\a.pdf; Remove-Item -Recurse C:\\';
  const cmd = buildOpenCommand({ platform: 'win32', mode: 'default', filePath: evil });
  assert.equal(cmd.command, 'powershell.exe');
  assert.equal(cmd.args.some((a) => a.includes(evil)), false);
  assert.deepEqual(cmd.env, { AGY_OW_TARGET: evil });
});

test('isRiskyLaunchTarget blocks executables/scripts but allows documents', () => {
  assert.equal(isRiskyLaunchTarget('/tmp/run.command', { platform: 'darwin' }), true);
  assert.equal(isRiskyLaunchTarget('/tmp/Evil.app', { platform: 'darwin' }), true);
  assert.equal(isRiskyLaunchTarget('C:\\x\\setup.EXE', { platform: 'win32' }), true);
  assert.equal(isRiskyLaunchTarget('C:\\x\\a.js', { platform: 'win32' }), true);
  assert.equal(isRiskyLaunchTarget('/tmp/a.js', { platform: 'darwin' }), false);
  assert.equal(isRiskyLaunchTarget('/tmp/app.desktop', { platform: 'linux' }), true);
  assert.equal(isRiskyLaunchTarget('/tmp/paper.pdf', { platform: 'darwin', fileMode: 0o100755 }), false);
  assert.equal(isRiskyLaunchTarget('/tmp/run', { platform: 'darwin', fileMode: 0o100755 }), true);
  assert.equal(isRiskyLaunchTarget('/tmp/notes', { platform: 'darwin', fileMode: 0o100644 }), false);
});

test('openFileExternally refuses to launch script files', async () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-risky-'));
  const file = join(base, 'payload.command');
  writeFileSync(file, 'echo hi');
  try {
    await assert.rejects(
      () => openFileExternally(file, { mode: 'default', platform: 'darwin' }),
      /Refusing to launch/
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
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

test('isAntigravityPageTarget accepts Antigravity page targets and rejects splash/iframe/devtools', () => {
  assert.equal(
    isAntigravityPageTarget({
      type: 'page',
      title: 'Antigravity',
      url: 'https://127.0.0.1:58644/c/abc',
      webSocketDebuggerUrl: 'ws://127.0.0.1:58642/devtools/page/1',
    }),
    true
  );
  assert.equal(
    isAntigravityPageTarget({
      type: 'page',
      title: 'Code Audit - agy_open_with - Antigravity',
      url: 'https://127.0.0.1:58644/c/abc?project=1',
      webSocketDebuggerUrl: 'ws://127.0.0.1:58642/devtools/page/9',
    }),
    true
  );
  assert.equal(
    isAntigravityPageTarget({
      type: 'page',
      title: 'My Vite App',
      url: 'http://localhost:5173/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:58642/devtools/page/10',
    }),
    false,
    'user localhost dev pages in the built-in browser must not receive the RPC binding'
  );
  assert.equal(
    isAntigravityPageTarget({
      type: 'page',
      title: 'Antigravity docs',
      url: 'https://antigravity.google/docs',
      webSocketDebuggerUrl: 'ws://127.0.0.1:58642/devtools/page/11',
    }),
    false
  );
  assert.equal(
    isAntigravityPageTarget({
      type: 'page',
      title: 'splash',
      url: 'data:text/html,<html></html>',
      webSocketDebuggerUrl: 'ws://127.0.0.1:58642/devtools/page/2',
    }),
    false
  );
  assert.equal(
    isAntigravityPageTarget({
      type: 'iframe',
      title: 'plugin://workspace-file-tree',
      url: 'plugin://workspace-file-tree--panel/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:58642/devtools/page/3',
    }),
    false
  );
});

test('scripts/install.mjs supports clean --copy and --link modes to a custom target', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-install-'));
  const copyTarget = join(base, 'copy-runtime');
  const linkTarget = join(base, 'link-runtime');
  try {
    const copyOut = JSON.parse(
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, 'scripts/install.mjs'), '--copy', '--no-start', '--target', copyTarget, '--json'],
        { encoding: 'utf8' }
      )
    );
    assert.equal(copyOut.ok, true);
    assert.equal(copyOut.action, 'copy');
    assert.equal(existsSync(join(copyTarget, 'src/core/open_with.mjs')), true);
    assert.equal(existsSync(join(copyTarget, 'src/bridge/bridge_daemon.mjs')), true);
    assert.equal(existsSync(join(copyTarget, 'src/bridge/menu_enhancer.js')), true);
    assert.equal(existsSync(join(copyTarget, 'STATE.md')), false);

    const linkOut = JSON.parse(
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, 'scripts/install.mjs'), '--link', '--no-start', '--target', linkTarget, '--json'],
        { encoding: 'utf8' }
      )
    );
    assert.equal(linkOut.ok, true);
    assert.equal(linkOut.action, 'link');
    assert.equal(lstatSync(linkTarget).isSymbolicLink(), true);
    assert.equal(linkOut.install.pointsToRepo, true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('scripts/install.mjs refuses to wipe the repo or unrelated non-empty directories', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-guard-'));
  const unrelated = join(base, 'my-stuff');
  mkdirSync(unrelated);
  writeFileSync(join(unrelated, 'keep.txt'), 'important');
  const run = (target) =>
    execFileSync(process.execPath, [join(REPO_ROOT, 'scripts/install.mjs'), '--copy', '--no-start', '--target', target, '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  try {
    assert.throws(() => run(unrelated), /Refusing to overwrite/);
    assert.equal(existsSync(join(unrelated, 'keep.txt')), true);
    assert.throws(() => run(REPO_ROOT), /Refusing to use/);
    assert.equal(existsSync(join(REPO_ROOT, 'package.json')), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('plugin.json and hooks.json are a valid Antigravity plugin bundle', () => {
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  const allowed = new Set(['name', 'description', 'logo', 'suggestedPrompts', 'displayName', 'version', 'author', 'homepage', 'repository', 'disabled']);
  assert.equal(manifest.name, 'agy-open-with');
  assert.equal(manifest.version, pkg.version, 'plugin.json and package.json versions must match');
  assert.deepEqual(Object.keys(manifest).filter((k) => !allowed.has(k)), []);
  assert.equal(existsSync(join(REPO_ROOT, manifest.logo)), true);

  const hooks = JSON.parse(readFileSync(join(REPO_ROOT, 'hooks.json'), 'utf8'));
  const handlers = hooks['agy-open-with-bridge'].SessionStart;
  assert.equal(handlers.length, 1);
  const script = handlers[0].command.replace(/^node\s+/, '');
  assert.equal(existsSync(join(REPO_ROOT, script)), true, `hook script missing: ${script}`);
});

test('ensure_daemon hook prints {} and never injects context', () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'agy-ow-state-'));
  // Point the lock at a live foreign pid with matching script/version so the hook takes the no-op path.
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  writeFileSync(
    join(stateDir, 'daemon.json'),
    JSON.stringify({ pid: process.pid === 1 ? 2 : 1, script: join(REPO_ROOT, 'src/bridge/bridge_daemon.mjs'), version: pkg.version })
  );
  try {
    const out = execFileSync(process.execPath, [join(REPO_ROOT, 'src/bridge/ensure_daemon.mjs')], {
      encoding: 'utf8',
      env: { ...process.env, AGY_OW_STATE_DIR: stateDir, HOME: stateDir },
      cwd: REPO_ROOT,
    });
    assert.equal(out, '{}');
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});
