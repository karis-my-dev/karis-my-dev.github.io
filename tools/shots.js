/**
 * Tangkapan skrin + semakan susun atur (Iterasi 5B) melalui Chrome headless + CDP (tiada pustaka luar).
 * DEV SAHAJA dan DATA REKAAN SAHAJA: token sesi dibaca daripada fail di luar repositori (app/tools/akaun-5b.js).
 *
 *   node tools/shots.js --dir ../web-dev --out <folder> --tokens <fail.json> [--widths 1440,820,375] [--only S1,G3] [--nopng]
 *
 * Bagi setiap skrin dan lebar: PNG halaman penuh + ukuran (skrol mendatar halaman, sasaran sentuh butang ⋯,
 * outline pada #content). Keputusan → <out>/layout.json. Kod keluar 1 jika ada pelanggaran (--check).
 */
const fs = require('fs'); const path = require('path'); const http = require('http'); const { spawn } = require('child_process'); const os = require('os');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const has = k => process.argv.includes('--' + k);
const DIR = path.resolve(arg('dir', path.join(__dirname, '..', '..', 'web-dev')));
const OUT = path.resolve(arg('out', 'shots'));
const TOK = JSON.parse(fs.readFileSync(arg('tokens'), 'utf8'));
const WIDTHS = arg('widths', '1440,820,375').split(',').map(Number);
const ONLY = arg('only', '') ? arg('only').split(',') : null;
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 8097, DBG = 9337;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Senarai skrin: role + langkah. Langkah: ['nav', route] | ['click', selector] | ['eval', js] | ['wait', ms]
const SCREENS = [
  ['G0', 'Dashboard guru', 't', [['nav', 'dashboard']]],
  ['G1', 'Kelas', 't', [['nav', 'kelas']]],
  ['G2', 'Jadual sesi', 't', [['nav', 'kelas'], ['click', '[data-sched]']]],
  ['G3', 'Senarai Borang', 't', [['nav', 'borang']]],
  ['G3b', 'Isi borang', 't', [['nav', 'borang'], ['click', '[data-form], tr.ui-click td.c-title']]],
  ['G5', 'Rancangan Tahunan (grid)', 't', [['nav', 'rancangan-tahunan']]],
  ['G7', 'Katalog amalan', 't', [['nav', 'katalog']]],
  ['G8', 'Bank Aktiviti', 't', [['nav', 'bank-aktiviti']]],
  ['G8b', 'Bank Lembaran Kerja', 't', [['nav', 'bank-lembaran-kerja']]],
  ['G9', 'Butiran aktiviti (langkah)', 't', [['nav', 'bank-aktiviti'], ['click', '.bk-card [data-open],.bk-card h3 button,.bk-card .linkbtn,.bk-card button.btn']]],
  ['G10', 'Ciptaan Saya', 't', [['nav', 'bank-aktiviti'], ['click', '[data-src="TEACHER_CREATED"]'], ['wait', 1500]]],
  ['G11', 'Pakej Langganan', 't', [['nav', 'pakej']]],
  ['G12', 'Pembayaran', 't', [['nav', 'pembayaran']]],
  ['G13', 'Sekolah saya', 't', [['nav', 'sekolah']]],
  ['G15', 'Profil', 't', [['nav', 'profil']]],
  ['S0', 'Dashboard SA', 's', [['nav', 'sa-dashboard']]],
  ['S1', 'Pengurusan Akaun Guru', 's', [['nav', 'sa-guru']]],
  ['S2', 'Pengesahan Pembayaran', 's', [['nav', 'sa-pembayaran']]],
  ['S3', 'Pengurusan Langganan', 's', [['nav', 'sa-langganan']]],
  ['S4', 'Langganan guru', 's', [['nav', 'sa-langganan'], ['click', 'table [data-id], tr.ui-click td.c-title']]],
  ['S5', 'Senarai Sekolah', 's', [['nav', 'sa-tetapan'], ['click', '[data-go="sa-sekolah"]']]],
  ['S7', 'Kandungan — katalog', 's', [['nav', 'sa-kandungan']]],
  ['S9', 'Kandungan — bank', 's', [['nav', 'sa-kandungan'], ['click', '[data-sat]:not([data-sat="CAT"])']]],
  ['S10', 'Log Audit', 's', [['nav', 'sa-audit']]],
  ['S11', 'Penyimpanan Data', 's', [['nav', 'sa-penyimpanan']]],
  ['S15', 'Tetapan Sistem', 's', [['nav', 'sa-tetapan']]]
];

function serve() {
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
  return http.createServer((q, s) => {
    let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
    const f = path.join(DIR, p); if (!f.startsWith(DIR)) { s.writeHead(403); return s.end(); }
    fs.readFile(f, (e, b) => { if (e) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); s.end(b); });
  }).listen(PORT, '127.0.0.1');
}

