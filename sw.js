/**
 * KARIS — service worker (Iterasi 1B).
 * Cache "app shell" SAHAJA: fail statik dalam senarai SHELL di bawah (HTML, CSS, JS, fon, ikon, aset identiti).
 * - Data TIDAK PERNAH dicache: panggilan API ialah POST rentas asal ke script.google.com dan tidak dipintas di sini.
 * - Hanya permintaan GET asal sendiri yang ada dalam SHELL dikendalikan; selebihnya terus ke rangkaian.
 * - Navigasi: rangkaian dahulu (versi terkini) selama maksimum 1 saat, kemudian index.html dalam cache (P2); tiada sambungan → cache;
 *   aplikasi kemudian memaparkan "Tiada sambungan internet".
 * - Versi baharu: index.html merujuk fail dengan ?v=<versi>. Jika versi itu berbeza daripada cache ini, fail diambil daripada rangkaian (versi baharu
 *   digunakan pada pembukaan pertama). Halaman yang sudah terbuka dimaklumkan ("karis-update") dan dimuat semula apabila selamat; halaman daripada
 *   versi lama yang tidak mengenali mesej itu dimuat semula oleh service worker ini.
 * Tiada data guru atau murid disimpan dalam Cache Storage.
 */
'use strict';
var VERSION = 'karis-dev-10.13.1';
var VER = VERSION.replace(/^karis-[a-z]+-/, '');
var SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/config.js',
  'js/api.js',
  'js/gilir.js',
  'js/ui.js',
  'js/app.js',
  'js/pdf.js',
  'js/pdf-glif.js',
  'js/bantuan.js',
  'js/teks.js',
  'fonts/inter-latin.woff2',
  'fonts/plus-jakarta-sans-latin.woff2',
  'assets/karis-ikon-navigasi-sprite.svg',
  'assets/karis-lockup-mendatar.svg',
  'assets/karis-logo-utama.svg',
  'assets/karis-ikon-aplikasi.svg',
  'icons/favicon.svg',
  'icons/favicon-32px.png',
  'icons/apple-touch-icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-192.png',
  'icons/maskable-512.png'
];
var SHELL_URLS = SHELL.map(function (p) { return new URL(p, self.registration.scope).href; });

// cache: 'reload' — abaikan cache HTTP pelayar supaya versi cache baharu tidak terisi fail lama.
self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  var naik = false;
  event.waitUntil(caches.keys().then(function (keys) {
    var lama = keys.filter(function (k) { return k !== VERSION; }); naik = lama.some(function (k) { return k.indexOf('karis-') === 0; });
    return Promise.all(lama.map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }).then(function () { if (naik) setTimeout(beritahu, 0); }));
});
/** Di LUAR waitUntil: sepanjang activate, semua permintaan halaman menunggu; menunggu navigate() di situ akan mengunci halaman dan service worker. */
function beritahu() {
  self.clients.matchAll({ type: 'window' }).then(function (cs) {
    cs.forEach(function (c) { maklum(c).then(function (ok) { if (!ok && c.navigate) c.navigate(c.url).catch(function () { /* tab ditutup */ }); }); });
  });
}
/** true = halaman itu mengenali mesej versi baharu dan akan memuat semula sendiri. */
function maklum(c) {
  return new Promise(function (ok) {
    var ch = new MessageChannel(), t = setTimeout(function () { ok(false); }, 3000);
    ch.port1.onmessage = function () { clearTimeout(t); ok(true); };
    c.postMessage({ type: 'karis-update', v: VER }, [ch.port2]);
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;                       // API (POST) tidak disentuh
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;         // rentas asal tidak disentuh
  if (req.mode === 'navigate') {
    event.respondWith(new Promise(function (ok, no) {
      var c = caches.match(new URL('index.html', self.registration.scope).href);
      var t = setTimeout(function () { c.then(function (h) { if (h) ok(h); }); }, 1000);
      fetch(req).then(function (r) { clearTimeout(t); ok(r); }, function (e) { clearTimeout(t); c.then(function (h) { if (h) ok(h); else no(e); }, no); });
    }));
    return;
  }
  var clean = url.origin + url.pathname;
  if (SHELL_URLS.indexOf(clean) < 0) return;               // hanya fail shell
  var v = url.searchParams.get('v');
  if (v && v !== VER) { event.respondWith(fetch(req).catch(function () { return caches.match(clean).then(function (h) { return h || Response.error(); }); })); return; }
  event.respondWith(caches.match(clean).then(function (hit) { return hit || fetch(req); }));
});
