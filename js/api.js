/**
 * KARIS — klien API (D4 dipinda: PWA → Apps Script Web App doPost).
 * - POST, Content-Type text/plain: permintaan "simple", tiada preflight CORS (Apps Script tidak menyokong OPTIONS).
 * - Token sesi dalam BADAN permintaan; tiada kuki (credentials: 'omit'). Penyimpanan token: lihat bahagian "Peranti" dalam app.js.
 * - Satu panggilan bagi setiap skrin; cuba semula automatik apabila pelayan sibuk: berperingkat dan rawak (PD-10-27) supaya peranti tidak mencuba serentak.
 * - Respons bukan JSON (halaman ralat/kuota Google) → SERVER_UNAVAILABLE. Tiada sambungan → OFFLINE.
 * Tiada logik kebenaran di sini: UI bukan lapisan keselamatan (Blueprint 9.4).
 */
(function () {
  'use strict';
  var CFG = window.KARIS_CONFIG;
  var URL_API = CFG.API[CFG.ENV];
  // Jeda sebenar = nilai × (0.5 hingga 1.5). Pendaftaran dan log masuk (once) mencuba lebih lama, termasuk apabila Google menolak kerana terlalu banyak permintaan.
  var RETRY_DELAYS = [600, 1500, 3000, 6000, 9000], RETRY_ONCE = [1500, 3000, 5000, 8000, 12000, 15000, 15000, 15000];
  var BUSY = 'Ramai guru sedang menggunakan KARIS. Sila tunggu sebentar.';
  // Iterasi 5C (ukuran): DEV sahaja — rekod masa panggilan dalam MEMORI (tiada storan); minta `_perf` pelayan.
  var PERF = CFG.ENV === 'DEV' ? (window.__KARIS_PERF__ = { calls: [], nav: [] }) : null;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function uid() {
    var a = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  // K50: hasil tidak diketahui (tamat masa / talian putus) → tekan semula tindakan yang SAMA menggunakan opId yang SAMA, supaya pelayan
  // memulangkan hasil pertama dan tidak menulis rekod kedua. Dalam memori sahaja; satu entri terakhir; 10 minit.
  var UNSURE = null, UNSURE_CODES = { TIMEOUT: 1, NETWORK: 1, SERVER_UNAVAILABLE: 1, LOCK_TIMEOUT: 1 };
  function opIdFor(sig) { return UNSURE && UNSURE.sig === sig && Date.now() - UNSURE.at < 600000 ? UNSURE.opId : uid(); }
  /** Cap ringkas (bukan kriptografi): UNSURE tidak menyimpan kata laluan borang log masuk/pendaftaran. */
  function cap(s) { for (var a = 5381, b = 52711, i = 0; i < s.length; i++) { var c = s.charCodeAt(i); a = (Math.imul(a, 33) ^ c) >>> 0; b = (Math.imul(b, 31) + c) >>> 0; } return a.toString(36) + '.' + b.toString(36) + '.' + s.length; }

  function post(req, keepalive) {
    if (!URL_API) return Promise.resolve({ ok: false, code: 'CONFIG', message: 'URL API belum ditetapkan untuk persekitaran ' + CFG.ENV + '.' });
    if (navigator.onLine === false) return Promise.resolve(offline());
    var ctl = 'AbortController' in window ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, CFG.REQUEST_TIMEOUT_MS || 60000) : null;
    return fetch(URL_API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(req),
      redirect: 'follow',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      keepalive: !!keepalive,
      signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      return res.text().then(function (t) {
        var o = null; try { o = JSON.parse(t); } catch (e) { /* bukan JSON: halaman ralat Google */ }
        // Google kadang-kadang menukar POST kepada GET semasa gangguan: jawapan doGet {ok:true, service} BUKAN hasil tindakan ini. Dicuba semula dengan opId yang sama.
        if (!o || (o.service === 'KARIS API' && !('env' in o))) return { ok: false, code: 'SERVER_UNAVAILABLE', message: 'Pelayan tidak dapat dihubungi buat sementara. Cuba lagi sebentar.' };
        return o;
      });
    }, function (err) {
      if (navigator.onLine === false) return offline();
      if (err && err.name === 'AbortError') return { ok: false, code: 'TIMEOUT', message: 'Pelayan mengambil masa terlalu lama. Cuba lagi.' };
      return { ok: false, code: 'NETWORK', message: 'Sambungan gagal. Semak internet anda dan cuba lagi.' };
    }).then(function (r) { if (timer) clearTimeout(timer); return r; });
  }
  function offline() { return { ok: false, code: 'OFFLINE', message: 'Tiada sambungan internet. Sila sambung semula dan cuba lagi.' }; }

  /**
   * call(action, payload, {token, write, once, onBusy}) → Promise<respons>. Tidak pernah reject.
   * once (auth.register, auth.login): pengecam cubaan `rid` dan nombor cubaan `try` dalam muatan; pelayan tidak mencipta akaun atau sesi kedua bagi cubaan semula.
   * onBusy(mesej): dipanggil sekali apabila cubaan pertama gagal kerana pelayan sibuk.
   * write: opId unik untuk idempotensi di pelayan (cuba semula tidak menggandakan tulisan).
   */
  function call(action, payload, opts) {
    opts = opts || {};
    var req = { action: action, token: opts.token || null, payload: payload || {}, opId: undefined, cv: CFG.APP_VERSION }; // cv: versi klien (jawapan "notis perlu dipersetujui" hanya kepada klien yang boleh memaparkannya)
    var sig = opts.write ? action + '|' + (opts.token || '') + '|' + JSON.stringify(req.payload) : '';
    if (opts.write) req.opId = opts.opId || opIdFor(sig); // opts.opId: baris gilir latar menyimpan pengecamnya sendiri (js/gilir.js)
    var once = !!opts.once, n0 = 0;
    if (once) { // salinan muatan: objek pemanggil tidak diubah
      sig = action + '|' + cap(JSON.stringify(req.payload));
      if (UNSURE && UNSURE.sig === sig) n0 = UNSURE.n || 0;
      req.payload = Object.assign({}, req.payload, { rid: opIdFor(sig), try: n0 });
    }
    if (PERF) req.perf = true;
    var attempt = 0, told = false, waits = once ? RETRY_ONCE : RETRY_DELAYS, netTries = 0, t0 = Date.now();
    function done(res) {
      if ((opts.write && !opts.opId) || once) {
        if (res && UNSURE_CODES[res.code]) UNSURE = { sig: sig, opId: once ? req.payload.rid : req.opId, at: Date.now(), n: once ? req.payload.try : 0 };
        else if (UNSURE && UNSURE.sig === sig) UNSURE = null;
      }
      if (PERF) {
        PERF.calls.push({ action: action, t0: t0, ms: Date.now() - t0, tries: attempt + netTries + 1, ok: !!(res && res.ok), server: res && res._perf || null });
        if (PERF.calls.length > 500) PERF.calls.shift();
      }
      return res;
    }
    function go() {
      if (once) req.payload.try++;
      return post(req, opts.keepalive).then(function (res) {
        var sibuk = res && (res.code === 'LOCK_TIMEOUT' || (once && res.code === 'SERVER_UNAVAILABLE'));
        if (sibuk && attempt < waits.length) {
          if (!told) { told = true; if (opts.onBusy) opts.onBusy(BUSY); }
          return sleep(Math.round(waits[attempt++] * (0.5 + Math.random()))).then(go);
        }
        if (sibuk && res.code === 'LOCK_TIMEOUT') res.message = BUSY + ' Kemudian cuba lagi.';
        if (res && (res.code === 'NETWORK' || res.code === 'SERVER_UNAVAILABLE') && netTries < 2 && !opts.opId) { // baris gilir latar mempunyai jeda dan penunjuknya sendiri
          netTries++;
          return sleep(800 * netTries).then(go);
        }
        return res;
      });
    }
    return go().then(done);
  }

  window.KarisApi = Object.freeze({ call: call, uid: uid, BUSY: BUSY });
})();