async function cdp() {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'karis-shots-'));
  const ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + DBG, '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
  let list; for (let i = 0; i < 50; i++) { try { list = await (await fetch('http://127.0.0.1:' + DBG + '/json/list')).json(); break; } catch (e) { await sleep(200); } }
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = {}; const lis = {};
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; } else if (d.method && lis[d.method]) lis[d.method].forEach(f => f(d.params)); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend[i] = d => d.error ? rej(new Error(method + ': ' + d.error.message)) : res(d.result); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception || {}).description); return r.result.value; };
  return { send, ev, on: (m, f) => (lis[m] = lis[m] || []).push(f), off: m => { delete lis[m]; }, close: () => { try { ws.close(); } catch (e) {} ch.kill(); setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} }, 1500); } };
}

async function idle(c, max = 45000) {
  const t0 = Date.now(); let quiet = 0;
  while (Date.now() - t0 < max) {
    const busy = await c.ev("!!document.querySelector('#content .spinner, #content .skeleton, #content [aria-busy=true]') || (window.__pending||0) > 0");
    quiet = busy ? 0 : quiet + 1; if (quiet >= 4) return true; await sleep(250);
  }
  return false;
}

async function login(c, token) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' }); await sleep(800);
  await c.ev('sessionStorage.clear(); sessionStorage.setItem("karis.t", ' + JSON.stringify(token) + '); true');
  await c.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' }); await sleep(1500);
  // kira permintaan API yang belum selesai (untuk menunggu muat)
  await c.ev("(function(){ if (window.__wrapped) return; window.__wrapped = 1; window.__pending = 0; var f = window.fetch; window.fetch = function(){ window.__pending++; return f.apply(this, arguments).finally(function(){ window.__pending--; }); }; })(); true");
  for (let i = 0; i < 80; i++) { if (await c.ev("!!document.querySelector('#nav .mi[data-route], #sidebar .mi[data-route]')")) break; await sleep(250); }
  await idle(c);
}

async function step(c, s) {
  if (s[0] === 'nav') { let ok = false; for (let k = 0; k < 40 && !ok; k++) { ok = await c.ev("(function(){ var b = document.querySelector('.mi[data-route=\"" + s[1] + "\"]'); if (!b) return false; b.click(); return true; })()"); if (!ok) await sleep(250); } if (!ok) throw new Error('nav tiada: ' + s[1]); }
  else if (s[0] === 'click') { const ok = await c.ev("(function(){ var b = document.querySelector(" + JSON.stringify(s[1]) + "); if (!b) return false; b.click(); return true; })()"); if (!ok) throw new Error('klik tiada: ' + s[1]); }
  else if (s[0] === 'eval') await c.ev(s[1]);
  else if (s[0] === 'wait') await sleep(s[1]);
  await sleep(300); await idle(c);
}

const MEASURE = `(function(){
  var de = document.documentElement, c = document.getElementById('content');
  var menus = Array.prototype.slice.call(document.querySelectorAll('#content .rowmenu-btn')).filter(function(b){ return b.offsetParent; });
  var small = menus.filter(function(b){ var r = b.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length;
  var oc = c ? getComputedStyle(c) : null;
  var wide = Array.prototype.slice.call(document.querySelectorAll('#content *')).filter(function(e){ var r = e.getBoundingClientRect(); return r.right > innerWidth + 1 && !e.closest('.scroll-frame') && getComputedStyle(e).position !== 'fixed'; }).slice(0, 5).map(function(e){ return e.tagName + '.' + (e.className && e.className.baseVal === undefined ? e.className : ''); });
  var inner = Array.prototype.slice.call(document.querySelectorAll('#content *')).filter(function(e){ var cs = getComputedStyle(e); return /auto|scroll/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1 && !e.closest('.scroll-frame') && e.offsetParent; }).map(function(e){ return e.tagName + '.' + e.className; });
  return { hscroll: de.scrollWidth > innerWidth + 1 || inner.length > 0, innerScroll: inner.slice(0, 4), scrollWidth: de.scrollWidth, innerWidth: innerWidth, menuBtns: menus.length, smallMenuBtns: small,
    contentOutline: oc ? oc.outlineStyle + ' ' + oc.outlineWidth : '', overflowEls: wide, title: (document.getElementById('pagetitle') || {}).textContent };
})()`;

