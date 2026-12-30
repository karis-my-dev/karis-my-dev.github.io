/**
 * Semakan kebolehpasangan PWA mengikut kriteria pemasangan Chrome (setara Lighthouse PWA yang telah dibuang
 * dalam Lighthouse 12; PD-1B-7), ditambah semakan keselamatan statik frontend.
 *   node tools/check-pwa.js                 → semak fail tempatan
 *   node tools/check-pwa.js https://…/      → semak juga tapak yang diterbitkan (HTTPS, jenis MIME, saiz ikon)
 * Kriteria Chrome: dihidangkan melalui HTTPS; manifest dengan name/short_name, icons 192 dan 512 px,
 * start_url, display standalone/fullscreen/minimal-ui, prefer_related_applications bukan true;
 * service worker berdaftar dengan pengendali fetch.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const base = process.argv[2];
const out = [];
const rec = (id, name, pass, detail) => { out.push({ id, name, pass: !!pass }); console.log((pass ? 'LULUS ' : 'GAGAL ') + id + ' ' + name + (detail ? ' — ' + detail : '')); };
const read = p => fs.readFileSync(path.join(ROOT, p));
const pngSize = b => (b.readUInt32BE(0) === 0x89504e47 ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null);

(async () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  rec('M1', 'manifest: name dan short_name', m.name && m.short_name, m.name + ' / ' + m.short_name);
  rec('M2', 'manifest: start_url dan scope', !!m.start_url && !!m.scope, m.start_url + ' / ' + m.scope);
  rec('M3', 'manifest: display standalone', ['standalone', 'fullscreen', 'minimal-ui'].includes(m.display), m.display);
  rec('M4', 'manifest: prefer_related_applications bukan true', m.prefer_related_applications !== true);
  const icons = m.icons.map(i => { const s = pngSize(read(i.src)); return Object.assign({}, i, { real: s ? s.w + 'x' + s.h : '?' }); });
  rec('M5', 'ikon 192 px dan 512 px (purpose any) wujud dan saiz sebenar sepadan', ['192x192', '512x512'].every(sz => icons.some(i => i.sizes === sz && i.real === sz && /any/.test(i.purpose || 'any'))), icons.map(i => i.src + '=' + i.real).join(', '));
  rec('M6', 'ikon maskable 192/512 (Android)', ['192x192', '512x512'].every(sz => icons.some(i => i.sizes === sz && i.real === sz && /maskable/.test(i.purpose || ''))));
  rec('M7', 'theme_color dan background_color', !!m.theme_color && !!m.background_color);
  const html = read('index.html').toString();
  rec('H1', 'index.html memaut manifest', /<link rel="manifest" href="manifest.webmanifest">/.test(html));
  rec('H2', 'iOS: apple-touch-icon 180 dan meta apple-mobile-web-app', /apple-touch-icon/.test(html) && /apple-mobile-web-app-capable/.test(html) && pngSize(read('icons/apple-touch-icon-180.png')).w === 180);
  const sw = read('sw.js').toString();
  rec('W1', 'service worker mempunyai pengendali fetch', /addEventListener\('fetch'/.test(sw));
  rec('W2', 'service worker tidak mengendalikan POST/rentas asal (data tidak dicache)', /req\.method !== 'GET'\) return/.test(sw) && /url\.origin !== self\.location\.origin\) return/.test(sw));
  const shell = (sw.match(/var SHELL = \[([\s\S]*?)\];/) || [])[1] || '';
  const shellFiles = [...shell.matchAll(/'([^']+)'/g)].map(x => x[1]).filter(x => x !== './');
  const missing = shellFiles.filter(f => !fs.existsSync(path.join(ROOT, f)));
  rec('W3', 'setiap fail SHELL wujud (dan hanya fail statik)', !missing.length && shellFiles.every(f => /\.(html|css|js|woff2|svg|png|webmanifest)$/.test(f)), missing.join(', '));
  rec('W4', 'app.js mendaftar sw.js', /serviceWorker\.register\('sw\.js'/.test(read('js/app.js').toString()));
  // Keselamatan statik
  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  rec('C1', "CSP meta: script-src 'self' sahaja; tiada unsafe-inline/unsafe-eval", /script-src 'self';/.test(csp) && !/unsafe-/.test(csp));
  rec('C2', 'CSP: tiada domain fon/gaya luar (font-src/style-src self)', /font-src 'self';/.test(csp) && /style-src 'self';/.test(csp) && !/googleapis|gstatic/.test(html + read('css/app.css')));
  rec('C3', 'Tiada skrip sebaris, pengendali sebaris atau atribut style dalam HTML', !/<script(?![^>]*src=)[^>]*>/.test(html) && !/\son[a-z]+=/i.test(html) && !/style="/.test(html + read('js/app.js') + read('js/ui.js')));
  const js = ['js/app.js', 'js/api.js', 'js/gilir.js', 'js/ui.js', 'js/config.js', 'sw.js'].map(f => read(f).toString()).join('\n');
  const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // P1: localStorage dibenarkan HANYA dalam dua fungsi lsGet/lsSet (bahagian "Peranti", app.js); IndexedDB tidak pernah.
  rec('C4', 'localStorage hanya dalam lsGet/lsSet; tiada IndexedDB (komen diabaikan)', !/\bindexedDB\b/.test(code) && !/\blocalStorage\b/.test(code.replace(/function ls[GS]et\([^\n]*/g, '')));
  rec('C5', "Token dihantar dalam badan; credentials 'omit'; text/plain", /credentials: 'omit'/.test(js) && /text\/plain/.test(js) && !/Authorization/.test(js));
  rec('C6', 'Semakan anti-bingkai wujud', /window\.top !== window\.self/.test(js) && /html\.pending \{ visibility: hidden/.test(read('css/app.css').toString()));
  const licences = ['fonts/OFL-Inter.txt', 'fonts/OFL-PlusJakartaSans.txt'].every(f => /SIL Open Font License/.test(read(f).toString()));
  rec('L1', 'Fail lesen OFL bersama fon', licences);

  if (base) {
    const u = new URL(base);
    rec('N1', 'Tapak dihidangkan melalui HTTPS', u.protocol === 'https:');
    for (const [p, re] of [['', /text\/html/], ['manifest.webmanifest', /json|manifest/], ['sw.js', /javascript/], ['fonts/inter-latin.woff2', /woff2|octet/], ['icons/icon-512.png', /image\/png/]]) {
      const r = await fetch(new URL(p, base));
      rec('N:' + (p || '/'), 'GET ' + (p || '/') + ' → 200 dengan jenis betul', r.ok && re.test(r.headers.get('content-type') || ''), r.status + ' ' + r.headers.get('content-type'));
    }
    const r = await fetch(new URL('.claude/launch.json', base));
    rec('N9', 'Fail tempatan (.claude) tidak diterbitkan', r.status === 404, String(r.status));
  }
  const fail = out.filter(x => !x.pass).length;
  console.log('\nJUMLAH: ' + out.length + ' semakan, ' + (out.length - fail) + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
})();
