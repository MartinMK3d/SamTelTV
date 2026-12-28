// Checks the TV app and copies it into dist/ (the folder that goes onto the TV).
// It doesn't sign or package: that needs Samsung's Tizen Studio (see README.md).
import { readFileSync, mkdirSync, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = ['index.html', 'config.xml', 'icon.png', 'css/style.css',
  'js/config.js', 'js/mechanics.js', 'js/demo-data.js', 'js/api.js', 'js/pairing.js', 'js/keys.js', 'js/player.js', 'js/focus.js', 'js/app.js',
  'vendor/hls-1.7.4.min.js', 'vendor/hls-LICENSE.txt',
  'vendor/shaka-player-4.15.67.compiled.js', 'vendor/shaka-LICENSE.txt'];

let problems = 0;
if (!existsSync(join(root, 'icon.png'))) execFileSync(process.execPath, [join(root, 'tools/make-icon.mjs')], { stdio: 'inherit' });

for (const f of files) {
  const p = join(root, f);
  if (!existsSync(p)) { console.error('missing', f); problems++; continue; }
  if (f.endsWith('.js')) {
    try { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); }
    catch (e) { console.error('script error in', f, '\n' + e.stderr.toString()); problems++; }
  }
}

// Every script the page loads must exist, and config.xml must name the start page and icon.
const html = readFileSync(join(root, 'index.html'), 'utf8');
for (const m of html.matchAll(/(?:src|href)="([^"$:]+\.(?:js|css))"/g)) {
  if (!existsSync(join(root, m[1]))) { console.error('index.html points at a missing file:', m[1]); problems++; }
}
const xml = readFileSync(join(root, 'config.xml'), 'utf8');
if (!/<content src="index.html"\/>/.test(xml) || !/<icon src="icon.png"\/>/.test(xml)) { console.error('config.xml lacks content or icon'); problems++; }
const application = /<tizen:application\b[^>]*\bid="([^"]+)"[^>]*\bpackage="([^"]+)"/.exec(xml);
if (!application || !/^[A-Za-z0-9]{10}$/.test(application[2]) ||
    !application[1].startsWith(application[2] + '.') ||
    !/^[A-Za-z0-9]{1,52}$/.test(application[1].slice(application[2].length + 1))) {
  console.error('config.xml needs a 10-character alphanumeric package ID and a matching application ID');
  problems++;
}
const opens = (xml.match(/<widget\b/g) || []).length, closes = (xml.match(/<\/widget>/g) || []).length;
if (opens !== 1 || closes !== 1) { console.error('config.xml is not well formed'); problems++; }

if (problems) { console.error(problems + ' problem(s)'); process.exit(1); }
execFileSync(process.execPath, [join(root, 'tools/check.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [join(root, 'tools/check-shaka-player.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [join(root, 'tools/check-pairing.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [join(root, 'tools/check-focus.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [join(root, 'tools/check-render.mjs')], { stdio: 'inherit' });

const out = join(root, 'dist');
for (const f of files) { mkdirSync(dirname(join(out, f)), { recursive: true }); copyFileSync(join(root, f), join(out, f)); }
let size = 0;
const walk = (d) => readdirSync(d).forEach((n) => { const p = join(d, n); const s = statSync(p); if (s.isDirectory()) walk(p); else size += s.size; });
walk(out);
console.log('OK: ' + files.length + ' files checked and copied to dist/ (' + size + ' bytes)');