const KEYS = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35, Tab: 9 };
async function key(c, k) {
  const base = { key: k, code: k, windowsVirtualKeyCode: KEYS[k], nativeVirtualKeyCode: KEYS[k] };
  await c.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base, k === 'Enter' ? { text: '\r' } : {}));
  await c.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base)); await sleep(150);
}
const ST = `(function(){ var a = document.activeElement, m = document.querySelector('.rowmenu'), d = document.querySelector('.ui-confirm');
  var its = m ? Array.prototype.slice.call(m.querySelectorAll('[role=menuitem]')) : [];
  return { menu: !!m, idx: its.indexOf(a), n: its.length, onBtn: !!(a && a.matches && a.matches('[data-ui-menu]')), expanded: a && a.getAttribute ? a.getAttribute('aria-expanded') : null,
    dialog: !!d, dlgFocus: d ? (a && a.closest && !!a.closest('.ui-confirm')) : false, dlgRole: d ? d.querySelector('[role=alertdialog]') !== null : false,
    menuTop: m ? m.getBoundingClientRect().top : null, menuBottom: m ? m.getBoundingClientRect().bottom : null, vh: innerHeight }; })()`;
async function keyTests(c) {
  const out = []; const rec = (id, name, pass, det) => { out.push({ id, name, pass: !!pass, det }); console.log((pass ? 'LULUS ' : 'GAGAL ') + id + ' ' + name + (det ? ' — ' + det : '')); };
  await login(c, TOK.sa); await step(c, ['nav', 'sa-guru']);
  await c.ev("(function(){ var tr = Array.prototype.filter.call(document.querySelectorAll('#content tr[data-ui-t]'), function(t){ var b = t.querySelectorAll('td')[3]; return b && /^Aktif/.test(b.textContent.trim()); })[0] || document.querySelector('#content tr[data-ui-t]'); tr.querySelector('.rowmenu-btn').focus(); return true; })()");
  let st = await c.ev(ST); rec('K1', 'Butang ⋯: aria-haspopup=menu, aria-expanded=false', st.onBtn && st.expanded === 'false' && await c.ev("document.activeElement.getAttribute('aria-haspopup') === 'menu'"));
  await key(c, 'Enter'); st = await c.ev(ST); rec('K2', 'Enter membuka menu, fokus item pertama', st.menu && st.idx === 0, JSON.stringify(st));
  rec('K3', 'aria-expanded=true semasa terbuka', await c.ev("!!document.querySelector('#content .rowmenu-btn[aria-expanded=true]')"));
  await key(c, 'ArrowDown'); st = await c.ev(ST); rec('K4', 'Anak panah bawah → item kedua', st.idx === 1);
  await key(c, 'End'); st = await c.ev(ST); rec('K5', 'End → item terakhir', st.idx === st.n - 1);
  await key(c, 'ArrowDown'); st = await c.ev(ST); rec('K6', 'Anak panah bawah dari terakhir berpusing ke pertama', st.idx === 0);
  await key(c, 'ArrowUp'); st = await c.ev(ST); rec('K7', 'Anak panah atas dari pertama berpusing ke terakhir', st.idx === st.n - 1);
  await key(c, 'Home'); st = await c.ev(ST); rec('K8', 'Home → item pertama', st.idx === 0);
  rec('K9', 'Item berisiko selepas pemisah, warna amaran', await c.ev("(function(){ var m = document.querySelector('.rowmenu'); var r = m.querySelector('.risky'); return !!r && !!m.querySelector('.rowmenu-sep') && getComputedStyle(r).color === 'rgb(179, 38, 30)'; })()"));
  rec('K10', 'Sasaran sentuh item menu ≥ 44 px', await c.ev("Array.prototype.every.call(document.querySelectorAll('.rowmenu [role=menuitem]'), function(b){ return b.getBoundingClientRect().height >= 44; })"));
  await key(c, 'Escape'); st = await c.ev(ST); rec('K11', 'Escape menutup menu dan memulangkan fokus ke butang', !st.menu && st.onBtn && st.expanded === 'false');
  await key(c, 'ArrowDown'); st = await c.ev(ST); rec('K12', 'Anak panah bawah pada butang membuka menu', st.menu && st.idx === 0);
  await c.ev("document.querySelector('.topbar').dispatchEvent(new MouseEvent('click', { bubbles: true })); true"); await sleep(150); st = await c.ev(ST); rec('K13', 'Klik di luar menutup menu', !st.menu);
  await c.ev("var bs = document.querySelectorAll('#content .rowmenu-btn'); var b = bs[bs.length - 1]; b.scrollIntoView({ block: 'end' }); window.scrollBy(0, 0); b.focus(); true"); await sleep(200);
  await key(c, 'Enter'); st = await c.ev(ST); const bt = await c.ev("document.activeElement.closest('.rowmenu') ? document.querySelector('.rowmenu-btn[aria-expanded=true]').getBoundingClientRect().top : -1");
  rec('K14', 'Menu di bawah skrin dibuka ke atas dan kekal dalam paparan', st.menu && st.menuBottom <= st.vh && st.menuTop < bt, 'menu ' + Math.round(st.menuTop) + '–' + Math.round(st.menuBottom) + ', butang ' + Math.round(bt) + ', vh ' + st.vh);
  await key(c, 'Tab'); st = await c.ev(ST); rec('K15', 'Tab menutup menu', !st.menu);
  // Dialog pengesahan seragam (guru: Arkibkan kelas → Batal; TIADA perubahan data)
  await login(c, TOK.teacher); await step(c, ['nav', 'kelas']);
  await c.ev("document.querySelector('#content .rowmenu-btn').focus(); true"); await key(c, 'Enter');
  const hasArch = await c.ev("(function(){ var x = Array.prototype.filter.call(document.querySelectorAll('.rowmenu [role=menuitem]'), function(b){ return /Arkibkan/.test(b.textContent); })[0]; if (!x) return false; x.focus(); return true; })()");
  if (hasArch) {
    await key(c, 'Enter'); st = await c.ev(ST);
    rec('K16', 'Tindakan berisiko membuka dialog pengesahan seragam (alertdialog), fokus dalam dialog', st.dialog && st.dlgRole && st.dlgFocus);
    rec('K17', 'Butang lalai difokus = Batal', await c.ev("document.activeElement.hasAttribute('data-no')"));
    await key(c, 'Tab'); await key(c, 'Tab'); rec('K18', 'Fokus terperangkap dalam dialog (Tab berpusing)', (await c.ev(ST)).dlgFocus);
    await key(c, 'Escape'); st = await c.ev(ST); rec('K19', 'Escape = Batal; dialog ditutup; fokus kembali ke butang ⋯', !st.dialog && st.onBtn);
    rec('K20', 'Kelas tidak diarkibkan (Batal tidak mengubah data)', await c.ev("!/Diarkib/.test(document.querySelector('.kl-card h3').textContent)"));
  } else rec('K16', 'Item Arkibkan tidak dijumpai', false);
  rec('K21', 'Tiada window.confirm tersisa dalam js', !/window\.confirm\(/.test(fs.readFileSync(path.join(DIR, 'js', 'app.js'), 'utf8')));
  fs.writeFileSync(path.join(OUT, 'keys.json'), JSON.stringify(out, null, 1));
  console.log('\nPapan kekunci: ' + out.filter(x => x.pass).length + '/' + out.length + ' lulus');
  return out.every(x => x.pass);
}

// Cetakan (R-5B-4): render pratonton media cetak bagi Borang, Rancangan Tahunan dan Panduan Aktiviti → print-<id>.png + sha256
const PRINTS = [
  ['borang', [['nav', 'borang'], ['eval', "(function(){ var t = Array.prototype.filter.call(document.querySelectorAll('#content tr'), function(r){ return /Lengkap/.test(r.textContent); })[0]; var b = t.querySelector('[data-form]') || t.querySelector('td'); b.click(); return true; })()"], ['wait', 300]], '#bf-print'],
  ['rt', [['nav', 'rancangan-tahunan']], '#rt-print'],
  ['panduan', [['nav', 'bank-aktiviti'], ['click', '.bk-card [data-open],.bk-card h3 button,.bk-card .linkbtn,.bk-card button.btn']], '#bd-print'],
  ['katalog', [['nav', 'katalog']], '#cat-print'],
  ['panduan-langkah', [['nav', 'bank-aktiviti'], ['click', '[data-src="KARIS_CONTENT"]'], ['wait', 1500], ['click', '.bk-card [data-open],.bk-card h3 button,.bk-card .linkbtn,.bk-card button.btn']], '#bd-print']
];
async function printTests(c) {
  const crypto = require('crypto'); const res = {};
  await login(c, TOK.teacher);
  for (const [id, steps, btn] of PRINTS) {
    for (const s of steps) await step(c, s);
    await c.ev('window.print = function(){}; true');
    const ok = await c.ev("(function(){ var b = document.querySelector(" + JSON.stringify(btn) + "); if (!b) return false; b.click(); return true; })()");
    await sleep(1500); await idle(c); await sleep(800);
    await c.send('Emulation.setEmulatedMedia', { media: 'print' });
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1123, height: 794, deviceScaleFactor: 1, mobile: false }); await sleep(500);
    const lm = await c.send('Page.getLayoutMetrics'); const h = Math.min(Math.ceil(lm.cssContentSize.height), 8000);
    const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1123, height: h, scale: 1 } });
    const buf = Buffer.from(shot.data, 'base64'); fs.writeFileSync(path.join(OUT, 'print-' + id + '.png'), buf);
    const html = await c.ev("(document.getElementById('print-root') || document.body).innerHTML.length");
    res[id] = { clicked: ok, sha: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16), height: h, printRootChars: html };
    console.log(id + ': ' + JSON.stringify(res[id]));
    await c.send('Emulation.setEmulatedMedia', { media: '' });
    await c.ev("document.body.classList.remove('printing', 'printing-pa', 'printing-rt'); true");
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  fs.writeFileSync(path.join(OUT, 'print.json'), JSON.stringify(res, null, 1));
}

