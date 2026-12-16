/**
 * Builds the static demo: one folder you can serve anywhere (a static host, a
 * CDN, or `python3 -m http.server`) with no server code at all.
 *
 *   npm run demo:static            -> demo/browser/out
 *   node demo/browser/build.mjs <dir>
 *
 * What lands in the output:
 *   index.html, style.css, app.js   the same page the Node demo serves
 *   bridge.js                       esbuild bundle: the Worker + the sql.js D1 shim
 *   sql-wasm.js                     sql.js glue (SQLite in WebAssembly)
 *   sql-wasm.wasm.js                the WebAssembly binary, base64-encoded
 *   migration.sql                   the schema, fetched by the bridge at boot
 */

import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const out = process.argv[2] ?? 'demo/browser/out';

await mkdir(out, { recursive: true });

await build({
  entryPoints: ['demo/browser/bridge.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  outfile: join(out, 'bridge.js'),
  logLevel: 'info',
});

for (const file of ['style.css', 'app.js']) {
  await copyFile(join('demo/public', file), join(out, file));
}

const html = await readFile('demo/public/index.html', 'utf8');
const withScripts = html.replace(
  '<script src="app.js"></script>',
  '<script src="sql-wasm.js"></script>\n    <script src="sql-wasm.wasm.js"></script>\n    <script src="bridge.js"></script>\n    <script src="app.js"></script>',
);
if (withScripts === html) throw new Error('index.html no longer loads app.js the way the build expects');
await writeFile(join(out, 'index.html'), withScripts);

// Every migration, in order, as one script the page can run at boot.
const migrations = ['0001_init.sql', '0002_calendar.sql'];
const schema = (
  await Promise.all(migrations.map((file) => readFile(join('migrations', file), 'utf8')))
).join('\n');
await writeFile(join(out, 'migration.sql'), schema);
await copyFile('node_modules/sql.js/dist/sql-wasm.js', join(out, 'sql-wasm.js'));

// The WebAssembly binary ships base64-encoded inside a JS file: static hosts and
// the Hub's git endpoint both take text without special-casing a .wasm file, and
// the page turns it back into a blob URL at boot.
const wasm = await readFile('node_modules/sql.js/dist/sql-wasm.wasm');
await writeFile(join(out, 'sql-wasm.wasm.js'), `window.__sqlWasmBase64 = "${wasm.toString('base64')}";\n`);

console.log(`static demo written to ${out}`);
