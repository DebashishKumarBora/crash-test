// Builds the website into dist/site and the command line tool into dist/cli.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'dist/site');
fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
fs.mkdirSync(site, { recursive: true });

const common = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning', loader: { '.json': 'json' } };
await build({ ...common, entryPoints: [path.join(root, 'src/app/main.ts')], outfile: path.join(site, 'app.js'), format: 'esm', target: ['es2022', 'chrome111', 'firefox115', 'safari16.4'], sourcemap: false, define: { PREVIEW: process.argv.includes('--preview') ? JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).homepage) : 'false' } });
if (fs.existsSync(path.join(root, 'src/cli/main.ts'))) {
  await build({ ...common, entryPoints: [path.join(root, 'src/cli/main.ts')], outfile: path.join(root, 'dist/cli/crash-test.mjs'), format: 'esm', platform: 'node', target: 'node22', banner: { js: '#!/usr/bin/env node' } });
  fs.chmodSync(path.join(root, 'dist/cli/crash-test.mjs'), 0o755);
}

// The stylesheet is copied with comments and spare spaces removed.
const css = fs.readFileSync(path.join(root, 'app/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n+/g, '\n');
const stamp = Date.now().toString(36);
fs.writeFileSync(path.join(site, 'app.css'), css);
const html = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8').replace('href="app.css"', 'href="app.css?v=' + stamp + '"').replace('src="app.js"', 'src="app.js?v=' + stamp + '"');
fs.writeFileSync(path.join(site, 'index.html'), html);
for (const f of ['icon.svg', 'preview.jpg']) if (fs.existsSync(path.join(root, 'app', f))) fs.copyFileSync(path.join(root, 'app', f), path.join(site, f));
fs.cpSync(path.join(root, 'app/fonts'), path.join(site, 'fonts'), { recursive: true });
fs.writeFileSync(path.join(site, '.nojekyll'), '');
const kb = (f) => Math.round(fs.statSync(f).size / 1024) + ' KB';
console.log('Built dist/site: app.js ' + kb(path.join(site, 'app.js')) + ', app.css ' + kb(path.join(site, 'app.css')));