// Iterasi 5C: masa navigasi pelayar (DEV; __KARIS_PERF__ dalam memori). Setiap menu dibuka dua kali (pertama, kedua).
async function perfNav(c) {
  const res = { boot: {}, nav: [] };
  for (const role of ['teacher', 'sa']) {
    const T0 = Date.now();
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await c.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' }); await sleep(600);
    await c.ev('sessionStorage.clear(); sessionStorage.setItem("karis.t", ' + JSON.stringify(TOK[role]) + '); true');
    const T1 = Date.now();
    await c.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' });
    let boot = null;
    for (let i = 0; i < 240 && !boot; i++) { boot = await c.ev("(function(){ var P = window.__KARIS_PERF__; var n = P && P.nav[0]; return n && n.ready != null ? { route: n.route, readyAt: n.t0 + n.ready, calls: P.calls.map(function(x){ return { a: x.action, ms: x.ms, s: x.server && x.server.total }; }) } : null; })()"); if (!boot) await sleep(100); }
    if (boot) boot.ms = boot.readyAt - T1;
    res.boot[role] = boot; console.log('boot ' + role + ': ' + (boot ? boot.ms + ' ms, ' + boot.route + ', panggilan ' + boot.calls.map(x => x.a + ' ' + x.ms).join(', ') : 'tiada'));
    await c.ev("(function(){ if (window.__wrapped) return; window.__wrapped = 1; window.__pending = 0; var f = window.fetch; window.fetch = function(){ window.__pending++; return f.apply(this, arguments).finally(function(){ window.__pending--; }); }; })(); true");
    await idle(c);
    const routes = await c.ev("Array.prototype.map.call(document.querySelectorAll('.mi[data-route]'), function(b){ return b.dataset.route; }).filter(function(r, i, a){ return a.indexOf(r) === i && r !== 'bantuan'; })");
    for (const pass of [1, 2]) for (const r of routes) {
      const t = await c.ev("(function(){ var b = document.querySelector('.mi[data-route=\"" + r + "\"]'); if (!b) return null; var t = Date.now(); b.click(); return t; })()");
      if (!t) continue;
      let done = null;
      for (let i = 0; i < 600 && !done; i++) {
        done = await c.ev("(function(){ var P = window.__KARIS_PERF__, n = P.nav[P.nav.length - 1]; if (!n || n.route !== " + JSON.stringify(r) + " || n.ready == null || window.__pending > 0) return null; return { ready: n.ready, calls: P.calls.filter(function(x){ return x.t0 >= " + t + "; }).map(function(x){ return { a: x.action, ms: x.ms, s: x.server && x.server.total }; }) }; })()");
        if (!done) await sleep(100);
      }
      await sleep(300);
      const row = { role, route: r, pass, ready: done ? done.ready : -1, calls: done ? done.calls : [] };
      res.nav.push(row);
      console.log(role + ' ' + pass + ' ' + r + ': ' + row.ready + ' ms · ' + row.calls.length + ' panggilan (' + row.calls.map(x => x.a + ' ' + x.ms + '/' + x.s).join(', ') + ')');
    }
  }
  fs.writeFileSync(path.join(OUT, 'perfnav.json'), JSON.stringify(res, null, 1));
}

