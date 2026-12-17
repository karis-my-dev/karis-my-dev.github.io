/**
 * Semakan kontras WCAG bagi teks di atas gradien (Iterasi 1C).
 * Membaca token CSS berbentuk:
 *   --grad-<nama>-stops: #RRGGBB 0%, #RRGGBB 55%, #RRGGBB 100%;   /* teks: #FFFFFF; min: 4.5 *\/
 * daripada css/app.css, kemudian mengira warna gradien pada setiap 1% dengan interpolasi OKLCH
 * (sama seperti `linear-gradient(… in oklch, …)` dalam pelayar) dan juga sRGB (fallback),
 * dan melaporkan nisbah kontras terendah terhadap warna teks yang dinyatakan.
 *   node tools/check-contrast.js [css/app.css]
 */
const fs = require('fs');
const path = require('path');
const file = process.argv[2] || path.join(__dirname, '..', 'css', 'app.css');
const css = fs.readFileSync(file, 'utf8');

const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const toLin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toGam = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const lum = rgb => { const [r, g, b] = rgb.map(toLin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function rgb2oklch(rgb) {
  const [r, g, b] = rgb.map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}
function oklch2rgb([L, C, h]) {
  const A = C * Math.cos(h * Math.PI / 180), B = C * Math.sin(h * Math.PI / 180);
  const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s = Math.pow(L - 0.0894841775 * A - 1.2914855480 * B, 3);
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return [r, g, b].map(c => Math.min(1, Math.max(0, toGam(c))));
}
const mixOklch = (a, b, t) => {
  let dh = b[2] - a[2]; if (dh > 180) dh -= 360; if (dh < -180) dh += 360; // lengkok hue terpendek
  return oklch2rgb([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] + dh * t + 360) % 360]);
};
const mixSrgb = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t); // interpolasi lalai pelayar (ruang sRGB gamma)
const hex = rgb => '#' + rgb.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();

const re = /--grad-([a-z0-9-]+)-stops:\s*([^;]+);\s*\/\*\s*teks:\s*(#[0-9A-Fa-f]{6})\s*;\s*min:\s*([\d.]+)\s*\*\//g;
let m, fail = 0, n = 0;
while ((m = re.exec(css))) {
  n++;
  const name = m[1], text = hex2rgb(m[3]), need = Number(m[4]);
  const stops = m[2].split(',').map(s => s.trim().split(/\s+/)).map(([c, p]) => ({ rgb: hex2rgb(c), p: parseFloat(p) / 100 }));
  const res = {};
  for (const mode of ['oklch', 'srgb']) {
    let min = Infinity, at = 0, col = null;
    for (let i = 0; i <= 100; i++) {
      const t = i / 100; let k = 0;
      while (k < stops.length - 2 && t > stops[k + 1].p) k++;
      const a = stops[k], b = stops[k + 1];
      const u = b.p === a.p ? 0 : Math.min(1, Math.max(0, (t - a.p) / (b.p - a.p)));
      const c = mode === 'oklch' ? mixOklch(rgb2oklch(a.rgb), rgb2oklch(b.rgb), u) : mixSrgb(a.rgb, b.rgb, u);
      const r = contrast(c, text);
      if (r < min) { min = r; at = i; col = c; }
    }
    res[mode] = { min, at, col };
  }
  const worst = Math.min(res.oklch.min, res.srgb.min);
  const ok = worst >= need;
  if (!ok) fail++;
  console.log((ok ? 'LULUS ' : 'GAGAL ') + name.padEnd(12) + ' teks ' + m[3] + ' — terendah OKLCH ' + res.oklch.min.toFixed(2) + ':1 (' + res.oklch.at + '%, ' + hex(res.oklch.col) + '), sRGB ' +
    res.srgb.min.toFixed(2) + ':1 (' + res.srgb.at + '%) · hentian: ' + stops.map(s => hex(s.rgb) + ' ' + contrast(s.rgb, text).toFixed(2)).join(' | ') + ' · perlu ≥ ' + need);
}
if (!n) { console.log('Tiada token --grad-*-stops ditemui.'); process.exit(1); }
console.log('\nJUMLAH: ' + n + ' gradien, ' + (n - fail) + ' lulus, ' + fail + ' gagal');
process.exit(fail ? 1 : 0);
