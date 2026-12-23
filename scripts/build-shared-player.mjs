// Builds src/vendor/shared-player.html: the recording viewer, its styles and its code in ONE page, with a
// marker where src/lib/shared-export.js puts a recording's data. The extension fills the marker and saves
// the result, so a recording can be opened by double-click with no extension. Run `npm run shared`.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const read = p => readFileSync(p, 'utf8');
const MARKER = '<!--FW_DATA-->';

// The viewer reads recordings from IndexedDB; here they are in the page.
const memoryStore = {
  name: 'memory-store',
  setup(b) {
    b.onResolve({ filter: /recording-store\.js$/ }, () => ({ path: new URL('../src/share/memory-store.js', import.meta.url).pathname }));
  },
};

const { outputFiles } = await build({
  entryPoints: ['src/share/player-entry.js'],
  bundle: true,
  write: false,
  format: 'iife',
  minify: true,
  target: 'chrome110',
  legalComments: 'none',
  plugins: [memoryStore],
});
// Inside an inline script "</script" and "<!--" end or confuse the script; \x2f and \x21 are the same text in a string.
const js = outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\x21--');

const css = ['src/panel/panel.css', 'src/panel/rich-text.css', 'src/vendor/rrweb.css', 'src/recordings/viewer.css', 'src/recordings/home.css', 'src/share/shared.css']
  .map(read).join('\n').replace(/<\/style/gi, '<\\/style');

// The viewer page's own markup, without its extension-only script.
const html = read('src/recordings/viewer.html');
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script src="../content/desk-bar.js">')).trim();

writeFileSync('src/vendor/shared-player.html', `<!doctype html>
<html lang="en" data-mode="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fetchwing recording</title>
<style>${css}</style>
</head>
<body>
${body}
${MARKER}
<script>${js}</script>
</body>
</html>
`);
console.log('src/vendor/shared-player.html');