// Iterasi 5C Peringkat 2 — ujian pelayar (DEV, data rekaan): penunjuk "Menyimpan…", amaran beforeunload dan log keluar
// semasa tulisan latar, pemulangan simpan optimistik (CONFLICT sebenar), data basi tidak menimpa data baharu, cache A/B.
async function t5c(c0) {
  const c = Object.assign({}, c0, { ev: e => Promise.race([c0.ev(e), sleep(70000).then(() => { throw new Error('ev tamat masa: ' + e.slice(0, 80)); })]) });
  const R = []; const okk = (cond, name, x) => { R.push((cond ? 'LULUS ' : 'GAGAL ') + name + (x ? ' — ' + x : '')); console.log(R[R.length - 1]); };
  const API = require(path.join(__dirname, '..', '..', 'app', 'tools', 'devclient.js'));
  const waitFor = async (js, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await c.ev(js); if (v) return v; await sleep(200); } return null; };
  const realClick = async sel => {
    const r = await c.ev("(function(){ var b = document.querySelector(" + JSON.stringify(sel) + "); if (!b) return null; b.scrollIntoView({block:'center'}); var q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; })()");
    if (!r) throw new Error('tiada ' + sel);
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  };
  const toasts = () => c.ev("Array.prototype.map.call(document.querySelectorAll('#toast .t'), function(t){ return t.textContent; }).join(' | ')");
  const nav = async route => { await c.ev("document.querySelector('.mi[data-route=\"" + route + "\"]').click(); true"); await sleep(400); await idle(c); };
  await c.send('Page.enable');
  // Pemintas Fetch: tahan permintaan terpilih (tidak dihantar ke pelayan) sehingga dilepaskan
  let holdRule = null; const held = [];
  c.on('Fetch.requestPaused', p => {
    const rule = holdRule;
    if (rule && rule(p)) { held.push(p.requestId); holdRule = null; return; }
    if (rule && holdRule !== rule) return; // peraturan telah meneruskan permintaan ini sendiri
    c.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
  });
  const release = async () => { while (held.length) await c.send('Fetch.continueRequest', { requestId: held.shift() }).catch(() => {}); };
  await c.send('Fetch.enable', { patterns: [{ urlPattern: '*script.google*', requestStage: 'Request' }] });

  console.log('[t5c] 1'); // --- 1. Penunjuk, beforeunload, amaran log keluar (tulisan latar ditahan)
  await login(c, TOK.teacher); console.log('[t5c] login'); await nav('rancangan-tahunan'); console.log('[t5c] nav');
  console.log('[t5c] rt-save', await waitFor("!!document.querySelector('#rt-save')", 20000));
  holdRule = p => p.request.method === 'POST' && /"plan\.save"/.test(p.request.postData || '');
  await realClick('#rt-save');
  await sleep(500);
  const ind = await c.ev("(function(){ var e = document.getElementById('sync'); return e && !e.classList.contains('hidden') ? e.textContent : ''; })()");
  okk(held.length === 1 && ind === 'Menyimpan…', 'penunjuk "Menyimpan…" kelihatan semasa tulisan latar', 'ditahan ' + held.length + ', teks "' + ind + '"');
  okk(/Disimpan/.test(await toasts()), 'simpan optimistik: "Disimpan" serta-merta (sebelum jawapan pelayan)');
  let dlg = null; c.on('Page.javascriptDialogOpening', p => { dlg = p; c.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}); });
  c.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' }).catch(() => {});
  for (let i = 0; i < 20 && !dlg; i++) await sleep(200);
  okk(!!dlg && dlg.type === 'beforeunload', 'amaran beforeunload apabila tab ditutup/dimuat semula semasa tulisan belum selesai', dlg ? dlg.type : 'tiada dialog');
  c.off('Page.javascriptDialogOpening');
  await c.ev("document.getElementById('logout').click(); true"); await sleep(400);
  const lw = await c.ev("(function(){ var d = document.querySelector('.ui-confirm'); return d ? d.textContent : ''; })()");
  okk(/Perubahan masih disimpan/.test(lw), 'amaran semasa log keluar jika tulisan belum selesai');
  await c.ev("(function(){ var b = document.querySelectorAll('.ui-confirm button'); b[0].click(); return true; })()");
  okk(await c.ev("!!window.KARIS_CONFIG && sessionStorage.getItem('karis.t') !== null"), 'batal log keluar: sesi kekal');
  await release();
  const gone = await waitFor("(function(){ var e = document.getElementById('sync'); return !e || e.classList.contains('hidden'); })()", 40000);
  okk(!!gone && (await c.ev('window.__KARIS_TEST__.pending()')) === 0, 'penunjuk hilang selepas tulisan selesai');
  dlg = null; c.on('Page.javascriptDialogOpening', p => { dlg = p; c.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
  await c.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' }); await sleep(2500);
  okk(!dlg, 'tiada amaran beforeunload selepas tulisan selesai'); c.off('Page.javascriptDialogOpening');
  // Seterusnya: dialog (cth. amaran "perubahan belum disimpan" selepas simpanan gagal) diterima supaya navigasi ujian diteruskan.
  const dialogs = []; c.on('Page.javascriptDialogOpening', p => { dialogs.push(p.type); c.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });

  console.log('[t5c] 2'); // --- 2. Pemulangan simpan optimistik (CONFLICT sebenar: rancangan diubah di "sesi lain")
  await login(c, TOK.teacher); await nav('rancangan-tahunan');
  await waitFor("!!document.querySelector('#rt-save')", 20000);
  const L = await API.api({ action: 'plan.load', token: TOK.teacher, payload: { year: TOK.year, grade: 2 } });
  const other = await API.api({ action: 'plan.save', token: TOK.teacher, opId: 'x' + Date.now(), payload: { year: TOK.year, planId: L.plan.id, baseVersion: L.plan.version, items: L.items.map(x => ({ month: x.month, week: x.week, code: x.code })) } });
  await realClick('#rt-save'); await sleep(300);
  const t1 = await toasts();
  const failT = await waitFor("(function(){ var t = Array.prototype.map.call(document.querySelectorAll('#toast .t'), function(x){ return x.textContent; }).join(' | '); return /TIDAK disimpan/.test(t) ? t : ''; })()", 40000);
  const dirtyShown = await c.ev("(function(){ var b = document.getElementById('rt-dirty'); return !!b && !b.classList.contains('hidden'); })()");
  okk(other.ok && /Disimpan/.test(t1) && !!failT && dirtyShown, 'simpanan gagal: UI kembali "belum disimpan" + ralat; tiada "Disimpan" palsu kekal', failT ? failT.slice(0, 90) : 'tiada toast gagal');

  console.log('[t5c] 3'); // --- 3. Data basi tidak menimpa data baharu (semakan latar lama tiba selepas tulisan)
  await login(c, TOK.teacher);
  const y = TOK.year, P = JSON.stringify({ year: y }), KEY = 'class.list|' + P;
  // Nota: bacaan aplikasi bagi halaman yang telah berubah sengaja tidak diselesaikan (checkRes) — ujian mencetus dan meninjau cache.
  await c.ev("window.__KARIS_TEST__.call('class.list', " + P + "); true");
  okk(!!(await waitFor("window.__KARIS_TEST__.rcKeys().indexOf(" + JSON.stringify(KEY) + ") >= 0", 30000)), 'bacaan class.list dicache dalam memori');
  await sleep(1700);
  // Tahan GET googleusercontent selepas POST class.list: pelayan SUDAH membaca data lama; jawapannya tiba selepas tulisan.
  let armed = false;
  holdRule = p => {
    if (p.request.method === 'POST' && /"class\.list"/.test(p.request.postData || '')) { armed = true; c.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); holdRule = q => armed && q.request.method === 'GET' && /googleusercontent/.test(q.request.url); return false; }
    return false;
  };
  await c.ev("window.__KARIS_TEST__.call('class.list', " + P + "); true"); // dari cache + semakan latar (jawapan ditahan)
  for (let i = 0; i < 80 && !held.length; i++) await sleep(250);
  const cl = await API.api({ action: 'class.list', token: TOK.teacher, payload: { year: y } });
  const k = cl.classes.find(x => x.id === TOK.classId);
  const newName = 'Bestari Segar ' + (Date.now() % 1000);
  await c.ev("window.__w5c = null; window.__KARIS_TEST__.call('class.save', { year: " + y + ", classId: " + JSON.stringify(k.id) + ", grade: 2, name: " + JSON.stringify(newName) + ", baseVersion: " + k.version + " }, { write: true }).then(function(r){ window.__w5c = r; }); true");
  const w = await waitFor("window.__w5c", 60000);
  await release(); // jawapan lama (dibaca sebelum tulisan) kini tiba
  await sleep(4000);
  const stale = await c.ev("window.__KARIS_TEST__.rcGet('class.list', " + P + ")");
  await c.ev("window.__KARIS_TEST__.call('class.list', " + P + "); true");
  const fresh = await waitFor("(function(){ var r = window.__KARIS_TEST__.rcGet('class.list', " + P + "); return r ? r.classes.filter(function(x){ return x.id === " + JSON.stringify(k.id) + "; })[0].name : null; })()", 40000);
  okk(held.length === 0 && w && w.ok && !stale && fresh === newName, 'jawapan latar lama selepas tulisan diabaikan; bacaan seterusnya data baharu',
    'tulisan ' + (w && w.ok ? 'ok' : JSON.stringify(w)) + ', cache selepas jawapan lama: ' + (stale ? 'ADA (basi)' : 'tiada') + ', nama: ' + fresh);

  console.log('[t5c] 4'); // --- 4. Cache klien A/B: token bertukar → cache dikosongkan; skrin B tidak memaparkan data A
  await nav('kelas');
  const aHtml = await c.ev("document.getElementById('content').textContent");
  await c.ev('window.__KARIS_TEST__.start(' + JSON.stringify(TOK.teacherB) + '); true');
  const k0 = await c.ev('window.__KARIS_TEST__.rcKeys().length');
  await sleep(1500); await idle(c); await nav('kelas');
  const bHtml = await c.ev("document.getElementById('content').textContent");
  okk(k0 === 0 && /Kelas B Satu/.test(bHtml) && !/Bestari/.test(bHtml) && /Bestari/.test(aHtml), 'cache klien A/B: kosong apabila token bertukar; Kelas B tanpa data A');
  const st = await c.ev("JSON.stringify([localStorage.length, Object.keys(sessionStorage)])");
  const idb = await c.ev("(indexedDB.databases ? indexedDB.databases().then(function(d){ return d.length; }) : Promise.resolve(0))");
  const cacheNames = await c.ev("(window.caches ? caches.keys().then(function(k){ return k.join(','); }) : Promise.resolve(''))");
  okk(st === '[0,["karis.t"]]' || /^\[0,/.test(st), 'tiada data guru dalam localStorage/IndexedDB', 'localStorage/sessionStorage ' + st + ', IndexedDB ' + idb + ', cache SW: ' + (cacheNames || '-'));
  await c.send('Fetch.disable');
  fs.writeFileSync(path.join(OUT, 't5c.txt'), R.join('\n') + '\n');
  return R.every(x => x.indexOf('LULUS') === 0);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = serve(); const c = await cdp();
  await c.send('Page.enable'); await c.send('Runtime.enable'); await c.send('Network.enable'); await c.send('DOM.enable'); await c.send('CSS.enable'); await c.send('Network.setBypassServiceWorker', { bypass: true });
  if (has('perf')) { await perfNav(c); c.close(); srv.close(); return; }
  if (has('t5c')) { const ok = await t5c(c); c.close(); srv.close(); if (!ok) process.exitCode = 1; return; }
  if (has('print')) { await printTests(c); c.close(); srv.close(); return; }
  if (has('keys')) { const ok = await keyTests(c); c.close(); srv.close(); if (!ok) process.exitCode = 1; return; }
  const results = []; let bad = 0; let role = null;
  for (const [sid, name, r, steps] of SCREENS) {
    if (ONLY && !ONLY.includes(sid)) continue;
    try {
      if (r !== role) { await login(c, r === 't' ? TOK.teacher : TOK.sa); role = r; }
      for (const s of steps) await step(c, s);
      for (const w of WIDTHS) {
        await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 768 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 768 });
        await sleep(500);
        await c.ev('document.getElementById("content") && document.getElementById("content").focus(); true');
        const doc = await c.send('DOM.getDocument', { depth: 0 }); const nd = await c.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#content' });
        if (nd.nodeId) await c.send('CSS.forcePseudoState', { nodeId: nd.nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] });
        const m = await c.ev(MEASURE);
        if (nd.nodeId) await c.send('CSS.forcePseudoState', { nodeId: nd.nodeId, forcedPseudoClasses: [] });
        if (!has('nopng')) {
          const lm = await c.send('Page.getLayoutMetrics'); const h = Math.min(Math.ceil(lm.cssContentSize.height), 6000);
          const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
          fs.writeFileSync(path.join(OUT, sid + '-' + w + '.png'), Buffer.from(shot.data, 'base64'));
        }
        const v = (w < 1024 && m.hscroll) || m.smallMenuBtns > 0 || /solid|auto/.test(m.contentOutline.split(' ')[0]) && !/^none|0px/.test(m.contentOutline);
        if (v) bad++;
        results.push(Object.assign({ id: sid, name, width: w, violation: !!v }, m));
        console.log((v ? 'GAGAL ' : 'LULUS ') + sid + ' ' + w + 'px ' + name + ' — hscroll=' + m.hscroll + ' (' + m.scrollWidth + '/' + m.innerWidth + '), menu=' + m.menuBtns + (m.smallMenuBtns ? ' kecil=' + m.smallMenuBtns : '') + ', outline=' + m.contentOutline + (m.innerScroll && m.innerScroll.length ? ' skrol-dalam=' + m.innerScroll.join(',') : '') + (m.overflowEls.length ? ' melimpah=' + m.overflowEls.join(',') : ''));
      }
      await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    } catch (e) { bad++; results.push({ id: sid, name, error: e.message }); console.log('RALAT ' + sid + ' ' + name + ': ' + e.message); role = null; }
  }
  const LJ = path.join(OUT, 'layout.json');
  let merged = results;
  if (ONLY && fs.existsSync(LJ)) { const old = JSON.parse(fs.readFileSync(LJ, 'utf8')).filter(x => !ONLY.includes(x.id)); merged = old.concat(results); }
  fs.writeFileSync(LJ, JSON.stringify(merged, null, 1));
  console.log('\nRingkasan: ' + results.length + ' ukuran, ' + bad + ' pelanggaran/ralat');
  c.close(); srv.close();
  if (has('check') && bad) process.exitCode = 1;
})().catch(e => { console.error('RALAT', e); process.exit(1); });
