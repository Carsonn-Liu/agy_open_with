import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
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
import { isAntigravityPageTarget, parseDevToolsPortFile } from '../src/bridge/bridge_daemon.mjs';
import { isPluginActive, truncateLogIfOversized, shouldShowCdpNotice, markCdpNoticeShown, nextUnreachableDelay, isChuanbanInstalled, CDP_NOTICE_INTERVAL_MS } from '../src/bridge/runtime.mjs';
import { addCdpFlagToExec, removeCdpFlagFromExec, buildMacLauncherScript, buildWindowsShortcutScript, CDP_FLAG } from '../scripts/enable_cdp.mjs';
import { LocalWebSocket } from '../src/bridge/ws_client.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('normalizePath handles file:// URIs and plain paths', () => {
  if (process.platform === 'win32') {
    const p = normalizePath('file:///C:/tmp/hello%20world.pdf');
    assert.equal(p, 'C:\\tmp\\hello world.pdf');
  } else {
    const p = normalizePath('file:///tmp/hello%20world.pdf');
    assert.equal(p, '/tmp/hello world.pdf');
  }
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
  let symlinkCreated = false;
  try {
    symlinkSync(outsideFile, escapeLink);
    symlinkCreated = true;
  } catch (err) {
    if (process.platform !== 'win32' || err?.code !== 'EPERM') throw err;
  }

  try {
    const ok = validateTargetPath(insideFile, { allowedRoots: [ws] });
    assert.equal(ok.isDirectory, false);
    assert.equal(isPathInsideRoots(insideFile, [ws]), true);

    assert.throws(
      () => validateTargetPath(outsideFile, { allowedRoots: [ws] }),
      /outside allowed workspace roots/
    );
    if (symlinkCreated) {
      assert.throws(
        () => validateTargetPath(escapeLink, { allowedRoots: [ws] }),
        /outside allowed workspace roots/
      );
    }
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
    assert.equal(existsSync(join(copyTarget, 'sidecars/bridge/sidecar.json')), true);
    assert.equal(existsSync(join(copyTarget, 'sidecars/bridge/main.mjs')), true);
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

test('plugin.json and sidecars/bridge/sidecar.json are a valid headless sidecar plugin bundle', () => {
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  const allowed = new Set(['name', 'description', 'logo', 'suggestedPrompts', 'displayName', 'version', 'author', 'homepage', 'repository', 'disabled']);
  assert.equal(manifest.name, 'agy-open-with');
  assert.equal(manifest.version, pkg.version, 'plugin.json and package.json versions must match');
  assert.deepEqual(Object.keys(manifest).filter((k) => !allowed.has(k)), []);
  assert.equal(existsSync(join(REPO_ROOT, manifest.logo)), true);

  const sidecarDir = join(REPO_ROOT, 'sidecars', 'bridge');
  const sidecar = JSON.parse(readFileSync(join(sidecarDir, 'sidecar.json'), 'utf8'));
  assert.equal(sidecar.command, 'node');
  assert.equal(sidecar.has_web_ui, false);
  assert.equal(sidecar.restart_policy, 'always');
  assert.equal(existsSync(join(sidecarDir, sidecar.args[0])), true);
  assert.equal(existsSync(join(REPO_ROOT, 'hooks.json')), false);
});

test('parseDevToolsPortFile extracts port and optional browser WebSocket path', () => {
  assert.deepEqual(
    parseDevToolsPortFile('51656\n/devtools/browser/abc-123\n'),
    { port: '51656', browserWsUrl: 'ws://127.0.0.1:51656/devtools/browser/abc-123' }
  );
  assert.deepEqual(
    parseDevToolsPortFile('58642\r\n'),
    { port: '58642', browserWsUrl: null }
  );
  assert.equal(parseDevToolsPortFile('not-a-port\n'), null);
});

test('isPluginActive detects uninstall and disabled state in config.json', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-active-'));
  const pluginDir = join(base, 'agy-open-with');
  const cfgPath = join(base, 'config.json');
  mkdirSync(pluginDir, { recursive: true });
  try {
    assert.deepEqual(isPluginActive(pluginDir, { configPath: cfgPath }), { active: false, reason: 'uninstalled' });

    writeFileSync(join(pluginDir, 'plugin.json'), '{"name":"agy-open-with"}');
    assert.deepEqual(isPluginActive(pluginDir, { configPath: cfgPath }), { active: true });

    writeFileSync(cfgPath, JSON.stringify({ plugins: { 'agy-open-with': { enabled: false } } }));
    assert.deepEqual(isPluginActive(pluginDir, { configPath: cfgPath }), { active: false, reason: 'disabled' });

    writeFileSync(cfgPath, JSON.stringify({ plugins: { 'agy-open-with': { enabled: true } } }));
    assert.deepEqual(isPluginActive(pluginDir, { configPath: cfgPath }), { active: true });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('truncateLogIfOversized resets files exceeding the limit', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-log-'));
  const logFile = join(base, 'bridge.log');
  try {
    writeFileSync(logFile, 'x'.repeat(200));
    truncateLogIfOversized(logFile, 500);
    assert.equal(statSync(logFile).size, 200);

    truncateLogIfOversized(logFile, 100);
    assert.equal(statSync(logFile).size, 0);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('LocalWebSocket handles handshake, short & >65KB messages, fragments, and ping/pong', async () => {
  const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
  const makeServerFrame = (opcode, payload, fin = true) => {
    const len = payload.length;
    let hdr;
    if (len < 126) {
      hdr = Buffer.from([(fin ? 0x80 : 0) | opcode, len]);
    } else if (len < 65536) {
      hdr = Buffer.alloc(4);
      hdr[0] = (fin ? 0x80 : 0) | opcode;
      hdr[1] = 126;
      hdr.writeUInt16BE(len, 2);
    } else {
      hdr = Buffer.alloc(10);
      hdr[0] = (fin ? 0x80 : 0) | opcode;
      hdr[1] = 127;
      hdr.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([hdr, payload]);
  };

  let gotPong = false;
  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}${WS_GUID}`).digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) break;
          len = buf.readUInt16BE(2);
          off = 4;
        } else if (len === 127) {
          if (buf.length < 10) break;
          len = Number(buf.readBigUInt64BE(2));
          off = 10;
        }
        if (buf.length < off + 4 + len) break;
        const mask = buf.subarray(off, off + 4);
        const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        buf = buf.subarray(off + 4 + len);
        if (opcode === 0xA) {
          gotPong = payload.toString('utf8') === 'hb';
        } else if (opcode === 0x1) {
          const text = payload.toString('utf8');
          if (text === 'frag') {
            socket.write(makeServerFrame(0x1, Buffer.from('part-1+'), false));
            socket.write(makeServerFrame(0x9, Buffer.from('hb'), true)); // interleaved PING
            socket.write(makeServerFrame(0x0, Buffer.from('part-2'), true));
          } else {
            socket.write(makeServerFrame(0x1, payload, true));
          }
        } else if (opcode === 0x8) {
          socket.end(makeServerFrame(0x8, Buffer.alloc(0), true));
        }
      }
    });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const ws = new LocalWebSocket(`ws://127.0.0.1:${port}/devtools/page/test`);
    const recv = [];
    let waiter = null;
    const nextMsg = () =>
      recv.length > 0 ? Promise.resolve(recv.shift()) : new Promise((r) => { waiter = r; });

    ws.addEventListener('message', (ev) => {
      if (waiter) {
        const w = waiter;
        waiter = null;
        w(ev.data);
      } else {
        recv.push(ev.data);
      }
    });

    await new Promise((res, rej) => {
      ws.addEventListener('open', res);
      ws.addEventListener('error', (e) => rej(new Error(e.message)));
    });

    ws.send('hello');
    assert.equal(await nextMsg(), 'hello');

    const big = 'A'.repeat(70_000);
    ws.send(big);
    assert.equal(await nextMsg(), big);

    ws.send('frag');
    assert.equal(await nextMsg(), 'part-1+part-2');

    const closed = new Promise((r) => ws.addEventListener('close', r));
    ws.close();
    await closed;
    assert.equal(gotPong, true);
  } finally {
    server.close();
  }
});

test('enable_cdp: .desktop Exec rewriting is idempotent and reversible', () => {
  assert.equal(addCdpFlagToExec('/opt/antigravity/antigravity %U'), `/opt/antigravity/antigravity ${CDP_FLAG} %U`);
  assert.equal(addCdpFlagToExec('"/opt/Anti Gravity/antigravity" --foo'), `"/opt/Anti Gravity/antigravity" ${CDP_FLAG} --foo`);
  const once = addCdpFlagToExec('antigravity %F');
  assert.equal(addCdpFlagToExec(once), once, 'adding twice must not duplicate the flag');
  assert.equal(removeCdpFlagFromExec(once), 'antigravity %F');
});

test('enable_cdp: macOS launcher script embeds paths as safe literals and asks before restarting', () => {
  const script = buildMacLauncherScript({ appPath: '/Applications/Anti"gravity.app', bundleId: 'com.google.antigravity' });
  assert.match(script, /set appPath to "\/Applications\/Anti\\"gravity\.app"/);
  assert.match(script, /display dialog/);
  assert.match(script, /--remote-debugging-port=0/);
  assert.match(script, /quoted form of appPath/);
});

test('enable_cdp: Windows shortcut script only touches Antigravity.exe and avoids the $args automatic variable', () => {
  for (const mode of ['add', 'remove']) {
    const ps = buildWindowsShortcutScript(mode);
    assert.equal(ps.includes(String.raw`'(?i)\\Antigravity\.exe$'`), true);
    assert.equal(/\$args\b/.test(ps), false);
  }
  assert.match(buildWindowsShortcutScript('add'), /--remote-debugging-port=0/);
});

test('remote-debugging notice: at most once per day, opt-out, and backoff caps at 60s', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-ow-notice-'));
  const noticePath = join(base, 'cdp_notice.json');
  try {
    assert.equal(shouldShowCdpNotice({ noticePath, env: {} }), true);
    markCdpNoticeShown({ now: 1_000, noticePath });
    assert.equal(shouldShowCdpNotice({ now: 1_000 + 60_000, noticePath, env: {} }), false);
    assert.equal(shouldShowCdpNotice({ now: 1_000 + CDP_NOTICE_INTERVAL_MS, noticePath, env: {} }), true);
    assert.equal(shouldShowCdpNotice({ noticePath: join(base, 'missing.json'), env: { AGY_OW_NO_NOTIFY: '1' } }), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
  const seq = [0];
  for (let i = 0; i < 8; i++) seq.push(nextUnreachableDelay(seq[seq.length - 1]));
  assert.deepEqual(seq.slice(1), [3500, 7000, 14000, 28000, 56000, 60000, 60000, 60000]);
});

test('isChuanbanInstalled detects the theme patch daemon', () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-ow-home-'));
  try {
    assert.equal(isChuanbanInstalled(home), false);
    mkdirSync(join(home, '.gemini', 'antigravity', 'theme-patch', 'core'), { recursive: true });
    writeFileSync(join(home, '.gemini', 'antigravity', 'theme-patch', 'core', 'daemon.mjs'), '');
    assert.equal(isChuanbanInstalled(home), true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
