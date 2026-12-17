/**
 * KARIS — jana salinan frontend bagi satu persekitaran (Iterasi 5, PD-5-3 pilihan A).
 * Sumber tunggal: KOD/web (repo PROD karis-my.github.io). Salinan DEV: KOD/web-dev (repo karis-my-dev.github.io).
 *   node web/tools/build-web.js dev   → tulis KOD/web-dev (ENV DEV, API DEV, manifest "KARIS (DEV)", SW karis-dev-<v>)
 *   node web/tools/build-web.js prod  → tetapkan KOD/web sendiri kepada PROD (ENV PROD, manifest "KARIS", SW karis-prod-<v>)
 * Kedua-dua mod mengekalkan URL API kedua-dua persekitaran dalam config.js; hanya ENV menentukan yang digunakan.
 * .git sasaran TIDAK disentuh. Tiada rahsia dalam fail ini.
 */
const fs = require('fs'); const path = require('path');
const SRC = path.join(__dirname, '..');
const mode = process.argv[2];
if (!['dev', 'prod'].includes(mode)) { console.error('Guna: build-web.js dev|prod'); process.exit(2); }
const DST = mode === 'dev' ? path.join(SRC, '..', 'web-dev') : SRC;
const SKIP = new Set(['.git', 'node_modules', '.claude']);

function copyDir(a, b) {
  fs.mkdirSync(b, { recursive: true });
  for (const e of fs.readdirSync(a, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const pa = path.join(a, e.name), pb = path.join(b, e.name);
    if (e.isDirectory()) copyDir(pa, pb); else fs.copyFileSync(pa, pb);
  }
}
function cleanDst(b) { // buang fail lama (kecuali .git) supaya fail yang dipadam dalam sumber tidak tertinggal
  if (!fs.existsSync(b)) return;
  for (const e of fs.readdirSync(b, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    fs.rmSync(path.join(b, e.name), { recursive: true, force: true });
  }
}
function edit(file, pairs) {
  const p = path.join(DST, file); let t = fs.readFileSync(p, 'utf8');
  for (const [re, to] of pairs) { if (!re.test(t)) throw new Error(file + ': corak tiada ' + re); t = t.replace(re, to); }
  fs.writeFileSync(p, t);
}

if (mode === 'dev') { cleanDst(DST); copyDir(SRC, DST); }
const swVer = (fs.readFileSync(path.join(SRC, 'sw.js'), 'utf8').match(/var VERSION = 'karis-(?:shell|dev|prod)-([\d.]+)'/) || [])[1];
if (!swVer) throw new Error('Versi SW tidak dijumpai');
const DEV = mode === 'dev';
edit('js/config.js', [[/ENV: '(DEV|PROD)'/, "ENV: '" + (DEV ? 'DEV' : 'PROD') + "'"]]);
edit('sw.js', [[/var VERSION = 'karis-(shell|dev|prod)-[\d.]+'/, "var VERSION = 'karis-" + (DEV ? 'dev' : 'prod') + '-' + swVer + "'"]]);
edit('manifest.webmanifest', [
  [/"name": "[^"]*"/, '"name": "' + (DEV ? 'KARIS (DEV)' : 'KARIS') + '"'],
  [/"description": "[^"]*"/, '"description": "' + (DEV
    ? 'KARIS — sistem automasi dan pemantauan pembentukan karakter untuk guru. Persekitaran DEV, data rekaan. Bukan produk rasmi KPM.'
    : 'KARIS — sistem automasi dan pemantauan pembentukan karakter untuk guru. Bukan produk rasmi KPM.') + '"']
]);
edit('index.html', [[/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + (DEV
  ? 'KARIS — sistem automasi dan pemantauan pembentukan karakter untuk guru. Persekitaran DEV dengan data rekaan. Bukan produk rasmi KPM.'
  : 'KARIS — sistem automasi dan pemantauan pembentukan karakter untuk guru. Bukan produk rasmi KPM.') + '">']]);
if (DEV) edit('README.md', [[/\*\*https:\/\/karis-my\.github\.io\/\*\*/, '**https://karis-my-dev.github.io/** (DEV). Produksi: https://karis-my.github.io/'],
  [/check-pwa\.js https:\/\/karis-my\.github\.io\//g, 'check-pwa.js https://karis-my-dev.github.io/'],
  [/buka https:\/\/karis-my\.github\.io\//g, 'buka https://karis-my-dev.github.io/']]);
const cfg = fs.readFileSync(path.join(DST, 'js/config.js'), 'utf8');
if (!DEV && !/PROD: 'https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec'/.test(cfg)) throw new Error('URL API PROD belum ditetapkan dalam config.js');
console.log('build-web ' + mode + ' → ' + DST + ' (SW karis-' + (DEV ? 'dev' : 'prod') + '-' + swVer + ')');
