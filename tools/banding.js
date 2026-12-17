/**
 * Imej perbandingan Iterasi 5B: satu PNG bagi setiap skrin (Sebelum di atas, Selepas di bawah; 1440 / 820 / 375 px, skala 0.5,
 * dipotong pada 1800 px asal). Dirender oleh Chrome headless daripada HTML setempat; tiada pustaka.
 *   node tools/banding.js --base ../docs/tangkapan_5B [--only G1,S1]
 */
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = path.resolve(arg('base', path.join(__dirname, '..', '..', 'docs', 'tangkapan_5B')));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(BASE, 'banding'); fs.mkdirSync(OUT, { recursive: true });
const only = (arg('only', '') || '').split(',').filter(Boolean);
const layout = JSON.parse(fs.readFileSync(path.join(BASE, 'selepas', 'layout.json'), 'utf8'));
const names = {}; (layout.results || layout).forEach(r => { names[r.id] = r.name; });
const ids = Object.keys(names).filter(id => !only.length || only.includes(id)).sort();
const W = [1440, 820, 375]; const CAP = 1800;
const url = f => 'file:///' + f.replace(/\\/g, '/');
for (const id of ids) {
  const row = (lbl, dir) => '<div class="row"><div class="lbl">' + lbl + '</div>' + W.map(w => {
    const f = path.join(BASE, dir, id + '-' + w + '.png');
    return '<figure style="width:' + (w / 2) + 'px"><figcaption>' + w + ' px</figcaption><div class="frame">' + (fs.existsSync(f) ? '<img src="' + url(f) + '" width="' + (w / 2) + '">' : '<p>tiada</p>') + '</div></figure>';
  }).join('') + '</div>';
  const html = '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px;font:14px Segoe UI,Arial,sans-serif;background:#f4f3f8;color:#1e1b2e}' +
    'h1{font-size:18px;margin:0 0 12px}.row{display:flex;gap:16px;align-items:flex-start;margin-bottom:16px}.lbl{writing-mode:vertical-rl;transform:rotate(180deg);font-weight:700;font-size:16px}' +
    'figure{margin:0}figcaption{font-size:12px;color:#555;margin-bottom:4px}.frame{max-height:' + (CAP / 2) + 'px;overflow:hidden;border:1px solid #ccc;background:#fff}img{display:block}</style>' +
    '<h1>' + id + ' — ' + names[id] + ' (Iterasi 5B, data rekaan DEV)</h1>' + row('Sebelum', 'sebelum') + row('Selepas', 'selepas');
  const hf = path.join(OUT, id + '.html'); fs.writeFileSync(hf, html);
  const png = path.join(OUT, id + '.png');
  execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=1',
    '--window-size=1400,' + (CAP + 140), '--screenshot=' + png, url(hf)], { stdio: 'ignore' });
  fs.unlinkSync(hf);
  console.log(id + ' → ' + path.relative(BASE, png));
}
