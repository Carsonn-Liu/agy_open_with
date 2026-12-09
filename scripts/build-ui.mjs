#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const bundled = await esbuild.build({
  entryPoints: [join(ROOT, 'src', 'ui', 'app.js')],
  bundle: true,
  format: 'esm',
  minify: true,
  write: false,
  target: ['es2022'],
});

const jsCode = bundled.outputFiles[0].text;
const cssCode = readFileSync(join(ROOT, 'src', 'ui', 'styles.css'), 'utf8');
const template = readFileSync(join(ROOT, 'src', 'ui', 'template.html'), 'utf8');

const html = template
  .replace('/* __INLINE_CSS__ */', () => cssCode)
  .replace('/* __INLINE_JS__ */', () => jsCode);

mkdirSync(join(ROOT, 'dist'), { recursive: true });
const outPath = join(ROOT, 'dist', 'app.html');
writeFileSync(outPath, html, 'utf8');
console.log(`Built ${outPath} (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KiB)`);
