/**
 * KARIS — aplikasi PWA (D4 dipinda 16 Dis 2026). Dipindahkan daripada UI HtmlService Iterasi 1 tanpa ubah fungsi.
 * Tiada logik kebenaran di sini; UI bukan lapisan keselamatan (Blueprint 9.4). Semua semakan di pelayan.
 * Storan pelayar: sessionStorage (token sesi biasa, keadaan sidebar). Iterasi P1: localStorage HANYA melalui bahagian "Peranti" di bawah, bagi guru yang
 * memilih "Kekal log masuk pada peranti ini": karis.k (kunci sesi), karis.d (ringkasan dashboard, senarai putih medan, TANPA data murid),
 * karis.rv (cincangan sesi yang belum sempat ditamatkan), karis.teks (teks awam Terma/Notis yang lebih baharu daripada fail laman; bukan data guru). Tiada IndexedDB, tiada data dalam cache service worker.
 */
(function () {
  'use strict';
  // Anti-bingkai (PD-1B-5): GitHub Pages tidak boleh menghantar X-Frame-Options / frame-ancestors.
  if (window.top !== window.self) {
    try { window.top.location.href = window.self.location.href; } catch (e) { /* asal berbeza */ }
    return; // html.pending kekal tersembunyi dalam bingkai
  }
  document.documentElement.classList.remove('pending');

  var CFG = window.KARIS_CONFIG, API = window.KarisApi;
  var ASSET = 'assets/';
  var LOCKUP = '<img src="' + ASSET + 'karis-lockup-mendatar.svg" alt="KARIS" width="207" height="48">';
  var APPICON = '<img src="' + ASSET + 'karis-ikon-aplikasi.svg" alt="KARIS" width="36" height="36">';
  var S = { token: null, me: null, nav: [], years: null, route: '', dash: null, idleMin: 60, lastAct: Date.now(), openGrp: null, pageSeq: 0, keep: false, copy: null };
  var app = document.getElementById('app');
  var UI = window.KarisUI; // js/ui.js (Iterasi 5B): jadual, menu tindakan, dialog, lencana, tarikh

  // ------------------------------------------------------------ Utiliti
  function esc(v) { return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function icon(name, cls) { return '<svg class="ic ' + (cls || '') + '" aria-hidden="true"><use href="' + ASSET + 'karis-ikon-navigasi-sprite.svg#karis-' + esc(name) + '"></use></svg>'; }
  function store(k, v) { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { /* storan disekat */ } }
  function load(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  // Satu format tarikh skrin (5B, PD-5B-1): "17 Dis 2026" / "17 Dis 2026, 5:07 ptg", zon Asia/Kuala_Lumpur. Medan input dan cetakan tidak menggunakan fungsi ini.
  function fmtDate(s) { return UI.date(s); }
  function fmtTs(s) { return UI.dateTime(s); }
  function rm(n) { return 'RM' + Number(n || 0).toFixed(2); }
  /** Satu makluman pada satu masa: yang baharu menggantikan yang lama. */
  function toast(msg) {
    var t = document.createElement('div'); t.className = 't'; t.textContent = msg; toastAt = Date.now();
    $('#toast').textContent = ''; $('#toast').appendChild(t); setTimeout(function () { t.remove(); }, 4200);
  }
  /** Skrin bertukar: makluman skrin lama dibuang. Makluman yang dipapar serentak dengan pertukaran (cth. "Status dikemas kini" kemudian senarai) ialah hasil tindakan itu dan dikekalkan. */
  var toastAt = 0; function toastClear() { if (Date.now() - toastAt > 300) $('#toast').textContent = ''; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ------------------------------------------------------------ Panggilan pelayan (js/api.js)
  function call(action, payload, opts) {
    opts = opts || {};
    touch(true);
    var seq = S.pageSeq;
    if (opts.write) return Q.ditahan() && /^(privacy|auth)\./.test(action) ? API.call(action, payload, { token: S.token, write: true }).then(function (res) { return checkRes(res, 0, true, S.token); }) : wqPush(action, payload);
    if (RC_READ[action] && S.token) return rcRead(action, payload || {}, seq);
    return rawCall(action, payload, seq, opts);
  }
  function rawCall(action, payload, seq, opts) {
    // Bacaan selepas tulisan yang belum selesai menunggu tulisan itu (cth. cetak selepas simpan optimistik).
    var tok = S.token;
    return whenIdle(action).then(function (sedia) { if (!sedia) return qLuar(); return API.call(action, payload, { token: S.token, once: !!(opts && opts.once), onBusy: opts && opts.onBusy }); }).then(function (res) { return checkRes(res, seq, false, tok); });
  }
  function checkRes(res, seq, write, tok) {
    if (tok && tok !== S.token) return new Promise(function () {}); // E-3: jawapan sesi lama selepas log keluar segera tidak menyentuh sesi baharu
    if (res && res.code === 'SESSION_EXPIRED' && S.token) { endSession('Sesi anda telah tamat. Sila log masuk semula.'); throw res; }
    takeBell(res);
    if (res && res.code === 'MUST_CHANGE_PASSWORD') { renderMustChange(); throw res; }
    if (res && res.code === 'PRIVACY_REQUIRED') { var hold = privacyStop(write); if (write) throw res; return hold; }
    // Iterasi 3B: respons bacaan bagi halaman yang telah ditinggalkan tidak dipaparkan (elak kandungan halaman lain tertulis ganti).
    if (!write && seq !== S.pageSeq) return new Promise(function () {});
    // K50: ulangan yang dijawab dengan hasil ringkas (ID dan versi sahaja) → muat semula skrin daripada pelayan.
    if (write && res && res.replayed) setTimeout(function () { whenIdle().then(function () { rcDrop(''); if (S.token && $('#content') && !pageBusy()) rerender(); }); }, 400);
    return res;
  }

  // ------------------------------------------------------------ Iterasi 5C: prestasi
  // C1 — cache respons bacaan dalam MEMORI sahaja (pemboleh ubah JS; hilang apabila tab ditutup). Tiada localStorage,
  // IndexedDB atau cache service worker. Dikosongkan apabila token bertukar; selepas tulisan, senarai yang terjejas dibuang (P2, rcDrop).
  // Skrin yang pernah dibuka dipaparkan serta-merta, kemudian disemak semula di latar (stale-while-revalidate).
  var RC_READ = {};
  ['dashboard.load', 'class.list', 'student.list', 'obs.list', 'obs.history', 'obs.unseen', 'form.list', 'plan.load', 'catalog.load', 'bank.act.list', 'bank.ws.list', 'sub.load', 'profile.load',
    'school.load', 'admin.dashboard', 'admin.teachers', 'admin.payments', 'admin.audit', 'admin.settings', 'admin.schools',
    'admin.catalogStatus', 'admin.content.list', 'admin.retention', 'sum.kelas', 'sum.report'].forEach(function (a) { RC_READ[a] = true; });
  // Rumusan: jawapan besar dan mahal. Disemak semula di latar selepas 5 minit (pelayan tetap menolak simpanan jika rekod telah berubah), dan dibuang daripada memori selepas 60 minit tidak digunakan.
  var RC_SUM = /^sum\./, RC_SUM_FRESH = 300000, RC_SUM_IDLE = 3600000;
  function rcSweep() { Object.keys(RC.map).forEach(function (k) { if (RC_SUM.test(k) && Date.now() - RC.map[k].use > RC_SUM_IDLE) delete RC.map[k]; }); }
  setInterval(rcSweep, 300000);
  var RC = { tok: null, map: {}, gen: 0, reval: 0, fly: {} }, RC_MAX = 2000000; // P2: had memori 2 MB; entri paling lama tidak digunakan dibuang
  function rcKey(action, payload) { return action + '|' + JSON.stringify(payload || {}); }
  function rcTok() { if (RC.tok !== S.token) { RC.map = {}; RC.fly = {}; PP = {}; RC.tok = S.token; RC.gen++; } }
  function rcPut(k, res) {
    takeBell(res);
    var now = Date.now(), n = 0;
    RC.map[k] = { res: res, json: rcJson(res), at: now, use: now };
    Object.keys(RC.map).sort(function (a, b) { return RC.map[b].use - RC.map[a].use; }).forEach(function (x) { n += RC.map[x].json.length; if (n > RC_MAX && x !== k) delete RC.map[x]; });
  }
  function rcJson(res) { return JSON.stringify(res && res._perf ? Object.assign({}, res, { _perf: undefined }) : res); } // ukuran masa DEV bukan perubahan data
  /** Halaman yang menetapkan keadaan daripada respons pertama (cth. tahap/gred lalai) menghantar muatan berbeza pada lawatan
   *  seterusnya. Salin entri bercache yang SEDIA ADA ke kunci muatan itu (respons pelayan sama). Jika entri telah dibuang
   *  oleh tulisan, tiada apa disalin — data basi tidak diperkenalkan. */
  function rcAlias(action, from, to) {
    var e = RC.map[rcKey(action, from)], k = rcKey(action, to);
    if (e && k !== rcKey(action, from) && !RC.map[k]) RC.map[k] = { res: e.res, json: e.json, at: e.at, use: e.use };
  }
  /** Selepas tulisan: buang respons bercache yang terjejas (P2). Bank → senarai bank sahaja; murid → senarai murid, pemerhatian dan rumusan; pemerhatian → pemerhatian dan rumusan;
   *  rumusan → Laporan Kemajuan sahaja (pakej kelas dikemas kini oleh suPatch); kelas, borang dan rancangan → semua
   *  kecuali bank; tindakan lain (profil, tahun, pakej, SA) atau tidak diketahui → semua. Katalog (data rujukan) kekal. */
  function rcDrop(action) {
    var g = (/^(bank|student|obs|sum|class|form|plan)\./.exec(action || '') || [])[1];
    RC.gen++; PP = {};
    Object.keys(RC.map).forEach(function (k) {
      var bank = k.indexOf('bank.') === 0, hit = g === 'bank' ? bank : g === 'student' ? /^(student|obs|sum)\./.test(k) : g === 'obs' ? /^(obs|sum)\./.test(k) : g === 'sum' ? k.indexOf('sum.report|') === 0 : g ? !bank : true;
      if (hit && k.indexOf('catalog.load|') !== 0) delete RC.map[k];
    });
  }
  /** Simpan di latar: senarai yang sudah dikemas kini pada skrin dikekalkan dan disemak semula selepas pelayan mengesahkan. Rumusan dan pemerhatian dikira daripada
   *  rekod lain, jadi dibuang apabila sumbernya berubah. */
  function rcLapuk(action) {
    var g = (/^(\w+)\./.exec(action) || [])[1]; RC.gen++; PP = {};
    Object.keys(RC.map).forEach(function (k) {
      var a = k.split('|')[0]; if (!kena(action, a)) return;
      if (g === 'sum' && a === 'sum.kelas') return; // dikemas kini oleh suPatch
      if (/^sum\./.test(a) ? g !== 'sum' || a === 'sum.report' : /^obs\.(history|unseen)$/.test(a)) delete RC.map[k]; else RC.map[k].at = 0;
    });
  }
  function rcRead(action, payload, seq) {
    rcTok(); rcSweep();
    var k = rcKey(action, payload), e = RC.map[k];
    if (e) {
      e.use = Date.now();
      if (Date.now() - e.at > (RC_SUM.test(action) ? RC_SUM_FRESH : 1500) && !e.busy) rcRevalidate(k, action, payload, seq);
      return Promise.resolve(e.res);
    }
    var g = RC.gen, tok = S.token, fly = RC.fly[k];
    if (fly) return fly.then(function (r) { // P2: pramuat senarai ini sedang berjalan → tunggu jawapannya; gagal → panggilan sendiri
      if (tok !== S.token) return new Promise(function () {});
      return r ? checkRes(r, seq, false, tok) : rcRead(action, payload, seq);
    });
    return whenIdle(action).then(function (sedia) { g = RC.gen; return sedia ? API.call(action, payload, { token: S.token }) : qLuar(); }).then(function (res) {
      if (res && res.ok && g === RC.gen && RC.tok === S.token) rcPut(k, res); // tulisan berlaku semasa bacaan → jangan cache (mungkin lapuk)
      return checkRes(res, seq, false, tok);
    });
  }
  function rcRevalidate(k, action, payload, seq) {
    var e = RC.map[k]; e.busy = true; RC.reval++; syncInd();
    whenIdle(action).then(function (sedia) {
      if (!sedia) { e.busy = false; RC.reval--; syncInd(); return; } // perubahan belum sampai ke pelayan: paparan tempatan kekal
      var g = RC.gen, tok = S.token;
      return API.call(action, payload, { token: tok }).then(function (res) {
        e.busy = false; RC.reval--; syncInd();
        if (!res || !res.ok) { if (res && res.code === 'SESSION_EXPIRED' && tok && tok === S.token) endSession('Sesi anda telah tamat. Sila log masuk semula.'); else if (res && res.code === 'PRIVACY_REQUIRED' && tok === S.token) privacyStop(); return; }
        takeBell(res);
        if (g !== RC.gen || RC.tok !== S.token) return; // data basi tidak menimpa data baharu
        var changed = rcJson(res) !== e.json;
        if (action === 'dashboard.load') {
          var y0 = S.years && S.years.selected; S.years = res.years; S.sub = res.dashboard && res.dashboard.subscription; renderYear();
          if (y0 !== res.years.selected) rcDrop(''); // tahun ditukar pada peranti lain
        }
        rcPut(k, res);
        if (changed && seq === S.pageSeq && !pageBusy()) rerender();
      });
    });
  }
  /** Skrin sedang disunting atau dialog terbuka: jangan lukis semula (data baharu digunakan pada lawatan seterusnya). */
  function pageBusy() {
    var a = document.activeElement, c = $('#content');
    return RT.dirty || BF.dirty || OB.dirty || OB.saving || SU.dirty || SU.saving || ((SU.ed || SU.baru) && !!$('#suf')) || !!($('#modal-root') && $('#modal-root').firstChild) || !!$('.ui-confirm') || !!$('.sens-dlg') || !!$('#bell-panel') ||
      !!(a && c && c.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }
  function rerender() {
    var c = $('#content'), y = window.scrollY, st = c ? c.scrollTop : 0;
    S.pageSeq++;
    var pg = pageOf(S.route);
    pg.fn(pg.m);
    setTimeout(function () { window.scrollTo(0, y); if (c) c.scrollTop = st; }, 0);
  }

  // C4 / P3 — baris gilir simpanan (js/gilir.js). Satu turutan bagi semua tulisan. Simpanan latar (S.bg, suis pelayan SAVE_BACKGROUND) dipaparkan serta-merta;
  // tindakan berisiko (padam, nyahaktif, pembayaran, Muktamad/Lengkap, keputusan SA) tetap menunggu jawapan pelayan.
  var Q = window.KarisGilir({
    hantar: function (action, p, tok, op, bg) { return API.call(action, p, { token: tok, write: true, opId: bg ? op : undefined, onBusy: bg ? null : toast }).then(function (r) { if (r && r.bg === false) S.bg = false; return r; }); },
    uid: API.uid, ubah: function () { qUbah(); },
    tahan: function (r) {
      if (r.code === 'SESSION_EXPIRED') return S.token ? endSession('Sesi anda telah tamat. Sila log masuk semula.') : undefined;
      if (r.code === 'MUST_CHANGE_PASSWORD') return renderMustChange();
      privacyGate().then(function (ok) { if (ok && S.token) { rcDrop(''); Q.sambung(S.token); toast('Terima kasih. Perubahan anda sedang dihantar.'); } });
    }
  });
  var WQ = { waiters: [], failed: 0 };
  Object.defineProperty(WQ, 'pending', { get: function () { return Q.n(); } });
  function wqPush(action, payload) {
    var tok = S.token; rcTok(); rcDrop(action);
    return Q.push({ action: action, p: payload || {}, tok: tok }).then(function (res) { rcDrop(action); return res && res.code === 'QUEUE' ? res : checkRes(res, 0, true, tok); });
  }
  /** Adakah tulisan ini mengubah jawapan bacaan itu? Bacaan yang tidak terjejas tidak perlu menunggu. */
  function kena(tulis, baca) {
    if (!baca || baca === 'catalog.load' || /^(school|public|auth)\./.test(baca)) return !baca;
    var g = (/^(bank|student|obs|sum|class|form|plan)\./.exec(tulis || '') || [])[1], bank = /^bank\./.test(baca);
    return !g ? true : g === 'bank' ? bank : g === 'student' ? /^(student|obs|sum|ana)\./.test(baca) : g === 'obs' ? /^(obs|sum|ana)\./.test(baca) : g === 'sum' ? /^(sum|ana)\./.test(baca) : !bank;
  }
  /** Tunggu tulisan yang menjejaskan bacaan ini (tanpa action: semua tulisan). Janji false = baris gilir tersekat kerana talian; jangan baca pelayan. */
  function whenIdle(action) {
    var perlu = function () { return Q.ada(function (y) { return kena(y.action, action); }); };
    if (!perlu()) return Promise.resolve(true); if (Q.sekat()) return Promise.resolve(false);
    return new Promise(function (r) { WQ.waiters.push(function () { if (perlu() && !Q.sekat()) return false; r(!perlu()); return true; }); });
  }
  function qLuar() { return { ok: false, code: 'OFFLINE', message: 'Perubahan terbaharu anda belum sampai ke pelayan. Data dimuatkan semula apabila sambungan pulih.' }; }
  function qUbah() {
    WQ.waiters = WQ.waiters.filter(function (f) { return !f(); });
    qTanda(); syncInd(); qJalur();
  }
  /** Simpan optimistik: UI dikemas kini serta-merta; onFail memulihkan keadaan dan memaparkan ralat. x (P3): { p, key, id, nid, idf, vf, label, isi, buka, buang } → simpan di latar. */
  function optimistic(action, payloadFn, onOk, onFail, x) {
    if (S.bg && x) return simpanLatar(action, Object.assign({ onOk: onOk }, x));
    call(action, payloadFn, { write: true }).then(function (r) {
      if (r && r.ok) return onOk && onOk(r);
      WQ.failed++;
      if (onFail) onFail(r || {}); else toast('Perubahan TIDAK disimpan: ' + ((r && r.message) || 'Ralat.'));
    }, function () { WQ.failed++; });
  }
  /** Simpan di latar. Skrin mesti sudah dikemas kini oleh pemanggil; cache senarai dikekalkan dan disemak semula selepas pelayan mengesahkan. */
  function simpanLatar(action, x) {
    var tok = S.token; touch(true); rcTok(); rcLapuk(action);
    var ok = x.onOk;
    return Q.push(Object.assign({ vf: 'baseVersion' }, x, { action: action, tok: tok, bg: true, onOk: function (r) { rcLapuk(action); takeBell(r); if (S.token && ok) ok(r); },
      onTolak: function (r) { if (/^sum\./.test(action)) suForget(); if (x.onTolak) x.onTolak(r); qDialogKira(); } }));
  }
  /** UUID v4 bagi ID rekod baharu; pelayan menolak ID yang sudah digunakan oleh guru lain. */
  function uuid() {
    if (window.crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
  }
  // PD-P-15: jika aplikasi ditutup sebelum pelayan mengesahkan, peranti hanya mengingati BILANGAN dan MASA (tiada nama, tiada kandungan), supaya guru diberitahu.
  var QT = 'karis.q', TAB = (function () { var t = null; try { t = sessionStorage.getItem('karis.tab'); if (!t) sessionStorage.setItem('karis.tab', t = API.uid()); } catch (e) { t = API.uid(); } return t; })();
  var qLama = null, qKunci = null, qSekat = false;
  /** Baris gilir dibuang tanpa pilihan guru (tertahan terlalu lama, atau akaun lain log masuk): tanda bilangan dan masa dikekalkan untuk amaran. */
  function qBuangSenyap() { var m = lsGet(QT) || {}; if (m[TAB]) { m['x' + API.uid().slice(0, 8)] = m[TAB]; delete m[TAB]; lsSet(QT, m); } Q.kosong(); }
  function qTanda() {
    var n = Q.bg() + Q.tolak().length, m = lsGet(QT) || {}, ada = m[TAB], sejak = $('#content [data-ui-retry]') && !Q.n() && qSekat; qSekat = Q.sekat();
    if (sejak && S.route) setTimeout(function () { if ($('#content [data-ui-retry]')) go(S.route); }, 0); // talian pulih: skrin yang gagal dimuatkan dibuka semula
    if (qLama && qLama.tab === TAB) return; // amaran daripada bukaan sebelumnya belum dibaca: jangan ditimpa
    if (!n) { if (ada) { delete m[TAB]; lsSet(QT, Object.keys(m).length ? m : null); } if (qKunci) { qKunci(); qKunci = null; } return; }
    if (!ada || ada.n !== n) { m[TAB] = { n: n, at: Q.sejak() }; lsSet(QT, m); }
    if (!qKunci && navigator.locks) { qKunci = function () {}; navigator.locks.request('karis.q.' + TAB, function () { return new Promise(function (r) { qKunci = r; if (!Q.bg() && !Q.tolak().length) r(); }); }).catch(function () {}); } // tab lain tahu tab ini masih hidup
  }
  /** Semasa aplikasi dibuka: tanda daripada tab yang sudah ditutup atau dimuat semula. */
  function qSemakLama() {
    var m = lsGet(QT); if (!m || qLama || !S.me || S.me.role !== 'TEACHER') return;
    (navigator.locks ? navigator.locks.query().then(function (q) { return (q.held || []).map(function (x) { return x.name; }); }, function () { return []; }) : Promise.resolve([])).then(function (hidup) {
      var k = Object.keys(m).filter(function (t) { return t === TAB ? !Q.bg() && !Q.tolak().length : hidup.indexOf('karis.q.' + t) < 0; }); if (!k.length || qLama) return;
      qLama = { n: k.reduce(function (a, t) { return a + m[t].n; }, 0), at: Math.min.apply(null, k.map(function (t) { return m[t].at; })), k: k, tab: k.indexOf(TAB) >= 0 ? TAB : '' }; qJalur();
    });
  }
  function qJam(ms) { return fmtTs(new Date(ms).toISOString()); }
  /** Jalur kekal di bawah skrin: simpanan ditolak (merah) atau simpanan lama yang mungkin hilang (kuning). */
  function qJalur() {
    var el = $('#q-jalur'), T = S.token ? Q.tolak() : [], h = '';
    if (T.length) h = '<div class="qj err" role="alert"><span><b>' + T.length + ' perubahan TIDAK disimpan.</b> Isi anda masih ada pada peranti ini.</span><button type="button" class="btn sm" id="qj-lihat">Lihat</button></div>';
    else if (qLama && S.token && S.me) h = '<div class="qj warn" role="alert"><span><b>' + qLama.n + ' perubahan pada ' + esc(qJam(qLama.at)) + ' mungkin tidak disimpan.</b> KARIS ditutup sebelum pelayan mengesahkannya. Semak rekod terakhir anda.</span><button type="button" class="btn sm" id="qj-ok">Faham</button></div>';
    if (!h) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'q-jalur'; el.className = 'noprint'; document.body.appendChild(el); }
    if (el.dataset.h === h) return; el.dataset.h = h; el.innerHTML = h;
    if ($('#qj-lihat')) $('#qj-lihat').onclick = qDialog;
    if ($('#qj-ok')) $('#qj-ok').onclick = function () { var m = lsGet(QT) || {}; qLama.k.forEach(function (t) { delete m[t]; }); qLama = null; lsSet(QT, Object.keys(m).length ? m : null); qTanda(); qJalur(); };
  }
  function qDialogKira() { toast('Satu perubahan TIDAK disimpan. Lihat jalur merah di bawah.'); }
  /** Senarai simpanan yang ditolak. Guru memilih; tiada timpaan dan tiada kehilangan senyap. */
  function qDialog() {
    var T = Q.tolak(); if (!T.length) return closeModal();
    openModal('<h2>Perubahan yang tidak disimpan</h2>' + T.map(function (it, i) {
      var r = it.res || {}, lain = r.code === 'CONFLICT' && r.v, e = r.errors ? Object.keys(r.errors).map(function (k) { return r.errors[k]; }).join(' ') : '';
      return '<div class="q-it" data-i="' + i + '"><h3>' + esc(it.label || 'Perubahan') + '</h3><p>' + esc(lain ? 'Rekod ini telah diubah di peranti lain selepas anda membukanya. Pilih versi yang hendak digunakan.' : e || r.message || 'Pelayan menolak simpanan ini.') + '</p>' +
        (it.isi ? '<details><summary>Isi yang anda taip</summary><textarea rows="4" readonly>' + esc(it.isi) + '</textarea></details>' : '') + '<div class="acts">' +
        (lain ? '<button type="button" class="btn primary sm" data-q="saya">Guna versi saya</button><button type="button" class="btn sm" data-q="buang">Guna versi peranti lain</button>'
          : '<button type="button" class="btn primary sm" data-q="cuba">' + (r.code === 'DUPLICATE' ? 'Simpan juga' : 'Cuba semula') + '</button>' + (it.buka ? '<button type="button" class="btn sm" data-q="buka">Buka semula</button>' : '') + '<button type="button" class="btn sm" data-q="buang">Buang</button>') + '</div></div>';
    }).join('') + '<div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button></div>', true);
    $('#mclose').onclick = closeModal;
    $all('.q-it [data-q]').forEach(function (b) { b.onclick = function () {
      var it = T[Number(b.closest('.q-it').dataset.i)], q = b.dataset.q, r = it.res || {};
      if (q === 'buka') { closeModal(); return it.buka(it); }
      if (q === 'buang') return UI.confirm({ title: 'Buang perubahan ini?', body: r.code === 'CONFLICT' ? 'Versi anda dibuang dan versi peranti lain dikekalkan.' : 'Isi yang belum disimpan akan hilang.', ok: 'Ya, buang' }).then(function (ok) {
        if (!ok) return; Q.buang(it); closeModal(); rcDrop(it.action); if (/^student\./.test(it.action)) SM.d = null; if (Q.tolak().length) qDialog(); else if (S.route && !pageBusy()) rerender();
      });
      if (r.code === 'DUPLICATE') it.p.dupOk = true;
      Q.cubaSemula(it, q === 'saya' ? r.v : 0); closeModal(); toast('Menghantar semula…'); if (Q.tolak().length) qDialog();
    }; });
  }
  ['online', 'focus', 'pageshow'].forEach(function (ev) { window.addEventListener(ev, function () { Q.bangun(); }); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') Q.bangun(); });
  // Iterasi 8A — penghantaran latar yang mesti sampai (log keluar, AUDIT cetak): dicuba semula dengan token asal walaupun skrin telah bertukar.
  var BG = { tail: Promise.resolve() }, BG_WAIT = [2000, 5000, 15000, 30000, 60000];
  function bgSend(action, payload, tok) {
    var i = 0;
    var go1 = function () {
      return API.call(action, payload, { token: tok, keepalive: true }).then(function (r) {
        if (!r || !/^(NETWORK|OFFLINE|TIMEOUT|SERVER_UNAVAILABLE|LOCK_TIMEOUT|ERROR)$/.test(r.code || '') || i >= BG_WAIT.length) return r;
        return new Promise(function (ok) { setTimeout(ok, BG_WAIT[i++]); }).then(go1);
      });
    };
    BG.tail = BG.tail.then(go1, go1);
    return BG.tail;
  }
  // E-4 — data cetak dipramuat (memori sahaja, peek: tiada AUDIT). Dibuang selepas sebarang tulisan, pertukaran sesi atau 5 minit;
  // kunci mengandungi versi rekod. Butang cetak: guna pramuat + print.log (AUDIT); tiada pramuat → panggilan biasa (AUDIT oleh pelayan).
  var PP = {};
  function printKey(action, payload, ver) { return rcKey(action, payload) + '|v' + ver; }
  function printPre(action, payload, ver) {
    rcTok();
    var k = printKey(action, payload, ver), e = PP[k], tok = S.token;
    if (!tok || (e && Date.now() - e.at < 300000)) return;
    var ne = { at: Date.now() };
    ne.p = whenIdle(action).then(function (sedia) { return sedia ? API.call(action, Object.assign({}, payload, { peek: true }), { token: tok }) : null; })
      .then(function (r) { if (!r || !r.ok) { if (PP[k] === ne) delete PP[k]; return null; } return r; });
    PP[k] = ne;
  }
  function printData(action, payload, ver) {
    return whenIdle(action).then(function (sedia) {
      if (!sedia) return qLuar();
      var e = PP[printKey(action, payload, ver)], tok = S.token;
      if (!e || Date.now() - e.at >= 300000) return call(action, payload);
      return e.p.then(function (r) {
        if (tok !== S.token) return new Promise(function () {});
        if (!r) return call(action, payload);
        bgSend('print.log', { action: action, payload: payload }, tok);
        return r;
      });
    });
  }
  // E-6 — panaskan pelayan semasa skrin log masuk dibuka (paling kerap sekali setiap 4 minit; tiada data dihantar).
  var warmAt = 0;
  function warm() { if (Date.now() - warmAt < 240000) return; warmAt = Date.now(); API.call('ops.warm'); }

  // C5 / PD-5C-1 — penunjuk kecil: "Menyimpan…" sentiasa kelihatan sehingga semua tulisan selesai; "Mengemas kini…" semasa semakan latar.
  function syncInd() {
    var el = $('#sync');
    if (!el) { el = document.createElement('div'); el.id = 'sync'; el.className = 'sync hidden'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    var nb = Q.bg(), txt = Q.ditahan() ? '' : Q.sekat() ? nb + ' perubahan menunggu ' + (navigator.onLine === false || /^(NETWORK|OFFLINE|TIMEOUT)$/.test(Q.sebab()) ? 'sambungan internet' : 'pelayan') : Q.tunggu() ? 'Menyimpan…' : nb ? 'Menyegerakkan ' + nb + ' perubahan…' : (RC.reval ? 'Mengemas kini…' : '');
    if (el.textContent !== txt) el.textContent = txt;
    el.classList.toggle('hidden', !txt);
    el.classList.toggle('saving', !!WQ.pending); el.classList.toggle('sekat', Q.sekat() && nb > 0);
  }
  window.addEventListener('beforeunload', function (e) {
    if (WQ.pending || Q.tolak().length) { e.preventDefault(); e.returnValue = 'Perubahan masih disimpan. Tunggu sehingga "Menyimpan…" hilang.'; return e.returnValue; }
  });
  // Ujian Iterasi 5C (DEV SAHAJA): akses baca ke keadaan cache/gilir dan panggilan aplikasi. Tiada dalam binaan PROD (ENV gate).
  if (CFG.ENV === 'DEV') window.__KARIS_TEST__ = Object.freeze({
    call: function (a, p, o) { return call(a, p, o); }, rcKeys: function () { return Object.keys(RC.map); },
    rcGet: function (a, p) { var e = RC.map[rcKey(a, p)]; return e ? JSON.parse(e.json) : null; },
    gen: function () { return RC.gen; }, pending: function () { return WQ.pending; }, bad: function () { return Q.tolak().length; }, borang: function (c) { newForm(c); }, latar: function (v) { if (v !== undefined) S.bg = v; return !!S.bg; }, start: function (t) { startSession(t); },
    idle: function (min) { S.lastAct = Date.now() - min * 60000; }, tick: function () { idleTick(); }, resume: function (min) { S.freshAt = Date.now() - min * 60000; onResume(); }, preloaded: function () { return PRE.done; }
  });
  // C2 — pramuat skrin biasa selepas log masuk (berturut, di latar; diteruskan walaupun pengguna menavigasi). Berhenti jika token bertukar.
  function preload() {
    var tok0 = S.token, list;
    var open = function (route) { return S.nav.some(function (m) { return m.route === route && m.state === 'OPEN'; }); };
    if (!S.me || !tok0) return;
    if (S.me.role !== 'SUPER_ADMIN') {
      // P2: dua panggilan gabungan (kelas + borang + murid, kemudian bank). Pelayan menyemak setiap senarai seperti panggilan biasa.
      var jimat = navigator.connection && navigator.connection.saveData; PRE.done = 0;
      return preGroup([open('kelas') ? ['class.list', { year: yearSel() }] : null, open('borang') ? ['form.list', blPayload()] : null, open('senarai-murid') ? ['student.list', { year: yearSel() }] : null]).then(function () {
        PRE.done = 1; if (jimat || !S.token || S.token !== tok0) return;
        return preGroup([open('bank-aktiviti') ? ['bank.act.list', bkPayload('ACT')] : null, open('bank-lembaran-kerja') ? ['bank.ws.list', bkPayload('WS')] : null]).then(function () { PRE.done = 2; });
      });
    }
    list = [['admin.teachers', saTeacherState], ['admin.payments', { status: saPayStatus, page: saPayPage }]];
    var next = function (i) {
      if (i >= list.length || !S.token || S.token !== tok0) return;
      var k = rcKey(list[i][0], list[i][1]);
      if (RC.map[k]) return next(i + 1);
      var g = RC.gen;
      whenIdle().then(function () { return API.call(list[i][0], list[i][1], { token: S.token }); }).then(function (res) {
        if (res && res.ok && g === RC.gen && RC.tok === S.token) rcPut(k, res);
        next(i + 1);
      });
    };
    rcTok(); next(0);
  }

  var PRE = { done: 0 };
  function preGroup(list) {
    rcTok();
    var tok = S.token, g;
    list = list.filter(function (x) { if (!x) return false; x.k = rcKey(x[0], x[1]); return !RC.map[x.k] && !RC.fly[x.k]; });
    if (!list.length || !tok) return Promise.resolve();
    var all = whenIdle().then(function (sedia) { g = RC.gen; if (!sedia) return null; return API.call('preload.load', { calls: list.map(function (x) { return { a: x[0], p: x[1] }; }) }, { token: tok }); });
    list.forEach(function (x, i) {
      var me = RC.fly[x.k] = all.then(function (r) {
        var v = r && r.ok && r.res && r.res[i];
        if (RC.fly[x.k] === me) delete RC.fly[x.k];
        if (!v || !v.ok || RC.tok !== tok || S.token !== tok || g !== RC.gen) return null; // tulisan berlaku atau sesi bertukar: buang
        rcPut(x.k, v); return v;
      });
    });
    return all.then(function () {});
  }

  // ------------------------------------------------------------ Peranti (Iterasi P1): kekal log masuk
  // SATU-SATUNYA tempat localStorage digunakan. Hanya bagi sesi yang pelayan sahkan sebagai kekal (guru, bukan Super Admin).
  var DEV_KEEP = 'karis.k', DEV_COPY = 'karis.d', DEV_REVOKE = 'karis.rv', COPY_VER = 2, COPY_MAX = 7 * 86400000; // PD-P-10: 7 hari
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  // Teks awam (Terma, Notis Privasi) yang lebih baharu daripada fail laman ini. Bukan data guru; dibuang apabila laman dikemas kini.
  var TX_KEY = 'karis.teks';
  function devWipe() { lsSet(DEV_KEEP, null); lsSet(DEV_COPY, null); }
  function mytDay(ms) { return new Date((ms || Date.now()) + 28800000).toISOString().slice(0, 10); }
  /** Cincangan yang sama seperti dalam SESSION pelayan; tidak boleh digunakan untuk log masuk. */
  function sessHash(tok) {
    if (!(window.crypto && crypto.subtle)) return Promise.resolve('');
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode('karis-sess:' + tok)).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    }, function () { return ''; });
  }
  function revAdd(h) { if (!h) return; var a = (lsGet(DEV_REVOKE) || []).filter(function (x) { return x !== h; }); a.push(h); lsSet(DEV_REVOKE, a.slice(-20)); }
  function revDone(h) { var a = (lsGet(DEV_REVOKE) || []).filter(function (x) { return x !== h; }); lsSet(DEV_REVOKE, a.length ? a : null); }
  /** Log keluar yang dibuat tanpa internet: pelayan dimaklumkan apabila talian kembali. */
  function revFlush() {
    var a = lsGet(DEV_REVOKE); if (!Array.isArray(a) || !a.length || navigator.onLine === false) return;
    a.forEach(function (h) { API.call('auth.revoke', { h: h }).then(function (r) { if (r && r.ok) revDone(h); }); });
  }
  /** Simpan sesi baharu. keep = jawapan pelayan. Sesi lama pada peranti ini (jika ada) dibuang dan ditamatkan. */
  function devStart(token, keep) {
    setTimeout(revFlush, 3000); // cincangan yang tertinggal (tab ditutup sebelum pelayan menjawab)
    var old = lsGet(DEV_KEEP);
    if (old && old.t && old.t !== token) sessHash(old.t).then(function (h) { revAdd(h); revFlush(); });
    if (!old || old.t !== token) { lsSet(DEV_COPY, null); if (!keep) lsSet(DEV_KEEP, null); } // kekal: kunci ditulis ganti terus, supaya tab lain tahu akaun bertukar
    S.keep = !!keep; S.kid = ''; S.kh = '';
    if (keep) {
      S.kid = old && old.t === token ? old.id : API.uid();
      if (lsSet(DEV_KEEP, { t: token, id: S.kid })) { store('karis.t', null); sessHash(token).then(function (h) { if (S.token === token) S.kh = h; }); return; }
      S.keep = false; devWipe(); // storan disekat: sesi tab ini sahaja
    }
    store('karis.t', token);
  }
  /** Senarai putih salinan dashboard. Medan yang tidak dinamakan di sini TIDAK disimpan (cth. e-mel, nama pengguna, notis, mesej, catatan, murid). */
  var CP_EL = { E1: 1, E2: 1, E3: 1, E4: 1 }, CP_SUB = { status: 1, packageId: 1, packageName: 1, startDate: 1, endDate: 1, trial: 1 }, CP_CLS = [{ id: 1, label: 1 }];
  var CP_SPEC = {
    me: { fullName: 1, role: 1 }, sub: CP_SUB,
    nav: [{ key: 1, group: 1, label: 1, icon: 1, route: 1, feature: 1, state: 1, lockLabel: 1 }],
    years: { current: 1, selected: 1, offer: 1, options: [{ year: 1, current: 1, active: 1, readOnly: 1, note: 1 }] },
    dash: {
      subscription: CP_SUB, payClosed: 1, profile: { fullName: 1, schoolName: 1, state: 1, schoolLevel: 1 },
      annualPlan: { locked: 1, year: 1, level: 1, total: 1, target: CP_EL, plans: [{ grade: 1, label: 1, status: 1, versionNo: 1, coverage: 1, byElement: CP_EL }] },
      forms: { isCurrentYear: 1, today: 1, todayLabel: 1, canForm: 1, classCount: 1, todaySessions: [{ classId: 1, label: 1, time: 1, start: 1, practice: 1, form: { id: 1, status: 1 } }],
        drafts: { count: 1, items: [{ id: 1, date: 1, label: 1, practice: 1, amend: 1 }] }, coverage: [{ grade: 1, label: 1, planned: 1, implemented: 1, total: 1 }] },
      role: { pbkRole: 1, pbkRoleName: 1, canPrint: 1,
        week: { locked: 1, notCurrent: 1, year: 1, holiday: 1, month: 1, week: 1, monthName: 1, range: { from: 1, to: 1 }, reserve: 1, startsOn: 1, basis: 1, confirmed: 1, hasPlans: 1, canForm: 1,
          grades: [{ grade: 1, label: 1, classes: CP_CLS, items: [{ id: 1, code: 1, element: 1, text: 1, status: 1 }] }] },
        month: { locked: 1, year: 1, currentMonth: 1, basis: 1, confirmed: 1, total: 1, target: CP_EL,
          grades: [{ grade: 1, label: 1, implemented: 1, total: 1, byElement: CP_EL, months: [{ month: 1, planned: 1, done: 1, cells: [{ week: 1, holiday: 1, reserve: 1, items: [{ code: 1, status: 1, w5: 1 }] }] }] }] } }
    }
  };
  function pick(o, spec) {
    if (spec === 1) return o === null || /^(string|number|boolean)$/.test(typeof o) ? o : undefined;
    if (o === null || o === undefined) return o;
    if (Array.isArray(spec)) return Array.isArray(o) ? o.map(function (x) { return pick(x, spec[0]); }) : undefined;
    var r = {}; Object.keys(spec).forEach(function (k) { if (Object.prototype.hasOwnProperty.call(o, k)) { var v = pick(o[k], spec[k]); if (v !== undefined) r[k] = v; } });
    return r;
  }
  function copySave(d) {
    if (!S.keep || !S.token || !d || !S.me || S.me.role !== 'TEACHER' || !S.years) return;
    var k = lsGet(DEV_KEEP); if (!k || k.t !== S.token) return;
    var c = pick({ me: S.me, nav: S.nav, years: S.years, sub: S.sub, dash: d }, CP_SPEC); c.v = COPY_VER; c.id = k.id; c.at = Date.now();
    if (!lsSet(DEV_COPY, c)) lsSet(DEV_COPY, null);
  }
  function copyLoad(id) {
    var c = lsGet(DEV_COPY); if (!c) return null;
    var umur = Date.now() - c.at;
    if (c.v !== COPY_VER || c.id !== id || !(umur >= -300000 && umur < COPY_MAX) || !c.me || c.me.role !== 'TEACHER' || !c.dash || !c.years || mytDay(c.at).slice(0, 4) !== mytDay().slice(0, 4)) { lsSet(DEV_COPY, null); return null; }
    if (mytDay(c.at) !== mytDay()) { c.lama = true; if (c.dash.forms) c.dash.forms.todaySessions = null; if (c.dash.role) c.dash.role = { pbkRole: c.dash.role.pbkRole, lama: true }; } // hari lain: jadual dan minggu semalam tidak dipaparkan
    return c;
  }
  /** Buka aplikasi dengan sesi kekal: salinan serta-merta, kemudian pelayan menyemak sesi dan mengemas kini di belakang. */
  function startKept(k) {
    S.token = k.t; devStart(k.t, true); rcTok();
    var c = S.keep ? copyLoad(S.kid) : null;
    if (c) {
      S.me = c.me; S.nav = c.nav || []; S.years = c.years; S.sub = c.sub; S.dash = null; S.copy = { at: c.at, dash: c.dash };
      renderShell(); go(updRoute('dashboard'), true);
    } else app.innerHTML = '<div class="boot">' + UI.skeleton(4) + '</div>';
    refreshSession();
  }
  var TRANSIENT = /^(NETWORK|OFFLINE|TIMEOUT|SERVER_UNAVAILABLE|LOCK_TIMEOUT|ERROR|MAINTENANCE|CONFIG)$/;
  /** Muat semula kerangka dan dashboard. Kegagalan rangkaian TIDAK mengeluarkan guru: salinan kekal dan boleh dicuba semula. */
  function refreshSession() {
    var tok = S.token; if (!tok || S.refreshing) return; S.refreshing = tok; copyNote(''); rcTok(); var g = RC.gen;
    API.call('session.load', {}, { token: tok }).then(function (res) {
      if (S.refreshing === tok) S.refreshing = null;
      if (tok !== S.token) return;
      if (!res || !res.ok) {
        if (res && res.code === 'SESSION_EXPIRED') return endSession('Sesi anda telah tamat. Sila log masuk semula.');
        if (S.me && $('#shell')) return copyNote((res && res.message) || 'Sambungan gagal.');
        return bootFail(res);
      }
      if (res.me.mustChange || res.privacy) { lsSet(DEV_COPY, null); S.copy = null; return enter(tok, res); }
      if (!$('#shell') || !S.me) return enter(tok, res);
      if (g !== RC.gen) { if (Q.sekat()) { copyNote('Menunggu sambungan.'); return; } return whenIdle().then(refreshSession); } // guru menyimpan sesuatu semasa menunggu: jawapan ini mungkin lapuk
      var y0 = S.years && S.years.selected;
      takeSession(res); renderNav(); renderYear();
      if (y0 !== undefined && S.years && S.years.selected !== y0) rcDrop('');
      if (res.dashboard) rcPut(rcKey('dashboard.load', {}), { ok: true, years: res.years, dashboard: res.dashboard });
      S.copy = null; S.dash = null; copySave(res.dashboard);
      var lukis = function () { if (tok !== S.token || S.route !== 'dashboard') return; if (pageBusy() || $('.rowmenu')) return setTimeout(lukis, 500); rerender(); };
      lukis();
      setTimeout(preload, 300);
    });
  }
  function copyNote(err) {
    var el = $('#cp-note'); if (!el || !S.copy) return;
    el.innerHTML = 'Data setakat ' + esc(fmtTs(new Date(S.copy.at).toISOString())) + (err ? ' · belum dikemas kini: ' + esc(err) + ' <button type="button" class="linkbtn" id="cp-retry">Cuba semula</button>' : ' · mengemas kini…');
    if (err) $('#cp-retry').onclick = function () { refreshSession(); };
  }
  function bootFail(res) {
    authShell('<h1 class="h-auth">KARIS tidak dapat dimuatkan</h1><div class="alert warn" role="alert">' + esc((res && res.message) || 'Sambungan gagal. Semak internet anda dan cuba lagi.') + '</div><p class="small muted">Anda masih log masuk pada peranti ini.</p>' +
      '<button class="btn primary block" type="button" id="bf-again">Cuba semula</button><div class="auth-links"><button class="linkbtn" id="bf-out">Log keluar</button></div>');
    $('#bf-again').onclick = function () { S.boot = null; app.innerHTML = '<div class="boot">' + UI.skeleton(4) + '</div>'; refreshSession(); };
    $('#bf-out').onclick = function () { logout(); };
    S.boot = true;
  }
  /** Aplikasi dibuka semula daripada latar: data lebih lama daripada 30 minit atau hari telah bertukar → kemas kini. */
  function onResume() { if (S.token && S.keep && S.me && $('#shell') && navigator.onLine !== false && (Date.now() - (S.freshAt || 0) > 1800000 || mytDay(S.freshAt) !== mytDay())) refreshSession(); }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { touch(); onResume(); } });
  window.addEventListener('online', function () { revFlush(); if (S.boot && S.token && $('#bf-again')) $('#bf-again').click(); else if (S.copy) refreshSession(); });
  // Tab lain pada peranti ini log keluar atau log masuk dengan akaun lain → tab ini turut menamatkan sesinya.
  window.addEventListener('storage', function (e) {
    if (!S.keep || !S.token || (e.key !== null && e.key !== DEV_KEEP)) return;
    var k = lsGet(DEV_KEEP); if (k && k.t === S.token) return;
    endSession(k ? 'Akaun lain telah log masuk pada peranti ini.' : 'Anda telah log keluar.', 'info');
  });
  /** PD-P-9: sesi kekal tidak log keluar selepas 60 minit tidak aktif, tetapi nama murid dibuang daripada memori dan skrin. */
  function hasStudents() { return !!SM.d || !!OB.f || !!SU.o || !!SU.r || Object.keys(RC.map).some(function (k) { return /^(student|obs)\./.test(k); }); }
  function purgeStudents() {
    Object.keys(RC.map).forEach(function (k) { if (/^(student|obs)\./.test(k)) delete RC.map[k]; });
    var hilang = OB.dirty || SU.dirty; suClear(); OB.f = null; OB.L = null; OB.dirty = false; OB.saving = false; // 9B: tanda dan catatan turut dibuang
    RC.gen++; PP = {}; SM.d = null; SM.q = ''; SM.id = '';
    var pr = $('#print-root'); if (pr) pr.innerHTML = '';
    if (STU_PAGES.indexOf(S.route) < 0) return;
    closeModal(); S.pageSeq++;
    content('<div class="section empty" id="sm-purged">' + icon('menu-senarai-murid') + '<h2>' + (/^(senarai|profil)-murid$/.test(S.route) ? 'Senarai murid disembunyikan' : /^(rumusan|laporan|analitik)/.test(S.route) ? 'Rumusan disembunyikan' : 'Pemerhatian disembunyikan') + '</h2><p class="muted">KARIS tidak digunakan selama 60 minit, jadi nama murid dibuang daripada skrin ini.' + (hilang ? ' Perubahan yang belum disimpan turut dibuang.' : '') + '</p><button class="btn primary" type="button" id="sm-again">Muat semula</button></div>');
    $('#sm-again').onclick = function () { go(S.route === 'profil-murid' || S.route === 'pemerhatian-isi' || S.route === 'rumusan-isi' ? CHILD[S.route] : S.route); };
  }
  /** Aktiviti pengguna. Tempoh tidak aktif disemak SEBELUM masa ditetapkan semula (peranti yang baru bangun daripada tidur). */
  function touch(viaCall) {
    var lama = S.token && Date.now() - S.lastAct > S.idleMin * 60000;
    if (lama && !S.keep && !viaCall) { logout(true); return true; }
    S.lastAct = Date.now();
    if (!lama || !S.keep || !hasStudents()) return false;
    var murid = STU_PAGES.indexOf(S.route) >= 0; purgeStudents(); return murid;
  }
  function idleTick() {
    if (!S.token || Date.now() - S.lastAct <= S.idleMin * 60000) return;
    if (!S.keep) return logout(true);
    if (hasStudents()) purgeStudents();
  }
  var IOS_TIP = 'Pengguna iPhone dan iPad: pasang KARIS pada skrin utama (Safari → Kongsi → Tambah ke Skrin Utama), kemudian log masuk dalam aplikasi itu. Tanpa pemasangan, Safari memadam sesi selepas 7 hari KARIS tidak dibuka.';

  // ------------------------------------------------------------ Borang
  function field(o) {
    var id = o.id || 'f-' + o.name; // o.id: apabila nama medan yang sama digunakan oleh borang lain pada skrin yang sama
    var input;
    if (o.type === 'select') {
      input = '<select id="' + id + '" name="' + o.name + '"' + (o.required ? ' required' : '') + '>' +
        (o.placeholder ? '<option value="">' + esc(o.placeholder) + '</option>' : '') +
        (o.options || []).map(function (op) { return '<option value="' + esc(op.value) + '"' + (String(op.value) === String(o.value) ? ' selected' : '') + '>' + esc(op.label) + '</option>'; }).join('') +
        '</select>';
    } else {
      input = '<input id="' + id + '" name="' + o.name + '" type="' + (o.type || 'text') + '"' +
        (o.value !== undefined ? ' value="' + esc(o.value) + '"' : '') +
        (o.autocomplete ? ' autocomplete="' + o.autocomplete + '"' : '') +
        (o.required ? ' required' : '') + (o.extra || '') + '>';
      // 6B-b (tambahan 2): butang mata — tekan dan tahan untuk melihat; dilepaskan/fokus beralih/hantar → tersembunyi semula.
      if (o.type === 'password') input = '<span class="pw-wrap">' + input + '<button type="button" class="pw-eye" aria-label="Tunjuk kata laluan" aria-pressed="false" aria-controls="' + id + '">' +
        '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><path d="M12 5C6.5 5 2.7 9.1 1.5 12c1.2 2.9 5 7 10.5 7s9.3-4.1 10.5-7C21.3 9.1 17.5 5 12 5zm0 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-2.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/></svg></button></span>';
    }
    return '<div class="field">' + (o.info ? '<div class="lab"><label for="' + id + '">' + esc(o.label) + '</label>' + UI.info(o.label, o.info) + '</div>' : '<label for="' + id + '">' + esc(o.label) + '</label>') + input +
      (o.hint ? '<div class="hint">' + esc(o.hint) + '</div>' : '') + '<div class="error" id="' + id + '-err"></div></div>';
  }
  function formData(form) {
    var o = {};
    $all('input,select,textarea', form).forEach(function (el) {
      if (!el.name) return;
      if (el.type === 'checkbox') o[el.name] = el.checked; else o[el.name] = el.value;
    });
    return o;
  }
  function showErrors(form, res) {
    $all('.error', form).forEach(function (e) { e.textContent = ''; });
    $all('[aria-invalid]', form).forEach(function (e) { e.removeAttribute('aria-invalid'); });
    var box = $('.form-alert', form);
    if (box) { box.className = 'form-alert hidden'; box.textContent = ''; }
    if (!res || res.ok) return;
    var errs = res.errors || {};
    var first = null;
    Object.keys(errs).forEach(function (k) {
      var input = $('#f-' + k, form) || $('[name="' + k + '"]', form);
      var el = $('#f-' + k + '-err', form) || (input && input.id && $('#' + input.id + '-err', form));
      if (el) { el.textContent = errs[k]; if (input) { input.setAttribute('aria-invalid', 'true'); first = first || input; } }
      else if (box) { box.className = 'form-alert alert err'; box.textContent = errs[k]; }
    });
    if (!Object.keys(errs).length && box) { box.className = 'form-alert alert err'; box.textContent = res.message || 'Ralat.'; }
    if (first) first.focus();
  }
  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.disabled = true; btn.textContent = label || 'Sila tunggu…'; }
    else { btn.disabled = false; btn.textContent = btn.dataset.label || btn.textContent; }
  }
  function onSubmit(form, handler) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var btn = $('button[type=submit]', form);
      busy(btn, true);
      Promise.resolve(handler(formData(form), form)).catch(function () {}).then(function () { busy(btn, false); });
    });
  }

  // ------------------------------------------------------------ Skrin awam
  function authShell(inner, wide) { toastClear();
    app.innerHTML = '<main class="auth-wrap"><div class="auth-card' + (wide ? ' wide' : '') + '">' +
      '<div class="auth-head">' + LOCKUP + '</div>' + inner + '</div>' +
      '<footer class="auth-foot small"><button type="button" class="linkbtn" id="about-link">Tentang KARIS · Sumber data</button></footer></main>';
    $('#about-link').onclick = showAbout;
  }
  // Tentang KARIS / Sumber data: boleh dicapai tanpa log masuk. Atribusi CC BY senarai sekolah (syarat lesen data.gov.my) dipindah dari borang pendaftaran.
  var PKG_WAIT = 'Akaun anda sedang menunggu pengaktifan pakej oleh pentadbir KARIS.';
  function showAbout() {
    openModal('<h2>Tentang KARIS</h2><p>KARIS — Sistem Automasi dan Pemantauan Pembentukan Karakter: membantu guru merancang dan merekod pelaksanaan Program Pembentukan Karakter.</p>' +
      '<p><b>KARIS bukan produk rasmi KPM.</b></p><h3 class="h-sub">Sumber data</h3><div id="about-att"><div class="spinner" aria-label="Memuatkan"></div></div>' +
      '<div class="actions mt12"><button class="btn" type="button" id="about-close">Tutup</button></div>');
    $('#about-close').onclick = closeModal;
    call('public.registerForm').then(function (f) {
      var el = $('#about-att'); if (!el) return;
      el.innerHTML = f && f.ok && f.schoolAttribution ? '<p class="small att">' + esc(f.schoolAttribution) + '</p>' : '<p class="small muted">Maklumat sumber tidak dapat dimuatkan. Cuba sebentar lagi.</p>';
    });
  }

  function renderLogin(msg, kind) {
    warm();
    authShell('<h1 class="h-auth">Log masuk</h1>' +
      (msg ? '<div class="alert ' + (kind || 'info') + '">' + esc(msg) + '</div>' : '') +
      '<form id="login" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ name: 'username', label: 'Nama pengguna', autocomplete: 'username', required: true }) +
      field({ name: 'password', label: 'Kata laluan', type: 'password', autocomplete: 'current-password', required: true }) +
      '<div class="field keep"><label class="chk" for="f-keep"><input type="checkbox" id="f-keep" name="keep" checked aria-describedby="f-keep-h"> <span>Kekal log masuk pada peranti ini</span></label><div class="hint" id="f-keep-h">Buang tanda jika komputer ini dikongsi.</div></div>' +
      '<button class="btn primary block" type="submit">Log masuk</button></form><div id="login-wait" class="hidden" role="status"></div>' +
      '<div class="auth-links"><button class="linkbtn" id="go-forgot">Lupa kata laluan?</button><button class="linkbtn" id="go-register">Daftar akaun guru</button></div>' +
      '<div class="install' + (deferredInstall ? '' : ' hidden') + '" id="install-wrap"><button class="btn" id="install-btn">Pasang aplikasi KARIS</button></div>');
    bindInstall();
    $('#go-forgot').onclick = function () { renderForgot(); };
    $('#go-register').onclick = function () { renderRegister(); };
    $('#f-username').focus();
    onSubmit($('#login'), function (d, form) {
      // P2 (E-5): satu panggilan mengesahkan akaun DAN membawa dashboard. Borang disembunyikan semasa menunggu; ralat → borang kembali dengan nama pengguna.
      var w = $('#login-wait'), lain = $all('.auth-links, .install, .h-auth, .auth-card > .alert');
      var tunggu = function (on) { form.classList.toggle('hidden', on); w.classList.toggle('hidden', !on); w.innerHTML = on ? '<p class="wait-t"><b>Mengesahkan akaun…</b></p>' + UI.skeleton(3) + '<p class="small muted">Biasanya 10–20 saat.</p>' : ''; lain.forEach(function (x) { x.classList.toggle('wait-hide', on); }); };
      tunggu(true);
      return call('auth.login', { username: d.username, password: d.password, client: browserHint(), keep: d.keep === true }, { once: true, onBusy: function (m) { var h = $('.wait-t b', w); if (h) h.textContent = m; } }).then(function (res) {
        if (!res.ok) { tunggu(false); showErrors(form, { ok: false, message: res.message }); $('#f-password').value = ''; $('#f-password').focus(); return; }
        if (res.mfaRequired) return renderMfa(res.mfaToken);
        startSession(res.token, res.session, res.keep === true);
      });
    });
  }

  function renderMfa(mfaToken) {
    authShell('<h1 class="h-auth">Pengesahan langkah kedua</h1>' +
      '<div class="alert info">Kod 6 digit telah dihantar ke e-mel Super Admin. Kod sah 10 minit.</div>' +
      '<form id="mfa" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ name: 'code', label: 'Kod 6 digit', autocomplete: 'one-time-code', extra: ' inputmode="numeric" maxlength="6"', required: true }) +
      '<button class="btn primary block" type="submit">Sahkan</button></form>' +
      '<div class="auth-links"><button class="linkbtn" id="back">Kembali ke log masuk</button></div>');
    $('#back').onclick = function () { renderLogin(); };
    $('#f-code').focus();
    onSubmit($('#mfa'), function (d, form) {
      return call('auth.mfaVerify', { mfaToken: mfaToken, code: d.code, lite: true }).then(function (res) {
        if (!res.ok) return showErrors(form, { ok: false, message: res.message });
        startSession(res.token, res.session);
      });
    });
  }

  var regForm = null;
  function renderRegister() {
    authShell('<div class="spinner" aria-label="Memuatkan"></div>', true);
    call('public.registerForm').then(function (f) {
      if (!f.ok) return renderLogin(f.message, 'err');
      regForm = f;
      authShell('<h1 class="h-reg">Daftar akaun guru</h1>' +
        (f.trialDays ? '<div class="alert info" id="reg-trial">Akaun baharu boleh menggunakan pakej Basic secara percuma selama ' + esc(f.trialDays) + ' hari. Tiada bayaran atau butiran bank diperlukan.</div>' : '') +
        '<p class="reg-harga"><button type="button" class="linkbtn" id="reg-harga">Lihat harga pakej</button></p>' +
        '<form id="reg" novalidate><div class="form-alert hidden" role="alert"></div>' +
        '<div class="grid2">' +
        field({ name: 'username', label: 'Nama pengguna', autocomplete: 'username', extra: ' autocapitalize="none" spellcheck="false"', required: true }) +
        field({ name: 'fullName', label: 'Nama penuh', autocomplete: 'name', required: true }) +
        '</div>' +
        field({ name: 'email', label: 'E-mel', type: 'email', autocomplete: 'email', hint: 'Untuk tetapan semula kata laluan dan makluman langganan', required: true }) +
        '<div class="grid2">' +
        field({ name: 'state', label: 'Negeri', type: 'select', placeholder: 'Pilih negeri', options: f.states.map(function (s) { return { value: s.code, label: s.name }; }), required: true }) +
        field({ name: 'schoolLevel', label: 'Tahap persekolahan', type: 'select', placeholder: 'Pilih', options: [{ value: 'SR', label: 'Sekolah Rendah (SR)' }, { value: 'SM', label: 'Sekolah Menengah (SM)' }], required: true }) +
        '</div>' + schoolPickerHtml(null, '') + pbkField(f.pbkRoles, 'GAB') + '<div class="grid2">' +
        field({ name: 'password', label: 'Kata laluan', type: 'password', autocomplete: 'new-password', hint: 'Minimum 10 aksara', required: true }) +
        field({ name: 'password2', label: 'Sahkan kata laluan', type: 'password', autocomplete: 'new-password', required: true }) +
        '</div>' +
        '<div class="field"><h2 class="h-sub">Notis Privasi KARIS</h2>' + (f.privacyLabel ? '<p class="small"><span class="badge warn">' + esc(f.privacyLabel) + '</span></p>' : '') +
        '<div class="notice pre privacy-box" id="privacy-text" tabindex="0" role="region" aria-label="Notis Privasi KARIS">' + esc(f.privacyText) + '</div></div>' +
        '<div class="field check"><input type="checkbox" id="f-privacyAccepted" name="privacyAccepted"><label for="f-privacyAccepted">Saya telah membaca dan bersetuju dengan Notis Privasi KARIS.</label></div>' +
        '<div class="error" id="f-privacyAccepted-err"></div>' +
        '<button class="btn primary block" type="submit">Daftar</button><p class="small mt12" id="reg-wait" role="status"></p></form>' +
        '<div class="auth-links"><button class="linkbtn" id="back">Sudah ada akaun? Log masuk</button></div>', true);
      var hp = call('public.packages'); // 10.12: dipramuat; tiada data pengguna dihantar
      $('#reg-harga').onclick = function () {
        var b = this; busy(b, true, 'Memuatkan…');
        hp.then(function (r) { return r && r.ok ? r : (hp = call('public.packages')); }).then(function (r) {
          busy(b, false); if (!r.ok) return toast(r.message || 'Harga tidak dapat dipaparkan. Cuba lagi.');
          pkgModal(r.packages, r.trialDays ? 'Percubaan percuma ' + r.trialDays + ' hari menggunakan pakej Basic, tanpa cetakan dan PDF bagi bank dan Rancangan Tahunan.' : '');
        });
      };
      $('#back').onclick = function () { renderLogin(); };
      // Kumpulan takwim A/B disembunyikan (Iterasi 3, KP13 → FASA KEMUDIAN): pelayan mengisi cadangan negeri secara senyap.
      var stateSel = $('#f-state'), levelSel = $('#f-schoolLevel');
      stateSel.onchange = function () {};
      bindSchoolPicker({ action: 'public.schoolSearch', states: f.states, getState: function () { return stateSel.value; }, getLevel: function () { return levelSel.value; },
        onPick: function (sc) {
          if (sc.state && stateSel.value !== sc.state) { stateSel.value = sc.state; stateSel.onchange(); }
          if ((sc.level === 'SR' || sc.level === 'SM') && !levelSel.value) levelSel.value = sc.level;
        } });
      onSubmit($('#reg'), function (d, form) {
        var ue = unameErr(d.username); if (ue) return showErrors(form, { errors: { username: ue } });
        d.privacyAccepted = $('#f-privacyAccepted').checked;
        schoolPayload(d);
        var st = $('#reg-wait'); st.textContent = '';
        return call('auth.register', d, { once: true, onBusy: function (m) { st.textContent = m; } }).then(function (res) {
          st.textContent = '';
          if (!res.ok) return showErrors(form, res);
          renderLogin(res.pending ? 'Pendaftaran berjaya. Akaun anda menunggu kelulusan Super Admin.' + (f.trialDays ? ' Percubaan percuma ' + f.trialDays + ' hari bermula pada hari akaun diluluskan.' : '') : 'Pendaftaran berjaya. ' + (f.trialDays ? 'Percubaan percuma ' + f.trialDays + ' hari bermula hari ini. ' : '') + 'Sila log masuk.' + (f.payClosed && !f.trialDays ? ' ' + PKG_WAIT : ''), 'ok');
        });
      });
    });
  }

  function renderForgot() {
    authShell('<h1 class="h-auth">Lupa kata laluan</h1>' +
      '<p class="muted small">Masukkan nama pengguna anda. Kod 6 digit akan dihantar ke e-mel berdaftar.</p>' +
      '<form id="forgot" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ name: 'username', label: 'Nama pengguna', autocomplete: 'username', required: true }) +
      '<button class="btn primary block" type="submit">Hantar kod</button></form>' +
      '<div class="auth-links"><button class="linkbtn" id="back">Kembali ke log masuk</button><button class="linkbtn" id="have">Saya sudah ada kod</button></div>');
    $('#back').onclick = function () { renderLogin(); };
    $('#have').onclick = function () { renderReset($('#f-username').value); };
    onSubmit($('#forgot'), function (d) {
      return call('auth.forgot', { username: d.username }).then(function (res) { renderReset(d.username, res.message); });
    });
  }

  function renderReset(username, msg) {
    authShell('<h1 class="h-auth">Tetapkan semula kata laluan</h1>' +
      (msg ? '<div class="alert info">' + esc(msg) + '</div>' : '') +
      '<form id="reset" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ name: 'username', label: 'Nama pengguna', autocomplete: 'username', value: username || '', required: true }) +
      field({ name: 'code', label: 'Kod 6 digit', autocomplete: 'one-time-code', extra: ' inputmode="numeric" maxlength="6"', required: true }) +
      field({ name: 'newPassword', label: 'Kata laluan baharu', type: 'password', autocomplete: 'new-password', hint: 'Minimum 10 aksara', required: true }) +
      field({ name: 'newPassword2', label: 'Sahkan kata laluan baharu', type: 'password', autocomplete: 'new-password', required: true }) +
      '<button class="btn primary block" type="submit">Tetapkan kata laluan</button></form>' +
      '<div class="auth-links"><button class="linkbtn" id="back">Kembali ke log masuk</button></div>');
    $('#back').onclick = function () { renderLogin(); };
    onSubmit($('#reset'), function (d, form) {
      return call('auth.reset', d).then(function (res) {
        if (!res.ok) return showErrors(form, res);
        renderLogin('Kata laluan telah ditetapkan semula. Sila log masuk.', 'ok');
      });
    });
  }

  function renderMustChange() {
    authShell('<h1 class="h-auth">Tukar kata laluan</h1>' +
      '<div class="alert warn">Anda menggunakan kata laluan sementara. Tetapkan kata laluan baharu sebelum meneruskan.</div>' +
      changePwForm() + '<div class="auth-links"><button class="linkbtn" id="out">Log keluar</button></div>');
    $('#out').onclick = function () { logout(); };
    bindChangePw($('#chpw'));
  }

  function changePwForm() {
    return '<form id="chpw" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ id: 'f-chpw-currentPassword', name: 'currentPassword', label: 'Kata laluan semasa', type: 'password', autocomplete: 'current-password', required: true }) +
      field({ name: 'newPassword', label: 'Kata laluan baharu', type: 'password', autocomplete: 'new-password', hint: 'Minimum 10 aksara; bukan nama pengguna atau e-mel', required: true }) +
      field({ name: 'newPassword2', label: 'Sahkan kata laluan baharu', type: 'password', autocomplete: 'new-password', required: true }) +
      '<button class="btn primary" type="submit">Tukar kata laluan</button></form>';
  }
  function bindChangePw(form) {
    onSubmit(form, function (d) {
      return call('auth.changePassword', d).then(function (res) {
        if (!res.ok) return showErrors(form, res);
        endSession('Kata laluan telah ditukar. Semua sesi ditamatkan; sila log masuk semula.', 'ok');
      });
    });
  }

  // ------------------------------------------------------------ Sesi
  function startSession(token, sess, keep) {
    S.token = token; S.lastAct = Date.now(); devStart(token, keep);
    rcTok();
    if (sess && sess.ok) return enter(token, sess);
    app.innerHTML = '<div class="boot">' + UI.skeleton(4) + '</div>';
    // S2 (5C): respons log masuk membawa muatan session.load — tiada panggilan kedua.
    call('session.load', { lite: true }).then(function (res) {
      if (res.ok) return enter(token, res);
      if (TRANSIENT.test(res.code || '')) return bootFail(res); // talian: token kekal
      endSession(res.message, 'err');
    }).catch(function () {});
  }
  function takeSession(res) {
    S.me = res.me; S.nav = res.nav || []; S.years = res.years || null; S.sub = res.sub || (res.dashboard && res.dashboard.subscription); S.idleMin = res.idleMinutes || 60; if (res.texts) S.texts = res.texts; S.bg = res.bg === true; S.freshAt = Date.now(); takeBell(res);
    if (Q.ditahan() && S.token) { if (Q.milik === S.me.username) Q.sambung(S.token); else qBuangSenyap(); } // hanya guru yang sama menghantar perubahan yang tertahan
    setTimeout(qSemakLama, 0);
  }
  function enter(token, res) {
    S.me = res.me; S.boot = null; S.copy = null;
    if (res.me.mustChange) return renderMustChange();
    if (res.privacy) { app.innerHTML = '<div class="boot">' + UI.skeleton(4) + '</div>'; return privacyGate(res.privacy).then(function (ok) { if (ok) startSession(token, null, S.keep); }); }
    takeSession(res); S.dash = res.dashboard;
    rcTok(); if (res.dashboard && S.me.role === 'TEACHER') rcPut(rcKey('dashboard.load', {}), { ok: true, years: res.years, dashboard: res.dashboard });
    renderShell();
    go(updRoute(S.me.role === 'SUPER_ADMIN' ? 'sa-dashboard' : 'dashboard'), true);
    setTimeout(preload, res.dashboard ? 300 : 1500); // E-1: Dashboard dahulu, kemudian pramuat skrin lain
  }
  /** K44: notis privasi berubah → guru mesti membaca dan bersetuju sebelum meneruskan. Pelayan menolak semua tindakan lain sehingga itu. */
  var pvOpen = null;
  /** Jawapan "notis perlu dipersetujui" di mana-mana skrin → skrin persetujuan, kemudian skrin dimuatkan semula. Tiada kotak ralat; janji pemanggil tidak selesai.
   *  Tulisan yang ditolak: isian pada skrin dikekalkan dan guru mengulang tindakan itu. */
  function privacyStop(write) {
    if (!pvOpen) privacyGate().then(function (ok) { if (!ok) return; rcDrop(''); if (write) return toast('Terima kasih. Sila ulang tindakan tadi.'); if (S.token && $('#content') && S.route) { S.dash = null; S.copy = null; rerender(); } });
    return new Promise(function () {});
  }
  function privacyGate(notice) {
    if (pvOpen) return pvOpen;
    // API.call terus: notis tidak bergantung pada halaman semasa (jawapan bagi halaman yang ditinggalkan dibuang oleh checkRes).
    pvOpen = (notice ? Promise.resolve(notice) : API.call('public.privacy')).then(function (n) {
      if (!n || !n.text) { pvOpen = null; endSession('Notis Privasi KARIS perlu dipersetujui sebelum meneruskan. Sila log masuk semula.'); return false; }
      return new Promise(function (resolve) {
        var root = document.createElement('div'); root.className = 'modal-bg'; root.id = 'pv-gate';
        root.innerHTML = '<div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="pv-t"><h2 id="pv-t">Notis Privasi KARIS</h2>' +
          '<p>Notis Privasi KARIS telah dikemas kini. Sila baca dan tandakan persetujuan untuk meneruskan.</p>' +
          (n.label ? '<p class="small"><span class="badge warn">' + esc(n.label) + '</span></p>' : '') +
          '<div class="notice pre privacy-box" tabindex="0" role="region" aria-label="Notis Privasi KARIS">' + esc(n.text) + '</div>' +
          '<div class="field check mt12"><input type="checkbox" id="pv-ok"><label for="pv-ok">Saya telah membaca dan bersetuju dengan Notis Privasi KARIS.</label></div>' +
          '<div class="error" id="pv-err" role="alert"></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="pv-out">Log keluar</button><button type="button" class="btn primary" id="pv-go" disabled>Setuju dan teruskan</button></div></div>';
        document.body.appendChild(root); UI.fitLabels(root);
        var q = function (s) { return root.querySelector(s); };
        var key = function (e) {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return; } // wajib: tidak boleh ditutup tanpa keputusan
          if (e.key !== 'Tab') return;
          var f = Array.prototype.filter.call(root.querySelectorAll('[tabindex="0"],input,button'), function (x) { return !x.disabled; }), a = f[0], z = f[f.length - 1];
          if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
        };
        var done = function (ok) { document.removeEventListener('keydown', key, true); root.remove(); pvOpen = null; resolve(ok); };
        document.addEventListener('keydown', key, true);
        q('#pv-ok').onchange = function () { q('#pv-go').disabled = !this.checked; };
        q('#pv-out').onclick = function () { done(false); logout(); };
        q('#pv-go').onclick = function () {
          var b = q('#pv-go'); b.disabled = true; b.textContent = 'Menyimpan…'; q('#pv-err').textContent = '';
          call('privacy.accept', { accepted: true, version: n.version }, { write: true }).then(function (r) {
            if (r.ok) return done(true);
            b.disabled = false; b.textContent = UI.label2('Setuju dan teruskan'); q('#pv-err').textContent = r.message || 'Persetujuan tidak dapat disimpan. Cuba lagi.';
          }).catch(function () { done(false); });
        };
        q('.privacy-box').focus();
      });
    }).catch(function () { pvOpen = null; return false; });
    return pvOpen;
  }
  function endSession(msg, kind) {
    var pg = $('#pv-gate'); if (pg) { pg.remove(); pvOpen = null; }
    var k = lsGet(DEV_KEEP); if (k && k.t === S.token) devWipe(); // sesi tab lain (akaun lain) tidak disentuh
    bellReset(); $all('.sens-dlg').forEach(function (x) { x.remove(); });
    if (Q.n() || Q.tolak().length) { if (!Q.milik || S.me) Q.milik = S.me && S.me.username; Q.tahan(); msg = (msg ? msg + ' ' : '') + (Q.bg() + Q.tolak().length) + ' perubahan belum dihantar. Log masuk dengan akaun yang sama pada peranti ini untuk menghantarnya.'; clearTimeout(Q.luput); Q.luput = setTimeout(function () { if (!S.token) qBuangSenyap(); }, 1800000); }
    S.token = null; S.me = null; S.bg = false; S.keep = false; S.copy = null; S.dash = null; S.kh = ''; S.boot = null; S.refreshing = null; store('karis.t', null);
    RC.map = {}; RC.fly = {}; PP = {}; RC.tok = null; RC.gen++; SM.d = null; SM.q = ''; SM.id = ''; suClear(); SU.sid = ''; OB.req = null; OB.f = null; OB.L = null; OB.dirty = false; OB.saving = false;
    var pr = $('#print-root'); if (pr) pr.innerHTML = '';
    renderLogin(msg, kind || 'info');
  }
  function logout(auto) {
    if (!S.token) return renderLogin();
    // PD-5C-1: tulisan latar belum selesai → amaran sebelum log keluar (log keluar automatik menunggu tulisan selesai).
    if (auto !== true && SU.dirty && !SU.saving) return UI.confirm({ title: 'Rumusan belum disimpan', body: 'Suntingan yang belum disimpan akan hilang.', ok: 'Log keluar juga' }).then(function (ok) { if (ok) { SU.dirty = false; logout(); } });
    if (auto !== true && OB.dirty && !OB.saving) return UI.confirm({ title: 'Pemerhatian belum disimpan', body: 'Tanda dan catatan yang belum disimpan akan hilang.', ok: 'Log keluar juga' }).then(function (ok) { if (ok) { OB.dirty = false; logout(); } });
    var nq = Q.n() + Q.tolak().length;
    if (nq && !(auto === true && (Q.sekat() || !Q.n()))) { // automatik dan tersekat: tidak menunggu tanpa had; tanda bilangan dan masa kekal
      if (auto === true) return whenIdle().then(function () { logout(true); });
      return UI.confirm(S.bg ? { title: 'Perubahan belum disimpan', body: nq + ' perubahan belum disahkan oleh pelayan. Tunggu sehingga selesai, atau log keluar dan buang perubahan itu.', ok: 'Log keluar dan buang', cancel: 'Tunggu' }
        : { title: 'Perubahan masih disimpan', body: 'Ada perubahan yang belum selesai disimpan. Jika anda log keluar sekarang, perubahan itu mungkin tidak disimpan.', ok: 'Log keluar juga' })
        .then(function (ok) { if (ok) { Q.kosong(); doLogout(); } });
    }
    if (nq) qBuangSenyap();
    doLogout();
  }
  function doLogout() {
    // E-3 (pengecualian diluluskan pemilik 23 Dis 2026): token dan data dalam memori dibuang serta-merta; pelayan menamatkan sesi di latar
    // (dicuba semula jika talian gagal; sesi yang tidak sempat ditamatkan luput sendiri selepas 60 minit). Tukar kata laluan kekal menunggu pelayan.
    // P1: sesi kekal tidak luput dalam 60 minit, jadi cincangannya disimpan sehingga pelayan mengesahkan sesi itu telah tamat (revFlush).
    var tok = S.token, keep = S.keep, h = S.kh;
    if (keep && h) revAdd(h);
    endSession('Anda telah log keluar.', 'ok');
    var hp = !keep || h ? Promise.resolve(h) : sessHash(tok).then(function (x) { revAdd(x); return x; });
    bgSend('auth.logout', {}, tok).then(function (r) { if (keep && r && (r.ok || r.code === 'SESSION_EXPIRED')) hp.then(revDone); });
  }
  // Log keluar automatik selepas 60 minit tidak aktif bagi sesi BIASA dan SA (pelayan juga menguatkuasakan). Sesi kekal: nama murid dibuang (PD-P-9).
  ['click', 'keydown', 'touchstart'].forEach(function (ev) {
    // Skrin baru sahaja diganti (log keluar atau nama murid dibuang): tekanan itu tidak diteruskan kepada butang lama.
    document.addEventListener(ev, function (e) { if (touch() && ev !== 'touchstart') { e.preventDefault(); e.stopPropagation(); } }, { passive: ev === 'touchstart', capture: true });
  });
  setInterval(idleTick, 30000);

  // ------------------------------------------------------------ Kerangka + sidebar
  var GROUPS = {
    // Label paparan (Iterasi 1C): huruf A–H hanya rujukan dalaman dokumen; "Perancangan" selaras KP17.
    A_DASHBOARD: ['Dashboard', 'kumpulan-a-dashboard'], B_PLANNING: ['Perancangan', 'kumpulan-b-perancangan'],
    C_RESOURCES: ['Sumber', 'kumpulan-c-sumber'], D_STUDENTS: ['Murid', 'kumpulan-d-murid'],
    E_IMPLEMENTATION: ['Pelaksanaan', 'kumpulan-e-pelaksanaan'], F_REPORTS: ['Rumusan & Laporan', 'kumpulan-f-rumusan-laporan'],
    G_ACCOUNT: ['Akaun', 'kumpulan-g-akaun'], H_SUPER_ADMIN: ['Super Admin', 'kumpulan-h-super-admin']
  };
  function renderShell() {
    var rail = load('karis.rail') === '1';
    S.openGrp = load('karis.grp') || null; // akordion sidebar: satu kumpulan terbuka (sessionStorage)
    app.innerHTML = '<div class="shell' + (rail ? ' rail' : '') + '" id="shell">' +
      '<aside class="sidebar" id="sidebar">' +
      '<div class="side-top"><span class="brand">' + LOCKUP + '</span><span class="brand-icon">' + APPICON + '</span>' +
      '<button class="iconbtn desktop-only" id="railbtn" aria-label="' + (rail ? 'Kembangkan sidebar' : 'Kecilkan sidebar') + '" data-tip="' + (rail ? 'Kembangkan sidebar' : 'Kecilkan sidebar') + '">' + icon(rail ? 'util-kembangkan' : 'util-kecilkan-sidebar') + '</button></div>' +
      '<nav class="mainnav" aria-label="Navigasi utama" id="nav"></nav>' +
      '<div class="side-foot">' + userCard() + '<div id="footnav"></div>' +
      '<button class="mi install-mi' + (deferredInstall ? '' : ' hidden') + '" id="install-btn" data-tip="Pasang aplikasi">' + '<img class="ic" src="' + ASSET + 'karis-ikon-aplikasi.svg" alt="">' + '<span class="label">Pasang aplikasi</span></button>' +
      '<button class="mi" id="logout" data-tip="Log keluar">' + icon('util-log-keluar') + '<span class="label">Log keluar</span></button></div>' +
      '</aside>' +
      '<div class="main"><header class="topbar">' +
      '<button class="iconbtn mobile-only" id="menubtn" aria-label="Buka menu" aria-controls="sidebar" aria-expanded="false">' + icon('util-menu') + '</button>' +
      '<div class="title" id="pagetitle"></div>' + bellBtnHtml() + topUserMenu() +
      '</header><div id="subbar" class="yearbar subbar" role="status" hidden></div><div id="yearbar" class="yearbar" role="status" hidden></div><main class="content" id="content" tabindex="-1"></main></div></div>';
    $('#logout').onclick = function () { logout(); };
    bindInstall();
    $('#railbtn').onclick = function () {
      var sh = $('#shell'); var on = !sh.classList.contains('rail');
      sh.classList.toggle('rail', on); store('karis.rail', on ? '1' : '0');
      var rb = $('#railbtn'), t = on ? 'Kembangkan sidebar' : 'Kecilkan sidebar';
      rb.innerHTML = icon(on ? 'util-kembangkan' : 'util-kecilkan-sidebar'); rb.setAttribute('aria-label', t); rb.setAttribute('data-tip', t);
      hideTip(); hideFly(); renderNav();
    };
    bindTips($('#sidebar'));
    bindFly($('#sidebar'));
    $('#menubtn').onclick = function () { openDrawer(true); };
    renderNav();
    renderYear();
    bellBind();
  }
  function openDrawer(on) {
    var sh = $('#shell'); if (!sh) return;
    sh.classList.toggle('drawer-open', on);
    $('#menubtn').setAttribute('aria-expanded', on ? 'true' : 'false');
    var scrim = $('.scrim');
    if (on && !scrim) { scrim = document.createElement('div'); scrim.className = 'scrim'; scrim.onclick = function () { openDrawer(false); }; sh.appendChild(scrim); var f = $('#nav .mi'); if (f) f.focus(); }
    if (!on && scrim) { scrim.remove(); $('#menubtn').focus(); }
  }
  // 6C-E: Esc bagi pop-up dikendalikan oleh modalDismiss (Batal; "Buang perubahan?" jika isian diubah) — bukan di sini.
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#modal-root').firstChild && !UI.isDialogOpen()) { var sh = $('#shell'); if (sh && sh.classList.contains('drawer-open')) openDrawer(false); } });

  // Menu bawah sidebar (Iterasi 1C): Profil Guru dipindahkan ke sini; Bantuan belum dibina.
  var FOOT_KEYS = ['PROFILE'];
  var DASH_KEYS = ['DASHBOARD', 'SA_DASHBOARD'];
  var HELP_ITEM = { key: 'HELP', group: 'FOOT', label: 'Bantuan', icon: 'util-bantuan', route: 'bantuan', state: 'OPEN', lockLabel: '' };
  // ---------- Butang mata kata laluan (6B-b tambahan 2): tekan-dan-tahan sahaja; tiada keadaan "kekal terbuka".
  // Satu komponen bagi semua medan (field type "password"), termasuk pop-up yang dicipta kemudian: pendengar pada document, dan medan ialah medan dalam .pw-wrap yang SAMA (bukan carian ID).
  function pwShow(b, on) {
    var w = b && b.closest('.pw-wrap'), inp = w && w.querySelector('input'); if (!inp) return;
    inp.type = on ? 'text' : 'password'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', on ? 'Sembunyikan kata laluan' : 'Tunjuk kata laluan');
  }
  function pwHideAll(scope) { $all('.pw-eye[aria-pressed="true"]', scope || document).forEach(function (b) { pwShow(b, false); }); }
  document.addEventListener('pointerdown', function (e) { var b = e.target.closest && e.target.closest('.pw-eye'); if (!b || e.button > 0) return; e.preventDefault(); pwShow(b, true); if (b.setPointerCapture) try { b.setPointerCapture(e.pointerId); } catch (x) { /* abaikan */ } });
  // Tamat hanya apabila dilepaskan di mana-mana atau dibatalkan. "pointerleave" tidak digunakan: menahan penuding menghantarnya daripada gambar ikon semasa jari masih menekan.
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) { document.addEventListener(ev, function () { pwHideAll(); }, true); });
  document.addEventListener('keydown', function (e) { var b = e.target.closest && e.target.closest('.pw-eye'); if (b && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); pwShow(b, true); } });
  document.addEventListener('keyup', function (e) { var b = e.target.closest && e.target.closest('.pw-eye'); if (b && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); pwShow(b, false); } });
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.pw-eye')) e.preventDefault(); }, true);
  document.addEventListener('contextmenu', function (e) { if (e.target.closest && e.target.closest('.pw-eye')) e.preventDefault(); });
  document.addEventListener('focusout', function (e) { var b = e.target.closest && e.target.closest('.pw-eye'); if (b) pwShow(b, false); }, true);
  document.addEventListener('submit', function (e) { pwHideAll(e.target); }, true); // sentiasa tersembunyi sebelum borang dihantar
  document.addEventListener('focusin', function (e) { if (!(e.target.closest && e.target.closest('.pw-eye'))) pwHideAll(); }, true); // fokus beralih → sembunyi
  window.addEventListener('blur', function () { pwHideAll(); });

  function userCard() {
    var sub = S.sub;
    var line = S.me.role === 'SUPER_ADMIN' ? 'Super Admin' : (sub && sub.packageName ? 'Pakej ' + sub.packageName + (sub.status === 'EXPIRED' ? ' (tamat)' : sub.trial ? ' (percubaan)' : '') : 'Tiada langganan aktif');
    if (S.me.role !== 'SUPER_ADMIN' && S.years && S.years.selected) line += ' · ' + S.years.selected; // Iterasi 3B: tahun aktif
    var ini = String(S.me.fullName || '?').replace(/\(.*?\)/g, '').trim().split(/\s+/).filter(function (w) { return /^[A-Za-z]/.test(w) && !/^(bin|binti|a\/l|a\/p)$/i.test(w); })
      .slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join('') || 'K';
    return '<div class="ucard" data-tip="' + esc(S.me.fullName) + ' · ' + esc(line) + '"><span class="avatar" aria-hidden="true">' + esc(ini) + '</span>' +
      '<span class="uinfo"><span class="uname">' + esc(S.me.fullName) + '</span><span class="usub">' + esc(line) + '</span></span></div>';
  }
  // ------------------------------------------------------------ 10A: bar tamat pakej (Pelan Iterasi 10, 3.4). Pakej berbayar dan percubaan sama.
  function subBar() {
    var el = $('#subbar'); if (!el) return;
    var s = S.me && S.me.role === 'TEACHER' ? S.sub : null, w = s && s.trial ? 'Percubaan' : 'Langganan', t = '';
    if (s && s.status === 'ACTIVE' && s.daysLeft >= 0) t = w + ' anda tamat ' + (s.daysLeft === 0 ? 'hari ini' : s.daysLeft === 1 ? 'esok' : 'dalam ' + s.daysLeft + ' hari') + '.';
    else if (s && s.status === 'EXPIRED') t = w + ' tamat. Anda masih boleh melihat ' + (s.trial ? 'data anda serta mencetak borang dan rekod anda' : 'dan mencetak data anda') + '. Anda boleh memadam draf dan bahan ciptaan sendiri. Untuk memadam semua data, mohon pemadaman akaun melalui Hubungi kami.';
    el.hidden = !t; if (el.dataset.t === t) return;
    el.dataset.t = t; el.innerHTML = t ? '<span>' + esc(t) + '</span><button class="linkbtn" type="button" id="subbar-go">Lihat pakej</button>' : '';
    if (t) $('#subbar-go').onclick = function () { go('pakej'); };
  }

  // ------------------------------------------------------------ 10B: loceng. Data datang bersama session.load / dashboard.load (tiada panggilan sendiri); memori sahaja.
  var BELL = { d: null, ids: {}, timer: null };
  function takeBell(res) { if (!res || !res.bell) return; var b = res.bell; delete res.bell; bellSet(b); }
  function bellSet(b) {
    b.items.forEach(function (x) { if (BELL.ids[x.id] && !x.read) { x.read = true; b.unread = Math.max(0, b.unread - 1); } }); // tanda yang masih dihantar
    BELL.d = b; bellDraw();
  }
  function bellReset() { clearTimeout(BELL.timer); BELL = { d: null, ids: {}, timer: null }; bellClose(); }
  function bellBtnHtml() { return '<button type="button" class="iconbtn bell" id="bell" aria-haspopup="dialog" aria-expanded="false" aria-label="Pemberitahuan">' + icon('util-notifikasi') + '<span class="bell-n" id="bell-n" hidden></span></button>'; }
  function bellDraw() {
    var b = $('#bell'), n = $('#bell-n'), u = BELL.d ? BELL.d.unread : 0; if (!b) return;
    n.hidden = !u; n.textContent = u > 9 ? '9+' : String(u); b.setAttribute('aria-label', u ? 'Pemberitahuan: ' + u + ' belum dibaca' : 'Pemberitahuan');
    if ($('#bell-panel')) bellPanel();
  }
  function bellBind() { var b = $('#bell'); b.onclick = function () { if ($('#bell-panel')) bellClose(true); else bellOpen(); }; bellDraw(); }
  function bellClose(refocus) { var p = $('#bell-panel'); if (!p) return; p.remove(); var b = $('#bell'); if (b) { b.setAttribute('aria-expanded', 'false'); if (refocus) b.focus(); } }
  function bellOpen() {
    var p = document.createElement('div'); p.id = 'bell-panel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Pemberitahuan'); p.tabIndex = -1;
    document.body.appendChild(p); $('#bell').setAttribute('aria-expanded', 'true');
    bellPanel(); p.style.top = Math.round($('#bell').getBoundingClientRect().bottom + 8) + 'px'; p.focus();
  }
  function bellPanel() {
    var p = $('#bell-panel'), d = BELL.d, L = d ? d.items : [], f = p.contains(document.activeElement) && document.activeElement.dataset.b;
    p.innerHTML = '<div class="bell-h"><b>Pemberitahuan</b>' + (d && d.unread ? '<button type="button" class="linkbtn" id="bell-all">Tandakan semua dibaca</button>' : '') + '</div>' +
      (L.length ? '<div class="bell-l">' + L.map(function (x) { // teks biasa: pautan dalam mesej tidak boleh diklik
        return '<button type="button" class="bell-i' + (x.read ? '' : ' unread') + '" data-b="' + esc(x.id) + '"><span class="bell-t">' + (x.read ? '' : '<span class="sr-only">Belum dibaca: </span>') + esc(x.title) + '</span>' + (x.text ? '<span class="bell-x">' + esc(x.text) + '</span>' : '') + '<span class="bell-d">' + esc(fmtTs(x.at)) + '</span></button>';
      }).join('') + '</div>' + (d.total > L.length ? '<p class="small muted bell-f">' + L.length + ' daripada ' + d.total + ' dipaparkan.</p>' : '') : '<p class="muted bell-f">' + (d ? 'Tiada pemberitahuan.' : 'Memuatkan…') + '</p>');
    $all('[data-b]', p).forEach(function (b) { b.onclick = function () { bellTap(L.filter(function (x) { return x.id === b.dataset.b; })[0]); }; if (f && f === b.dataset.b) b.focus(); });
    var a = $('#bell-all'); if (a) a.onclick = bellAll;
  }
  function bellTap(x) {
    if (!x.read) { x.read = true; BELL.d.unread = Math.max(0, BELL.d.unread - 1); BELL.ids[x.id] = 1; clearTimeout(BELL.timer); BELL.timer = setTimeout(bellFlush, 600); }
    bellClose(); bellDraw();
    var r = x.route === 'notis-privasi' ? 'privasi' : x.route; if (r) go(r); // item daripada pelayan sebelum 27 Dis 2026
  }
  function bellFlush() { var ids = Object.keys(BELL.ids); if (ids.length) bellSend({ ids: ids }, ids); }
  function bellAll() {
    var d = BELL.d, ids = d.items.filter(function (x) { return !x.read; }).map(function (x) { return x.id; }), n = d.unread;
    d.items.forEach(function (x) { x.read = true; }); d.unread = 0; bellDraw(); $('#bell-panel').focus();
    bellSend({ all: true, at: d.at }, ids, n);
  }
  /** Di latar, di luar gilir tulisan: tidak menahan navigasi dan tidak membuang cache. Gagal → item kembali "belum dibaca". */
  function bellSend(payload, ids, n) {
    var tok = S.token;
    API.call('bell.read', payload, { token: tok, write: true }).then(function (r) {
      if (tok !== S.token) return;
      ids.forEach(function (i) { delete BELL.ids[i]; });
      if (r && r.ok) return takeBell(r);
      if (r && r.code === 'SESSION_EXPIRED') return endSession('Sesi anda telah tamat. Sila log masuk semula.');
      BELL.d.items.forEach(function (x) { if (ids.indexOf(x.id) >= 0) x.read = false; });
      BELL.d.unread += n === undefined ? ids.length : n; bellDraw(); if (!r || r.code !== 'PRIVACY_REQUIRED') toast('Tanda dibaca tidak disimpan. Cuba lagi.');
    });
  }
  document.addEventListener('pointerdown', function (e) { if ($('#bell-panel') && !e.target.closest('#bell-panel, #bell')) bellClose(); }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('#bell-panel')) { e.preventDefault(); e.stopPropagation(); bellClose(true); } }, true);
  document.addEventListener('focusin', function (e) { if ($('#bell-panel') && !e.target.closest('#bell-panel, #bell')) bellClose(); });

  // ------------------------------------------------------------ 10A: tindakan sensitif SA (kata laluan semula + kod e-mel). Pelayan yang menentukan bila kod diperlukan.
  /** Hantar tindakan; CODE_REQUIRED → pop-up kod, kemudian tindakan yang SAMA dihantar semula dengan bukti. Pulang respons, atau { cancelled: true }. */
  function sensCall(action, payload) {
    return call(action, payload, { write: true }).then(function (r) { return r.code === 'CODE_REQUIRED' ? sensDialog(action, payload, r.message) : r; });
  }
  function sensDialog(action, payload, msg) {
    return new Promise(function (resolve, reject) {
      var back = document.activeElement, tk = '', pw = '', root = document.createElement('div'); root.className = 'modal-bg sens-dlg';
      root.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="sens-t"><h2 id="sens-t">Sahkan tindakan ini</h2><p>' + esc(msg) + '</p><form id="sensf" novalidate autocomplete="off"><div class="form-alert hidden" role="alert"></div>' +
        '<div id="sens-1">' + field({ name: 'sensPw', label: 'Kata laluan Super Admin', type: 'password', autocomplete: 'current-password' }) + '</div>' +
        '<div id="sens-2" class="hidden"><p class="small" role="status">Kod 6 digit telah dihantar ke e-mel Super Admin. Kod sah 10 minit.</p>' + field({ name: 'sensCode', label: 'Kod 6 digit', autocomplete: 'one-time-code', extra: ' inputmode="numeric" maxlength="6"' }) + '<button type="button" class="linkbtn" id="sens-re">Minta kod baharu</button></div>' +
        '<div class="modal-actions"><button type="button" class="btn" id="sens-no">Batal</button><button type="submit" class="btn primary" id="sens-go">Hantar kod</button></div></form></div>';
      document.body.appendChild(root);
      var q = function (s) { return root.querySelector(s); }, form = q('#sensf');
      var end = function (v, bad) { document.removeEventListener('keydown', key, true); pw = ''; root.remove(); if (back && document.contains(back)) back.focus(); if (bad) reject(v); else resolve(v); };
      var key = function (e) {
        if (!document.contains(root)) return document.removeEventListener('keydown', key, true);
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return end({ cancelled: true }); }
        if (e.key !== 'Tab') return;
        var f = $all('input,button', root).filter(function (x) { return !x.disabled && x.offsetParent; }), a = f[0], z = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      };
      document.addEventListener('keydown', key, true);
      var step = function (n) { q('#sens-1').classList.toggle('hidden', n !== 1); q('#sens-2').classList.toggle('hidden', n !== 2); var b = q('#sens-go'); b.dataset.label = n === 1 ? 'Hantar kod' : 'Sahkan'; b.textContent = b.dataset.label; q(n === 1 ? '#f-sensPw' : '#f-sensCode').focus(); };
      q('#sens-no').onclick = function () { end({ cancelled: true }); };
      q('#sens-re').onclick = function () { tk = ''; pw = ''; q('#f-sensPw').value = ''; q('#f-sensCode').value = ''; showErrors(form, null); step(1); };
      onSubmit(form, function () {
        showErrors(form, null);
        if (!tk) {
          pw = q('#f-sensPw').value;
          if (!pw) return Promise.resolve(showErrors(form, { errors: { sensPw: 'Masukkan kata laluan.' } }));
          return call('admin.codeRequest', { action: action, payload: payload, password: pw }, { write: true }).then(function (r) {
            if (!r.ok) return showErrors(form, r.code === 'AUTH_FAILED' ? { errors: { sensPw: r.message } } : r);
            tk = r.token; setTimeout(function () { step(2); }, 0);
          }, function (e) { end(e, true); });
        }
        var code = q('#f-sensCode').value.trim();
        if (!/^\d{6}$/.test(code)) return Promise.resolve(showErrors(form, { errors: { sensCode: 'Masukkan kod 6 digit.' } }));
        return call(action, Object.assign({}, payload, { auth: { token: tk, code: code, password: pw } }), { write: true }).then(function (r) {
          if (r.code === 'CODE_INVALID') return showErrors(form, { errors: { sensCode: r.message } });
          end(r);
        }, function (e) { end(e, true); });
      });
      q('#f-sensPw').focus();
    });
  }

  /** 6B-b (tambahan 2): laluan kedua untuk Log keluar — menu akaun di bar atas (semua saiz skrin). */
  function topUserMenu() {
    var ini = (userCard().match(/class="avatar"[^>]*>([^<]*)</) || [])[1] || 'K';
    var items = (S.me.role === 'SUPER_ADMIN' ? [] : [{ label: 'Profil Guru', run: function () { go('profil'); } }]).concat([{ label: 'Log keluar', run: function () { logout(); } }]);
    return '<span class="top-user">' + UI.menu(items, '', { aria: 'Menu akaun: ' + S.me.fullName, cls: 'top-umenu', inner: '<span class="avatar" aria-hidden="true">' + ini + '</span>' }) + '</span>';
  }
  function isSoon(m) { var r = String(m.route || ''); return r.indexOf('modul/') === 0 || r.indexOf('sa-akan-datang/') === 0 || (r === 'bantuan' && !CFG.HELP); }

  // Tooltip (mod kuncup, label dipotong). Elemen tetap supaya tidak dipotong oleh skrol sidebar; tiada gaya sebaris dalam HTML.
  var tipEl = null;
  function hideTip() { if (tipEl) tipEl.classList.remove('show'); }
  function showTip(el) {
    var shell = $('#shell'); if (!shell) return;
    var lab = $('.label', el) || $('.uname', el);
    var cut = lab && lab.scrollWidth > lab.clientWidth + 1;
    if (!railOn() && !cut && el.id !== 'railbtn' && !el.classList.contains('dim')) return;
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.id = 'tip'; tipEl.setAttribute('role', 'tooltip'); document.body.appendChild(tipEl); }
    tipEl.textContent = el.getAttribute('data-tip') || (lab ? lab.textContent : '');
    var r = el.getBoundingClientRect();
    tipEl.style.left = Math.round(r.right + 8) + 'px';
    tipEl.style.top = Math.round(r.top + r.height / 2) + 'px';
    tipEl.classList.add('show');
  }
  function bindTips(root) {
    if (!root || root.__tips) return; root.__tips = true;
    ['mouseover', 'focusin'].forEach(function (ev) {
      root.addEventListener(ev, function (e) { var el = e.target.closest('[data-tip]'); if (el && root.contains(el)) showTip(el); else hideTip(); });
    });
    ['mouseleave', 'focusout', 'scroll'].forEach(function (ev) { root.addEventListener(ev, hideTip, true); });
  }

  /** Mod kuncup: desktop "rail" atau tablet 768–1199 px; bukan laci mudah alih. */
  function railOn() {
    var sh = $('#shell'); if (!sh || window.matchMedia('(max-width: 767px)').matches) return false;
    return sh.classList.contains('rail') || (window.matchMedia('(min-width: 768px) and (max-width: 1199px)').matches && !sh.classList.contains('expanded'));
  }
  function navGroups() {
    var groups = {};
    S.nav.forEach(function (m) { if (FOOT_KEYS.indexOf(m.key) < 0 && DASH_KEYS.indexOf(m.key) < 0) (groups[m.group] = groups[m.group] || []).push(m); });
    return groups;
  }
  function grpOfRoute(groups, route) {
    var hit = null;
    Object.keys(groups).forEach(function (g) { if (groups[g].some(function (m) { return navRoute(m) === route; })) hit = g; });
    return hit;
  }
  /** Penanda tajuk kumpulan: sama dengan subtajuk jika SEMUA subtajuk belum dibina (akan datang) atau dikunci. */
  function grpTag(items) {
    var locked = items.filter(function (m) { return m.state === 'LOCKED'; }).length;
    var marked = items.filter(function (m) { return m.state === 'LOCKED' || isSoon(m); }).length;
    if (marked < items.length) return '';
    if (locked === items.length) return '<span class="tag lock" aria-label="Semua dikunci">' + icon('util-kunci', 'sm') + '</span>';
    return '<span class="tag soon" aria-label="Akan datang"><span class="dot" aria-hidden="true"></span></span>';
  }
  // Iterasi 3B: sidebar akordion — tajuk utama kumpulan sahaja secara lalai; satu kumpulan terbuka pada satu masa.
  function renderNav() {
    var nav = $('#nav'); if (!nav) return;
    var groups = navGroups();
    var foot = $('#footnav');
    if (foot) foot.innerHTML = S.nav.filter(function (m) { return FOOT_KEYS.indexOf(m.key) >= 0; }).concat([HELP_ITEM]).map(navItem).join('');
    var html = '';
    S.nav.forEach(function (m) { if (DASH_KEYS.indexOf(m.key) >= 0) html += navItem(m); });
    var cur = grpOfRoute(groups, S.route);
    if (cur && S.navRoute !== S.route) { S.openGrp = cur; store('karis.grp', cur); } // kumpulan halaman semasa dibuka automatik
    S.navRoute = S.route;
    var rail = railOn(); S.lastRail = rail;
    Object.keys(GROUPS).forEach(function (g) {
      var items = groups[g]; if (!items || !items.length) return;
      var open = !rail && S.openGrp === g, id = 'grp-' + g.toLowerCase();
      var gt = grpTag(items), tip = GROUPS[g][0] + (gt ? (gt.indexOf('lock') > 0 ? ' — dikunci' : ' — akan datang') : '');
      html += '<div class="grp' + (cur === g ? ' has-cur' : '') + '"><button class="grp-btn" type="button" aria-expanded="' + open + '" aria-controls="' + id + '" data-g="' + g + '" data-fly-tip="' + esc(tip) + '">' +
        icon(GROUPS[g][1], 'gic') + '<span class="glabel">' + esc(GROUPS[g][0]) + '</span>' + gt +
        '<svg class="ic sm chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>' +
        '<div class="grp-items" id="' + id + '" role="group" aria-label="' + esc(GROUPS[g][0]) + '"' + (open ? '' : ' hidden') + '>' + items.map(navItem).join('') + '</div></div>';
    });
    nav.innerHTML = html;
    $all('.grp-btn', nav).forEach(function (b) {
      b.onclick = function () {
        if (railOn()) { toggleFly(b); return; }
        var g = b.dataset.g, open = b.getAttribute('aria-expanded') !== 'true';
        $all('.grp-btn', nav).forEach(function (x) { x.setAttribute('aria-expanded', 'false'); $('#' + x.getAttribute('aria-controls')).hidden = true; });
        if (open) { b.setAttribute('aria-expanded', 'true'); $('#' + b.getAttribute('aria-controls')).hidden = false; }
        S.openGrp = open ? g : null; store('karis.grp', S.openGrp);
      };
    });
    $all('#sidebar .mi[data-route]').forEach(function (b) { b.onclick = function () { goAtas(b.dataset.route); }; });
  }

  // Menu terapung (mod kuncup): klik atau hover pada ikon tajuk utama memaparkan subtajuk.
  var flyEl = null, flyBtn = null, flyTimer = null;
  function hideFly() {
    clearTimeout(flyTimer);
    if (flyEl) { flyEl.hidden = true; flyEl.innerHTML = ''; }
    if (flyBtn) { flyBtn.setAttribute('aria-expanded', 'false'); flyBtn = null; }
  }
  function showFly(b, focusFirst) {
    clearTimeout(flyTimer);
    if (!railOn()) return;
    if (!flyEl) {
      flyEl = document.createElement('div'); flyEl.id = 'flyout'; flyEl.className = 'flyout'; flyEl.hidden = true; document.body.appendChild(flyEl);
      flyEl.addEventListener('mouseenter', function () { clearTimeout(flyTimer); });
      flyEl.addEventListener('mouseleave', function () { flyTimer = setTimeout(hideFly, 250); });
      flyEl.addEventListener('keydown', function (e) { if (e.key === 'Escape') { var bb = flyBtn; hideFly(); if (bb) bb.focus(); } });
      flyEl.addEventListener('focusout', function (e) { var t = e.relatedTarget; if (t && !flyEl.contains(t) && t !== flyBtn) hideFly(); });
    }
    if (flyBtn && flyBtn !== b) flyBtn.setAttribute('aria-expanded', 'false');
    var g = b.dataset.g, items = navGroups()[g] || [];
    flyEl.innerHTML = '<div class="fly-h">' + esc(GROUPS[g][0]) + '</div>' + items.map(navItem).join('');
    flyEl.setAttribute('aria-label', GROUPS[g][0]); flyEl.setAttribute('role', 'group');
    var r = b.getBoundingClientRect();
    flyEl.style.left = Math.round(r.right + 8) + 'px';
    flyEl.style.top = Math.round(Math.max(8, Math.min(r.top, window.innerHeight - 60 - items.length * 44))) + 'px';
    flyEl.hidden = false; flyBtn = b; b.setAttribute('aria-expanded', 'true');
    $all('.mi[data-route]', flyEl).forEach(function (x) { x.onclick = function () { hideFly(); goAtas(x.dataset.route); }; });
    if (focusFirst) { var f = $('.mi', flyEl); if (f) f.focus(); }
  }
  function toggleFly(b) { if (flyBtn === b && flyEl && !flyEl.hidden) hideFly(); else showFly(b, true); }
  function bindFly(root) {
    if (!root || root.__fly) return; root.__fly = true;
    root.addEventListener('mouseover', function (e) { var b = e.target.closest('.grp-btn'); if (b && railOn()) showFly(b, false); });
    root.addEventListener('mouseout', function (e) { if (e.target.closest('.grp-btn') && flyBtn) flyTimer = setTimeout(hideFly, 250); });
    document.addEventListener('click', function (e) { if (flyEl && !flyEl.hidden && !e.target.closest('#flyout') && !e.target.closest('.grp-btn')) hideFly(); });
    var rz = null;
    window.addEventListener('resize', function () { hideFly(); clearTimeout(rz); rz = setTimeout(function () { if (railOn() !== S.lastRail) renderNav(); }, 150); });
  }
  function navRoute(m) { return m.key === 'SA_SETTINGS' ? (S.route === 'sa-sekolah' || S.route === 'sa-takwim' ? S.route : 'sa-tetapan') : m.route; }
  function navItem(m) {
    var locked = m.state === 'LOCKED', soon = !locked && isSoon(m);
    var tip = m.label + (locked ? ' — dikunci (pakej ' + m.lockLabel + ')' : soon ? ' — akan datang' : '');
    var tag = locked ? '<span class="tag lock" aria-label="Dikunci, pakej ' + esc(m.lockLabel) + '">' + icon('util-kunci', 'sm') + '</span>'
            : soon ? '<span class="tag soon" aria-label="Akan datang"><span class="dot" aria-hidden="true"></span></span>' : '';
    return '<button class="mi' + (locked ? ' locked dim' : soon ? ' soon dim' : '') + '" data-route="' + esc(navRoute(m)) + '" data-tip="' + esc(tip) + '"' +
      (navRoute(m) === S.route ? ' aria-current="page"' : '') + '>' + icon(m.icon) + '<span class="label">' + esc(m.label) + '</span>' + tag + '</button>';
  }
  /** Iterasi 3B (KP14 dipinda): pemilih tahun dipindahkan ke Profil Guru → "Tahun aktif". Jalur nipis jika tahun aktif ≠ tahun semasa. */
  function renderYear() {
    var bar = $('#yearbar');
    var uc = $('.ucard'); if (uc && S.me) uc.outerHTML = userCard();
    subBar();
    if (!bar) return;
    var y = S.years, opt = y ? y.options.filter(function (o) { return o.year === y.selected; })[0] : null;
    if (y && y.offer && y.selected === y.current) { // 1 hingga 31 Disember: perancangan tahun hadapan
      bar.innerHTML = '<span>Perancangan ' + esc(y.offer) + ' sudah boleh dimulakan.</span><button class="linkbtn" type="button" id="yearnext">Tukar ke ' + esc(y.offer) + '</button>';
      bar.hidden = false;
      $('#yearnext').onclick = function () { setYear(y.offer); };
      return;
    }
    if (!y || !y.current || y.selected === y.current) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.innerHTML = '<span>Anda melihat data <b>' + esc(y.selected) + '</b>' + (opt && opt.readOnly ? ' · Baca sahaja' : '') + '</span>' +
      '<button class="linkbtn" type="button" id="yearback">Tukar ke ' + esc(y.current) + '</button>';
    bar.hidden = false;
    $('#yearback').onclick = function () { setYear(y.current); };
  }
  function yearOpt(yr) { return S.years ? S.years.options.filter(function (o) { return o.year === yr; })[0] : null; }
  /** Tukar tahun aktif (disimpan di pelayan, KP14.8). Pulangkan Promise<boolean>. */
  function setYear(y) {
    y = Number(y);
    if (!S.years || y === S.years.selected) return Promise.resolve(true);
    if ((S.route === 'rancangan-tahunan' && RT.dirty) || (S.route === 'borang-isi' && BF.dirty) || (S.route === 'pemerhatian-isi' && OB.dirty) || SU.dirty) {
      return UI.confirm({ title: 'Perubahan belum disimpan', body: 'Perubahan belum disimpan akan hilang jika tahun ditukar.', ok: 'Teruskan' }).then(function (ok) {
        if (!ok) return false;
        RT.dirty = false; BF.dirty = false; OB.dirty = false; SU.dirty = false; return setYear(y);
      });
    }
    return call('year.select', { year: y }, { write: true }).then(function (res) {
      if (!res.ok) { toast(res.message); return false; }
      if (res.years) S.years = res.years; else S.years.selected = y;
      RT.dirty = false; BF.dirty = false;
      toast('Tahun aktif: ' + y + (res.readOnly ? ' (baca sahaja)' : '') + '.');
      renderYear();
      var r = S.route;
      if (r === 'kelas-jadual') go('kelas');
      else if (r === 'borang-isi') go('borang');
      else if (r === 'pemerhatian-isi') go(OB.req && OB.req.type === 'I' ? 'pemerhatian-individu' : 'pemerhatian-berkumpulan');
      else if (r === 'rumusan-isi') go('rumusan-individu');
      else if (r === 'bank-aktiviti-butiran' || r === 'bank-aktiviti-borang') go('bank-aktiviti');
      else if (r === 'bank-lk-butiran' || r === 'bank-lk-borang') go('bank-lembaran-kerja');
      else if (['dashboard', 'rancangan-tahunan', 'kelas', 'borang', 'profil', 'bank-aktiviti', 'bank-lembaran-kerja', 'senarai-murid', 'profil-murid', 'pemerhatian-berkumpulan', 'pemerhatian-individu', 'sejarah-rekod-murid', 'rumusan-individu', 'rumusan-berkumpulan', 'laporan-kemajuan', 'analitik-statistik'].indexOf(r) >= 0) go(r);
      return true;
    });
  }
  /** Bahagian "Tahun aktif" dalam Profil Guru. */
  function yearSettingHtml() {
    if (!S.years || !S.years.options.length) return '';
    var nota = '<p>Menentukan data yang dipaparkan dalam Dashboard, Rancangan Tahunan, Pengurusan Kelas dan Borang Pelaksanaan Aktiviti. ' +
      'Pilihan: tahun semasa dan dua tahun lepas (baca sahaja)' + (S.years.options.some(function (o) { return o.year > S.years.current; }) ? ', serta tahun hadapan' : '') +
      '. Tahun tanpa data tidak boleh dipilih. Pilihan anda disimpan pada akaun dan sama pada semua peranti. Pada 1 Januari, tahun aktif bertukar kepada tahun semasa.</p>';
    return '<div class="section" id="yearset"><div class="lab"><h2 id="yearset-h">Tahun aktif</h2>' + UI.info('Tahun aktif', nota) + '</div><div class="field yearfield"><select id="f-activeYear" aria-labelledby="yearset-h">' +
      S.years.options.map(function (o) {
        return '<option value="' + o.year + '"' + (o.year === S.years.selected ? ' selected' : '') + (o.active ? '' : ' disabled') + '>' +
          o.year + (o.year === S.years.current ? ' — tahun semasa' : '') + (o.note ? ' — ' + esc(o.note) : '') + (o.active ? '' : ' (tiada data)') + '</option>';
      }).join('') + '</select></div></div>';
  }
  function bindYearSetting() {
    var sel = $('#f-activeYear'); if (!sel) return;
    sel.onchange = function () { var v = Number(sel.value); setYear(v).then(function (ok) { if (!ok && S.years) sel.value = S.years.selected; }); };
  }

  // ------------------------------------------------------------ Penghala halaman
  var PAGES = {};
  // 6C-C2: halaman anak → butang kembali pelayar/telefon kembali ke senarai induk.
  var CHILD = { 'borang-isi': 'borang', 'bank-aktiviti-butiran': 'bank-aktiviti', 'bank-lk-butiran': 'bank-lembaran-kerja', 'bank-aktiviti-borang': 'bank-aktiviti', 'bank-lk-borang': 'bank-lembaran-kerja', 'profil-murid': 'senarai-murid', 'pemerhatian-isi': 'pemerhatian-berkumpulan', 'rumusan-isi': 'rumusan-individu' };
  var popSkip = false;
  function histChild() { return !!(history.state && history.state.karisChild); }
  function histSync(route) {
    try {
      if (CHILD[route]) { if (histChild()) history.replaceState({ karisChild: route }, ''); else history.pushState({ karisChild: route }, ''); }
      else if (histChild()) { popSkip = true; history.back(); }
    } catch (e) { /* tiada sejarah (contoh: bingkai) */ }
  }
  window.addEventListener('popstate', function () {
    if (popSkip) { popSkip = false; return; }
    if (S.token && CHILD[S.route]) go(CHILD[S.route]);
  });
  var TAHAN = null;
  /** Buka skrin dari atas walaupun skrin yang sama: menu, halaman seterusnya, tab dan pemilihan guru lain. */
  function goAtas(route) { window.scrollTo(0, 0); go(route, false, false, true); }
  function go(route, initial, force, atas) {
    if (route === 'sa-akan-datang/tetapan') route = 'sa-tetapan'; // NAV DEV lama (Setup sebelum Iterasi 1B)
    var dirtyMsg = S.route === 'rancangan-tahunan' && route !== S.route && RT.dirty ? 'Perubahan Rancangan Tahunan belum disimpan akan hilang.'
      : S.route === 'borang-isi' && route !== S.route && BF.dirty ? 'Perubahan borang belum disimpan akan hilang.'
      : S.route === 'pemerhatian-isi' && route !== S.route && OB.dirty && !OB.saving ? 'Tanda dan catatan yang belum disimpan akan hilang.' : SU.dirty && !SU.saving && route !== S.route ? 'Suntingan rumusan yang belum disimpan akan hilang.' : '';
    if (dirtyMsg) {
      UI.confirm({ title: 'Perubahan belum disimpan', body: dirtyMsg, ok: 'Tinggalkan halaman' }).then(function (ok) {
        if (ok) { RT.dirty = false; BF.dirty = false; OB.dirty = false; SU.dirty = false; go(route, initial, false, atas); }
        else if (CHILD[S.route] && !histChild()) { try { history.pushState({ karisChild: S.route }, ''); } catch (e) { /* abai */ } }
      });
      return;
    }
    // C4: navigasi keluar ditahan sehingga tulisan latar selesai; jika tulisan gagal, kekal di skrin ini (ralat dipaparkan).
    if (Q.tunggu() && route !== S.route && !force) {
      var f0 = WQ.failed;
      syncInd(); toast('Menunggu simpanan selesai…');
      whenIdle().then(function () { if (WQ.failed === f0) go(route, initial, false, atas); });
      return;
    }
    if (S.route === 'rancangan-tahunan') RT.dirty = false;
    if (S.route === 'borang-isi') BF.dirty = false;
    if (SU.o && route !== S.route) { SU.o = null; SU.dirty = false; }
    if (S.route === 'pemerhatian-isi') { OB.dirty = false; if (route !== S.route) OB.f = null; }
    if (!initial && S.route && !CHILD[route] && updReload(route)) return; // versi baharu sedia: buka skrin ini dengan versi baharu
    if (route !== S.route) toastClear();
    var sama = !initial && !!route && route === S.route && !atas && !!$('#content') && !$('#content > .skeleton');
    S.route = route; S.pageSeq++;
    histSync(route);
    if (window.__KARIS_PERF__) window.__KARIS_PERF__.nav.push({ route: route, seq: S.pageSeq, t0: Date.now(), ready: null });
    openDrawer(false); hideFly(); bellClose();
    renderNav();
    var pg = pageOf(route);
    $('#pagetitle').textContent = pg.m ? pg.m.label : '';
    var c = $('#content'), seq = S.pageSeq;
    if (sama) { TAHAN = { seq: seq, y: window.scrollY }; c.inert = true; c.setAttribute('aria-busy', 'true'); } // skrin yang sama (selepas simpan): kandungan lama kekal sehingga data baharu tiba
    else { TAHAN = null; c.inert = false; c.removeAttribute('aria-busy'); c.style.minHeight = ''; c.innerHTML = UI.skeleton(4); }
    if (!initial) c.focus({ preventScroll: sama });
    // C5: rangka + nota masa selepas 1.5 s (panggilan pertama ke pelayan biasanya 3–5 saat)
    setTimeout(function () { var sk = seq === S.pageSeq && $('#content .skeleton'); if (sk && !$('.sk-note', sk)) sk.insertAdjacentHTML('beforeend', '<p class="sk-note small muted">Memuatkan… (biasanya 3–5 saat)</p>'); }, 1500);
    pg.fn(pg.m);
  }
  function pageOf(route) {
    var m = S.nav.concat([HELP_ITEM]).filter(function (x) { return x.route === route || (x.key === 'SA_SETTINGS' && (route === 'sa-tetapan' || route === 'sa-sekolah' || route === 'sa-takwim')); })[0];
    var key = route.indexOf('modul/') === 0 ? 'modul' : (route.indexOf('sa-akan-datang/') === 0 || (route === 'bantuan' && !CFG.HELP) ? 'sa-soon' : route);
    return { m: m, fn: PAGES[key] || pageMissing };
  }
  /**
   * Kedudukan skrol dikekalkan apabila skrin yang sama dilukis semula (contoh selepas simpan). Sementara bahagian dalam masih memuat (rangka),
   * tinggi lama dikekalkan supaya pelayar tidak melompat ke atas. Berhenti jika guru menskrol sendiri.
   */
  function content(html) {
    var c = $('#content'), k = TAHAN && TAHAN.seq === S.pageSeq ? TAHAN : null, y = k ? k.y : window.scrollY, h = c.offsetHeight, seq = S.pageSeq; TAHAN = null;
    if (y > 0) c.style.minHeight = h + 'px';
    c.innerHTML = html; c.inert = false; c.removeAttribute('aria-busy'); UI.fitLabels(c);
    if (y > 0) {
      window.scrollTo(0, y); var cuba = 0, tamat = function () {
        if (seq !== S.pageSeq || !document.contains(c)) return; if ($('.skeleton', c) && ++cuba < 150) return setTimeout(tamat, 100);
        var kini = window.scrollY, ikut = Math.abs(kini - y) < 2; c.style.minHeight = ''; if (ikut) window.scrollTo(0, y);
      }; setTimeout(tamat, 0); // selepas kod halaman mengisi bahagian dalam
    } else c.style.minHeight = '';
    var P = window.__KARIS_PERF__, n = P && P.nav[P.nav.length - 1];
    if (n && n.seq === S.pageSeq && !n.ready) n.ready = Date.now() - n.t0; // 5C: masa skrin boleh digunakan (DEV)
  }
  function errorBox(res) { content(UI.error(res && res.message || 'Ralat.', !!res && /^(FORBIDDEN|ENTITLEMENT)$/.test(res.code))); }
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-ui-home]') && S.me) go(S.me.role === 'SUPER_ADMIN' ? 'sa-dashboard' : 'dashboard'); });
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-ui-retry]') && S.route) go(S.route); });
  function pageMissing() { content('<div class="empty">Halaman tidak dijumpai.</div>'); }

  // ------------------------------------------------------------ Guru: Dashboard
  var SUB_LABEL = UI.STATUS.sub; // peta lencana tunggal (js/ui.js)
  PAGES.dashboard = pageDashboard;
  function pageDashboard() {
    var render = function (d, salinan) {
      if (!salinan) copySave(d);
      var tdTop = window.matchMedia('(max-width: 600px)').matches && d.role && d.role.pbkRole === 'GAB' ? todayCard(d.forms) : ''; // telefon GAB: "Sesi hari ini" di atas "Minggu ini"
      var sub = d.subscription, p = d.profile, sl = SUB_LABEL[sub.status] || [sub.status, ''];
      var yr = S.years ? S.years.options.filter(function (o) { return o.year === S.years.selected; })[0] : null;
      content((salinan ? '<p class="small muted cp-note" id="cp-note" role="status"></p>' : '') + '<section class="hero hero-t"><h1>Selamat datang, ' + esc(p.fullName) + '</h1><p class="dk">' + esc(p.schoolName) + (p.state ? ' · ' + esc(p.state) : '') +
        ' · Tahun ' + esc(S.years ? S.years.selected : '') + (yr && yr.readOnly ? ' (baca sahaja)' : '') + '</p>' + // telefon: satu baris, nama sekolah disingkatkan (paparan sahaja)
        '<p class="ph hero-1"><span class="h-sch" title="' + esc(p.schoolName) + '">' + esc(UI.abbrSchool(p.schoolName)) + '</span><span class="h-rest">' + (p.state ? '\u00a0· ' + esc(p.state) : '') + ' · ' + esc(S.years ? S.years.selected : '') + (yr && yr.readOnly ? ' (baca sahaja)' : '') + '</span></p></section>' +
        noticeCards(d.notices) +
        (d.payClosed && !/^(ACTIVE|EXPIRED)$/.test(sub.status) ? '<div class="alert info pkg-wait" role="status">' + esc(PKG_WAIT) + '</div>' : '') +
        (tdTop ? '<div class="cards">' + tdTop + '</div>' : '') + roleTop(d.role) +
        '<div class="cards">' +
        '<div class="card">' + cardHead('menu-pakej-langganan', 'Langganan', '<span class="badge ' + sl[1] + '">' + esc(sl[0]) + '</span>') +
        (sub.endDate ? '<p class="small">' + esc(sub.packageName || '') + (sub.trial ? ' (percubaan)' : '') + ' · tamat ' + fmtDate(sub.endDate) + '</p>' : '<p class="small muted">' + (d.payClosed ? 'Menunggu pengaktifan pakej oleh pentadbir.' : 'Pilih pakej untuk mula menggunakan semua fungsi.') + '</p>') +
        '<button class="btn sm" data-go="pakej">Lihat pakej</button></div>' +
        '<div class="card">' + cardHead('menu-profil-guru', 'Profil', p.schoolLevel === 'SM' ? 'Sekolah Menengah' : 'Sekolah Rendah') +
        '<button class="btn sm" data-go="profil" aria-label="Kemas kini profil">Kemas kini</button></div>' +
        planCard(d.annualPlan) + formCards(d.forms, !!tdTop) + (salinan ? '' : obCardHtml(sub)) + shortcutCard(d.role) + '</div>' +
        (p.schoolVerification === 'UNVERIFIED' ? '<div class="alert info">Sekolah anda <b>belum disahkan</b> oleh Super Admin. Semua fungsi tetap boleh digunakan.</div>' : '') +
        '');
      if (salinan) copyNote(S.refreshing ? '' : 'Sambungan gagal.'); else obCardLoad();
      bindFormCards();
      bindRoleBlock(d.role);
      bindNoticeCards();
      setWidths($('#content'));
      $all('[data-go]').forEach(function (b) { b.onclick = function () { go(b.dataset.go); }; });
    };
    if (S.dash) { var d = S.dash; S.dash = null; return render(d); }
    if (S.copy) return render(S.copy.dash, true); // P1: salinan peranti sementara pelayan menjawab
    call('dashboard.load').then(function (res) { if (!res.ok) return errorBox(res); S.years = res.years; S.sub = res.dashboard && res.dashboard.subscription; renderYear(); render(res.dashboard); });
  }

  /** Iterasi 5: notis pemadaman data 90/30/7 hari dan pengesahan (FR-RET-07/10). Kandungan = bilangan rekod sahaja. */
  function noticeCards(list) {
    list = (list || []).filter(function (n) { return !n.read || n.stage === 'D7'; });
    if (!list.length) return '';
    return '<div class="section notices" aria-label="Notis pemadaman data">' + list.map(function (n) {
      return '<div class="alert ' + (n.stage === 'CONFIRMED' ? 'info' : 'warn') + ' notice-ret" data-nid="' + esc(n.id) + '"><b>' + esc(n.title) + '</b>' +
        '<div class="pre small">' + esc(n.text) + '</div>' +
        (n.read ? '' : '<button class="btn sm" data-nread="' + esc(n.id) + '">Tandakan dibaca</button>') + '</div>';
    }).join('') + '</div>';
  }
  function bindNoticeCards() {
    $all('[data-nread]').forEach(function (b) {
      b.onclick = function () {
        b.disabled = true;
        call('notice.read', { id: b.dataset.nread }, { write: true }).then(function (res) {
          if (res.ok) { b.remove(); toast('Notis ditandakan dibaca.'); } else { b.disabled = false; toast(res.message || 'Ralat.'); }
        });
      };
    });
  }

  /** Peraturan kad dashboard: ikon dan tajuk di kiri; status, bilangan atau tarikh di kanan; isi; butang di bawah. right = HTML. */
  function cardHead(ic, title, right, tag) {
    tag = tag || 'h3'; return '<div class="c-hd"><' + tag + '>' + icon(ic) + '<span>' + esc(title) + '</span></' + tag + '>' + (right ? '<span class="c-r">' + right + '</span>' : '') + '</div>';
  }
  /** "Jum, 25 Dis" */
  function dayShort(iso) { var d = new Date(iso + 'T00:00:00Z'); return isNaN(d) ? '' : ['Ahd', 'Isn', 'Sel', 'Rab', 'Kha', 'Jum', 'Sab'][d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + DM_MON[d.getUTCMonth()]; }
  /** Kad liputan Rancangan Tahunan (menggantikan kad "Modul"; Iterasi 2). */
  function planCard(a) {
    var head = '<div class="card plancard">' + cardHead('menu-rpt', 'Rancangan Tahunan', esc(a ? a.year : ''));
    if (!a || a.locked) return head + '<p class="small muted">Liputan amalan dipaparkan selepas langganan aktif.</p><button class="btn sm" data-go="pakej">Lihat pakej</button></div>';
    if (!a.plans.length) return head + '<p class="small muted">Belum ada Rancangan Tahunan. Rancangan adalah pilihan: Borang Pelaksanaan Aktiviti boleh diisi terus daripada katalog amalan.</p><button class="btn sm" data-go="rancangan-tahunan">Cipta rancangan</button></div>';
    return head + a.plans.map(function (x) {
      var b = x.byElement || {};
      return '<div class="pc-row"><div class="pc-top"><b>' + esc(x.label) + '</b>' + UI.badge('plan', x.status) +
        '<span class="pc-n' + (x.coverage === a.total ? ' ok-t' : '') + '">' + x.coverage + '/' + a.total + '</span></div>' +
        '<div class="bar"><span class="bar-f" data-w="' + Math.round(x.coverage * 100 / a.total) + '"></span></div>' +
        '<div class="small muted">' + ['E1', 'E2', 'E3', 'E4'].map(function (e) { return e + ' ' + (b[e] || 0) + '/' + a.target[e]; }).join(' · ') + '</div></div>';
    }).join('') + '<button class="btn sm" data-go="rancangan-tahunan">Buka rancangan</button></div>';
  }

  /** 8C: Kumpulan A/B dengan nama negeri sebenar (pelayan: STATE_CALENDAR_GROUP_DEFAULT). Contoh: "Kedah, Kelantan, Terengganu · minggu sekolah Ahad hingga Khamis". */
  function grpDesc(gs, g) { var x = gs && gs[g]; return x ? x.states.join(', ') + ' · minggu sekolah ' + x.days : ''; }
  function grpListHtml(gs) {
    return gs ? '<div class="small muted grp-list">' + ['A', 'B'].map(function (g) { return '<p><b>Kumpulan ' + g + '</b> — ' + esc(grpDesc(gs, g)) + '</p>'; }).join('') + '</div>' : '';
  }
  // ------------------------------------------------------------ Guru: Profil
  PAGES.profil = function () {
    call('profile.load').then(function (res) {
      if (!res.ok) return errorBox(res);
      var p = res.profile, f = res.form;
      var stOpts = f.states.map(function (s) { return { value: s.code, label: s.name }; });
      content(yearSettingHtml() + '<div class="section"><h2>Maklumat profil</h2><p class="uname-row">Nama pengguna: <b id="my-uname">' + esc(p.username) + '</b> <button type="button" class="btn sm" id="uname-ch">Tukar</button></p>' +
        '<form id="prof" novalidate><div class="form-alert hidden" role="alert"></div><div class="grid2">' +
        field({ name: 'fullName', label: 'Nama penuh', value: p.fullName, required: true }) +
        field({ name: 'schoolLevel', label: 'Tahap persekolahan', type: 'select', value: p.schoolLevel, options: [{ value: 'SR', label: 'Sekolah Rendah (SR)' }, { value: 'SM', label: 'Sekolah Menengah (SM)' }], hint: 'Pertukaran hanya mempengaruhi rekod baharu' }) +
        field({ name: 'state', label: 'Negeri', type: 'select', value: p.state, options: stOpts }) +
        field({ name: 'calendarGroup', label: 'Kumpulan takwim persekolahan', type: 'select', value: p.calendarGroup, placeholder: 'Pilih', options: ['A', 'B'].map(function (g) { return { value: g, label: 'Kumpulan ' + g + (f.calendarGroups ? ' (' + f.calendarGroups[g].days + ')' : '') }; }),
          hint: p.calendarGroupConfirmed ? 'Disahkan' : 'Belum disahkan', info: '<p>Menentukan tarikh minggu dalam Rancangan Tahunan. Rancangan sedia ada tidak diubah.</p>' + grpListHtml(f.calendarGroups) }) +
        '</div>' + pbkField(f.pbkRoles, p.pbkRole) + schoolPickerHtml(p.school, f.schoolAttribution) + '<button class="btn primary" type="submit">Simpan</button></form></div>' +
        '<div class="section"><h2>E-mel</h2><p>E-mel semasa: <b>' + esc(p.email) + '</b>' + (p.pendingEmail ? '<br><span class="small muted">Menunggu pengesahan: ' + esc(p.pendingEmail) + '</span>' : '') + '</p>' +
        '<form id="emailreq" novalidate><div class="form-alert hidden" role="alert"></div><div class="grid2">' +
        field({ name: 'newEmail', label: 'E-mel baharu', type: 'email', autocomplete: 'email' }) +
        field({ name: 'currentPassword', label: 'Kata laluan semasa', type: 'password', autocomplete: 'current-password' }) +
        '</div><button class="btn" type="submit">Hantar kod pengesahan</button></form>' +
        '<form id="emailconf" novalidate class="mt12' + (p.pendingEmail ? '' : ' hidden') + '"><div class="form-alert hidden" role="alert"></div>' +
        field({ name: 'code', label: 'Kod 6 digit daripada e-mel baharu', extra: ' inputmode="numeric" maxlength="6"' }) +
        '<button class="btn primary" type="submit">Sahkan e-mel</button></form></div>' +
        '<div class="section"><h2>Tukar kata laluan</h2><p class="small muted">Selepas kata laluan ditukar, semua sesi ditamatkan dan anda perlu log masuk semula.</p>' + changePwForm() + '</div>' +
        '<div class="section" id="peranti"><h2>Sesi dan peranti</h2><p>' + (S.keep ? 'Peranti ini <b>kekal log masuk</b>. Sesi tamat jika KARIS tidak dibuka selama 30 hari, atau selepas 90 hari.' : 'Peranti ini <b>tidak</b> kekal log masuk. Sesi tamat selepas 60 minit tidak aktif.') + '</p>' +
        '<p class="small muted">Telefon hilang atau terlupa log keluar pada komputer lain? Tamatkan semua sesi akaun anda.</p><button class="btn" type="button" id="out-all">Log keluar semua peranti</button>' +
        '<p class="mt12"><button type="button" class="linkbtn" id="inst-help">Pasang KARIS</button></p></div>' +
        '<div class="section"><h2>Notis Privasi KARIS</h2><p class="small muted">' + (p.privacyVersion ? 'Anda telah bersetuju dengan Notis Privasi KARIS.' : 'Baca cara KARIS mengurus data anda.') + '</p>' +
        '<button class="btn sm" data-go="privasi">Baca Notis Privasi</button></div>');
      var version = p.version;
      bindGo();
      bindYearSetting();
      $('#inst-help').onclick = installHelp;
      $('#uname-ch').onclick = function () { unameModal(p.username); };
      $('#out-all').onclick = function () {
        var b = this;
        UI.confirm({ title: 'Log keluar semua peranti?', body: 'Semua sesi akaun anda ditamatkan, termasuk pada peranti ini. Anda perlu log masuk semula.', ok: 'Ya, log keluar semua' }).then(function (ok) {
          if (!ok) return;
          busy(b, true);
          call('auth.logoutAll').then(function (r) { if (!r.ok) { busy(b, false); return toast(r.message || 'Sesi tidak dapat ditamatkan. Cuba lagi.'); } endSession('Semua peranti telah dilog keluar.', 'ok'); }).catch(function () {});
        });
      };
      var stSel = $('#f-state'); // 6B-a: Kumpulan A/B dipaparkan semula (PD-6B-5); pilihan dalam Profil = disahkan
      bindSchoolPicker({ action: 'school.search', states: f.states, getState: function () { return stSel.value; }, getLevel: function () { return $('#f-schoolLevel').value; },
        onPick: function (sc) { if (sc.state && stSel.value !== sc.state) stSel.value = sc.state; } });
      onSubmit($('#prof'), function (d, form) {
        d.version = version; schoolPayload(d);
        if (!d.schoolUnlisted) {
          // C4: optimistik; gagal → nama asal dipulihkan + ralat medan.
          var oldName = S.me.fullName;
          S.me.fullName = d.fullName; var un0 = $('.ucard .uname'); if (un0) un0.textContent = d.fullName;
          toast('Profil disimpan.');
          optimistic('profile.save', function () { d.version = version; return d; }, function (r) { version = r.version; if (r.warning) toast(r.warning); },
            function (r) {
              S.me.fullName = oldName; var un1 = $('.ucard .uname'); if (un1) un1.textContent = oldName;
              if (S.route === 'profil' && document.contains(form)) showErrors(form, r);
              toast('Profil TIDAK disimpan: ' + (r.message || 'Ralat.'));
            }, { p: Object.assign({}, d), key: 'profil', id: 'profil', vf: 'version', label: 'Profil Guru', buka: function () { go('profil'); } });
          return Promise.resolve();
        }
        return call('profile.save', d, { write: true }).then(function (r) {
          if (!r.ok) return showErrors(form, r);
          version = r.version; toast('Profil disimpan.' + (r.warning ? ' ' + r.warning : ''));
          if (d.schoolUnlisted) go('profil');
          S.me.fullName = d.fullName; var un = $('.ucard .uname'); if (un) un.textContent = d.fullName;
        });
      });
      onSubmit($('#emailreq'), function (d, form) {
        return call('profile.emailRequest', d).then(function (r) {
          if (!r.ok) return showErrors(form, r);
          toast('Kod dihantar ke e-mel baharu.'); $('#emailconf').classList.remove('hidden'); $('#f-code').focus();
        });
      });
      onSubmit($('#emailconf'), function (d, form) {
        return call('profile.emailConfirm', d).then(function (r) {
          if (!r.ok) return showErrors(form, { ok: false, message: r.message });
          toast('E-mel dikemas kini.'); go('profil');
        });
      });
      bindChangePw($('#chpw'));
    });
  };

  /** 9C, 4(c): guru menukar nama penggunanya sendiri. Sesi dan data kekal. */
  /** Sebab nama pengguna ditolak, atau ''. Mesti sama dengan validateUsername_ (Validate.js); pelayan tetap menyemak semula. */
  function unameErr(v) {
    var n = String(v || '').trim().toLowerCase();
    return !n ? 'Masukkan nama pengguna.' : /\s/.test(n) ? 'Nama pengguna tidak boleh mengandungi jarak.'
      : /(^|\D)\d{6}-\d{2}-\d{4}(\D|$)/.test(n) ? 'Nombor kad pengenalan bersengkang tidak dibenarkan.'
      : /[^a-z0-9._@-]/.test(n) ? 'Nama pengguna hanya boleh mengandungi huruf a-z, nombor, titik (.), garis bawah (_), sengkang (-) dan @.'
      : n.length < 4 ? 'Nama pengguna mesti sekurang-kurangnya 4 aksara.' : n.length > 50 ? 'Nama pengguna tidak boleh melebihi 50 aksara.' : '';
  }
  function unameModal(cur) {
    openModal('<h2>Tukar nama pengguna</h2><form id="unf" novalidate><div class="form-alert hidden" role="alert"></div><p>Nama sekarang: <b>' + esc(cur) + '</b></p>' +
      field({ name: 'username', label: 'Nama pengguna baharu', autocomplete: 'off', extra: ' autocapitalize="none" spellcheck="false"' }) +
      field({ id: 'f-unf-currentPassword', name: 'currentPassword', label: 'Kata laluan semasa', type: 'password', autocomplete: 'current-password' }) +
      '<p class="small muted">Nama lama tidak boleh digunakan lagi untuk log masuk. Nama pengguna boleh ditukar sekali setiap 30 hari.</p>' +
      '<div class="modal-actions"><button type="button" class="btn" id="unno">Batal</button><button type="submit" class="btn primary">Tukar nama</button></div></form>');
    $('#unno').onclick = closeModal;
    onSubmit($('#unf'), function (d, form) {
      var ue = unameErr(d.username); if (ue) return showErrors(form, { errors: { username: ue } });
      return call('profile.username', d, { write: true }).then(function (r) {
        if (!r.ok) return showErrors(form, r);
        closeModal(); S.me.username = r.username; toast('Nama pengguna ditukar kepada ' + r.username + '.'); if (S.route === 'profil') go('profil');
      });
    });
  }

  PAGES.sekolah = function () {
    call('school.load').then(function (r) {
      if (!r.ok) return errorBox(r);
      var s = r.school;
      content('<div class="section"><h2 title="' + esc(s.name) + '">' + esc(UI.titleSchool(s.name)) + (s.verification === 'UNVERIFIED' ? ' <span class="badge warn">Belum disahkan</span>' : '') + '</h2>' +
        (s.verification === 'UNVERIFIED' ? '<p class="small muted">Sekolah ini dicadangkan oleh anda dan menunggu semakan Super Admin. Semua fungsi KARIS boleh digunakan.</p>' : '') +
        (s.verification === 'REJECTED' ? '<div class="alert warn">Cadangan sekolah ditolak. Sila pilih sekolah daripada senarai dalam Profil Guru.</div>' : '') + '<dl class="kv">' +
        (s.category ? '<dt>Jenis</dt><dd>' + esc(s.category) + '</dd>' : '') +
        '<dt>Tahap</dt><dd>' + esc(s.level) + '</dd><dt>Negeri</dt><dd>' + esc(s.state) + '</dd>' +
        '<dt>Daerah</dt><dd>' + esc(s.district || '-') + '</dd>' + (s.code ? '<dt>Kod sekolah</dt><dd>' + esc(s.code) + '</dd>' : '') +
        '</dl><p class="small muted mt12">Tukar sekolah melalui Profil Guru. Pertukaran direkodkan tanpa memadam sejarah.</p>' +
        (s.code ? '<p class="small muted att">' + esc(r.attribution) + '</p>' : '') + '</div>' +
        '<div class="section"><h2>Sejarah pertukaran sekolah</h2>' + UI.table({ caption: 'Sejarah pertukaran sekolah', empty: 'Tiada pertukaran.', rows: r.history, mob: function (h) { return { t: UI.school(h.to), s: [esc(fmtTs(h.at))] }; }, cols: [
          { label: 'Tarikh', w: 25, html: function (h) { return esc(fmtTs(h.at)); } },
          { label: 'Daripada', html: function (h) { return UI.school(h.from); } },
          { label: 'Kepada', html: function (h) { return UI.school(h.to); } }] }) + '</div>');
    });
  };

  // ------------------------------------------------------------ Guru: Pakej dan Pembayaran
  var PAY_LABEL = UI.STATUS.pay;
  function subRowStatus(s, today) { return s.adminStatus !== 'ACTIVE' ? s.adminStatus : s.end < today ? 'EXPIRED' : s.start > today ? 'UPCOMING' : 'ACTIVE'; }
  function contactHtml(r) { return r.supportEmail ? '<p class="small">Hubungi kami: <b>' + esc(r.supportEmail) + '</b></p>' : ''; }
  var PAY_SAFE = 'Bayar hanya kepada akaun yang dipaparkan di sini. KARIS tidak akan meminta anda membayar ke akaun lain melalui loceng, mesej atau e-mel.';
  var PKG_ACT = { RENEW: 'Perbaharui', UPGRADE: 'Naik taraf', UPGRADE_FULL: 'Naik taraf' }; // selebihnya: "Pilih"
  PAGES.pakej = function () {
    txLoad();
    call('sub.load').then(function (r) {
      if (!r.ok) return errorBox(r);
      S.sub = r.current; subBar();
      var c = r.current, sl = SUB_LABEL[c.status] || [c.status, ''], a = r.application, sale = r.packages.filter(function (p) { return p.onSale; });
      var apply = !r.paymentEnabled ? (!/^(ACTIVE|EXPIRED)$/.test(c.status) ? '<div class="alert info pkg-wait" role="status">' + esc(PKG_WAIT) + '</div>' : '')
        : a ? applyHtml(a, r)
        : '<div class="section"><h2>Langgan atau perbaharui</h2><p class="small muted">Pilih pakej untuk melihat amaun tepat, tarikh mula dan tarikh tamat sebelum memohon.</p><div class="pkg-cards">' + sale.map(function (p) {
          return '<section class="pkg-card"><h3>' + esc(p.name) + '</h3><div class="pkg-price">' + rm(p.price) + ' <span class="small muted">/ ' + esc(p.months) + ' bulan</span></div>' + (/^(AHEAD|UPCOMING)$/.test(p.act) ? '<p class="small muted mt10" data-ahead="' + esc(p.id) + '">' + (p.act === 'AHEAD' ? 'Sudah diperbaharui hingga ' : 'Langganan sudah dibayar hingga ') + esc(fmtDate(p.until)) + '.</p>'
            : '<button type="button" class="btn primary mt10" data-apply="' + esc(p.id) + '" aria-label="' + (PKG_ACT[p.act] || 'Pilih') + ' pakej ' + esc(p.name) + '">' + (PKG_ACT[p.act] || 'Pilih') + '</button>') + '</section>'; }).join('') + '</div></div>';
      content('<div class="section"><h2>Langganan semasa</h2><p><span class="badge ' + sl[1] + '">' + esc(sl[0]) + '</span> ' + esc(c.packageName) + (c.trial ? ' · Percubaan percuma' : '') +
        (c.endDate ? ' · ' + fmtDate(c.startDate) + ' hingga ' + fmtDate(c.endDate) : '') + '</p></div>' + apply +
        '<div class="section"><h2>Perbandingan pakej</h2><p class="small muted">Basic, Medium dan Premium: harga setahun dan fungsi setiap pakej.</p>' +
        '<div class="acts"><button class="btn" type="button" id="pkg-view">Lihat pakej dan harga</button>' + ' <button class="btn" type="button" id="terms-view">Baca Terma Perkhidmatan</button>' + '</div></div>' +
        '<div class="section"><h2>Sejarah langganan</h2>' + UI.table({ caption: 'Sejarah langganan', empty: 'Tiada langganan.', rows: r.subscriptions, mob: function (s) { return { t: esc(s.packageName) + (s.trial ? ' (percubaan)' : ''), s: [esc(fmtDate(s.start)) + ' – ' + esc(fmtDate(s.end))], b: UI.badge('sub', subRowStatus(s, r.today)) }; }, cols: [
          { label: 'Pakej', w: 30, html: function (s) { return esc(s.packageName) + (s.trial ? ' <span class="small muted">(percubaan)</span>' : ''); } },
          { label: 'Tempoh', html: function (s) { return '<span class="nowrap">' + esc(fmtDate(s.start)) + '</span> – <span class="nowrap">' + esc(fmtDate(s.end)) + '</span>'; } },
          { label: 'Status', w: 20, html: function (s) { return UI.badge('sub', subRowStatus(s, r.today)); } }] }) + '</div>');
      $('#pkg-view').onclick = function () { pkgModal(r.packages); };
      $('#terms-view').onclick = function () {
        openModal('<h2>Terma Perkhidmatan</h2><div id="tx-box"></div><div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button></div>', true);
        $('#mclose').onclick = closeModal; txShow('terms', $('#tx-box'));
      };
      $all('[data-apply]').forEach(function (b) { b.onclick = function () { busy(b, true); applyModal(b.dataset.apply).then(function () { busy(b, false); }); }; });
      if (a) applyBind(a);
    });
  };
  /** Permohonan aktif: Menunggu bukti → arahan bank + borang bukti; Menunggu semakan → status sahaja. */
  function applyHtml(a, r) {
    var wait = a.status === 'PENDING';
    return '<div class="section" id="apply"><h2>Permohonan anda</h2><p>' + UI.badge('pay', a.status) + '</p><dl class="kv"><dt>Pakej</dt><dd>' + esc(a.packageName) + (a.kindLabel ? ' · ' + esc(a.kindLabel) : '') + '</dd>' +
      '<dt>Amaun</dt><dd><b>' + rm(a.amount) + '</b></dd><dt>Kod rujukan</dt><dd><b class="refcode" id="ap-ref">' + esc(a.refCode) + '</b> <button type="button" class="btn sm" id="ap-copy">Salin</button></dd>' +
      (wait ? '<dt>Tarikh bayaran</dt><dd>' + esc(fmtDate(a.paymentDate)) + '</dd>' : '<dt>Amaun sah hingga</dt><dd>' + esc(fmtDate(a.until)) + '</dd>') + '</dl>' +
      (wait ? '<p>Bukti anda sedang disemak. Semakan biasanya mengambil masa 1 hingga 3 hari bekerja. Keputusan dipaparkan dalam loceng dan Status Pembayaran.</p>'
        : '<h3 class="h-sub">1. Buat pindahan bank</h3><p>Pindahkan <b>' + rm(a.amount) + '</b> dan masukkan kod <b>' + esc(a.refCode) + '</b> dalam ruangan rujukan pindahan.</p><div class="notice pre nomax" id="ap-ins">' + esc(r.instructions) + '</div><p class="small muted">' + esc(PAY_SAFE) + '</p>' +
        '<h3 class="h-sub">2. Hantar bukti pembayaran</h3><form id="pay" novalidate><div class="form-alert hidden" role="alert"></div><div class="grid2">' +
        field({ name: 'paymentDate', label: 'Tarikh bayaran', type: 'date', extra: ' max="' + esc(r.today) + '"', required: true }) +
        field({ name: 'transactionRef', label: 'Rujukan transaksi bank', hint: 'Seperti pada bukti anda. Jika panjang, masukkan 8 digit terakhir sahaja.', extra: ' maxlength="100"', required: true }) +
        '</div><div class="field"><label for="f-file">Bukti (PNG, JPEG atau PDF; maksimum 5 MB)</label><input id="f-file" name="file" type="file" accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"><div class="error" id="f-file-err"></div></div>' +
        '<p class="small muted">Jangan masukkan nombor kad, kata laluan bank atau kod TAC. Kami tidak akan memintanya.</p><button class="btn primary" type="submit">Hantar bukti</button></form>') +
      contactHtml(r) + '<p class="mt12"><button type="button" class="btn" id="ap-cancel">Batalkan permohonan</button></p></div>';
  }
  function applyBind(a) {
    $('#ap-copy').onclick = function () { copyText(a.refCode); };
    $('#ap-cancel').onclick = function () { payCancel(a, 'pakej'); };
    if (!$('#pay')) return;
    onSubmit($('#pay'), function (d, form) {
      var file = $('#f-file').files[0];
      if (!file) return Promise.resolve(showErrors(form, { ok: false, errors: { file: 'Pilih fail bukti.' } }));
      if (file.size > 5 * 1024 * 1024) return Promise.resolve(showErrors(form, { ok: false, errors: { file: 'Saiz fail maksimum 5 MB.' } }));
      return readB64(file).then(function (b64) {
        return call('pay.submit', { paymentId: a.id, paymentDate: d.paymentDate, transactionRef: d.transactionRef, file: { b64: b64 } }, { write: true });
      }).then(function (res) {
        if (!res.ok) return showErrors(form, res);
        toast('Bukti dihantar. Status: Menunggu semakan.'); go('pembayaran');
      });
    });
  }
  function copyText(t) {
    var gagal = function () { toast('Tidak dapat disalin. Tekan lama pada kod untuk menyalinnya.'); };
    if (!navigator.clipboard) return gagal();
    navigator.clipboard.writeText(t).then(function () { toast('Disalin: ' + t); }, gagal);
  }
  function payCancel(p, back) {
    UI.confirm({ title: 'Batalkan permohonan?', body: 'Batalkan permohonan ' + p.packageName + ' (' + p.refCode + ')? Jika wang telah dipindahkan, jangan batalkan; hantar bukti atau hubungi kami.', ok: 'Ya, batalkan', cancel: 'Tidak' }).then(function (ok) {
      if (!ok) return;
      call('pay.cancel', { paymentId: p.id }, { write: true }).then(function (r) { if (!r.ok) toast(r.message || 'Permohonan tidak dapat dibatalkan.'); else toast('Permohonan dibatalkan.'); go(back); });
    });
  }
  /** Amaun tepat dan tarikh dikira pelayan; terma dipaparkan pada permohonan pertama sahaja (tiada persetujuan semula; nombor versi tidak dipaparkan). */
  /** Permohonan ditolak kerana keadaan langganan: pesanan sedia ada (amaun, kod rujukan, status) atau cadangan pembaharuan pakej semasa. */
  function applyStop(r) {
    var a = r.application;
    openModal('<h2>' + (a ? 'Permohonan sedia ada' : 'Pakej ini tidak boleh dimohon sekarang') + '</h2><p>' + esc(r.message) + '</p>' + (a ? '<dl class="kv"><dt>Pakej</dt><dd>' + esc(a.packageName) + (a.kindLabel ? ' · ' + esc(a.kindLabel) : '') + '</dd><dt>Amaun</dt><dd><b>' + rm(a.amount) + '</b></dd><dt>Kod rujukan</dt><dd><b class="refcode">' + esc(a.refCode) + '</b></dd><dt>Status</dt><dd>' + UI.badge('pay', a.status) + '</dd></dl>' : '') +
      '<div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button>' + (a ? '<button type="button" class="btn primary" id="as-go">Buka permohonan</button>' : r.renew ? '<button type="button" class="btn primary" id="as-renew">Perbaharui</button>' : '') + '</div>');
    $('#mclose').onclick = closeModal;
    if ($('#as-go')) $('#as-go').onclick = function () { closeModal(); rcDrop(''); go('pakej'); };
    if ($('#as-renew')) $('#as-renew').onclick = function () { var b = this; busy(b, true); applyModal(r.renew).then(function () { busy(b, false); }); };
  }
  function applyModal(id, note) {
    return call('pay.quote', { packageId: id }).then(function (r) {
      if (!r.ok) return r.application || r.block ? applyStop(r) : toast(r.message || 'Amaun tidak dapat dikira.');
      if (r.texts) txInfo(r.texts);
      // Persetujuan: hanya teks yang versinya sama dengan versi semasa pelayan (r.texts.terms) dipaparkan; versi itu dihantar bersama permohonan.
      return (r.termsDue ? txExact('terms', r.texts.terms) : Promise.resolve(null)).then(function (t) {
        if (r.termsDue && !t) return toast('Terma tidak dapat dimuatkan. Cuba lagi.');
        var q = r.quote;
        openModal('<h2>' + (q.kind === 'RENEW' ? 'Perbaharui' : 'Mohon') + ' pakej ' + esc(q.packageName) + '</h2>' + (note ? '<div class="alert warn" role="alert">' + esc(note) + '</div>' : '') + '<dl class="kv"><dt>Jenis</dt><dd>' + esc(q.kindLabel) + '</dd><dt>Amaun</dt><dd><b>' + rm(q.amount) + '</b></dd>' +
          '<dt>Mula</dt><dd>' + (q.startsOnApproval ? 'Hari bayaran diluluskan' : esc(fmtDate(q.start))) + '</dd><dt>Tamat</dt><dd>' + esc(fmtDate(q.end)) + (q.startsOnApproval && q.kind !== 'UPGRADE' ? ' <span class="small muted">(jika diluluskan hari ini)</span>' : '') + '</dd></dl>' +
          (q.kind === 'UPGRADE' ? '<p class="small">Anda membayar beza harga bagi baki ' + esc(q.remaining) + ' hari. Tarikh tamat anda tidak berubah.</p>' : '') +
          (q.currentOnly ? '<div class="alert info">Naik taraf ini hanya terpakai kepada tempoh semasa. Tempoh pembaharuan yang telah dibayar kekal dengan pakej asal.</div>' : '') +
          '<form id="apf" novalidate><div class="form-alert hidden" role="alert"></div>' +
          (q.kind === 'RENEW' ? '<p class="small">Tempoh baharu bermula selepas tarikh tamat semasa. Tiada hari yang hilang.</p>' : '') +
          (t ? '<h3 class="h-sub">Terma Perkhidmatan</h3>' + txLabel('terms') + '<div class="notice pre privacy-box" tabindex="0" role="region" aria-label="Terma Perkhidmatan">' + esc(txFill(t)) + '</div>' +
            '<div class="field check mt12"><input type="checkbox" id="f-termsAccepted" name="termsAccepted"><label for="f-termsAccepted">Saya telah membaca dan bersetuju dengan Terma Perkhidmatan.</label></div><div class="error" id="f-termsAccepted-err"></div>' : '') +
          '<p class="small muted">Amaun ini sah selama ' + esc(q.validDays) + ' hari selepas anda memohon.</p>' +
          '<div class="modal-actions"><button type="button" class="btn" id="mclose">Batal</button><button type="submit" class="btn primary">Mohon</button></div></form>', !!t);
        $('#mclose').onclick = closeModal;
        onSubmit($('#apf'), function (d, form) {
          return call('pay.apply', { packageId: id, amount: q.amount, termsAccepted: d.termsAccepted === true, termsVersion: t ? t.v : undefined }, { write: true }).then(function (x) {
            if (!x.ok) { if (x.application || x.block) return applyStop(x); if (x.termsChanged) return applyModal(id, 'Terma Perkhidmatan telah dikemas kini. Baca versi terkini sebelum bersetuju.'); if (x.code === 'CONFLICT' && /Amaun/.test(x.message || '')) return applyModal(id, x.message); return showErrors(form, x); }
            closeModal(); toast('Permohonan diterima. Kod rujukan: ' + x.refCode); go('pakej');
          });
        });
      });
    });
  }
  /** 6C-A: kad pakej dalam pop-up. Senarai fungsi dijana pelayan daripada matriks pakej (PACKAGE_FEATURE) + sidebar (NAV_MENU).
   *  PD-10-24: pakej yang suis "Dijual"-nya tertutup memaparkan "—"; pelayan tidak menghantar harganya. */
  function pkgModal(list, nota) {
    openModal('<button type="button" class="modal-x" id="mx" aria-label="Tutup">×</button><h2>Pakej dan harga</h2><p class="small muted">Harga setahun. Dashboard dan Akaun tersedia untuk semua guru.' + (nota ? ' ' + esc(nota) : '') + '</p><div class="pkg-cards">' + (list || []).map(function (p) {
      return '<section class="pkg-card' + (p.onSale ? '' : ' soon') + '"><h3>' + esc(p.name) + (p.onSale ? '' : ' <span class="badge">Akan datang</span>') + '</h3>' +
        '<div class="pkg-price">' + (p.onSale ? rm(p.price) + ' <span class="small muted">/ ' + esc(p.months) + ' bulan</span>' : '<span aria-label="Harga belum ditetapkan">—</span>') + '</div>' +
        (p.features || []).map(function (g) {
          return '<h4>' + esc((GROUPS[g.group] || [g.group])[0]) + '</h4><ul>' + g.items.map(function (i) { return '<li>' + esc(i.label) + (i.soon ? ' <span class="badge">Akan datang</span>' : '') + '</li>'; }).join('') + '</ul>';
        }).join('') + '</section>';
    }).join('') + '</div><div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button></div>', true);
    $('#mclose').onclick = closeModal; $('#mx').onclick = closeModal;
    var md = $('#modal-root .modal'); if (md) md.scrollTop = 0; // fokus pada "Tutup" tidak menskrol kad ke bawah
  }
  function readB64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
  }
  PAGES.pembayaran = function () {
    call('sub.load').then(function (r) {
      if (!r.ok) return errorBox(r);
      var acts = function (p) {
        return [p.receiptNo ? { label: 'Cetak resit', run: function () { receipt(p); } } : null, p.receiptNo && !isPhone() ? { label: 'Muat turun PDF resit', run: function () { receipt(p, true); } } : null,
          p.status === 'AWAITING_PROOF' ? { label: 'Hantar bukti', run: function () { go('pakej'); } } : null,
          /^(AWAITING_PROOF|PENDING)$/.test(p.status) ? { label: 'Batalkan permohonan', risky: true, run: function () { payCancel(p, 'pembayaran'); } } : null];
      };
      var amt = function (p) { return rm(p.received === null ? p.amount : p.received); };
      content('<div class="section"><div class="toolbar"><h2 class="flex1">Status pembayaran</h2><button class="btn sm" data-go="pakej">Pakej Langganan</button></div>' +
        UI.table({ caption: 'Status pembayaran', empty: 'Belum ada permohonan.', rows: r.payments, label: function (p) { return p.packageName + ' ' + p.refCode; }, actions: acts, mob: function (p) { return { t: esc(p.packageName) + ' · ' + amt(p), s: [esc(p.refCode), p.note ? esc(p.note) : ''], b: UI.badge('pay', p.status) }; }, cols: [
          { label: 'Pakej', w: 24, html: function (p) { return UI.cell(esc(p.packageName) + (p.kindLabel ? ' · ' + esc(p.kindLabel) : ''), 'Dimohon <span class="nowrap">' + esc(fmtDate(mytDay(Date.parse(p.submittedAt)))) + '</span>', { }); } },
          { label: 'Amaun', w: 12, num: true, html: function (p) { return amt(p); } },
          { label: 'Kod rujukan', w: 14, prio: 2, html: function (p) { return p.refCode ? '<span class="nowrap">' + esc(p.refCode) + '</span>' : UI.clamp(p.ref); } },
          { label: 'Status', w: 20, html: function (p) { return UI.cell(UI.badge('pay', p.status), p.receiptNo ? 'Resit <span class="nowrap">' + esc(p.receiptNo) + '</span>' : ''); } },
          { label: 'Catatan', prio: 2, html: function (p) { return p.note ? UI.clamp(p.note) : '<span class="muted">—</span>'; } }] }) + contactHtml(r) + '</div>');
      bindGo();
    });
  };
  /** Resit satu halaman (A4), dijana daripada data pelayan. Tiada fail disimpan. */
  function receipt(p, pdf) {
    toast('Menyediakan resit…');
    call('pay.receipt', { paymentId: p.id }).then(function (r) {
      if (!r.ok) return toast(r.message || 'Resit tidak dapat dimuatkan.');
      var x = r.receipt, root = $('#print-root'), row = function (k, v) { return '<tr><th scope="row">' + k + '</th><td>' + esc(v) + '</td></tr>'; };
      if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
      root.innerHTML = '<div class="rb-doc rs-doc"><div class="rs-top"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="44" height="44"><div><h1 class="rs-h">RESIT PEMBAYARAN</h1><p class="rs-no">No. resit: ' + esc(x.no) + '</p></div></div>' +
        (x.voided ? '<p class="rs-void">BATAL</p>' : '') + '<table class="rs-t"><tbody>' + row('Tarikh resit', fmtDate(x.date)) + row('Diterima daripada', x.teacherName) + row('Pakej', x.packageName) + row('Tempoh langganan', fmtDate(x.start) + ' hingga ' + fmtDate(x.end)) +
        row('Jenis', x.kindLabel) + row('Tarikh bayaran', fmtDate(x.paymentDate)) + row('Kaedah', x.method) + (x.refCode ? row('Kod rujukan', x.refCode) : '') + '</tbody></table>' +
        '<p class="rs-amt"><span>Jumlah diterima</span><b>' + rm(x.amount) + '</b></p><p class="rs-iss">Dikeluarkan oleh: ' + esc(x.issuer) + '</p>' +
        '<div class="rb-foot"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="12" height="12"> Dijana melalui KARIS</div></div>';
      doPrint('rb', pdfName(['Resit', x.no]), pdf);
    });
  }

  // ------------------------------------------------------------ Guru: modul belum dibina (entitlement di pelayan)
  // C3 / PD-5C-3 (Iterasi 5C): skrin "akan datang" tiada data — status kunci daripada nav (dikira pelayan dalam session.load).
  // Semua tindakan berdata tetap disemak semakEntitlement di pelayan.
  PAGES.modul = function (m) {
    if (!m) return pageMissing();
    if (m.state === 'LOCKED') {
      content('<div class="section empty">' + icon('util-kunci') + '<h2>' + esc(m.label) + '</h2><p>' +
        esc(m.lockLabel && m.lockLabel !== 'Langganan' ? 'Fungsi ini memerlukan pakej ' + m.lockLabel + '.' : 'Fungsi ini memerlukan langganan aktif. Sila lihat Pakej Langganan.') + '</p>' +
        '<button class="btn primary" data-go="pakej">Lihat Pakej Langganan</button></div>');
    } else {
      content('<div class="section empty">' + icon(m.icon) + '<h2>' + esc(m.label) + '</h2><p><span class="badge pri">Akan datang</span></p><p class="muted">Modul ini akan dibina dalam iterasi akan datang.</p></div>');
    }
    $all('[data-go]').forEach(function (b) { b.onclick = function () { go(b.dataset.go); }; });
  };

  // ------------------------------------------------------------ Super Admin
  PAGES['sa-dashboard'] = function () {
    var render = function (d) {
      var bs = d.teachers.byStatus || {};
      content('<section class="hero"><h1>Dashboard Super Admin</h1><p>' + (CFG.ENV === 'DEV' ? 'Persekitaran DEV · data rekaan sahaja' : 'Persekitaran ' + esc(CFG.ENV)) + '</p></section>' +
        (d.bankChangedAt ? '<div class="alert err" id="sa-bank" role="alert"><b>Butiran bank ditukar pada ' + esc(fmtTs(d.bankChangedAt)) + '.</b> Jika bukan anda, tukar kata laluan dan semak arahan pembayaran dalam Tetapan Sistem dengan segera.</div>' : '') + '<div class="cards">' +
        '<div class="card"><h3>' + icon('sa-pengurusan-akaun-guru') + 'Guru</h3><p class="kpi">' + d.teachers.total + '</p><p class="small muted">Aktif ' + (bs.ACTIVE || 0) + ' · Menunggu ' + (bs.PENDING || 0) + ' · Nyahaktif ' + (bs.DEACTIVATED || 0) + ' · Digantung ' + (bs.SUSPENDED || 0) + '</p></div>' +
        '<div class="card"><h3>' + icon('sa-pengesahan-pembayaran') + 'Pembayaran menunggu</h3><p class="kpi">' + d.pendingPayments + '</p><div><button class="btn sm" data-go="sa-pembayaran">Semak</button></div></div>' +
        '<div class="card"><h3>' + icon('sa-pengurusan-langganan') + 'Langganan aktif</h3><p class="kpi">' + d.activeSubs + '</p><p class="small muted">' + d.expiringSoon + ' tamat dalam 30 hari</p></div>' +
        '<div class="card"><h3>' + icon('util-kunci') + 'Akaun dikunci sekarang</h3><p class="kpi">' + d.lockedNow + '</p><p class="small muted">5 cubaan gagal → 15 minit</p></div>' +
        '</div><div class="section"><h2>Status sistem</h2><p class="small">Baris CORE: TEACHER ' + d.coreRows.TEACHER + ', PAYMENT ' + d.coreRows.PAYMENT + ', SUBSCRIPTION ' + d.coreRows.SUBSCRIPTION + '.<br>' + esc(d.capacityNote) + '</p></div>' +
        '<div class="section"><h2>Ralat pelayan (7 hari terakhir)</h2><div id="sa-err">' + UI.skeleton(2) + '</div></div>');
      saErrors();
      $all('[data-go]').forEach(function (b) { b.onclick = function () { go(b.dataset.go); }; });
    };
    if (S.dash) { var d = S.dash; S.dash = null; return render(d); }
    call('admin.dashboard').then(function (r) { if (!r.ok) return errorBox(r); render(r); });
  };

  /** Rekod ralat pelayan (tanpa data guru): dimuatkan berasingan supaya Dashboard tidak menunggu. */
  function saErrors() {
    call('admin.errors').then(function (r) {
      var box = $('#sa-err'); if (!box) return;
      if (!r.ok) { box.innerHTML = '<p class="small muted">' + esc(r.message || 'Rekod ralat tidak dapat dimuatkan.') + '</p>'; return; }
      box.innerHTML = '<p class="small muted">' + r.total + ' ralat direkod. Rekod disimpan ' + r.keepDays + ' hari dan tidak mengandungi data guru.</p>' +
        UI.table({ caption: 'Ralat pelayan mengikut tindakan', empty: 'Tiada ralat dalam 7 hari terakhir.', rows: r.rows,
          mob: function (x) { return { t: '<code class="code">' + esc(x.action) + '</code>', s: [esc(fmtTs(x.last)), esc(x.type)], b: '<span class="badge warn">' + x.count + '</span>' }; }, cols: [
          { label: 'Tindakan', w: 30, html: function (x) { return '<code class="code">' + esc(x.action) + '</code>'; } },
          { label: 'Bilangan', w: 12, num: true, html: function (x) { return x.count; } },
          { label: 'Terakhir', w: 22, html: function (x) { return esc(fmtTs(x.last)); } },
          { label: 'Jenis ralat terakhir', prio: 2, html: function (x) { return esc(x.type); } },
          { label: 'Lokasi kod', prio: 3, html: function (x) { return esc(x.where || '—'); } }] });
    });
  }

  var saTeacherState = { q: '', page: 1 };
  PAGES['sa-guru'] = function () {
    call('admin.teachers', saTeacherState).then(function (r) {
      if (!r.ok) return errorBox(r);
      var pages = Math.max(1, Math.ceil(r.total / r.pageSize));
      var setStatus = function (t, to) {
        var off = to !== 'ACTIVE';
        saConfirm(off ? { title: 'Nyahaktifkan akaun?', body: 'Nyahaktifkan akaun ' + t.fullName + ' (' + t.username + ')? Semua sesi aktif akan ditamatkan serta-merta dan guru tidak boleh log masuk sehingga akaun diaktifkan semula.', ok: 'Ya, nyahaktifkan' }
          : { title: 'Aktifkan akaun?', body: 'Aktifkan semula akaun ' + t.fullName + ' (' + t.username + ')? Guru boleh log masuk semula serta-merta.', ok: 'Ya, aktifkan', danger: false }, function () {
          return call('admin.setStatus', { teacherId: t.id, status: to }, { write: true }).then(function (res) {
            if (res.ok) { toast('Status dikemas kini.'); go('sa-guru'); } return res;
          });
        });
      };
      /** P1 (tambahan pemilik): telefon guru hilang → tamatkan sesi sahaja; akaun kekal aktif. */
      var endSess = function (t) {
        saConfirm({ title: 'Tamatkan semua sesi?', body: 'Tamatkan semua sesi ' + t.fullName + ' (' + t.username + ') pada semua peranti, termasuk peranti yang kekal log masuk? Akaun kekal aktif dan guru boleh log masuk semula dengan kata laluan yang sama.', ok: 'Ya, tamatkan' }, function () {
          return call('admin.endSessions', { teacherId: t.id }, { write: true }).then(function (res) { if (res.ok) toast(res.count ? res.count + ' sesi ' + t.fullName + ' telah ditamatkan.' : 'Tiada sesi aktif bagi ' + t.fullName + '.'); return res; });
        });
      };
      var resetPw = function (t) {
        saConfirm({ title: 'Tetapkan semula kata laluan?', body: 'Tetapkan semula kata laluan ' + t.fullName + ' (' + t.username + ')? Kata laluan semasa tidak lagi sah, semua sesi guru ditamatkan serta-merta, dan kata laluan sementara dipaparkan sekali sahaja.', ok: 'Ya, tetapkan semula' }, function () {
          return call('admin.resetPassword', { teacherId: t.id }, { write: true }).then(function (res) {
            if (!res.ok) return res;
            if (!res.tempPassword) { toast('Kata laluan telah ditukar tetapi tidak dapat dipaparkan kerana talian terganggu. Tetapkan semula sekali lagi.'); return res; }
            openModal('<h2>Kata laluan sementara</h2><p>Berikan kata laluan ini kepada guru melalui saluran selamat. Ia dipaparkan <b>sekali sahaja</b> dan wajib ditukar semasa log masuk seterusnya.</p>' +
              '<p class="tmppw" id="tmppw">' + esc(res.tempPassword) + '</p>' +
              '<div class="modal-actions"><button class="btn primary" id="mclose">Tutup</button></div>');
            $('#mclose').onclick = closeModal;
            return res;
          });
        });
      };
      /** 9C, 4(c): borang nama baharu, kemudian Ya/Batal yang menamakan guru. */
      var setName = function (t) {
        openModal('<h2>Tukar nama pengguna</h2><form id="unf" novalidate autocomplete="off"><div class="form-alert hidden" role="alert"></div><p><b>' + esc(t.fullName) + '</b> (' + esc(t.username) + ')</p>' +
          field({ name: 'username', label: 'Nama pengguna baharu', autocomplete: 'off', extra: ' autocapitalize="none" spellcheck="false"' }) +
          '<div class="modal-actions"><button type="button" class="btn" id="unno">Batal</button><button type="submit" class="btn primary">Teruskan</button></div></form>');
        $('#unno').onclick = closeModal;
        onSubmit($('#unf'), function (d, form) {
          var n = d.username.trim().toLowerCase();
          var ue = unameErr(n); if (ue) return showErrors(form, { errors: { username: ue } });
          return UI.confirm({ title: 'Tukar nama pengguna?', body: 'Tukar nama pengguna ' + t.fullName + ' daripada ' + t.username + ' kepada ' + n + '? Nama lama tidak boleh digunakan lagi untuk log masuk. Guru dimaklumkan melalui loceng dan e-mel.', ok: 'Ya, tukar', danger: false }).then(function (ya) {
            if (!ya) return;
            return call('admin.usernameSet', { teacherId: t.id, username: n, from: t.username }, { write: true }).then(function (r) {
              if (!r.ok) return showErrors(form, r);
              closeModal(); toast('Nama pengguna ' + t.fullName + ' kini ' + r.username + '.' + (r.mailed ? '' : ' E-mel makluman TIDAK dapat dihantar; maklumkan guru ini sendiri.')); go('sa-guru');
            });
          });
        });
      };
      /** 8B (D6): padam akaun secara kekal. Butang aktif hanya apabila nama pengguna sepadan; pelayan menyemaknya sekali lagi. */
      var delAcc = function (t) {
        toast('Memuatkan maklumat akaun…');
        call('admin.accountDeletePreview', { teacherId: t.id }).then(function (r) {
          if (!r.ok) return toast(r.message || 'Maklumat akaun tidak dapat dimuatkan.');
          openModal('<h2>Padam akaun secara kekal?</h2><form id="delf" novalidate autocomplete="off"><div class="form-alert hidden" role="alert"></div>' +
            '<p><b>' + esc(r.fullName) + '</b> (' + esc(r.username) + ')</p><ul>' + r.counts.map(function (c) { return '<li>' + esc(tcase1(c.label)) + ': ' + c.n + '</li>'; }).join('') + '</ul>' +
            (r.activeSub ? '<div class="alert warn">Langganan ' + esc(r.activeSub.packageName) + ' masih aktif hingga ' + esc(fmtDate(r.activeSub.endDate)) + '. Langganan ini turut dipadam.</div>' : '') +
            '<div class="alert err">Tindakan ini tidak boleh dibatalkan. Semua data guru ini akan dipadam secara kekal. Guru perlu mendaftar semula untuk menggunakan KARIS. Rekod bayaran minimum disimpan mengikut keperluan cukai.</div>' +
            field({ name: 'username', label: 'Taip nama pengguna guru ini untuk mengesahkan', extra: ' autocapitalize="none" spellcheck="false"', autocomplete: 'off' }) +
            '<div class="modal-actions"><button type="button" class="btn" id="delno">Batal</button><button type="submit" class="btn danger" id="delgo" disabled>Padam kekal</button></div></form>');
          $('#delno').onclick = closeModal;
          $('#f-username').oninput = function () { $('#delgo').disabled = this.value.trim().toLowerCase() !== r.username.toLowerCase(); };
          onSubmit($('#delf'), function (d, form) {
            return call('admin.accountDelete', { teacherId: t.id, username: d.username }, { write: true }).then(function (res) {
              if (!res.ok) return showErrors(form, res);
              closeModal(); toast(res.status === 'DONE' ? 'Akaun telah dipadam secara kekal.' : 'Pemadaman bermula dan akan diselesaikan secara automatik.'); go('sa-guru');
            });
          });
        });
      };
      var tcase1 = function (s) { return s.charAt(0).toUpperCase() + s.slice(1); };
      content('<div class="section">' + UI.filterBar('<form class="fbar-main" id="tq" role="search"><input type="search" name="q" aria-label="Cari guru" placeholder="Cari nama, nama pengguna, e-mel atau sekolah" value="' + esc(saTeacherState.q) + '"><button class="btn" type="submit">Cari</button></form>') +
        UI.table({
          caption: 'Senarai akaun guru', empty: 'Tiada guru dijumpai.', rows: r.rows, label: function (t) { return t.fullName; },
          mob: function (t) { return { t: esc(t.fullName), s: [esc(t.username), t.packageName ? esc(t.packageName) + (t.endDate ? ' hingga ' + esc(fmtDate(t.endDate)) : '') : 'Tiada langganan'], b: (t.status !== 'ACTIVE' ? UI.badge('account', t.status) : '') + (t.locked ? UI.badge('account', 'LOCKED') : '') }; },
          cols: [
            { label: 'Guru', w: 30, html: function (t) { return UI.cell(esc(t.fullName), esc(t.username) + ' · <span title="' + esc(t.email) + '">' + esc(t.email) + '</span>', { clamp: true, title: t.fullName }); } },
            { label: 'Sekolah', w: 25, prio: 2, html: function (t) { return UI.cell(UI.school(t.school), esc(t.level)); } },
            { label: 'Status', w: 15, html: function (t) { return UI.badge('account', t.status) + (t.locked ? ' ' + UI.badge('account', 'LOCKED') : ''); } },
            { label: 'Langganan', w: 20, html: function (t) { var b = UI.badge('sub', t.sub); return UI.cell(b + (t.packageName ? ' ' + esc(t.packageName) + (t.trial ? ' (percubaan)' : '') : ''), t.endDate ? 'hingga <span class="nowrap">' + esc(fmtDate(t.endDate)) + '</span>' : ''); } },
            { label: 'Log masuk terakhir', w: 15, prio: 3, html: function (t) { return '<span class="small nowrap">' + esc(t.lastLogin ? fmtDate(t.lastLogin) : 'Belum pernah') + '</span>'; } }
          ],
          actions: function (t) {
            if (t.status === 'DELETING') return [];
            return [
              { label: 'Urus langganan', run: function () { saSubsFor = t.id; go('sa-langganan'); } },
              t.status === 'ACTIVE' ? { label: 'Hantar mesej', run: function () { MSG.to = { id: t.id, name: t.fullName }; go('sa-mesej'); } } : null,
              { label: 'Tukar nama pengguna', run: function () { setName(t); } },
              { label: 'Tetap semula kata laluan', run: function () { resetPw(t); } },
              t.status === 'ACTIVE' ? { label: 'Tamatkan semua sesi', risky: true, run: function () { endSess(t); } } : null,
              t.status === 'ACTIVE' ? { label: 'Nyahaktif akaun', risky: true, run: function () { setStatus(t, 'DEACTIVATED'); } }
                : { label: 'Aktifkan akaun', run: function () { setStatus(t, 'ACTIVE'); } }
            ].filter(Boolean).concat(t.status === 'DEACTIVATED' ? [{ label: 'Padam kekal', risky: true, run: function () { delAcc(t); } }] : []);
          }
        }) + UI.pager({ page: r.page, pages: pages, total: r.total, unit: 'guru', prev: 'pprev', next: 'pnext' }) + '</div>');
      $('#tq').onsubmit = function (e) { e.preventDefault(); saTeacherState = { q: e.target.q.value, page: 1 }; go('sa-guru'); };
      $('#pprev').onclick = function () { saTeacherState.page--; goAtas('sa-guru'); };
      $('#pnext').onclick = function () { saTeacherState.page++; goAtas('sa-guru'); };
    });
  };

  var saSubsFor = '';
  PAGES['sa-langganan'] = function () {
    if (!saSubsFor) {
      return call('admin.teachers', { q: '', page: 1 }).then(function (r) {
        if (!r.ok) return errorBox(r);
        var pick = function (t) { saSubsFor = t.id; goAtas('sa-langganan'); };
        content('<div class="section"><h2>Pilih guru</h2><p class="muted small">Pilih baris guru, atau gunakan menu tindakan dalam Pengurusan Akaun Guru.</p>' +
          UI.table({ caption: 'Pilih guru', empty: 'Tiada guru.', rows: r.rows, label: function (t) { return t.fullName; }, primary: pick,
            mob: function (t) { return { t: esc(t.fullName), s: [esc(t.packageName || t.email)], b: UI.badge('sub', t.sub) }; }, cols: [
            { label: 'Guru', w: 40, html: function (t) { return UI.cell(esc(t.fullName), esc(t.email), { clamp: true, title: t.fullName }); } },
            { label: 'Sekolah', prio: 2, html: function (t) { return UI.school(t.school); } },
            { label: 'Langganan', w: 25, html: function (t) { return UI.cell(UI.badge('sub', t.sub) + ' ' + esc(t.packageName || ''), t.endDate ? 'hingga <span class="nowrap">' + esc(fmtDate(t.endDate)) + '</span>' : ''); } }],
            actions: function (t) { return [{ label: 'Urus langganan', run: function () { pick(t); } }]; } }) + '</div>');
      });
    }
    call('admin.teacherSubs', { teacherId: saSubsFor }).then(function (r) {
      if (!r.ok) { saSubsFor = ''; return errorBox(r); }
      var c = r.current, sl = SUB_LABEL[c.status] || [c.status, ''];
      var pkOpts = r.packages.filter(function (p) { return p.grantable !== false; }).map(function (p) { return { value: p.id, label: p.name + ' (' + rm(p.price) + ')' }; });
      var pkName = function (id) { var x = r.packages.filter(function (p) { return p.id === id; })[0]; return x ? x.name : id; };
      var editSub = function (x) {
        if (/^(REPLACED|PENDING)$/.test(x.adminStatus)) return toast(x.adminStatus === 'REPLACED' ? 'Langganan ini telah diganti dan tidak boleh diubah.' : 'Percubaan ini bermula apabila akaun diluluskan.');
        $('#subformtitle').textContent = 'Ubah langganan';
        $('#f-packageId').value = x.packageId; $('#f-adminStatus').value = x.adminStatus; $('#f-startDate').value = x.start; $('#f-endDate').value = x.end;
        $('#f-subscriptionId').value = x.id; $('#f-version').value = x.version; $('#subformtitle').scrollIntoView({ block: 'start' }); $('#f-packageId').focus();
      };
      content('<div class="section"><div class="toolbar"><h2 class="flex1">' + esc(r.teacher.fullName) + '</h2><button class="btn sm" id="other">Guru lain</button></div>' +
        '<p>' + UI.badge('sub', c.status) + ' ' + esc(c.packageName) + (c.endDate ? ' <span class="nowrap">hingga ' + esc(fmtDate(c.endDate)) + '</span>' : '') + '</p>' +
        UI.table({ caption: 'Sejarah langganan guru', empty: 'Tiada langganan.', rows: r.subscriptions, label: function (x) { return pkName(x.packageId); }, primary: function (x) { editSub(x); },
          mob: function (x) { return { t: esc(pkName(x.packageId)) + (x.trial ? ' (percubaan)' : ''), s: [x.start ? esc(fmtDate(x.start)) + ' – ' + esc(fmtDate(x.end)) : ''], b: UI.badge('sub', x.adminStatus) }; }, cols: [
          { label: 'Pakej', w: 20, html: function (x) { return esc(pkName(x.packageId)) + (x.trial ? ' <span class="small muted">(percubaan)</span>' : ''); } },
          { label: 'Tempoh', w: 30, html: function (x) { return !x.start ? '<span class="muted">—</span>' : '<span class="nowrap">' + esc(fmtDate(x.start)) + '</span> – <span class="nowrap">' + esc(fmtDate(x.end)) + '</span>'; } },
          { label: 'Status', w: 15, html: function (x) { return UI.badge('sub', x.adminStatus); } }],
          actions: function (x) { return /^(REPLACED|PENDING)$/.test(x.adminStatus) ? [] : [{ label: 'Ubah langganan', run: function () { editSub(x); } }]; } }) + '</div>' +
        '<div class="section"><h2 id="subformtitle">Tetapkan langganan baharu</h2><form id="subf" novalidate><div class="form-alert hidden" role="alert"></div><div class="grid2">' +
        field({ name: 'packageId', label: 'Pakej', type: 'select', placeholder: 'Pilih pakej', options: pkOpts }) +
        field({ name: 'adminStatus', label: 'Status', type: 'select', value: 'ACTIVE', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'SUSPENDED', label: 'Digantung' }, { value: 'CANCELLED', label: 'Dibatalkan' }] }) +
        field({ name: 'startDate', label: 'Tarikh mula', type: 'date', value: r.today }) +
        field({ name: 'endDate', label: 'Tarikh tamat', type: 'date' }) +
        '</div>' +
        '<input type="hidden" name="subscriptionId" id="f-subscriptionId"><input type="hidden" name="version" id="f-version">' +
        '<button class="btn primary" type="submit">Simpan</button></form></div>');
      $('#other').onclick = function () { saSubsFor = ''; goAtas('sa-langganan'); };
      onSubmit($('#subf'), function (d, form) {
        d.teacherId = saSubsFor;
        if (!d.subscriptionId) delete d.subscriptionId;
        var send = function () {
          return call('admin.subSet', d, { write: true }).then(function (res) {
            if (!res.ok) return showErrors(form, res);
            toast(res.extended ? 'Langganan sedia ada guru ini dikemas kini (tiada rekod kedua dicipta).' : 'Langganan disimpan.'); go('sa-langganan');
          });
        };
        if (!d.packageId || !d.startDate || !d.endDate) return send(); // pelayan memulangkan ralat medan
        return UI.confirm({ title: 'Simpan langganan?', ok: 'Ya, simpan', danger: d.adminStatus !== 'ACTIVE',
          body: (d.subscriptionId ? 'Ubah langganan ' : 'Tetapkan langganan ') + pkName(d.packageId) + ' (' + UI.label('sub', d.adminStatus) + ') untuk ' + r.teacher.fullName + ', ' + fmtDate(d.startDate) + ' hingga ' + fmtDate(d.endDate) + '? Akses guru kepada fungsi pakej berubah serta-merta.' + (d.packageId === 'BASIC' ? '' : ' Pakej ini membolehkan guru merekod nama murid. Pastikan guru telah membaca Notis Privasi KARIS.') })
          .then(function (ok) { return ok ? send() : undefined; });
      });
    });
  };

  var saPayStatus = 'PENDING', saPayPage = 1;
  PAGES['sa-pembayaran'] = function () {
    call('admin.payments', { status: saPayStatus, page: saPayPage }).then(function (r) {
      if (!r.ok) return errorBox(r);
      saPayPage = r.page;
      var beza = function (p) { return p.received !== null && p.received !== p.amount; }, flags = function (p) {
        return (p.plan && p.plan.double ? '<span class="badge err">Kemungkinan bayaran berganda</span>' : '') + (p.dupRef ? '<span class="badge err">Rujukan berulang</span>' : '') + (p.plan && p.plan.block ? '<span class="badge err">Tidak boleh diluluskan</span>' : '') + (beza(p) ? '<span class="badge warn">Amaun berbeza</span>' : '');
      };
      content('<div class="section"><div class="toolbar"><h2 class="flex1">Pengesahan pembayaran</h2><select id="pst" aria-label="Tapis status">' +
        ['PENDING', 'AWAITING_PROOF', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'VOID', 'ALL'].map(function (s) { return '<option value="' + s + '"' + (s === saPayStatus ? ' selected' : '') + '>' + (s === 'ALL' ? 'Semua' : (PAY_LABEL[s] || [s])[0]) + '</option>'; }).join('') + '</select></div>' +
        UI.table({ caption: 'Bukti pembayaran', empty: 'Tiada rekod.', rows: r.rows, label: function (p) { return p.teacherName; }, primary: function (p) { reviewPayment(p); },
          mob: function (p) { return { t: esc(p.teacherName), s: [rm(p.amount), esc(p.refCode), esc(p.packageName)], b: flags(p) + UI.badge('pay', p.status), w: !!flags(p) }; }, cols: [
          { label: 'Guru', w: 26, html: function (p) { return UI.cell(esc(p.teacherName), 'Dimohon <span class="nowrap">' + esc(fmtTs(p.submittedAt)) + '</span>', { clamp: true, title: p.teacherName }); } },
          { label: 'Pakej', w: 16, prio: 2, html: function (p) { return UI.cell(esc(p.packageName), esc(p.kindLabel)); } },
          { label: 'Amaun', w: 12, num: true, html: function (p) { return rm(p.amount) + (beza(p) ? '<span class="c-sub">Diterima ' + rm(p.received) + '</span>' : ''); } },
          { label: 'Kod rujukan', w: 14, prio: 2, html: function (p) { return p.refCode ? '<span class="nowrap">' + esc(p.refCode) + '</span>' : '<span class="muted">—</span>'; } },
          { label: 'Tarikh bayar', w: 12, prio: 3, html: function (p) { return p.paymentDate ? '<span class="nowrap">' + esc(fmtDate(p.paymentDate)) + '</span>' : '<span class="muted">—</span>'; } },
          { label: 'Status', html: function (p) { return UI.badge('pay', p.status) + ' ' + flags(p) + (p.note ? '<span class="c-sub clamp2" title="' + esc(p.note) + '">' + esc(p.note) + '</span>' : ''); } }],
          actions: function (p) { return [{ label: p.status === 'PENDING' ? 'Semak bukti' : 'Lihat butiran', run: function () { reviewPayment(p); } }]; } }) +
        UI.pager({ page: r.page, pages: Math.max(1, Math.ceil(r.total / r.pageSize)), total: r.total, unit: 'rekod', prev: 'yprev', next: 'ynext' }) + '</div>');
      $('#pst').onchange = function (e) { saPayStatus = e.target.value; saPayPage = 1; go('sa-pembayaran'); };
      if ($('#yprev')) $('#yprev').onclick = function () { saPayPage--; goAtas('sa-pembayaran'); };
      if ($('#ynext')) $('#ynext').onclick = function () { saPayPage++; goAtas('sa-pembayaran'); };
    });
  };
  // PD-10-25: teks bantuan di bawah medan sebab; kod rujukan permohonan dipaparkan di sebelahnya supaya mudah disalin.
  function refHelp(p) {
    return '<p class="small muted ref-help">Rujuk kod rujukan KARIS, contohnya KRS-7F3K2. Jangan tulis nombor transaksi bank. Nombor yang panjang memerlukan kata laluan dan kod e-mel.' +
      (p.refCode ? ' <span class="nowrap">Kod permohonan ini: <b class="refcode">' + esc(p.refCode) + '</b> <button type="button" class="btn sm" id="rv-copy">Salin</button></span>' : '') + '</p>';
  }
  function reviewPayment(p) {
    var pend = p.status === 'PENDING', dbl = !!(pend && p.plan && p.plan.double), row = function (k, v) { return '<dt>' + k + '</dt><dd>' + v + '</dd>'; };
    openModal('<h2>' + (pend ? 'Semak bukti' : 'Butiran pembayaran') + ' — ' + esc(p.teacherName) + '</h2><p>' + UI.badge('pay', p.status) + '</p><dl class="kv">' + row('E-mel', esc(p.email)) + row('Pakej', esc(p.packageName) + (p.kindLabel ? ' · ' + esc(p.kindLabel) : '')) +
      row('Amaun sepatutnya', '<b>' + rm(p.amount) + '</b>') + (p.received !== null ? row('Amaun diterima', rm(p.received)) : '') + row('Kod rujukan', esc(p.refCode || '—')) +
      (p.ref ? row('Rujukan transaksi', esc(p.ref) + (p.dupRef ? ' <span class="badge err">Pernah digunakan</span>' : '')) : '') + (p.paymentDate ? row('Tarikh bayaran', esc(fmtDate(p.paymentDate))) : '') +
      (p.plan && !p.plan.block ? row(dbl ? 'Tempoh jika dijadikan pembaharuan' : 'Langganan jika diluluskan', esc(fmtDate(p.plan.start)) + ' hingga ' + esc(fmtDate(p.plan.end))) : p.receiptNo ? row('Langganan', esc(fmtDate(p.start)) + ' hingga ' + esc(fmtDate(p.end))) + row('No. resit', esc(p.receiptNo)) : '') +
      (p.note ? row('Catatan', esc(p.note)) : '') + '</dl>' +
      (dbl ? '<div class="alert err" id="rv-dbl" role="alert"><b>Kemungkinan bayaran berganda.</b> Guru sudah membayar bagi tempoh ini. ' + (p.plan.block ? esc(p.plan.block) : 'Semak penyata bank, kemudian pilih "Jadikan pembaharuan" atau "Tolak dengan sebab".') + '</div>' : p.plan && p.plan.block ? '<div class="alert err">' + esc(p.plan.block) + '</div>' : '') +
      (p.dupRef ? '<div class="alert warn">Rujukan transaksi ini juga digunakan dalam permohonan lain. Semak penyata bank sebelum meluluskan.</div>' : '') +
      (pend && !p.accountActive ? '<div class="alert warn">Akaun guru ini tidak aktif. Aktifkan akaun sebelum meluluskan.</div>' : '') + 
      '<div class="proof" id="proof">' + (p.hasProof ? '<div class="spinner"></div>' : '<p class="muted">' + (p.proofDeletedAt ? 'Bukti telah dipadam 90 hari selepas keputusan (' + esc(fmtTs(p.proofDeletedAt)) + ').' : 'Bukti belum dihantar.') + '</p>') + '</div>' +
      (pend ? '<form id="dec" novalidate><div class="form-alert hidden" role="alert"></div>' + field({ name: 'amount', label: 'Amaun yang benar-benar diterima (RM)', hint: 'Semak penyata bank. Amaun sepatutnya ' + rm(p.amount) + '. Jika berbeza, isi sebab di bawah.', extra: ' inputmode="decimal" maxlength="9" autocomplete="off"' }) +
        field({ name: 'note', label: 'Sebab (wajib jika ditolak atau amaun berbeza)', extra: ' maxlength="300" autocomplete="off"' }) + refHelp(p) +
        '<div class="modal-actions' + (dbl ? ' tindan' : '') + '"><button type="button" class="btn" id="mclose">Tutup</button><button type="button" class="btn danger" id="rej">' + (dbl ? 'Tolak dengan sebab' : 'Tolak') + '</button><button type="button" class="btn primary" id="appr"' + (p.plan && p.plan.block ? ' disabled' : '') + '>' + (dbl ? 'Jadikan pembaharuan' : 'Luluskan') + '</button></div></form>'
        : p.status === 'APPROVED' ? '<form id="dec" novalidate><div class="form-alert hidden" role="alert"></div><details class="mt12" id="vd"><summary>Batalkan kelulusan</summary><p class="small">Gunakan jika bukti palsu atau tersalah guru. Langganan dihentikan serta-merta dan resit ditanda BATAL. Rekod asal kekal.</p>' +
          field({ name: 'reason', label: 'Sebab pembatalan (dipaparkan kepada guru)', extra: ' maxlength="300" autocomplete="off"' }) + refHelp(p) + '<button type="button" class="btn danger" id="void">Batalkan kelulusan</button></details><div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button></div></form>'
        : '<div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button></div>'), true);
    $('#mclose').onclick = closeModal;
    if ($('#rv-copy')) $('#rv-copy').onclick = function () { copyText(p.refCode); };
    if (p.hasProof) call('admin.paymentProof', { paymentId: p.id }).then(function (r) {
      var box = $('#proof'); if (!box) return;
      if (!r.ok) { box.innerHTML = '<div class="alert err">' + esc(r.message) + '</div>'; return; }
      var bin = atob(r.b64), arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      var url = URL.createObjectURL(new Blob([arr], { type: r.mime }));
      box.innerHTML = r.mime === 'application/pdf'
        ? '<p><a href="' + url + '" target="_blank" rel="noopener" download="bukti.pdf">Buka/muat turun PDF bukti</a></p>'
        : '<img alt="Bukti pembayaran" src="' + url + '">';
    });
    var send = function (btn, action, payload, done) {
      busy(btn, true);
      return sensCall(action, payload).then(function (res) {
        busy(btn, false);
        if (res.cancelled) return;
        if (res.code === 'DOUBLE_PAID') { p.plan = res.plan; toast('Langganan guru telah berubah. Semak amaran sebelum memutuskan.'); return reviewPayment(p); }
        if (!res.ok) return showErrors($('#dec'), res);
        closeModal(); done(res); go('sa-pembayaran');
      }, function () { busy(btn, false); });
    };
    if (pend) {
      var body = function (d) { return { paymentId: p.id, decision: d, amount: $('#f-amount').value.trim().replace(/^RM\s*/i, ''), note: $('#f-note').value.trim(), version: p.version }; };
      $('#appr').onclick = function () { // 6B-b: pop-up pengesahan
        var b = this, d = body('APPROVED'); if (dbl) d.asRenewal = true; var err = {}, ok = /^\d{1,5}(\.\d{1,2})?$/.test(d.amount) && Number(d.amount) > 0, beza = ok && Math.round(d.amount * 100) !== Math.round(p.amount * 100);
        if (!ok) err.amount = 'Masukkan amaun yang benar-benar diterima (RM, maksimum dua tempat perpuluhan).'; else if (beza && !d.note) err.note = 'Amaun diterima berbeza daripada amaun permohonan. Nyatakan sebabnya.';
        showErrors($('#dec'), { ok: false, errors: err, message: '' }); if (Object.keys(err).length) return; showErrors($('#dec'), null);
        UI.confirm({ title: dbl ? 'Jadikan pembaharuan?' : 'Luluskan pembayaran?', ok: dbl ? 'Ya, jadikan' : 'Ya, luluskan', danger: false, body: 'Luluskan bayaran ' + rm(d.amount) + ' oleh ' + p.teacherName + ' untuk pakej ' + p.packageName + '? ' + (p.plan && (dbl || p.plan.start > mytDay()) ? 'Tempoh pembaharuan: ' + fmtDate(p.plan.start) + ' hingga ' + fmtDate(p.plan.end) + '. Resit dikeluarkan.' : 'Langganan guru diaktifkan serta-merta dan resit dikeluarkan.') +
          (beza ? ' Amaran: amaun diterima (' + rm(d.amount) + ') berbeza daripada amaun sepatutnya (' + rm(p.amount) + ').' : '') })
          .then(function (y) { if (y) send(b, 'admin.paymentDecide', d, function (res) { var l = res.subscription; toast('Diluluskan. Resit ' + res.receiptNo + '.' + (l ? ' Langganan ' + fmtDate(l.start) + ' – ' + fmtDate(l.end) + '.' : '')); }); });
      };
      $('#rej').onclick = function () {
        var b = this, d = body('REJECTED');
        if (!d.note) return showErrors($('#dec'), { ok: false, errors: { note: 'Sebab penolakan wajib.' } });
        showErrors($('#dec'), null);
        UI.confirm({ title: 'Tolak pembayaran?', ok: 'Ya, tolak', body: 'Tolak bukti ' + p.teacherName + ' (' + p.refCode + ')? Guru akan melihat sebab ini: "' + d.note + '"' }).then(function (y) { if (y) send(b, 'admin.paymentDecide', d, function () { toast('Ditolak. Guru dimaklumkan dalam loceng.'); }); });
      };
    } else if ($('#void')) $('#void').onclick = function () {
      var b = this, why = $('#f-reason').value.trim();
      if (!why) return showErrors($('#dec'), { ok: false, errors: { reason: 'Sebab pembatalan wajib.' } });
      showErrors($('#dec'), null);
      UI.confirm({ title: 'Batalkan kelulusan?', ok: 'Ya, batalkan kelulusan', cancel: 'Tidak', body: 'Batalkan kelulusan ' + p.receiptNo + ' bagi ' + p.teacherName + '? Langganan daripada bayaran ini dihentikan serta-merta dan resit ditanda BATAL.' })
        .then(function (y) { if (y) send(b, 'admin.paymentVoid', { paymentId: p.id, version: p.version, reason: why }, function (res) { toast('Kelulusan dibatalkan.' + (res.restored ? ' Langganan terdahulu dipulihkan.' : '')); }); });
    };
  }

  // ------------------------------------------------------------ Super Admin: Mesej kepada Guru (10B; Pelan 6.4)
  var MSG = { to: null };
  PAGES['sa-mesej'] = function () {
    call('admin.messages').then(function (r) {
      if (!r.ok) return errorBox(r);
      var one = MSG.to, max = r.active >= r.max;
      content('<div class="section"><h2>Hantar mesej</h2><div class="alert warn">Jangan masukkan nama atau maklumat murid.</div><form id="msgf" novalidate><div class="form-alert hidden" role="alert"></div>' +
        '<fieldset class="msg-to"><legend>Penerima</legend><label class="chk"><input type="radio" name="who" value="ALL"' + (one ? '' : ' checked') + (max ? ' disabled' : '') + '> <span>Semua guru (' + r.teachers + ' akaun aktif)</span></label><label class="chk"><input type="radio" name="who" value="ONE"' + (one || max ? ' checked' : '') + '> <span>Seorang guru</span></label>' +
        '<div id="msg-one"' + (one || max ? '' : ' class="hidden"') + '><p id="msg-pick"></p><div class="toolbar"><input type="search" id="msg-q" aria-label="Cari guru" placeholder="Cari nama, nama pengguna atau e-mel" autocomplete="off"><button type="button" class="btn sm" id="msg-find">Cari</button></div><div id="msg-res" class="sp-res"></div></div><div class="error" id="f-to-err"></div></fieldset>' +
        field({ name: 'title', label: 'Tajuk (maksimum 80 aksara)', extra: ' maxlength="80" autocomplete="off"' }) +
        '<div class="field"><label for="f-text">Mesej (maksimum 300 aksara)</label><textarea id="f-text" name="text" rows="4" maxlength="300"></textarea><div class="hint" id="msg-n">0/300 · Pautan dipaparkan sebagai teks biasa.</div><div class="error" id="f-text-err"></div></div>' +
        field({ name: 'route', label: 'Skrin yang dibuka apabila diklik', type: 'select', options: r.routes.map(function (x) { return { value: x.route, label: x.label }; }) }) +
        '<p class="small muted">Mesej kepada semua guru, dan mana-mana mesej yang mengandungi nombor panjang, memerlukan kata laluan dan kod e-mel.' + (max ? ' Sudah ada ' + r.max + ' mesej aktif kepada semua guru; tarik balik satu mesej dahulu.' : '') + '</p><button class="btn primary" type="submit">Hantar</button></form></div>' +
        '<div class="section"><h2>Mesej aktif</h2><p class="small muted">Mesej luput selepas 30 hari.</p>' + UI.table({ caption: 'Mesej aktif', empty: 'Tiada mesej aktif.', rows: r.rows, label: function (m) { return m.title; }, mob: function (m) { return { t: esc(m.title), s: [esc(m.name), esc(fmtTs(m.at)), 'Dibaca ' + m.read + '/' + m.total] }; }, cols: [
          { label: 'Mesej', w: 45, html: function (m) { return UI.cell(esc(m.title), esc(m.text), { clamp: true, title: m.title }); } },
          { label: 'Penerima', w: 20, html: function (m) { return UI.cell(esc(m.name), esc(fmtTs(m.at))); } },
          { label: 'Skrin', w: 15, prio: 2, html: function (m) { return esc(m.routeLabel); } },
          { label: 'Dibaca', w: 10, num: true, html: function (m) { return m.read + '/' + m.total; } }],
          actions: function (m) { return [{ label: 'Tarik balik', risky: true, confirm: { title: 'Tarik balik mesej?', body: 'Tarik balik "' + m.title + '" daripada ' + m.name + '? Mesej hilang daripada loceng penerima.', ok: 'Ya, tarik balik' }, run: function () {
            call('admin.msgRecall', { id: m.id, to: m.to }, { write: true }).then(function (x) { toast(x.ok ? 'Mesej ditarik balik.' : x.message || 'Ralat.'); go('sa-mesej'); });
          } }]; } }) + '</div>');
      var pick = function () { $('#msg-pick').innerHTML = MSG.to ? 'Dipilih: <b>' + esc(MSG.to.name) + '</b>' : '<span class="muted">Belum dipilih.</span>'; }; pick();
      $all('input[name=who]').forEach(function (x) { x.onchange = function () { $('#msg-one').classList.toggle('hidden', x.value !== 'ONE'); }; });
      $('#f-text').oninput = function () { $('#msg-n').textContent = this.value.length + '/300 · Pautan dipaparkan sebagai teks biasa.'; };
      var find = function () {
        var box = $('#msg-res'); box.innerHTML = '<p class="small muted">Mencari…</p>';
        call('admin.teachers', { q: $('#msg-q').value.trim(), page: 1 }).then(function (x) {
          if (!document.contains(box)) return;
          var L = x.ok ? x.rows.filter(function (t) { return t.status === 'ACTIVE'; }).slice(0, 8) : [];
          box.innerHTML = L.length ? L.map(function (t, i) { return '<button type="button" class="btn sm msg-t" data-i="' + i + '">' + esc(t.fullName) + (t.school ? ' · ' + esc(t.school) : '') + '</button>'; }).join('') : '<p class="small muted">' + (x.ok ? 'Tiada guru aktif dijumpai.' : esc(x.message || 'Ralat.')) + '</p>';
          $all('.msg-t', box).forEach(function (b) { b.onclick = function () { var t = L[+b.dataset.i]; MSG.to = { id: t.id, name: t.fullName }; box.innerHTML = ''; pick(); }; });
        });
      };
      $('#msg-find').onclick = find; $('#msg-q').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); find(); } };
      onSubmit($('#msgf'), function (d, form) {
        var all = $('input[name=who]:checked').value === 'ALL', p = { to: all ? 'ALL' : MSG.to ? MSG.to.id : '', title: d.title.trim(), text: d.text.trim(), route: d.route }, err = {};
        if (!p.to) err.to = 'Pilih penerima.'; if (!p.title) err.title = 'Isi tajuk.'; if (!p.text) err.text = 'Isi mesej.';
        if (Object.keys(err).length) return Promise.resolve(showErrors(form, { ok: false, errors: err }));
        showErrors(form, null);
        return UI.confirm({ title: 'Hantar mesej?', ok: 'Ya, hantar', danger: false, body: 'Hantar "' + p.title + '" kepada ' + (all ? 'SEMUA guru (' + r.teachers + ' akaun aktif)' : MSG.to.name) + '?' }).then(function (y) {
          if (!y) return;
          return sensCall('admin.msgSend', p).then(function (x) {
            if (x.cancelled) return toast('Mesej tidak dihantar.');
            if (!x.ok) return showErrors(form, x);
            MSG.to = null; toast('Mesej dihantar kepada ' + x.name + '.'); go('sa-mesej');
          });
        });
      });
    });
  };

  var saAudit = { year: 0, action: '', actor: '', page: 1 };
  PAGES['sa-audit'] = function () {
    var ap = Object.assign({}, saAudit);
    call('admin.audit', ap).then(function (r) {
      if (!r.ok) return errorBox(r);
      saAudit.year = r.year; rcAlias('admin.audit', ap, saAudit);
      r.rows.forEach(function (a) { if (a.Action === 'PRIVACY_ACCEPT') a.Reason = 'Bersetuju dengan Notis Privasi KARIS'; }); // versi direkod dalam AUDIT, tidak dipaparkan (keputusan pemilik 24 Dis 2026)
      var pages = Math.max(1, Math.ceil(r.total / (r.pageSize || 50)));
      var nf = (saAudit.action ? 1 : 0);
      content('<div class="section"><form id="af" role="search">' + UI.filterBar('<input type="search" name="actor" placeholder="ID pelaku atau entiti" value="' + esc(saAudit.actor) + '" aria-label="ID pelaku atau entiti"><button class="btn" type="submit">Tapis</button>',
        '<select name="year" aria-label="Tahun">' + r.years.map(function (y) { return '<option' + (y === r.year ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select>' +
        '<select name="action" aria-label="Tindakan"><option value="">Semua tindakan</option>' + (r.actions || []).map(function (a) { return '<option' + (a === saAudit.action ? ' selected' : '') + '>' + esc(a) + '</option>'; }).join('') + '</select>', nf) + '</form>' +
        UI.table({ caption: 'Log audit', empty: 'Tiada rekod.', rows: r.rows, cls: 'audit', mob: function (a) { return { t: '<code class="code">' + esc(a.Action) + '</code>', s: [esc(fmtTs(a.Timestamp)), esc(a.Reason || '')], b: UI.badge('outcome', a.Outcome) }; }, cols: [
          { label: 'Tindakan', w: 24, html: function (a) { return UI.cell('<code class="code">' + esc(a.Action) + '</code>', esc(fmtTs(a.Timestamp))); } },
          { label: 'Pelaku', w: 18, prio: 2, html: function (a) { return UI.cell('<span class="clamp2 small" title="' + esc(a.ActorID) + '">' + esc(a.ActorID) + '</span>', esc(UI.label('role', a.ActorRole))); } },
          { label: 'Entiti', w: 20, prio: 3, html: function (a) { return '<span class="small clamp2" title="' + esc(a.EntityType + ' ' + a.EntityID) + '">' + esc(a.EntityType) + ' ' + esc(a.EntityID) + '</span>'; } },
          { label: 'Hasil', w: 12, html: function (a) { return UI.badge('outcome', a.Outcome); } },
          { label: 'Butiran', prio: 2, html: function (a) { return a.Reason ? UI.clamp(a.Reason) : '<span class="muted">—</span>'; } }] }) +
        UI.pager({ page: r.page || 1, pages: pages, total: r.total, unit: 'rekod', prev: 'aprev', next: 'anext' }) + '</div>');
      $('#af').onsubmit = function (e) { e.preventDefault(); saAudit = { year: Number(e.target.year.value), action: e.target.action.value, actor: e.target.actor.value, page: 1 }; go('sa-audit'); };
      $('#aprev').onclick = function () { saAudit.page--; goAtas('sa-audit'); };
      $('#anext').onclick = function () { saAudit.page++; goAtas('sa-audit'); };
    });
  };
  PAGES['sa-tetapan'] = function () {
    call('admin.settings').then(function (r) {
      if (!r.ok) return errorBox(r);
      var ny = r.nextYear;
      content(saSettingsTabs('sa-tetapan') +
        '<div class="section"><h2>Tahun hadapan dalam pemilih tahun (KP14.5)</h2><p class="small muted">Apabila dibuka, guru boleh memilih tahun ' + ny.year + ' untuk merancang lebih awal. ' +
        'Tetapan <code>' + esc(ny.key) + '</code> = ' + esc(ny.value || '(tutup)') + '.</p>' +
        '<form id="nyf" class="setting-row" novalidate><div><div class="form-alert hidden" role="alert"></div><p>' + (ny.open ? '<span class="badge ok">Dibuka: ' + ny.year + '</span>' : '<span class="badge">Ditutup</span>') + '</p>' +
        '</div><div><button class="btn primary" type="submit">' + (ny.open ? 'Tutup ' + ny.year : 'Buka tahun ' + ny.year) + '</button></div></form></div>' +
        // 6C-B: harga pakej (SA sahaja; pop-up Ya/Batal; audit PRICE_CHANGE)
        '<div class="section"><div class="lab"><h2>Harga pakej</h2>' + UI.info('Harga pakej', '<p>Harga setahun (RM, dua tempat perpuluhan). Harga baharu dipaparkan kepada guru serta-merta dan hanya terpakai bagi langganan baharu atau pembaharuan; langganan sedia ada tidak berubah. Setiap perubahan direkod dalam Audit Log.</p>') + '</div>' +
        (r.packages || []).map(function (x) {
          return '<form class="setting-row" data-pkg="' + esc(x.id) + '" novalidate><div><div class="form-alert hidden" role="alert"></div><b>' + esc(x.name) + '</b><div class="small muted">Harga semasa: ' + rm(x.price) + '</div>' +
            '<div class="grid2"><div class="field"><label for="f-price-' + esc(x.id) + '">Harga baharu (RM)</label><input id="f-price-' + esc(x.id) + '" name="price" type="text" inputmode="decimal" maxlength="8" autocomplete="off" value="' + esc(Number(x.price).toFixed(2)) + '"></div></div></div>' +
            '<div><button class="btn primary" type="submit">Simpan</button></div></form>';
        }).join('') + '</div>' +
        launchHtml(r) +
        '<div class="section"><h2>Had global</h2><p class="small muted">URL API adalah awam. Had ini melindungi kuota e-mel dan mengekang pendaftaran berlebihan. ' +
        'Kod log masuk Super Admin tidak tertakluk kepada had e-mel. Setiap perubahan direkod dalam Audit Log.</p>' +
        r.settings.map(function (x) {
          return '<form class="setting-row" data-key="' + esc(x.key) + '" novalidate><div><div class="form-alert hidden" role="alert"></div>' +
            '<b>' + esc(x.label) + '</b><div class="small muted">' + esc(x.key) + ' · lalai ' + x.dflt + ' · digunakan jam ini: ' + x.usedThisHour + '</div>' +
            '<div class="grid2">' + field({ name: 'value', label: 'Nilai sejam (' + x.min + '–' + x.max + ')', type: 'number', value: x.value, extra: ' min="' + x.min + '" max="' + x.max + '" step="1" data-label="' + esc(x.label) + '" data-old="' + esc(x.value) + '"' }) + '</div></div>' +
            '<div><button class="btn primary" type="submit">Simpan</button></div></form>';
        }).join('') + '</div>');
      bindGo(); launchBind(r);
      $all('form[data-pkg]').forEach(function (form) {
        var x = r.packages.filter(function (p) { return p.id === form.dataset.pkg; })[0];
        onSubmit(form, function () {
          var box = $('.form-alert', form), raw = String($('input[name="price"]', form).value || '').trim().replace(/^RM\s*/i, '');
          var err = function (m) { box.className = 'form-alert alert err'; box.textContent = m; };
          box.className = 'form-alert hidden'; box.textContent = '';
          if (!/^\d{1,5}(\.\d{1,2})?$/.test(raw) || !(Number(raw) > 0)) return err('Harga mesti nombor positif (RM, maksimum dua tempat perpuluhan).');
          var nv = Number(raw);
          if (nv === Number(x.price)) return err('Harga sama dengan harga semasa.');
          return UI.confirm({ title: 'Tukar harga ' + x.name + '?', ok: 'Ya, tukar', body: 'Tukar harga ' + x.name + ' daripada ' + rm(x.price) + ' kepada ' + rm(nv) + '? Harga baharu dipaparkan kepada guru serta-merta dan hanya terpakai bagi langganan baharu atau pembaharuan.' }).then(function (ok) {
            if (!ok) return;
            return call('admin.priceSet', { packageId: x.id, price: nv.toFixed(2), version: x.version }, { write: true }).then(function (res) {
              if (!res.ok) return err((res.errors && (res.errors.price || res.errors.packageId)) || res.message || 'Ralat.');
              toast('Harga ' + x.name + ' dikemas kini: ' + rm(res.price)); go('sa-tetapan');
            });
          });
        });
      });
      onSubmit($('#nyf'), function (d, form) {
        return UI.confirm(ny.open ? { title: 'Tutup tahun hadapan?', body: 'Tutup tahun ' + ny.year + ' dalam pemilih tahun? Guru tidak lagi boleh memilih tahun ' + ny.year + ' untuk merancang lebih awal.', ok: 'Ya, tutup' }
          : { title: 'Buka tahun hadapan?', body: 'Buka tahun ' + ny.year + ' dalam pemilih tahun? Semua guru boleh memilih tahun ' + ny.year + ' untuk merancang lebih awal.', ok: 'Ya, buka', danger: false }).then(function (ok) {
          if (!ok) return;
          return call('admin.nextYearSet', { open: !ny.open }, { write: true }).then(function (res) {
            if (!res.ok) return showErrors(form, res);
            toast('Tahun hadapan ' + (ny.open ? 'ditutup.' : 'dibuka: ' + ny.year + '.')); go('sa-tetapan');
          });
        });
      });
      $all('form.setting-row[data-key]').forEach(function (form) {
        // ID medan unik bagi setiap baris supaya mesej ralat dipaparkan pada baris yang betul.
        $all('[id^="f-"]', form).forEach(function (el) { el.id = el.id.replace(/^f-/, 'f-' + form.dataset.key + '-'); });
        $all('label[for^="f-"]', form).forEach(function (el) { el.htmlFor = el.htmlFor.replace(/^f-/, 'f-' + form.dataset.key + '-'); });
        onSubmit(form, function (d) {
          var vi = $('input[name="value"]', form);
          return UI.confirm({ title: 'Tukar had?', ok: 'Ya, tukar', body: 'Tukar "' + vi.dataset.label + '" daripada ' + vi.dataset.old + ' kepada ' + d.value + ' sejam? Had baharu berkuat kuasa serta-merta untuk semua pengguna.' }).then(function (ok) {
          if (!ok) return;
          return call('admin.settingSet', { key: form.dataset.key, value: d.value }, { write: true }).then(function (res) {
            if (!res.ok) {
              var e = res.errors || {}, box = $('.form-alert', form);
              box.className = 'form-alert alert err'; box.textContent = e.value || e.reason || e.key || res.message || 'Ralat.';
              return;
            }
            toast('Tetapan disimpan: ' + res.key + ' = ' + res.value); go('sa-tetapan');
          });
          });
        });
      });
    });
  };

  // ---------- 10A: pelancaran berbayar. Setiap perubahan: Ya/Batal dan AUDIT; arahan bank dan e-mel sokongan memerlukan kata laluan + kod e-mel.
  function launchHtml(r) {
    if (!r.launch) return ''; // pelayan versi lama semasa pelepasan
    var L = r.launch, sw = function (id, on, title, desc, w) {
      return '<form id="' + id + '" class="setting-row" novalidate><div><div class="form-alert hidden" role="alert"></div><b>' + title + '</b> <span class="badge ' + (on ? 'ok' : 'warn') + '">' + (on ? (w ? w[0] : 'Dibuka') : w ? w[1] : 'Ditutup') + '</span>' + UI.info(title, '<p>' + desc + '</p>') + '</div><div><button class="btn' + (on ? '' : ' primary') + '" type="submit">' + (on ? (w ? 'Tukar kepada Tidak' : 'Tutup') : w ? 'Tukar kepada Ya' : 'Buka') + '</button></div></form>';
    };
    var tx = function (id, lab, val, type, hint, ex) { return '<form id="' + id + '" class="setting-row" novalidate><div><div class="form-alert hidden" role="alert"></div><div class="field"><label for="v-' + id + '">' + lab + '</label><input id="v-' + id + '" type="' + type + '" value="' + esc(val) + '" autocomplete="off"' + (ex || '') + '><div class="hint">' + hint + '</div></div></div><div><button class="btn" type="submit">Simpan</button></div></form>'; };
    return '<div class="section" id="launch"><h2>Pelancaran berbayar</h2>' + (L.bankChangedAt ? '<div class="alert warn">Butiran bank ditukar pada ' + esc(fmtTs(L.bankChangedAt)) + '.</div>' : '') +
      sw('lf-pay', L.payment, 'Pembayaran', 'Apabila dibuka, guru boleh memohon pakej dan menghantar bukti. Arahan pembayaran dan e-mel sokongan mesti lengkap dahulu.') +
      sw('lf-trial', L.trial, 'Percubaan percuma', 'Pakej Basic bagi akaun baharu sahaja. Hanya boleh dibuka semasa pembayaran dibuka; menutup pembayaran turut menutup percubaan.') +
      tx('lf-days', 'Tempoh percubaan (hari)', L.trialDays, 'number', '1 hingga 30. Hanya terpakai kepada pendaftaran selepas perubahan.', ' min="1" max="30" step="1"') +
      (L.saveBg === undefined ? '' : sw('lf-bg', L.saveBg, 'Simpan di latar', 'Guru boleh terus bekerja sementara simpanan dihantar. Jika ditutup, setiap simpanan menunggu jawapan pelayan seperti dahulu.', ['Ya', 'Tidak'])) +
      (L.saMail === undefined ? '' : '<h3 class="h-sub">Makluman e-mel</h3>' + sw('lf-samail', L.saMail, 'E-mel pendaftaran dan bukti bayaran', 'E-mel ringkas kepada Super Admin apabila ada pendaftaran baharu atau bukti bayaran menunggu semakan. Bilangan sahaja, tanpa nama. Maksimum satu e-mel setiap 15 minit.', ['Ya', 'Tidak'])) +
      '<h3 class="h-sub">Pakej yang dijual</h3>' + (r.packages || []).filter(function (p) { return p.sellable; }).map(function (p) { return sw('lf-sale-' + p.id, p.onSale, esc(p.name), 'Apabila ditutup, harga dipaparkan sebagai "—" dan guru tidak boleh memohon pakej ini.'); }).join('') +
      '<h3 class="h-sub">Sokongan</h3>' + tx('lf-mail', 'E-mel sokongan', L.supportEmail, 'email', 'Dipaparkan kepada guru. Memerlukan kata laluan dan kod e-mel.', ' maxlength="120"') +
      '<h3 class="h-sub">Arahan pembayaran</h3><form id="lf-ins" novalidate><div class="form-alert hidden" role="alert"></div><div class="field"><label for="v-lf-ins">Butiran bank dan arahan</label><textarea id="v-lf-ins" rows="9" maxlength="3000">' + esc(L.instructions) + '</textarea>' +
      '<div class="hint">Butiran bank diisi di sini sahaja; ia tidak disimpan dalam repositori. Hanya guru yang mempunyai permohonan aktif boleh melihatnya. Memerlukan kata laluan dan kod e-mel.</div></div><button class="btn" type="submit">Simpan arahan</button></form></div>';
  }
  function launchBind(r) {
    if (!r.launch) return;
    var L = r.launch;
    var save = function (id, key, value, c, msg) {
      var form = $(id);
      return UI.confirm(c).then(function (y) {
        if (!y) return;
        return sensCall('admin.flagSet', { key: key, value: value }).then(function (x) {
          if (x.cancelled) return toast('Tiada perubahan dibuat.');
          if (!x.ok) return showErrors(form, { ok: false, message: (x.errors && x.errors[Object.keys(x.errors)[0]]) || x.message });
          toast(x.trialOff ? msg + ' Percubaan percuma turut ditutup.' : msg); go('sa-tetapan');
        });
      });
    };
    var on = function (id, fn) { var f = $(id); if (f) onSubmit(f, function () { return fn(($('input,textarea', f) || {}).value); }); };
    on('#lf-pay', function () { return save('#lf-pay', 'PAYMENT_ENABLED', !L.payment, L.payment ? { title: 'Tutup pembayaran?', body: 'Tutup pembayaran? Guru tidak lagi boleh memohon pakej atau menghantar bukti.' + (L.trial ? ' Percubaan percuma turut ditutup.' : ''), ok: 'Ya, tutup' } : { title: 'Buka pembayaran?', body: 'Buka pembayaran? Semua guru boleh memohon pakej yang dijual serta-merta.', ok: 'Ya, buka' }, 'Tetapan pembayaran disimpan.'); });
    on('#lf-trial', function () { return save('#lf-trial', 'TRIAL_ENABLED', !L.trial, L.trial ? { title: 'Tutup percubaan percuma?', body: 'Tutup percubaan percuma? Pendaftaran baharu tidak lagi menerima percubaan. Percubaan yang sedang berjalan tidak berubah.', ok: 'Ya, tutup' } : { title: 'Buka percubaan percuma?', body: 'Buka percubaan percuma ' + L.trialDays + ' hari bagi setiap pendaftaran baharu?', ok: 'Ya, buka' }, 'Tetapan percubaan disimpan.'); });
    on('#lf-bg', function () { return save('#lf-bg', 'SAVE_BACKGROUND', !L.saveBg, L.saveBg ? { title: 'Tutup simpan di latar?', body: 'Semua guru akan menunggu jawapan pelayan bagi setiap simpanan. Perubahan yang sedang dihantar tidak hilang.', ok: 'Ya, tutup' } : { title: 'Buka simpan di latar?', body: 'Guru boleh terus bekerja sementara simpanan dihantar.', ok: 'Ya, buka', danger: false }, L.saveBg ? 'Simpan di latar ditutup.' : 'Simpan di latar dibuka.'); });
    on('#lf-samail', function () { return save('#lf-samail', 'SA_NOTIFY_EMAIL', !L.saMail, L.saMail ? { title: 'Hentikan makluman e-mel?', body: 'Hentikan e-mel pendaftaran baharu dan bukti bayaran? Anda perlu menyemak Dashboard sendiri.', ok: 'Ya, hentikan' } : { title: 'Hantar makluman e-mel?', body: 'Hantar e-mel kepada Super Admin apabila ada pendaftaran baharu atau bukti bayaran menunggu semakan? Maksimum satu e-mel setiap 15 minit.', ok: 'Ya, hantar', danger: false }, 'Tetapan makluman e-mel disimpan.'); });
    on('#lf-days', function (v) { return save('#lf-days', 'TRIAL_DAYS', v, { title: 'Tukar tempoh percubaan?', body: 'Tukar tempoh percubaan daripada ' + L.trialDays + ' kepada ' + v + ' hari? Hanya terpakai kepada pendaftaran selepas ini.', ok: 'Ya, tukar', danger: false }, 'Tempoh percubaan disimpan.'); });
    r.packages.forEach(function (p) {
      on('#lf-sale-' + p.id, function () {
        var next = r.packages.filter(function (x) { return x.id === p.id ? !x.onSale : x.onSale; }).map(function (x) { return x.id; });
        return save('#lf-sale-' + p.id, 'PACKAGES_ON_SALE', next, p.onSale ? { title: 'Berhenti menjual ' + p.name + '?', body: 'Berhenti menjual pakej ' + p.name + '? Langganan sedia ada tidak berubah.', ok: 'Ya, berhenti' } : { title: 'Jual pakej ' + p.name + '?', body: 'Jual pakej ' + p.name + ' pada harga ' + rm(p.price) + ' setahun? Harga dipaparkan kepada semua guru serta-merta.' + (p.id === 'BASIC' ? '' : ' Pakej ini membolehkan guru merekod nama murid.'), ok: 'Ya, jual' }, 'Pakej yang dijual dikemas kini.');
      });
    });
    on('#lf-mail', function (v) { return save('#lf-mail', 'SUPPORT_EMAIL', v.trim(), { title: 'Tukar e-mel sokongan?', body: 'Tukar e-mel sokongan kepada "' + (v.trim() || '(kosong)') + '"? E-mel ini dipaparkan kepada semua guru.', ok: 'Ya, tukar' }, 'E-mel sokongan disimpan.'); });
    on('#lf-ins', function (v) { return save('#lf-ins', 'PAYMENT_INSTRUCTIONS', v, { title: 'Simpan arahan pembayaran?', body: 'Simpan arahan pembayaran baharu? Semak nombor akaun dengan teliti: guru akan membayar ke akaun ini.', ok: 'Ya, simpan' }, 'Arahan pembayaran disimpan.'); });
  }

  // ------------------------------------------------------------ Notis privasi (Iterasi 5; pautan Profil)
  PAGES.privasi = function () {
    $('#pagetitle').textContent = 'Notis Privasi KARIS';
    content('<div class="section"><h2>Notis Privasi KARIS</h2><div id="tx-box" data-full="1"></div><div class="actions mt12"><button class="btn sm" data-go="profil">Kembali ke Profil</button></div></div>');
    bindGo(); txShow('privacy', $('#tx-box'));
  };

  /** Terma Perkhidmatan. Loceng pindaan Terma sudah dihentikan; halaman kekal bagi loceng lama dalam salinan peranti. */
  PAGES.terma = function () {
    $('#pagetitle').textContent = 'Terma Perkhidmatan';
    content('<div class="section"><h2>Terma Perkhidmatan</h2><div id="tx-box" data-full="1"></div><div class="pb mt12"><button class="btn sm" data-go="pakej">Pakej Langganan</button></div></div>');
    bindGo(); txShow('terms', $('#tx-box'));
  };

  // ------------------------------------------------------------ Super Admin: Penyimpanan Data (Iterasi 5; FR-RET-06, PD-5-11)
  var RUN_LABEL = UI.STATUS.purgeRun;
  PAGES['sa-penyimpanan'] = function () {
    call('admin.retention').then(function (r) {
      if (!r.ok) return errorBox(r);
      var ns = Object.keys(r.noticeStats || {}).sort().reverse();
      content('<div class="section"><h2>Ringkasan</h2><dl class="kv">' +
        '<dt>Tarikh semasa</dt><dd>' + esc(fmtDate(r.now)) + '</dd>' +
        '<dt>Pemadaman tahunan seterusnya</dt><dd>' + esc(fmtDate(r.nextPurge)) + ' — data tahun ' + r.nextPurgeDataYear + ' dan sebelumnya</dd>' +
        '<dt>Data luput masih wujud</dt><dd>' + (r.expiredExists ? '<span class="badge err">Ya (tahun ' + r.expiredYear + ' dan sebelumnya)</span>' : '<span class="badge ok">Tiada</span>') + '</dd>' +
        '<dt>Mod penyelenggaraan</dt><dd>' + esc({ OFF: 'Tidak aktif', ON: 'Aktif' }[r.maintenance] || r.maintenance) + (r.jobRunning ? ' · <span class="badge warn">Kerja pemadaman sedang berjalan</span>' : '') + '</dd>' +
        '</dl></div>' +
        '<div class="section"><h2>Notis Privasi KARIS</h2>' + (r.privacy.label ? '<p class="small muted">' + esc(r.privacy.label) + '</p>' : '') +
        '<form id="pdf-f" class="setting-row" novalidate><div><div class="form-alert hidden" role="alert"></div><div class="grid2">' +
        field({ name: 'value', label: 'Tarikh kuat kuasa', type: 'date', value: r.privacy.effectiveDate }).replace(/f-value/g, 'f-pd-value') + '</div></div>' +
        '<div><button class="btn" type="submit">Simpan tarikh</button></div></form></div>' +
        '<div class="section"><h2>Sandaran</h2><p class="small muted">Sandaran harian disimpan 35 hari. Selepas pemadaman tahunan, sandaran yang mengandungi data luput dipadam.</p>' +
        '<button class="btn" id="bk-now">Sandar sekarang</button>' +
        '<div class="mt12">' + UI.table({ caption: 'Larian sandaran', empty: 'Belum ada sandaran.', rows: r.backups, mob: function (b) { return { t: esc(fmtTs(b.finish)), s: [esc(UI.label('backupKind', b.kind)), esc(b.files) + ' fail'], b: UI.badge('backupResult', b.result) }; }, cols: [
          { label: 'Tarikh', w: 30, html: function (b) { return esc(fmtTs(b.finish)); } },
          { label: 'Jenis', w: 20, html: function (b) { return esc(UI.label('backupKind', b.kind)); } },
          { label: 'Fail', w: 10, num: true, prio: 2, html: function (b) { return esc(b.files); } },
          { label: 'Diputar', w: 12, num: true, prio: 3, html: function (b) { return esc(b.rotated); } },
          { label: 'Keputusan', html: function (b) { return UI.badge('backupResult', b.result); } }] }) + '</div>' +
        '<p class="small muted mt10">Folder sandaran: ' + (r.folders.length ? r.folders.map(function (f) { return esc(f.name); }).join(', ') : 'tiada') + '</p></div>' +
        '<div class="section"><h2>Larian pemadaman</h2>' + UI.table({ caption: 'Larian pemadaman', empty: 'Belum ada larian.', rows: r.runs, mob: function (x) { return { t: esc(fmtTs(x.start)), s: ['Data tahun ' + esc(x.purgeYear), 'Ralat ' + esc(x.errors)], b: UI.badge('purgeRun', x.status) }; }, cols: [
          { label: 'Mula', w: 24, html: function (x) { return UI.cell(esc(fmtTs(x.start)), 'Data tahun ' + esc(x.purgeYear)); } },
          { label: 'Pencetus', w: 14, prio: 2, html: function (x) { return esc(UI.label('purgeTrigger', x.trigger)); } },
          { label: 'Status', w: 20, html: function (x) { return UI.badge('purgeRun', x.status); } },
          { label: 'Fail', w: 8, num: true, prio: 2, html: function (x) { return esc(x.files); } },
          { label: 'Ralat', w: 8, num: true, html: function (x) { return esc(x.errors); } },
          { label: 'Pengesahan', prio: 3, html: function (x) { return x.zeroExpired && x.zeroOrphans ? 'Sifar luput, sifar yatim' : '<span class="muted">—</span>'; } }] }) + '</div>' +
        '<div class="section"><h2>Notis pemadaman</h2>' + UI.table({ caption: 'Notis pemadaman', empty: 'Belum ada notis.', rows: ns, cols: [
          { label: 'Tahun pemadaman · peringkat', w: 40, html: function (k) { return esc(k); } },
          { label: 'Notis', num: true, html: function (k) { return esc(r.noticeStats[k].total); } },
          { label: 'E-mel dihantar', num: true, html: function (k) { return esc(r.noticeStats[k].emailSent); } },
          { label: 'Dibaca', num: true, html: function (k) { return esc(r.noticeStats[k].read); } }] }) + '</div>' +
        '<div class="section"><h2>Pemadaman manual</h2><p class="small muted">Hanya data yang telah luput mengikut jam pelayan (tahun ' + r.expiredYear + ' dan sebelumnya). Dua langkah: kod e-mel baharu, kemudian taip <b>PADAM ' + r.expiredYear + '</b> dan sahkan.</p>' +
        (r.expiredExists || r.jobRunning ? '<button class="btn danger" id="pg-req">Minta kod pengesahan</button><div id="pg-step2"></div>' : '<p><span class="badge ok">Tiada data luput.</span></p>') + '</div>');
      var flag = function (form, payload, msg) {
        return call('admin.flagSet', payload, { write: true }).then(function (res) {
          if (!res.ok) return showErrors(form, res);
          toast(msg); go('sa-penyimpanan');
        });
      };
      var ask = function (o, fn) { return UI.confirm(o).then(function (ok) { return ok ? fn() : undefined; }); };
      onSubmit($('#pdf-f'), function (d, form) {
        var v = $('#f-pd-value').value;
        return ask({ title: 'Tukar tarikh kuat kuasa?', body: 'Tukar tarikh kuat kuasa notis privasi kepada ' + (v ? fmtDate(v) : '(kosong)') + '? Tarikh ini untuk rujukan pentadbir sahaja dan tidak dipaparkan kepada guru.', ok: 'Ya, tukar' },
          function () { return flag(form, { key: 'PRIVACY_EFFECTIVE_DATE', value: v }, 'Tarikh kuat kuasa disimpan.'); });
      });
      $('#bk-now').onclick = function () {
        var b = this; b.disabled = true; b.textContent = 'Sedang menyandar…';
        call('admin.backupNow', {}, { write: true }).then(function (res) { toast(res.ok ? 'Sandaran berjaya (' + res.files + ' fail).' : (res.message || 'Sandaran gagal.')); go('sa-penyimpanan'); });
      };
      if ($('#pg-req')) $('#pg-req').onclick = function () {
        var b = this; b.disabled = true;
        call('admin.purgeRequest', {}, { write: true }).then(function (res) {
          if (!res.ok) { b.disabled = false; return toast(res.message || 'Ralat.'); }
          $('#pg-step2').innerHTML = '<form id="pgf" class="mt12" novalidate><div class="form-alert hidden" role="alert"></div><div class="grid2">' +
            field({ name: 'code', label: 'Kod pengesahan (e-mel)', autocomplete: 'one-time-code', required: true }) +
            field({ name: 'confirm', label: 'Taip: PADAM ' + res.expiredYear, required: true }) + '</div>' +
            '<button class="btn danger" type="submit">Padam data luput secara kekal</button></form>';
          onSubmit($('#pgf'), function (d, form) {
            d.token = res.token;
            return UI.confirm({ title: 'Padam data luput secara kekal?', body: 'Padam secara kekal semua data guru dan murid bagi tahun ' + res.expiredYear + ' dan sebelumnya? Tindakan ini tidak boleh dibatalkan.', ok: 'Ya, padam kekal' }).then(function (ok) {
            if (!ok) return;
            return call('admin.purgeRun', d, { write: true }).then(function (x) {
              if (!x.ok) return showErrors(form, x);
              toast(x.status === 'DONE' ? 'Pemadaman selesai.' : 'Pemadaman diteruskan di latar belakang.'); go('sa-penyimpanan');
            });
            });
          });
        });
      };
    });
  };

  // ------------------------------------------------------------ 10B: Bantuan (js/bantuan.js, dijana daripada teks yang diluluskan). Nilai [..] diisi daripada help.info.
  // CFG.HELP = false → menu kekal "Akan datang" (PD-10-23: terbit selepas Lampiran B disahkan penasihat).
  var helpReady = null;
  function helpLoad() {
    if (!helpReady) helpReady = new Promise(function (ok, no) { var s = document.createElement('script'); s.src = 'js/bantuan.js?v=' + CFG.APP_VERSION; s.onload = ok; s.onerror = function () { s.remove(); no(new Error('muat bantuan')); }; document.head.appendChild(s); }).catch(function (e) { helpReady = null; throw e; });
    return helpReady;
  }
  /** Pautan "Pasang KARIS" (Profil Guru) → Bantuan, Seksyen 6 terbuka. Sebelum Bantuan diterbitkan: teks yang sama dalam pop-up. */
  // ------------------------------------------------------------ Teks awam: Terma dan Notis Privasi (js/teks.js, dicache PWA). Dipaparkan serta-merta;
  // pelayan (public.texts) hanya menyemak versi dan menghantar teks jika versinya berbeza. Versi tidak dipaparkan.
  var txReady = null, TX_NAME = { terms: 'Terma Perkhidmatan', privacy: 'Notis Privasi KARIS' };
  function txLoad() {
    if (!txReady) txReady = new Promise(function (ok) { var s = document.createElement('script'); s.src = 'js/teks.js?v=' + CFG.APP_VERSION; s.onload = ok; s.onerror = function () { s.remove(); txReady = null; ok(); }; document.head.appendChild(s); });
    return txReady;
  }
  /** Teks bagi versi v; v tidak diketahui → teks terbaharu yang ada. null = perlu diambil daripada pelayan. */
  function txPick(kind, v) {
    var b = (window.KarisTeks || {})[kind], s = (lsGet(TX_KEY) || {})[kind];
    if (s && b && s.base !== b.v) s = null; // laman sudah dikemas kini: salinan lama diabaikan
    return !v ? s || b || null : [s, b].filter(function (x) { return x && x.v === v; })[0] || null;
  }
  function txInfo(r) { S.texts = { terms: r.terms, privacy: r.privacy, trialDays: r.trialDays, email: r.email, labels: r.labels }; }
  /** Semak versi dengan pelayan; teks baharu disimpan. → teks versi semasa pelayan, atau null jika pelayan tidak dapat dihubungi. */
  function txCheck(kind, t) {
    var have = {}; have[kind] = t ? t.v : '';
    return API.call('public.texts', { have: have }).then(function (r) {
      if (!r || !r.ok) return null;
      txInfo(r); if (!r.text[kind]) return t;
      var all = lsGet(TX_KEY) || {}, b = (window.KarisTeks || {})[kind], n = { v: r[kind], text: r.text[kind], base: b ? b.v : '' };
      all[kind] = n; lsSet(TX_KEY, all); return n;
    }, function () { return null; });
  }
  /** Teks versi v (yang disahkan pelayan) untuk dipersetujui. */
  function txExact(kind, v) { return txLoad().then(function () { return txPick(kind, v) || txCheck(kind, null).then(function (t) { return t && t.v === v ? t : null; }); }); }
  function txFill(t) { var i = S.texts || {}; return t.text.replace('{TRIAL}', String(i.trialDays || 7)).replace(/\{EMAIL\}/g, i.email || 'e-mel sokongan KARIS'); }
  function txLabel(kind) { var l = ((S.texts || {}).labels || {})[kind]; return l ? '<p class="small"><span class="badge warn">' + esc(l) + '</span></p>' : ''; }
  /** Papar dalam box serta-merta, kemudian semak versi di latar. Kotak yang sudah ditutup tidak disentuh. */
  function txShow(kind, box) {
    var put = function (t) { var h = txLabel(kind) + '<div class="notice pre ' + (box.dataset.full ? 'nomax' : 'privacy-box') + '" tabindex="0" role="region" aria-label="' + TX_NAME[kind] + '">' + esc(txFill(t)) + '</div>'; if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; } box.dataset.v = t.v; };
    box.innerHTML = UI.skeleton(4);
    return txLoad().then(function () {
      var t = txPick(kind, S.texts && S.texts[kind]); if (t && box.isConnected) put(t);
      return txCheck(kind, t).then(function (n) {
        if (!box.isConnected) return;
        if (!n) { if (!t) box.innerHTML = '<div class="alert err">Teks tidak dapat dimuatkan. Semak sambungan internet dan cuba lagi.</div>'; return; }
        put(n); if (t && t.v !== n.v) box.insertAdjacentHTML('afterbegin', '<div class="alert info" role="status">Teks ini telah dikemas kini. Versi terkini dipaparkan.</div>');
      });
    });
  }
  var helpOpen = '';
  function installHelp() {
    if (CFG.HELP) { helpOpen = 'pasang'; return go('bantuan'); }
    openModal('<h2>Pasang KARIS</h2><p>Jika pelayar anda menyokongnya, tekan <b>Pasang aplikasi</b> dalam menu KARIS.</p><p>' + esc(IOS_TIP) + '</p><div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button></div>');
    $('#mclose').onclick = closeModal;
  }
  PAGES.bantuan = function () {
    $('#pagetitle').textContent = 'Bantuan';
    var seq = S.pageSeq;
    Promise.all([helpLoad(), call('help.info')]).then(function (a) {
      if (seq !== S.pageSeq) return; var r = a[1]; if (!r.ok) return errorBox(r);
      content('<div class="section"><h2>Bantuan</h2><p>Pilih topik di bawah. Jika anda tidak menemui jawapan, lihat <b>Hubungi kami</b>.</p><input type="search" id="hq" aria-label="Cari dalam Bantuan" placeholder="Cari dalam Bantuan" autocomplete="off"></div>' +
        '<div id="help">' + KarisBantuan.html(r, esc) + '</div><p class="section muted hidden" id="h-none">Tiada topik sepadan. Cuba perkataan lain atau lihat Hubungi kami.</p>');
      $all('[data-help-go]').forEach(function (b) { b.onclick = function () { go(b.dataset.helpGo); }; });
      if (helpOpen) { // Seksyen "Memasang KARIS…" dikenal pasti melalui tajuknya
        var hd = $all('#help details').filter(function (d) { return $('summary', d).textContent.toLowerCase().indexOf(helpOpen) >= 0; })[0]; helpOpen = '';
        if (hd) { hd.open = true; hd.scrollIntoView({ block: 'start' }); $('summary', hd).focus({ preventScroll: true }); }
      }
      $('#hq').oninput = function () {
        var q = this.value.trim().toLowerCase(), n = 0;
        $all('#help details').forEach(function (d) { var hit = !q || d.textContent.toLowerCase().indexOf(q) >= 0; d.classList.toggle('hidden', !hit); d.open = !!q && hit; if (hit) n++; });
        $('#h-none').classList.toggle('hidden', n > 0);
      };
    }).catch(function (e) { if (seq === S.pageSeq && !(e && e.code)) errorBox({ message: 'Bantuan tidak dapat dimuatkan. Semak sambungan internet anda.' }); });
  };

  PAGES['sa-soon'] = function (m) {
    content('<div class="section empty">' + icon(m ? m.icon : 'sa-dashboard') + '<h2>' + esc(m ? m.label : '') + '</h2><p><span class="badge pri">Akan datang</span></p><p class="muted">Menu ini akan dibina dalam iterasi seterusnya.</p></div>');
  };

  // ============================================================ Iterasi 2
  function download(name, text, mime) {
    var url = URL.createObjectURL(new Blob(['﻿' + text], { type: mime || 'text/csv;charset=utf-8' }));
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1000);
  }
  function readText(file) {
    return new Promise(function (resolve, reject) { var fr = new FileReader(); fr.onload = function () { resolve(String(fr.result)); }; fr.onerror = reject; fr.readAsText(file, 'utf-8'); });
  }
  function parseCsv(text, sep) { // RFC 4180 ringkas (sama seperti Plan.js parseCsv_)
    var rows = [], row = [], f = '', q = false, s = String(text || '').replace(/^﻿/, '');
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (q) { if (c === '"') { if (s.charAt(i + 1) === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true; else if (c === (sep || ',')) { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s.charAt(i + 1) === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
      else f += c;
    }
    if (f !== '' || row.length) { row.push(f); if (row.length > 1 || row[0] !== '') rows.push(row); }
    return rows;
  }
  function setWidths(root) { $all('[data-w]', root).forEach(function (el) { el.style.width = Math.max(0, Math.min(100, Number(el.dataset.w))) + '%'; }); }
  function bindGo(root) { $all('[data-go]', root).forEach(function (b) { b.onclick = function () { go(b.dataset.go); }; }); }
  // 10.12: percubaan (termasuk selepas tamat) — butang cetak/PDF bank dan rancangan dipaparkan tetapi dikunci. Sekatan sebenar di pelayan (trialPrintLocked_).
  function cobaan() { return !!(S.me && S.me.role === 'TEACHER' && S.sub && S.sub.lockPrint); }
  function kl(t) { return cobaan() ? t + ' (dikunci)' : t; }
  /** Kunci butang yang ada pada skrin; benar jika dikunci (pemanggil tidak memasang pengendali cetak atau pramuat). */
  function kunciCetak(ids) {
    if (!cobaan()) return false;
    ids.forEach(function (id) {
      var b = $(id); if (!b) return;
      if (!/\(dikunci\)/.test(b.textContent)) { b.insertAdjacentHTML('afterbegin', icon('util-kunci')); b.setAttribute('aria-label', b.textContent.trim() + ' (dikunci dalam percubaan)'); }
      b.classList.add('trial-lock'); b.onclick = kunciModal;
    });
    return true;
  }
  function kunciModal() {
    openModal('<h2>Dikunci dalam percubaan</h2><p>Cetakan dan PDF bagi Bank Aktiviti, Bank Lembaran Kerja, Rancangan Tahunan dan ringkasan bulan dibuka selepas anda melanggan mana-mana pakej.</p>' +
      '<div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button><button type="button" class="btn primary" id="mpakej">Lihat pakej</button></div>');
    $('#mclose').onclick = closeModal; $('#mpakej').onclick = function () { closeModal(); go('pakej'); };
  }
  function lockedPage(m, res) {
    content('<div class="section empty">' + icon('util-kunci') + '<h2>' + esc(m ? m.label : '') + '</h2><p>' + esc(res.message) + '</p>' +
      '<button class="btn primary" data-go="pakej">Lihat Pakej Langganan</button></div>');
    bindGo();
  }

  // ------------------------------------------------------------ Pemilih sekolah (carian di pelayan; atribusi CC BY)
  function schoolPickerHtml(cur, attribution) {
    var chosen = cur ? schoolLabel(cur) : '';
    return '<div class="field schoolpick" id="sp">' +
      '<label for="sp-q">Sekolah</label>' +
      '<input type="hidden" name="schoolId" id="f-schoolId" value="' + esc(cur ? cur.id : '') + '">' +
      '<input type="hidden" name="schoolUnlisted" id="f-schoolUnlisted" value="">' +
      '<div id="sp-chosen" class="sp-chosen' + (cur ? '' : ' hidden') + '"><span id="sp-chosen-t">' + chosen + '</span> <button type="button" class="linkbtn" id="sp-change">Tukar</button></div>' +
      '<div id="sp-search"' + (cur ? ' class="hidden"' : '') + '><input type="text" id="sp-q" autocomplete="off" placeholder="Cari nama atau kod sekolah (minimum 3 aksara)"' + (attribution ? ' aria-describedby="sp-att"' : '') + ' aria-controls="sp-res">' +
      '<div id="sp-res" class="sp-res" role="list"></div></div>' +
      '<div class="error" id="f-schoolId-err"></div>' +
      '<div id="sp-unl" class="hidden">' + field({ name: 'schoolNameInput', label: 'Nama sekolah (tidak tersenarai)', extra: ' maxlength="200"' }) +
      '<p class="small muted">Cadangan disimpan berstatus <b>Belum disahkan</b> dan disemak oleh Super Admin. Anda boleh terus menggunakan KARIS. Pastikan negeri dipilih.</p></div>' +
      (attribution ? '<p class="small muted att" id="sp-att">' + esc(attribution) + '</p>' : '') + '</div>';
  }
  function schoolLabel(s) {
    return '<b>' + esc(s.name) + '</b>' + (s.code ? ' <span class="small muted">(' + esc(s.code) + ')</span>' : '') +
      '<span class="small muted"> · ' + esc([s.district, s.stateName || (s.state || '')].filter(Boolean).join(', ')) + '</span>' +
      (s.verification === 'UNVERIFIED' ? ' <span class="badge warn">Belum disahkan</span>' : s.verification === 'REJECTED' ? ' <span class="badge err">Ditolak — sila pilih semula</span>' : '');
  }
  function bindSchoolPicker(o) {
    var q = $('#sp-q'), res = $('#sp-res'), timer = null, seq = 0;
    var stateName = function (c) { var st = (o.states || []).filter(function (x) { return x.code === c; })[0]; return st ? st.name : c; };
    function pick(sc) {
      $('#f-schoolId').value = sc.id; $('#f-schoolUnlisted').value = '';
      $('#sp-chosen-t').innerHTML = schoolLabel(Object.assign({ stateName: stateName(sc.state) }, sc));
      $('#sp-chosen').classList.remove('hidden'); $('#sp-search').classList.add('hidden'); $('#sp-unl').classList.add('hidden');
      res.innerHTML = '';
      if (o.onPick) o.onPick(sc);
    }
    function unlisted() {
      $('#f-schoolId').value = ''; $('#f-schoolUnlisted').value = 'true';
      $('#sp-chosen-t').innerHTML = '<b>Sekolah tidak tersenarai</b>';
      $('#sp-chosen').classList.remove('hidden'); $('#sp-search').classList.add('hidden'); $('#sp-unl').classList.remove('hidden');
      var n = $('#f-schoolNameInput'); if (n) { if (q.value && !n.value) n.value = q.value; n.focus(); }
    }
    $('#sp-change').onclick = function () {
      $('#sp-chosen').classList.add('hidden'); $('#sp-search').classList.remove('hidden'); $('#sp-unl').classList.add('hidden');
      $('#f-schoolUnlisted').value = ''; q.focus();
    };
    function search() {
      var v = q.value.trim(), my = ++seq;
      if (v.length < 3) { res.innerHTML = v ? '<p class="small muted">Taip sekurang-kurangnya 3 aksara.</p>' : ''; return; }
      res.innerHTML = '<p class="small muted">Mencari…</p>';
      call(o.action, { q: v, state: o.getState ? o.getState() : '', level: o.getLevel ? o.getLevel() : '' }).then(function (r) {
        if (my !== seq) return;
        if (!r.ok) { res.innerHTML = '<p class="small error">' + esc(r.message) + '</p>'; return; }
        res.innerHTML = r.results.map(function (s, i) {
          return '<button type="button" class="sp-item" data-i="' + i + '" role="listitem"><b>' + esc(s.name) + '</b><span class="small muted">' + esc([s.code, [s.district, stateName(s.state)].filter(Boolean).join(', '), s.level].filter(Boolean).join(' · ')) + '</span></button>';
        }).join('') + (r.results.length ? '' : '<p class="small muted">Tiada padanan' + (o.getState && o.getState() ? ' dalam negeri dipilih' : '') + '.</p>') +
          '<button type="button" class="sp-item sp-unl" id="sp-unl-btn" role="listitem"><b>Sekolah tidak tersenarai</b><span class="small muted">Masukkan nama sekolah secara manual (Belum disahkan)</span></button>';
        $all('.sp-item[data-i]', res).forEach(function (b) { b.onclick = function () { pick(r.results[Number(b.dataset.i)]); }; });
        $('#sp-unl-btn').onclick = unlisted;
      }).catch(function () {});
    }
    q.oninput = function () { clearTimeout(timer); timer = setTimeout(search, 350); };
    q.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); search(); } };
  }
  function schoolPayload(d) { d.schoolUnlisted = d.schoolUnlisted === 'true'; if (!d.schoolUnlisted) delete d.schoolNameInput; return d; }

  // ------------------------------------------------------------ Katalog Senarai Amalan (susun atur seperti modul)
  var CAT = { level: '', stage: '', grade: 0, codes: load('karis.codes') !== '0' };
  PAGES.katalog = function (m) {
    var cp = { level: CAT.level || undefined };
    call('catalog.load', cp).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(m, r) : errorBox(r);
      CAT.level = r.level; rcAlias('catalog.load', cp, { level: r.level });
      if (!r.stages.some(function (s) { return s.code === CAT.stage; })) { CAT.stage = r.stages[0].code; CAT.grade = 0; }
      content('<div class="section noprint"><div class="toolbar">' +
        '<select id="cat-level" aria-label="Tahap persekolahan"><option value="SR"' + (r.level === 'SR' ? ' selected' : '') + '>Sekolah Rendah</option><option value="SM"' + (r.level === 'SM' ? ' selected' : '') + '>Sekolah Menengah</option></select>' +
        '<select id="cat-stage" aria-label="Tahap">' + r.stages.map(function (s) { return '<option value="' + s.code + '"' + (s.code === CAT.stage ? ' selected' : '') + '>' + esc(s.label) + ' (' + s.code + ')</option>'; }).join('') + '</select>' +
        '<select id="cat-grade" aria-label="Paparan tahun/tingkatan"></select>' +
        '<label class="toggle"><input type="checkbox" id="cat-codes"' + (CAT.codes ? ' checked' : '') + '> Papar kod amalan</label>' +
        '<button class="btn sm" id="cat-print">Cetak</button></div></div>' +
        '<div id="cat-body"></div>');
      var stage = r.stages.filter(function (s) { return s.code === CAT.stage; })[0];
      $('#cat-grade').innerHTML = '<option value="0">Semua ' + (r.level === 'SM' ? 'tingkatan' : 'tahun') + ' dalam ' + esc(stage.label) + '</option>' +
        stage.grades.map(function (g) { return '<option value="' + g + '"' + (g === CAT.grade ? ' selected' : '') + '>' + (r.level === 'SM' ? 'Tingkatan ' : 'Tahun ') + g + ' sahaja</option>'; }).join('');
      var draw = function () { $('#cat-body').innerHTML = catalogList(r, stage, CAT.grade, CAT.codes) + catalogTables(r, stage, CAT.grade, CAT.codes); };
      draw();
      $('#cat-level').onchange = function (e) { CAT.level = e.target.value; CAT.stage = ''; go('katalog'); };
      $('#cat-stage').onchange = function (e) { CAT.stage = e.target.value; CAT.grade = 0; go('katalog'); };
      $('#cat-grade').onchange = function (e) { CAT.grade = Number(e.target.value); draw(); };
      $('#cat-codes').onchange = function (e) { CAT.codes = e.target.checked; store('karis.codes', CAT.codes ? '1' : '0'); draw(); };
      $('#cat-print').onclick = function () { window.print(); };
    });
  };
  /** Telefon (cadangan pemilik 4(d)): elemen → nilai → amalan. CSS menunjukkan senarai ini pada skrin kecil sahaja; cetakan sentiasa menggunakan jadual. */
  function catalogList(cat, stage, onlyGrade, codes) {
    var grades = onlyGrade ? [onlyGrade] : stage.grades, unit = cat.level === 'SM' ? 'Tingkatan ' : 'Tahun ';
    return '<div class="cat-m">' + cat.elements.map(function (el, i) {
      var vals = cat.values.filter(function (v) { return v.element === el.code; }), ps = function (v, g) { return cat.practices.filter(function (p) { return p.value === v.id && p.grade === g; }).sort(function (a, b) { return a.seq - b.seq; }); };
      return '<details class="section"' + (i ? '' : ' open') + '><summary><b>' + esc(tcase(el.name)) + '</b><span class="small muted">' + vals.reduce(function (n, v) { return n + grades.reduce(function (m, g) { return m + ps(v, g).length; }, 0); }, 0) + ' amalan</span></summary>' + vals.map(function (v) {
        return '<h3>' + esc(v.name) + '</h3>' + grades.map(function (g) {
          return (grades.length > 1 ? '<h4 class="y' + (stage.grades.indexOf(g) + 1) + '">' + unit + g + '</h4>' : '') + '<ul>' + ps(v, g).map(function (p) { return '<li>' + (codes ? '<span class="pcode">(' + esc(p.code) + ')</span> ' : '') + esc(p.text) + '</li>'; }).join('') + '</ul>';
        }).join('');
      }).join('') + '</details>';
    }).join('') + '</div>';
  }
  /** Satu jadual bagi setiap elemen; sel elemen dan nilai bergabung (rowspan); lajur ikut tahun dalam tahap. */
  function catalogTables(cat, stage, onlyGrade, codes) {
    var grades = onlyGrade ? [onlyGrade] : stage.grades;
    var unit = cat.level === 'SM' ? 'TINGKATAN ' : 'TAHUN ';
    var title = 'SENARAI AMALAN PEMBENTUKAN KARAKTER ' + (cat.level === 'SM' ? 'SEKOLAH MENENGAH' : 'SEKOLAH RENDAH') + ' — ' + stage.label.toUpperCase();
    return cat.elements.map(function (el) {
      var vals = cat.values.filter(function (v) { return v.element === el.code; });
      var head = '<thead><tr><th rowspan="3" class="c-el">ELEMEN TERAS KARAKTER</th><th rowspan="3" class="c-val">NILAI</th><th colspan="' + (grades.length * 3) + '" class="c-stage">' + esc(stage.label.toUpperCase()) + ' (' + stage.code + ')</th></tr>' +
        '<tr><th colspan="' + (grades.length * 3) + '" class="c-stage2">SENARAI AMALAN</th></tr><tr>' +
        grades.map(function (g, i) { return '<th colspan="3" class="c-yr y' + ((stage.grades.indexOf(g)) + 1) + '">' + unit + g + '</th>'; }).join('') + '</tr></thead>';
      var body = vals.map(function (v, vi) {
        var cells = grades.map(function (g) {
          var ps = cat.practices.filter(function (p) { return p.value === v.id && p.grade === g; }).sort(function (a, b) { return a.seq - b.seq; });
          return ps.map(function (p) { return '<td class="c-pr y' + (stage.grades.indexOf(g) + 1) + '">' + (codes ? '<span class="pcode">(' + esc(p.code) + ')</span>' : '') + esc(p.text) + '</td>'; }).join('');
        }).join('');
        return '<tr>' + (vi === 0 ? '<th rowspan="' + vals.length + '" class="c-el">(' + esc(el.code) + ')<br>' + esc(el.name) + '</th>' : '') +
          '<th class="c-val">(' + esc(v.id.slice(2)) + ')<br>' + esc(v.name) + '</th>' + cells + '</tr>';
      }).join('');
      return '<section class="section cat-sheet"><h2 class="cat-title">' + esc(title) + '</h2><p class="scroll-hint" aria-hidden="true">Leret ke kiri/kanan untuk melihat seluruh jadual.</p><div class="tablewrap scroll-frame" tabindex="0" role="region" aria-label="' + esc(title) + '"><table class="cat">' + head + '<tbody>' + body + '</tbody></table></div></section>';
    }).join('');
  }

  // ------------------------------------------------------------ Rancangan Tahunan (templat GBK slaid 12; 48 baris)
  var RT = { d: null, items: [], dirty: false, sel: {}, tab: 'E1', codes: true, grade: 0 };
  var ETARGET = { E1: 12, E2: 9, E3: 12, E4: 9 };
  window.addEventListener('beforeunload', function (e) { if (S.route === 'rancangan-tahunan' && RT.dirty) { e.preventDefault(); e.returnValue = ''; } });
  PAGES['rancangan-tahunan'] = function (m) { RT.m = m; RT.mod = false; rtLoad({}); };
  function rtLoad(o) {
    var y = S.years ? S.years.selected : 0;
    var pp = { year: y, grade: o.grade || RT.grade || 0, planId: o.planId || '' };
    call('plan.load', pp).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(RT.m, r) : errorBox(r);
      if (!pp.planId) rcAlias('plan.load', pp, { year: y, grade: r.grade, planId: '' });
      RT.d = r; RT.grade = r.grade; RT.dirty = false; RT.sel = {};
      RT.items = r.items.map(function (it) { return { month: it.month, week: it.week, code: it.code, budget: it.budget === '' ? '' : String(it.budget), source: it.source }; });
      RT.codes = r.plan ? r.plan.showCodes : true;
      RT.P = {}; r.catalog.practices.forEach(function (p) { RT.P[p.code] = p; });
      RT.E = {}; r.catalog.elements.forEach(function (e) { RT.E[e.code] = e.name; });
      RT.V = {}; r.catalog.values.forEach(function (v) { RT.V[v.id] = v.name; });
      // 6B-a (E5): tiada rancangan bagi gred → sahkan Kumpulan A/B (sekali), kemudian rancangan lalai dicipta sekali oleh pelayan.
      if (!r.plan && !r.readOnly && !r.expired && r.takwim && !o.noAuto) return rtAutoDefault(r);
      rtRender();
    });
  }
  function rtAutoDefault(r) {
    var make = function () {
      content('<div class="section"><p class="muted">Mencipta rancangan lalai ' + esc(r.gradeLabel) + ' ' + r.year + '…</p></div>');
      return call('plan.ensureDefault', { year: r.year, grade: r.grade }, { write: true }).then(function (x) {
        if (!x.ok) { toast(x.message || 'Rancangan lalai tidak dapat dicipta.'); return rtLoad({ grade: r.grade, noAuto: true }); }
        if (x.created) toast('Rancangan lalai ' + r.gradeLabel + ' ' + r.year + ' dicipta, mula Minggu 2. Semak dan ubah suai sebelum dimuktamadkan.');
        rtLoad({ grade: r.grade, noAuto: true });
      });
    };
    if (r.takwim.groupConfirmed) return make();
    rtGroupDialog(r.takwim.group, true).then(function (ok) { if (ok) make(); else rtLoad({ grade: r.grade, noAuto: true }); });
  }
  /** Dialog pengesahan Kumpulan A/B (PD-6B-5). Pulang Promise<boolean>. Tidak mengubah rancangan sedia ada (D5). */
  function rtGroupDialog(cur, first) {
    var gs = RT.d && RT.d.takwim && RT.d.takwim.groups;
    return new Promise(function (resolve) {
      var opt = function (g, label, hint) {
        return '<label class="radio-card"><input type="radio" name="grp" value="' + g + '"' + (cur === g ? ' checked' : '') + '> <b>' + label + '</b><br><span class="small muted">' + hint + '</span></label>';
      };
      openModal('<h2>Sahkan kumpulan takwim sekolah anda</h2>' +
        '<p>' + (first ? 'Sebelum rancangan lalai dicipta, sahkan kumpulan takwim persekolahan sekolah anda. ' : '') + 'Kumpulan menentukan tarikh minggu persekolahan dalam Rancangan Tahunan dan cadangan tarikh borang. Cadangan berdasarkan negeri sekolah: <b>Kumpulan ' + esc(cur) + '</b>.</p>' +
        '<form id="grpf"><div class="form-alert hidden" role="alert"></div>' + opt('A', 'Kumpulan A', esc(grpDesc(gs, 'A'))) +
        opt('B', 'Kumpulan B', esc(grpDesc(gs, 'B'))) +
        '<p class="small muted">Boleh ditukar kemudian dalam Profil Guru. Rancangan sedia ada tidak diubah secara automatik.</p>' +
        '<div class="modal-actions"><button type="button" class="btn" id="grpc">' + (first ? 'Kemudian' : 'Batal') + '</button><button type="submit" class="btn primary">Sahkan</button></div></form>');
      $('#grpc').onclick = function () { closeModal(); resolve(false); };
      $('#grpf').onsubmit = function (e) {
        e.preventDefault();
        var sel = $('input[name=grp]:checked', e.target); if (!sel) return;
        var btn = $('button[type=submit]', e.target); busy(btn, true);
        call('profile.calendarGroup', { group: sel.value }, { write: true }).then(function (x) {
          busy(btn, false);
          if (!x.ok) return showErrors(e.target, x);
          closeModal(); toast('Kumpulan ' + x.group + ' disahkan.' + (x.warning ? ' ' + x.warning : '')); resolve(true);
        });
      };
    });
  }
  function rtTakwimHtml() {
    var tk = RT.d.takwim, p = RT.d.plan; if (!tk) return '';
    var head = tk.confirmed ? 'Takwim ' + RT.d.year + ' disahkan · <b>Kumpulan ' + esc(tk.group) + '</b>' + (tk.groupConfirmed ? '.' : ' (belum disahkan).')
      : '<b>Takwim ' + RT.d.year + ' belum disahkan.</b> ' + (tk.start ? 'Susunan asas: Januari M' + tk.start + ' hingga November M' + (tk.start + 1) + '. ' : '') + 'Tarikh minggu dipaparkan selepas takwim disahkan.';
    if (tk.start) head += ' Mula PPK: <b>Minggu ' + tk.start + '</b>' + (tk.confirmed && tk.startDates && tk.startDates[tk.start - 1] ? ' (' + esc(dateMs(tk.startDates[tk.start - 1])) + ')' : '') + '.';
    var simpan = (tk.reserve || []).filter(function (x) { return RT.items.filter(function (it) { return it.month === x.month && it.week === x.week; }).length < 2; });
    var res = simpan.length ? ' Minggu simpanan (tidak dicetak): ' + simpan.map(function (x) { return esc(RT.d.months[x.month - 1]) + ' M' + x.week + ' (' + esc(ddmm(x.from)) + '–' + esc(ddmm(x.to)) + ')'; }).join(', ') + '.' : '';
    var can = !RT.d.readOnly && !RT.d.expired && p && RT.d.isLatest && (rtEditable() || p.status === 'FINAL'); // 6B-b: hanya dalam mod ubah suai; rancangan Muktamad boleh disusun semula sebagai Draf baharu (PD-9-37)
    return '<div class="section noprint rt-takwim' + (tk.confirmed ? '' : ' warnbox') + '"><p class="small">' + head + res + '</p><div class="toolbar">' + acts('', [
      !RT.d.readOnly && !RT.d.expired ? { id: 'rt-grp', label: tk.groupConfirmed ? 'Tukar kumpulan' : 'Sahkan kumpulan' } : null,
      can && tk.reflow ? { id: 'rt-reflow', label: 'Susun semula ikut takwim', rare: true } : null,
      can ? { id: 'rt-reset', label: 'Susun semula: pilih minggu mula', rare: true } : null]) + '</div></div>';
  }
  function ddmm(iso) { var x = String(iso || '').split('-'); return x.length === 3 ? x[2] + '.' + x[1] : ''; }
  /** Mula PBK: Minggu 1 atau Minggu 2 (cadangan pemilik 4(a)). d = dua tarikh minggu persekolahan pertama, jika takwim disahkan. */
  function rtStartHtml(d, cur) {
    return '<fieldset class="rt-start"><legend>Mula PPK</legend>' + [[2, 'Minggu 2', 'selepas minggu pertama persekolahan'], [1, 'Minggu 1', 'minggu pertama persekolahan']].map(function (x) {
      return '<label class="radio-card"><input type="radio" name="mula" value="' + x[0] + '"' + (x[0] === cur ? ' checked' : '') + '> <b>' + x[1] + '</b> <span class="small muted">' + x[2] + (d && d[x[0] - 1] ? ', mulai ' + esc(dateMs(d[x[0] - 1])) : '') + '</span></label>'; }).join('') + '</fieldset>';
  }
  function rtResetModal(mode) {
    var d = RT.d, p = d.plan, reflow = mode === 'REFLOW';
    openModal('<h2>' + (reflow ? 'Susun semula ikut takwim' : 'Susun semula Rancangan Tahunan') + '</h2>' +
      '<p>Satu <b>versi baharu (Draf)</b> rancangan ' + esc(d.gradeLabel) + ' ' + d.year + ' akan dicipta dengan 42 amalan mengikut susunan modul' + (reflow || d.takwim.confirmed ? ' pada minggu persekolahan takwim ' + d.year : ' (susunan asas)') + '. ' +
      'Versi semasa kekal sebagai <b>Diganti</b> dan boleh dibuka semula. Anggaran peruntukan yang anda isi dan susunan sendiri tidak dibawa ke versi baharu.</p>' + rtStartHtml(d.takwim.startDates, 2) +
      '<div class="modal-actions"><button class="btn" id="mclose">Batal</button><button class="btn primary" id="mok">Cipta versi baharu</button></div>');
    $('#mclose').onclick = closeModal;
    $('#mok').onclick = function () {
      var b = $('#mok'); busy(b, true);
      call('plan.resetDefault', { year: d.year, planId: p.id, baseVersion: p.version, mode: mode, start: Number($('input[name=mula]:checked').value) }, { write: true }).then(function (r) {
        closeModal(); if (!r.ok) return toast(r.message || 'Ralat.');
        toast('Rancangan baharu (Draf) dicipta.'); RT.dirty = false; rtLoad({ grade: d.grade, noAuto: true });
      });
    };
  }
  function rtCoverage() {
    var placed = {}, by = { E1: 0, E2: 0, E3: 0, E4: 0 }, n = 0, missing = [];
    RT.items.forEach(function (it) { placed[it.code] = (placed[it.code] || 0) + 1; });
    RT.d.catalog.practices.forEach(function (p) { if (placed[p.code]) { n++; by[p.element]++; } else missing.push(p); });
    return { placed: placed, by: by, n: n, total: RT.d.catalog.practices.length, missing: missing };
  }
  var PST = UI.STATUS.plan;
  var PSRC = { OWN: 'Susunan sendiri', COPY_PREVIOUS_YEAR: 'Salinan', IMPORT_FILE: 'Import', DEFAULT_MODULE: 'Lalai mengikut susunan modul' };
  /** Pilihan versi: status dan tarikh (tiada nombor versi). Dua label yang sama dibezakan dengan masa. */
  function rtVerLabel(v, all) {
    var at = function (x) { return (x.status === 'DRAFT' ? '' : x.finalisedAt) || x.updatedAt; }, lab = function (x, f) { return (PST[x.status] || [x.status])[0] + (at(x) ? ' · ' + f(at(x)) : ''); };
    var a = lab(v, fmtDate); return all.filter(function (x) { return lab(x, fmtDate) === a; }).length > 1 ? lab(v, fmtTs) : a;
  }
  /** Rancangan lalai yang sudah disimpan oleh guru: pelayan menukar sumber item daripada DEFAULT kepada TEACHER. */
  function rtOwnNow(p) { return p.source === 'DEFAULT_MODULE' && (p.own || (RT.d.items || []).some(function (it) { return it.source && it.source !== 'DEFAULT'; })); }
  /** Asal rancangan. Rujukan tersimpan ("TAKWIM v1 B", "Salinan rancangan 2026, versi 2") mengandungi nombor dalaman yang tidak dipaparkan. */
  function rtSource(p) {
    if (rtOwnNow(p)) return PSRC.OWN;
    var s = PSRC[p.source] || p.source, r = String(p.sourceRef || ''), g = /^TAKWIM v\d+ ([AB])(?: M2)?$/.exec(r);
    if (p.source === 'DEFAULT_MODULE') return s + (g ? ' · Kumpulan ' + g[1] : '');
    r = r.replace(/, versi \d+$/, ''); return !r ? s : /^Salinan/.test(r) ? r : s + ': ' + r;
  }
  // 6B-b (tambahan pemilik A): mod paparan (lalai) / mod ubah suai. Panel kiri, Letak, × dan medan suntingan hanya dalam mod ubah suai.
  function rtCanEdit() { return !!(RT.d && RT.d.editable && !RT.d.expired); }
  /** 10A: pakej tamat — lihat, cetak dan padam sahaja. Pelayan menolak tambah/sunting; lencana ini menerangkan sebabnya. */
  var ENDED = '<span class="badge warn">Pakej tamat — baca sahaja</span>';
  function rtEditable() { return rtCanEdit() && !!RT.mod; }
  function rtRender() {
    var d = RT.d, p = d.plan, ed = rtEditable();
    var no = d.readOnly || d.expired, ro = d.readOnly ? '<span class="badge">Tahun lepas — baca sahaja (boleh dicetak)</span>' : d.expired ? ENDED : '';
    var st = p ? (PST[p.status] || [p.status, '']) : null;
    content('<div class="section rt-head noprint"><div class="toolbar">' +
      '<select id="rt-grade" aria-label="Tahun/tingkatan">' + d.grades.map(function (g) {
        return '<option value="' + g.grade + '"' + (g.grade === d.grade ? ' selected' : '') + '>' + esc(g.label) + (g.plan ? ' — ' + (PST[g.plan.status] || [''])[0] + ' · ' + g.plan.coverage + '/42' : ' — belum ada') + '</option>';
      }).join('') + '</select>' +
      (d.versions.length ? '<select id="rt-ver" aria-label="Versi">' + d.versions.map(function (v) {
        return '<option value="' + esc(v.id) + '"' + (p && v.id === p.id ? ' selected' : '') + '>' + esc(rtVerLabel(v, d.versions)) + '</option>';
      }).join('') + '</select>' : '') +
      (st ? '<span class="badge ' + st[1] + '">' + st[0] + '</span>' : '') + ro +
      (p ? '<span class="small muted">' + esc(rtSource(p)) + (p.importFileName ? ': ' + esc(p.importFileName) : '') + '</span>' : '') +
      '<span class="flex1"></span><span id="rt-dirty" class="badge warn hidden">Perubahan belum disimpan</span></div>' +
      '<div class="toolbar rt-actions">' +
      acts(ed ? '<button class="btn primary sm" id="rt-save">Simpan</button>' : rtCanEdit() ? '<button class="btn primary sm" id="rt-mod">Ubah suai rancangan</button>'
        : !no && p && p.status === 'FINAL' && d.isLatest ? '<button class="btn sm full" id="rt-newver">Buka semula untuk suntingan</button>' : !no && !p ? '<button class="btn primary sm" id="rt-create">Mula rancangan ' + esc(d.gradeLabel) + ' ' + d.year + '</button>' : '', [
        ed ? { id: 'rt-done', label: 'Selesai' } : null, rtCanEdit() ? { id: 'rt-final', label: 'Muktamadkan' } : null,
        !no && d.previous && (!p || ed) ? { id: 'rt-copy', label: 'Salin rancangan ' + d.previous.year, rare: !!p } : null,
        !no && (!p || ed || (p.status === 'FINAL' && d.isLatest)) ? { id: 'rt-import', label: 'Import CSV', rare: !!p } : null,
        p && d.canExport ? { id: 'rt-csv', label: 'Eksport CSV', rare: true } : null, p && d.canExport ? { id: 'rt-print', label: 'Cetak', rare: ed } : null,
        p && d.canExport && !isPhone() ? { id: 'rt-pdf', label: 'Muat turun PDF', rare: true } : null]) +
      '<label class="toggle"><input type="checkbox" id="rt-codes"' + (RT.codes ? ' checked' : '') + '> Papar kod amalan</label>' +
      '</div></div>' +
      rtDraftNote() + rtTakwimHtml() +
      '<div class="section rt-cov noprint" id="rt-cov"></div>' +
      (p ? '<div class="rt-body' + (ed ? '' : ' view') + '">' + (ed ? '<div class="section rt-left" id="rt-left"></div>' : '') + '<div class="section rt-right"><div class="rt-hint small muted" id="rt-hint"></div><p class="scroll-hint" aria-hidden="true">Leret ke kiri/kanan untuk melihat seluruh jadual.</p><div class="tablewrap scroll-frame" tabindex="0" role="region" aria-label="Grid Rancangan Tahunan"><table class="rt-grid" id="rt-grid"></table></div></div></div>'
        : '<div class="section empty">' + icon('menu-rpt') + '<h2>Tiada rancangan ' + esc(d.gradeLabel) + ' ' + d.year + '</h2><p class="muted">Rancangan: 12 bulan × Minggu 1–4.</p></div>'));
    rtRenderCov();
    if (p) { rtRenderLeft(); rtRenderGrid(); }
    rtBind();
  }
  /** 8C (keputusan pemilik 24 Dis 2026): nota draf; hilang apabila muktamad. Ayat "mengikut susunan modul" hanya bagi rancangan lalai. Tidak dicetak. */
  function rtDraftNote() {
    var p = RT.d.plan; if (!p || !rtCanEdit()) return '';
    return '<div class="alert info noprint" id="rt-draf">' + (p.source === 'DEFAULT_MODULE' && !rtOwnNow(p) ? 'Rancangan Tahunan ini telah disediakan sebagai draf mengikut susunan modul.' : 'Rancangan Tahunan ini masih draf.') +
      ' Anda boleh mengubah suai atau memuktamadkannya.</div>';
  }
  function rtMarkDirty() { RT.dirty = true; var b = $('#rt-dirty'); if (b) b.classList.remove('hidden'); rtRenderCov(); }
  function rtRenderCov() {
    var box = $('#rt-cov'); if (!box) return;
    var c = rtCoverage(), pct = c.total ? Math.round(c.n * 100 / c.total) : 0;
    box.innerHTML = '<div class="cov-top"><div><span class="small muted">Liputan amalan</span><div class="kpi">' + c.n + '/' + c.total + '</div></div>' +
      '<div class="cov-els">' + ['E1', 'E2', 'E3', 'E4'].map(function (e) {
        var ok = c.by[e] === ETARGET[e];
        return '<div class="cov-el"><span class="small"><b>' + e + '</b> ' + esc(RT.E[e] || '') + '</span><span class="badge ' + (ok ? 'ok' : 'warn') + '">' + c.by[e] + '/' + ETARGET[e] + '</span>' +
          '<div class="bar"><span class="bar-f" data-w="' + Math.round(c.by[e] * 100 / ETARGET[e]) + '"></span></div></div>';
      }).join('') + '</div></div><div class="bar big"><span class="bar-f" data-w="' + pct + '"></span></div>' +
      (c.missing.length ? '<details class="cov-miss"><summary><span class="badge warn">Amaran</span> ' + c.missing.length + ' amalan belum dirancang. Setiap amalan perlu dirancang sekurang-kurangnya sekali setahun.</summary><ul>' +
        c.missing.map(function (p) { return '<li>' + (RT.codes ? '<span class="pcode">(' + esc(p.code) + ')</span> ' : '') + esc(p.text) + '</li>'; }).join('') + '</ul></details>'
        : (c.total ? '<p class="small ok-t">Semua ' + c.total + ' amalan telah dirancang.</p>' : '')) + rtImplHtml(c);
    setWidths(box);
  }
  /** FR-RTH-12 (Iterasi 3): liputan dirancang berbanding dilaksanakan (borang Lengkap, versi semasa, semua kelas gred ini). Tidak dicetak. */
  function rtImplHtml(c) {
    var im = RT.d.implemented; if (!im) return '';
    var codes = im.codes || {}, n = 0, by = { E1: 0, E2: 0, E3: 0, E4: 0 };
    RT.d.catalog.practices.forEach(function (p) { if (codes[p.code]) { n++; by[p.element]++; } });
    var rows = UI.table({ caption: 'Liputan dirancang berbanding dilaksanakan', rows: RT.d.catalog.practices, mob: function (p) {
      var n = RT.items.filter(function (it) { return it.code === p.code; }).length, x = codes[p.code];
      return { t: (RT.codes ? '<span class="pcode">' + esc(p.code) + '</span> ' : '') + esc(p.text), s: [n ? 'Dirancang ' + n + ' kali' : '', x ? 'Dilaksanakan ' + x.n + ' borang' : 'Belum dilaksanakan'], b: n ? '' : '<span class="badge warn">Belum dirancang</span>' };
    }, cols: [
      { label: 'Amalan', w: 50, html: function (p) { return (RT.codes ? '<span class="pcode">' + esc(p.code) + '</span> ' : '') + esc(p.text); } },
      { label: 'Dirancang (Bulan/Minggu)', w: 22, html: function (p) { var pl = RT.items.filter(function (it) { return it.code === p.code; }).map(function (it) { return UI.MON[it.month - 1] + ' M' + it.week; }); return pl.length ? esc(pl.join(', ')) : '<span class="badge warn">Belum</span>'; } },
      { label: 'Dilaksanakan', html: function (p) { var x = codes[p.code]; return x ? x.n + ' borang · terakhir <span class="nowrap">' + esc(dateMs(x.last)) + '</span>' : '<span class="muted">—</span>'; } }] });
    return '<div class="cov-impl"><div class="cov-top"><div><span class="small muted">Dilaksanakan (borang Lengkap)</span><div class="kpi">' + n + '/' + c.total + '</div></div>' +
      '<div class="small muted">' + ['E1', 'E2', 'E3', 'E4'].map(function (e) { return e + ' ' + by[e] + '/' + ETARGET[e]; }).join(' · ') +
      '<br>Kelas: ' + (im.classes.length ? im.classes.map(function (k) { return esc(k.label); }).join(', ') : 'tiada kelas ' + esc(RT.d.gradeLabel)) + '</div></div>' +
      '<div class="bar big"><span class="bar-f impl" data-w="' + (c.total ? Math.round(n * 100 / c.total) : 0) + '"></span></div>' +
      '<details class="cov-miss"><summary>Liputan dirancang berbanding dilaksanakan (' + c.total + ' amalan)</summary>' + rows + '</details></div>';
  }
  function rtRenderLeft() {
    var box = $('#rt-left'); if (!box) return;
    var c = rtCoverage(), ed = rtEditable();
    var vals = RT.d.catalog.values.filter(function (v) { return v.element === RT.tab; });
    box.innerHTML = '<div class="tabs" role="tablist">' + ['E1', 'E2', 'E3', 'E4'].map(function (e) {
      return '<button class="tab' + (e === RT.tab ? ' on' : '') + '" role="tab" aria-selected="' + (e === RT.tab) + '" data-tab="' + e + '">' + e + ' ' + esc(RT.E[e] || '') + ' <span class="small">' + c.by[e] + '/' + ETARGET[e] + '</span></button>';
    }).join('') + '</div>' +
      (ed ? '<p class="small muted">Tandakan amalan, kemudian tekan <b>Letak</b> pada baris Bulan/Minggu. Satu amalan boleh diletakkan pada lebih daripada satu baris.</p>' : '') +
      vals.map(function (v) {
        var ps = RT.d.catalog.practices.filter(function (p) { return p.value === v.id; });
        return '<div class="vgrp"><h3>(' + esc(v.id.slice(2)) + ') ' + esc(v.name) + '</h3>' + ps.map(function (p) {
          var n = c.placed[p.code] || 0;
          return '<label class="pr' + (n ? '' : ' unplanned') + '">' + (ed ? '<input type="checkbox" data-sel="' + esc(p.code) + '"' + (RT.sel[p.code] ? ' checked' : '') + '>' : '') +
            '<span class="pr-t">' + (RT.codes ? '<span class="pcode">(' + esc(p.code) + ')</span> ' : '') + esc(p.text) + '</span>' +
            '<span class="badge ' + (n ? 'ok' : 'warn') + '">' + (n ? n + ' baris' : 'Belum') + '</span></label>';
        }).join('') + '</div>';
      }).join('');
    $all('[data-tab]', box).forEach(function (b) { b.onclick = function () { RT.tab = b.dataset.tab; rtRenderLeft(); }; });
    $all('[data-sel]', box).forEach(function (cb) { cb.onchange = function () { if (cb.checked) RT.sel[cb.dataset.sel] = true; else delete RT.sel[cb.dataset.sel]; rtHint(); }; });
    rtHint();
  }
  function rtHint() {
    var h = $('#rt-hint'); if (!h) return;
    var n = Object.keys(RT.sel).length;
    h.innerHTML = rtEditable() ? (n ? '<b>' + n + ' amalan dipilih.</b> Tekan <b>Letak</b> pada baris. <button class="linkbtn" id="rt-clear">Kosongkan pilihan</button>' : 'Pilih amalan di panel kiri untuk diletakkan.') : '';
    var cl = $('#rt-clear'); if (cl) cl.onclick = function () { RT.sel = {}; rtRenderLeft(); };
    $all('.rt-grid [data-place]').forEach(function (b) { b.disabled = !n; });
  }
  function rtRenderGrid() {
    var t = $('#rt-grid'); if (!t) return;
    var ed = rtEditable(), months = RT.d.months;
    var showRm = ed || RT.items.some(function (it) { return it.budget !== '' && it.budget !== undefined; });
    var t0 = $('.rt-right'); if (t0) t0.classList.toggle('rt-view', !ed);
    var html = '<thead><tr><th>Bulan</th><th>Minggu</th><th>Elemen teras · Nilai · Senarai amalan</th>' + (showRm ? '<th>Anggaran (RM)</th>' : '') + (ed ? '<th></th>' : '') + '</tr></thead><tbody>';
    for (var m = 1; m <= 12; m++) for (var w = 1; w <= RT.d.weeksPerMonth; w++) {
      var cell = [];
      RT.items.forEach(function (it, i) { if (it.month === m && it.week === w) cell.push(i); });
      html += '<tr class="' + (w === RT.d.weeksPerMonth ? 'mend' : '') + '">' + (w === 1 ? '<th rowspan="' + RT.d.weeksPerMonth + '" class="rt-month">' + esc(months[m - 1]) + '</th>' : '') +
        '<td class="rt-wk">' + w + rtWkInfo(m, w) + '</td><td class="rt-cell">' + cell.map(function (i) {
          var it = RT.items[i], p = RT.P[it.code] || {};
          return '<div class="chip ' + esc((p.element || '').toLowerCase()) + '"><div class="chip-t">' + (RT.codes ? '<span class="pcode">(' + esc(it.code) + ')</span> ' : '') + esc(p.text || it.code) + '</div>' +
            '<div class="chip-sub small">' + esc(RT.E[p.element] || '') + ' · ' + esc(RT.V[p.value] || '') + '</div>' +
            (ed ? '<button type="button" class="chip-x" data-rm="' + i + '" aria-label="Buang amalan ' + esc(it.code) + ' daripada ' + esc(months[m - 1]) + ' minggu ' + w + '">×</button>' : '') + '</div>';
        }).join('') + '</td>' + (!showRm ? '' : '<td class="rt-rm">' + cell.map(function (i) {
          var it = RT.items[i];
          return ed ? '<input type="text" inputmode="decimal" class="rm-in" data-budget="' + i + '" value="' + esc(it.budget) + '" aria-label="Anggaran RM ' + esc(it.code) + '" placeholder="0.00">'
            : '<div class="rm-v">' + (it.budget !== '' && it.budget !== undefined ? Number(it.budget).toFixed(2) : '') + '</div>';
        }).join('') + '</td>') +
        (ed ? '<td class="rt-act"><button type="button" class="btn sm" data-place="' + m + '|' + w + '" aria-label="Letak amalan dipilih pada ' + esc(months[m - 1]) + ' minggu ' + w + '">Letak</button></td>' : '') + '</tr>';
    }
    t.innerHTML = html + '</tbody>';
    $all('[data-rm]', t).forEach(function (b) { b.onclick = function () { RT.items.splice(Number(b.dataset.rm), 1); rtMarkDirty(); rtRenderGrid(); rtRenderLeft(); }; });
    $all('[data-budget]', t).forEach(function (inp) {
      inp.oninput = function () {
        var v = inp.value.trim(); RT.items[Number(inp.dataset.budget)].budget = v;
        inp.setAttribute('aria-invalid', v && !/^\d{1,7}(\.\d{1,2})?$/.test(v) ? 'true' : 'false'); rtMarkDirty();
      };
    });
    $all('[data-place]', t).forEach(function (b) {
      b.onclick = function () {
        var mw = b.dataset.place.split('|').map(Number), added = 0, full = false;
        Object.keys(RT.sel).forEach(function (code) {
          if (RT.items.some(function (it) { return it.month === mw[0] && it.week === mw[1] && it.code === code; })) return;
          if (RT.items.filter(function (it) { return it.month === mw[0] && it.week === mw[1]; }).length >= 6) { full = true; return; }
          RT.items.push({ month: mw[0], week: mw[1], code: code, budget: '', source: 'TEACHER' }); added++;
        });
        if (full) toast('Maksimum 6 amalan bagi satu minggu.');
        if (!added) return full ? null : toast('Amalan dipilih sudah ada pada baris ini.');
        RT.items.sort(function (a, c) { return a.month - c.month || a.week - c.week; });
        rtMarkDirty(); rtRenderGrid(); rtRenderLeft();
      };
    });
    rtHint();
  }
  /** Julat tarikh minggu / Cuti / simpanan bagi sel (skrin sahaja; cetakan rasmi tidak berubah — KP17). */
  function rtWkInfo(m, w) {
    var tk = RT.d.takwim; if (!tk || !tk.confirmed) return '';
    var k = m + '-' + w, c = tk.cells[k];
    if (tk.holiday.indexOf(k) >= 0) return '<div class="rt-dates"><span class="badge">Cuti</span></div>';
    return c ? '<div class="rt-dates small muted">' + (c.from ? esc(ddmm(c.from)) + '–' + esc(ddmm(c.to)) : '') + (c.reserve ? '<br><span class="badge" title="Minggu kedua dalam baris ini">+ ' + esc(ddmm(c.reserve.from)) + '</span>' : '') + '</div>' : '';
  }
  function rtConfirmLeave() { return RT.dirty ? UI.confirm({ title: 'Perubahan belum disimpan', body: 'Perubahan belum disimpan akan hilang.', ok: 'Teruskan' }) : Promise.resolve(true); }
  function rtBind() {
    var d = RT.d, p = d.plan;
    var g = $('#rt-grade'); if (g) g.onchange = function () { var to = Number(g.value); rtConfirmLeave().then(function (ok) { if (!ok) { g.value = d.grade; return; } RT.dirty = false; RT.mod = false; rtLoad({ grade: to }); }); };
    var v = $('#rt-ver'); if (v) v.onchange = function () { var to = v.value; rtConfirmLeave().then(function (ok) { if (!ok) { v.value = p.id; return; } RT.dirty = false; RT.mod = false; rtLoad({ grade: d.grade, planId: to }); }); };
    var cd = $('#rt-codes'); if (cd) cd.onchange = function () { RT.codes = cd.checked; if (rtEditable()) rtMarkDirty(); else rtRenderCov(); rtRenderLeft(); rtRenderGrid(); };
    var sv = $('#rt-save'); if (sv) sv.onclick = function () { busy(sv, true, 'Menyimpan…'); rtSave().then(function () { busy(sv, false); }); };
    var md = $('#rt-mod'); if (md) md.onclick = function () { RT.mod = true; rtRender(); };
    var dn = $('#rt-done'); if (dn) dn.onclick = function () {
      (RT.dirty ? rtSave() : Promise.resolve(true)).then(function (ok) { if (ok === false) return; RT.mod = false; RT.sel = {}; rtRender(); });
    };
    var fi = $('#rt-final'); if (fi) fi.onclick = rtFinalize;
    var nv = $('#rt-newver'); if (nv) nv.onclick = function () {
      busy(nv, true); call('plan.newVersion', { year: d.year, planId: p.id, baseVersion: p.version }, { write: true }).then(function (r) {
        busy(nv, false); if (!r.ok) return toast(r.message || 'Ralat.'); toast('Rancangan dibuka semula sebagai draf.'); rtLoad({ grade: d.grade });
      });
    };
    var gb = $('#rt-grp'); if (gb) gb.onclick = function () { rtConfirmLeave().then(function (ok) { if (!ok) return; rtGroupDialog(d.takwim.group, false).then(function (x) { if (x) { RT.dirty = false; rtLoad({ grade: d.grade, noAuto: true }); } }); }); };
    var rs = $('#rt-reset'); if (rs) rs.onclick = function () { rtConfirmLeave().then(function (ok) { if (ok) rtResetModal('RESET'); }); };
    var rf = $('#rt-reflow'); if (rf) rf.onclick = function () { rtConfirmLeave().then(function (ok) { if (ok) rtResetModal('REFLOW'); }); };
    var cr = $('#rt-create'); if (cr) cr.onclick = function () {
      busy(cr, true); call('plan.create', { year: d.year, grade: d.grade }, { write: true }).then(function (r) {
        busy(cr, false); if (!r.ok) return toast(r.message || 'Ralat.'); rtLoad({ grade: d.grade });
      });
    };
    var cp = $('#rt-copy'); if (cp) cp.onclick = function () {
      var go2 = function () {
        busy(cp, true); return call('plan.copyPrevious', { year: d.year, grade: d.grade, replace: !!p, baseVersion: p ? p.version : undefined }, { write: true }).then(function (r) {
          busy(cp, false); if (!r.ok) return toast(r.message || 'Ralat.');
          toast(r.copied + ' item disalin' + (r.unmapped.length ? '; ' + r.unmapped.length + ' tidak dapat dipetakan: ' + r.unmapped.join(', ') : '.')); rtLoad({ grade: d.grade });
        });
      };
      if (!p) return go2();
      openModal('<h2>Salin rancangan ' + d.previous.year + '</h2><p>Semua item dalam Draf semasa akan <b>diganti</b> dengan item rancangan ' + esc(d.gradeLabel) + ' ' + d.previous.year + '.</p>' +
        '<div class="modal-actions"><button class="btn" id="mclose">Batal</button><button class="btn primary" id="mok">Ganti semua item</button></div>');
      $('#mclose').onclick = closeModal; $('#mok').onclick = function () { closeModal(); go2(); };
    };
    var im = $('#rt-import'); if (im) im.onclick = rtImport;
    var cs = $('#rt-csv'); if (cs) cs.onclick = function () {
      call('plan.exportCsv', { year: d.year, planId: p.id }).then(function (r) { if (!r.ok) return toast(r.message || 'Ralat.'); download(r.fileName, r.csv); });
    };
    if (kunciCetak(['#rt-print', '#rt-pdf'])) return;
    if ($('#rt-print') && !RT.dirty) printPre('plan.print', { year: d.year, planId: p.id }, p.version);
    ['#rt-print', '#rt-pdf'].forEach(function (id, pdf) { var pr = $(id); if (pr) pr.onclick = function () {
      if (RT.dirty) return toast('Simpan perubahan dahulu sebelum mencetak.');
      busy(pr, true, 'Menyediakan cetakan…'); printData('plan.print', { year: d.year, planId: p.id }, p.version).then(function (r) { busy(pr, false); if (!r.ok) return toast(r.message || 'Ralat.'); printPlan(r, RT.codes, !!pdf); });
    }; });
  }
  /** wait: tunggu jawapan pelayan (Muktamadkan). Tanpa wait: simpan optimistik (C4) — UI terus "Disimpan"; gagal → kembali "belum disimpan" + ralat. */
  function rtSave(wait) {
    var d = RT.d, p = d.plan;
    var bad = RT.items.filter(function (it) { return it.budget && !/^\d{1,7}(\.\d{1,2})?$/.test(String(it.budget).trim()); });
    if (bad.length) { toast('Anggaran RM tidak sah pada ' + bad.length + ' item (nombor ≥ 0, 2 tempat perpuluhan).'); return Promise.resolve(false); }
    var codes = RT.codes, items = RT.items.map(function (it) { return { month: it.month, week: it.week, code: it.code, budget: it.budget, source: it.source }; });
    var payload = function () { return { year: d.year, planId: p.id, baseVersion: p.version, showCodes: codes, items: items }; };
    p.own = true;
    var badge = function (show) { var b = $('#rt-dirty'); if (b && RT.d === d) b.classList.toggle('hidden', !show); };
    var fail = function (r) {
      p.own = false; if (RT.d === d) { RT.dirty = true; badge(true); }
      toast((wait ? '' : 'Rancangan Tahunan TIDAK disimpan: ') + (r.code === 'CONFLICT' ? 'Rancangan telah dikemas kini di sesi lain. Muat semula halaman.' : (r.message || 'Ralat.')));
    };
    if (wait) {
      return call('plan.save', payload, { write: true }).then(function (r) {
        if (!r.ok) { fail(r); return false; }
        p.version = r.version; RT.dirty = false; badge(false);
        toast('Disimpan. Liputan ' + r.coverage.count + '/' + r.coverage.total + '.'); return true;
      });
    }
    RT.dirty = false; badge(false);
    var c = rtCoverage(); toast('Disimpan. Liputan ' + c.n + '/' + c.total + '.');
    optimistic('plan.save', payload, function (r) { p.version = r.version; }, fail, { p: payload(), key: 'plan|' + p.id, id: p.id, label: 'Rancangan Tahunan ' + (d.gradeLabel || '') + ' ' + d.year, buka: function () { go('rancangan-tahunan'); } });
    return Promise.resolve(true);
  }
  function rtFinalize() {
    var c = rtCoverage();
    openModal('<h2>Muktamadkan rancangan</h2>' + (c.n < c.total ? '<div class="alert warn">' + (c.total - c.n) + ' amalan belum dirancang (liputan ' + c.n + '/' + c.total + ').</div>' : '<div class="alert ok">Liputan lengkap ' + c.n + '/' + c.total + '.</div>') +
      '<p>Rancangan Muktamad tidak boleh disunting, tetapi masih digunakan untuk pra-isi borang. Jika perlu mengubahnya kelak, tekan <b>Buka semula untuk suntingan</b>; versi muktamad ini kekal disimpan.</p>' +
      '<div class="modal-actions"><button class="btn" id="mclose">Batal</button><button class="btn primary" id="mok">Simpan dan muktamadkan</button></div>');
    $('#mclose').onclick = closeModal;
    $('#mok').onclick = function () {
      busy($('#mok'), true);
      (RT.dirty ? rtSave(true) : whenIdle().then(function () { return true; })).then(function (ok) {
        if (!ok) { closeModal(); return; }
        return call('plan.finalize', { year: RT.d.year, planId: RT.d.plan.id, baseVersion: RT.d.plan.version }, { write: true }).then(function (r) {
          closeModal(); if (!r.ok) return toast(r.message || 'Ralat.'); toast('Rancangan dimuktamadkan.'); rtLoad({ grade: RT.d.grade });
        });
      });
    };
  }
  function rtTemplateCsv() {
    var d = RT.d, ex = d.catalog.practices.slice(0, 3);
    var lines = ['FormatVersion,SchoolLevel,Grade,PlanYear,Month,WeekInMonth,PracticeCode,BudgetMYR'];
    ex.forEach(function (p, i) { lines.push(['KARIS-RTH-1', d.level, d.grade, d.year, i + 1, 1, p.code, ''].join(',')); });
    return lines.join('\r\n') + '\r\n';
  }
  function rtImport() {
    var d = RT.d, p = d.plan;
    openModal('<h2>Import CSV (format KARIS-RTH-1)</h2><p class="small muted">Lajur: FormatVersion, SchoolLevel, Grade, PlanYear, Month (1–12 atau nama bulan), WeekInMonth (1–4), PracticeCode, BudgetMYR (pilihan). ' +
      'Fail eksport KARIS boleh diimport semula. XLSX belum disokong. Saiz maksimum 1 MB.</p>' +
      '<p class="ph"><button type="button" class="linkbtn" data-px="imtpl">Muat turun templat</button></p><div class="field"><label for="imf">Fail CSV</label><input type="file" id="imf" accept=".csv,text/csv"></div>' +
      (p && p.status === 'DRAFT' ? field({ name: 'mode', label: 'Cara import ke Draf sedia ada', type: 'select', value: 'replace', options: [{ value: 'replace', label: 'Ganti semua item' }, { value: 'fillEmpty', label: 'Tambah ke minggu kosong sahaja' }] }) : '') +
      (p && p.status === 'FINAL' ? '<div class="alert info">Rancangan Muktamad tidak diubah: import membuka versi draf baharu.</div>' : '') +
      '<div id="impres"></div><div class="modal-actions"><button class="btn sm dk" id="imtpl">Muat turun templat</button><span class="flex1"></span><button class="btn" id="mclose">Batal</button>' +
      '<button class="btn" id="imprev">Pratonton</button><button class="btn primary" id="imok" disabled>Sahkan import</button></div>', true);
    var text = '', fname = '';
    $('#mclose').onclick = closeModal;
    $('#imtpl').onclick = function () { download('templat-KARIS-RTH-1-' + d.level + d.grade + '.csv', rtTemplateCsv()); };
    $('#imprev').onclick = function () {
      var f = $('#imf').files[0];
      if (!f) return toast('Pilih fail CSV.');
      if (f.size > 1024 * 1024) return toast('Saiz fail melebihi 1 MB.');
      busy($('#imprev'), true);
      readText(f).then(function (t) {
        text = t; fname = f.name;
        return call('plan.import', { year: d.year, grade: d.grade, csv: text, fileName: fname, commit: false });
      }).then(function (r) {
        busy($('#imprev'), false);
        var box = $('#impres');
        if (!r.ok) { box.innerHTML = '<div class="alert err">' + esc((r.errors && (r.errors.file || r.errors.grade)) || r.message) + '</div>'; $('#imok').disabled = true; return; }
        var s = r.summary, rej = r.rows.filter(function (x) { return !x.ok || x.warning; });
        box.innerHTML = '<div class="alert ' + (s.rowsRejected ? 'warn' : 'ok') + '">Dibaca ' + s.rowsRead + ' · diterima ' + s.rowsImported + ' · ditolak ' + s.rowsRejected + '. Baris yang ditolak tidak diimport.</div>' +
          (rej.length ? UI.table({ caption: 'Baris ditolak atau beramaran', rows: rej, mob: function (x) { return { t: esc(x.ok ? x.warning : x.reason), s: ['Baris ' + esc(x.line), esc(x.code)], b: x.ok ? '<span class="badge warn">Amaran</span>' : '<span class="badge err">Ditolak</span>' }; }, cols: [
            { label: 'Baris', w: 10, num: true, html: function (x) { return esc(x.line); } },
            { label: 'Kod', w: 20, html: function (x) { return '<span class="pcode">' + esc(x.code) + '</span>'; } },
            { label: 'Bulan · Minggu', w: 18, prio: 2, html: function (x) { return esc(x.month) + ' · ' + esc(x.week); } },
            { label: 'Sebab / amaran', html: function (x) { return x.ok ? '<span class="badge warn">Amaran</span> ' + esc(x.warning) : '<span class="badge err">Ditolak</span> ' + esc(x.reason); } }] }) : '');
        $('#imok').disabled = !s.rowsImported;
      });
    };
    $('#imok').onclick = function () {
      (RT.dirty ? UI.confirm({ title: 'Perubahan belum disimpan', body: 'Perubahan belum disimpan akan hilang jika import diteruskan.', ok: 'Teruskan' }) : Promise.resolve(true)).then(function (ok) { if (ok) rtDoImport(); });
    };
    var rtDoImport = function () {
      busy($('#imok'), true);
      var mode = $('#f-mode') ? $('#f-mode').value : 'replace';
      call('plan.import', { year: d.year, grade: d.grade, csv: text, fileName: fname, commit: true, mode: mode, baseVersion: p ? p.version : undefined }, { write: true }).then(function (r) {
        busy($('#imok'), false);
        if (!r.ok) { $('#impres').innerHTML = '<div class="alert err">' + esc((r.errors && r.errors.file) || r.message) + '</div>'; return; }
        closeModal(); toast('Import selesai: ' + r.summary.rowsImported + ' item.'); rtLoad({ grade: d.grade });
      });
    };
  }

  // 8A.1 — cetakan satu halaman. Telefon/Safari: @page dan jidar CSS tidak dipatuhi sepenuhnya dan pelayar menambah pengepala/kaki sendiri,
  // jadi kelas print-mob memakai kotak selamat (potret 225 mm, landskap 138 mm; lihat app.css). Dokumen mengalir (rancangan, panduan,
  // ringkasan) dikecilkan secukupnya sahaja; desktop tidak berubah jika kandungan sudah muat satu halaman.
  /** Chrome (desktop dan Android) mematuhi @page dan tidak perlu kotak selamat; semua pelayar iOS ialah WebKit. */
  function printMobile() {
    var n = navigator, u = n.userAgent || '';
    return /iPhone|iPad|iPod|Android.*Firefox/i.test(u) || (/Macintosh/.test(u) && n.maxTouchPoints > 1) || (/Safari\//.test(u) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(u));
  }
  /** Bahagian terakhir + nota + kaki KARIS sentiasa bersama: tiada halaman yang hanya mengandungi baris kaki. */
  function printTail(doc, sel) {
    var a = $all(sel, doc), last = a[a.length - 1], t = document.createElement('div'); if (!last) return;
    var top = last; while (top.parentNode !== doc) top = top.parentNode;
    t.className = 'p-blk'; var n = top.nextSibling; doc.appendChild(t); t.appendChild(last);
    while (n && n !== t) { var x = n.nextSibling; t.appendChild(n); n = x; }
  }
  // 8A.2 — PDF vektor dalam peranti (js/pdf.js; tiada data keluar dari peranti, tiada salinan disimpan). Telefon/tablet: Cetak → panel PDF.
  // Desktop: Cetak → dialog cetak pelayar seperti biasa; "Muat turun PDF" → fail terus. Gagal atau aksara di luar set → cetakan biasa dengan mesej.
  function isPhone() { var n = navigator; return /iPhone|iPad|iPod|Android/i.test(n.userAgent || '') || (/Macintosh/.test(n.userAgent || '') && n.maxTouchPoints > 1); }
  function pdfName(parts) { return 'KARIS-' + parts.map(function (x) { return String(x === undefined || x === null ? '' : x).replace(/[^A-Za-z0-9.]+/g, '-').replace(/^-+|-+$/g, ''); }).filter(Boolean).join('-') + '.pdf'; }
  var pdfReady = null;
  function pdfLoad() {
    if (!pdfReady) pdfReady = ['js/pdf-glif.js', 'js/pdf.js'].reduce(function (p, u) { return p.then(function () { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = u + '?v=' + CFG.APP_VERSION; s.onload = ok; s.onerror = function () { s.remove(); no(new Error('muat ' + u)); }; document.head.appendChild(s); }); }); }, Promise.resolve())
      .catch(function (e) { pdfReady = null; throw e; });
    return pdfReady;
  }
  function pdfSave(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000); }
  function pdfFail(kind, e) { // sandaran: tidak pernah menghilangkan aksara secara senyap
    var t = (e && e.tiada) || [];
    openModal('<h2>PDF tidak dapat dijana</h2><p>' + (t.length ? 'Dokumen ini mengandungi aksara yang belum disokong dalam PDF: <b>' + esc(t.slice(0, 5).join(' ')) + '</b>' + (t.length > 5 ? ' dan ' + (t.length - 5) + ' lagi' : '') + '.' : 'Peranti ini tidak dapat menjana PDF.') +
      ' Gunakan cetakan biasa; semua kandungan akan dicetak.</p><div class="modal-actions"><button type="button" class="btn" id="pdf-x">Tutup</button><button type="button" class="btn primary" id="pdf-biasa">Cetakan biasa</button></div>');
    $('#pdf-x').onclick = closeModal; $('#pdf-biasa').onclick = function () { closeModal(); printNow(kind); };
  }
  function pdfPanel(kind, name) {
    var phone = isPhone(), html = $('#print-root').innerHTML, tok = S.token, panel = null;
    if (phone) {
      openModal('<h2>Dokumen PDF</h2><p id="pdf-st" role="status">Menyediakan PDF…</p><div class="modal-actions pdf-act"><button type="button" class="btn" id="pdf-x">Tutup</button></div>'); panel = $('#pdf-st'); $('#pdf-x').onclick = closeModal;
    } else toast('Menyediakan PDF…');
    var hidup = function () { return tok === S.token && (!phone || (panel && document.contains(panel))); }; // panel ditutup atau sesi bertukar: hasil dibuang
    return pdfLoad().then(function () { return KarisPdf.jana(html, kind, name); }).then(function (o) {
      if (!hidup()) return;
      if (!phone) { pdfSave(o.blob, name); toast('PDF dimuat turun.'); return; }
      var file = null, n = navigator, app = n.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
      try { file = new File([o.blob], name, { type: 'application/pdf' }); if (!n.canShare || !n.canShare({ files: [file] })) file = null; } catch (e) { file = null; }
      var share = function () { n.share({ files: [file] }).catch(function (e) { if (e && e.name === 'AbortError') return; toast('Panel kongsi tidak dapat dibuka.' + (app ? '' : ' Gunakan "Muat turun PDF".')); }); };
      panel.innerHTML = '<b>' + esc(name) + '</b><br><span class="small muted">' + o.halaman + ' halaman A4</span>';
      $('.pdf-act').insertAdjacentHTML('beforebegin', '<div class="pdf-btns">' + (file ? '<button type="button" class="btn primary" id="pdf-kongsi">Cetak atau kongsi</button>' : '') + '<button type="button" class="btn' + (file ? '' : ' primary') + '" id="pdf-turun">Muat turun PDF</button></div>' +
        '<p class="small muted">' + (file ? 'Dalam panel kongsi, pilih Cetak atau Simpan ke Fail. ' : '') + 'Cetak pada skala 100%.</p>');
      if (file) $('#pdf-kongsi').onclick = share;
      // Aplikasi skrin utama iOS: pautan muat turun boleh menggantikan skrin aplikasi, jadi simpanan dibuat melalui panel kongsi ("Simpan ke Fail").
      $('#pdf-turun').onclick = function () { if (file && app && /iPhone|iPad|iPod|Macintosh/.test(n.userAgent)) return share(); pdfSave(o.blob, name); };
      $('#pdf-' + (file ? 'kongsi' : 'turun')).focus({ preventScroll: true });
    }).catch(function (e) { if (hidup()) pdfFail(kind, e); });
  }
  /** Titik masuk semua cetakan dokumen. pdf = butang "Muat turun PDF" (desktop). */
  function doPrint(kind, name, pdf) { return pdf || isPhone() ? pdfPanel(kind, name) : printNow(kind); }
  function printNow(kind) {
    if ($('#print-root .lk-word') && document.fonts && !document.fonts.check('900 12px "Inter Tebal"', 'A')) { // fon huruf berongga mesti sedia sebelum dialog cetak
      var lagi = function () { printGo(kind); }; document.fonts.load('900 12px "Inter Tebal"', 'A').then(lagi, lagi); return;
    }
    printGo(kind);
  }
  function printGo(kind) {
    var b = document.body, mob = printMobile();
    var cls = ['printing'].concat(kind ? ['printing-' + kind] : [], mob ? ['print-mob'] : []);
    // @page tanpa nama: enjin yang mengabaikan halaman bernama tetap mendapat orientasi dan jidar yang betul. insertRule, bukan <style>: CSP menyekat gaya sebaris.
    var sh = document.styleSheets[0], pg = null;
    if (mob) try { pg = sh.cssRules[sh.insertRule('@page { size: A4 ' + (kind && kind !== 'sk' ? 'portrait' : 'landscape') + '; margin: 8mm 10mm; }', sh.cssRules.length)]; } catch (e) { pg = null; }
    b.classList.add.apply(b.classList, cls);
    var done = function () {
      b.classList.remove.apply(b.classList, cls); window.removeEventListener('afterprint', done);
      for (var i = pg ? sh.cssRules.length - 1 : -1; i >= 0; i--) if (sh.cssRules[i] === pg) { sh.deleteRule(i); break; }
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () { window.print(); }, 50);
  }

  /** Cetakan: TEPAT templat GBK slaid 12 — 48 baris; tiada tarikh, tiada Minggu 5, tiada "Cuti". A4 landskap (css @page). */
  function printPlan(r, codes, pdf) {
    var P = {}, E = {}, V = {};
    r.catalog.practices.forEach(function (p) { P[p.code] = p; });
    r.catalog.elements.forEach(function (e) { E[e.code] = e.name; });
    r.catalog.values.forEach(function (v) { V[v.id] = v.name; });
    // 8A.1 (keputusan pemilik 24 Dis 2026): teks tidak dikecilkan; dua bahagian (Januari–Jun, Julai–Disember), setiap satu bermula di halaman baharu
    // dengan maklumat sekolah dan pengepala jadual sendiri. Satu <tbody> bagi setiap bulan supaya bulan tidak terpotong.
    var h = r.header, half = ['', ''], rows;
    for (var m = 1; m <= 12; m++) { rows = ''; for (var w = 1; w <= r.weeksPerMonth; w++) {
      var its = r.items.filter(function (it) { return it.month === m && it.week === w; });
      var col = function (fn) { return its.map(function (it) { return '<div class="pl">' + fn(it, P[it.code] || {}) + '</div>'; }).join(''); };
      rows += '<tr' + (w === 1 ? ' class="mstart"' : '') + '>' + (w === 1 ? '<td rowspan="' + r.weeksPerMonth + '" class="p-mon">' + esc(r.months[m - 1].toUpperCase()) + '</td>' : '') +
        '<td class="p-wk">' + w + '</td>' +
        '<td>' + col(function (it, p) { return esc(E[p.element] || ''); }) + '</td>' +
        '<td>' + col(function (it, p) { return esc(V[p.value] || ''); }) + '</td>' +
        '<td>' + col(function (it, p) { return (codes ? '(' + esc(it.code) + ') ' : '') + esc(p.text || it.code); }) + '</td>' +
        '<td class="p-rm">' + col(function (it) { return it.budget !== '' && it.budget !== undefined ? Number(it.budget).toFixed(2) : ''; }) + '</td></tr>';
    } half[m <= 6 ? 0 : 1] += '<tbody>' + rows + '</tbody>'; }
    var root = $('#print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.innerHTML = half.map(function (body) { return '<table class="ptable"><thead><tr class="p-title"><th colspan="6">RANCANGAN TAHUNAN PROGRAM PEMBENTUKAN KARAKTER</th></tr><tr class="p-head"><th colspan="6">' + esc(h.schoolName) + ' · ' + esc(h.gradeLabel) + ' · ' + h.year + '</th></tr>' +
      '<tr class="p-cols"><th class="p-mon">BULAN</th><th class="p-wk">MINGGU</th><th>ELEMEN TERAS</th><th>NILAI</th><th>SENARAI AMALAN</th><th class="p-rm">ANGGARAN PERUNTUKAN (RM)</th></tr></thead>' +
      body + '<tfoot><tr><td colspan="6" class="p-foot"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="14" height="14"> Dijana melalui KARIS</td></tr></tfoot></table>'; }).join('');
    doPrint('', pdfName(['Rancangan', String(h.gradeLabel).replace(/\s+/g, ''), h.year]), pdf);
  }

  // ------------------------------------------------------------ Iterasi 3: Pengurusan Kelas, Jadual Sesi, Borang Pelaksanaan Aktiviti
  var MONTHS_MS = ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember'];
  /** Ringkasan jadual, sama seperti scheduleSummary_ di pelayan (ujian unit membandingkan kedua-duanya). */
  function jdRingkas(S0) {
    if (!S0.length) return 'Jadual belum ditetapkan';
    var j = function (t) { var p = t.split(':'); return Number(p[0]) + '.' + p[1]; }, a = S0[0];
    return S0.map(function (x) { return DAYS_MS[x.day]; }).join(', ') + ' · ' + (S0.every(function (x) { return x.start === a.start && x.end === a.end; }) ? j(a.start) + '-' + j(a.end) : 'masa berbeza') + ' · ' + S0.reduce(function (n, x) { return n + toMin(x.end) - toMin(x.start); }, 0) + ' minit seminggu';
  }
  var DAYS_MS = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'];
  var FST = UI.STATUS.form;
  function yearSel() { return S.years ? S.years.selected : 0; }
  function dateMs(iso) { return UI.date(iso); }
  function timeMs(a, b) { var f = function (t) { var p = String(t || '').split(':'); return p.length === 2 ? Number(p[0]) + '.' + p[1] : ''; }; return a && b ? f(a) + '-' + f(b) : '-'; }
  function toMin(t) { var p = String(t || '').split(':'); return p.length === 2 ? Number(p[0]) * 60 + Number(p[1]) : NaN; }
  function cellOf(iso) { var p = String(iso || '').split('-').map(Number); if (p.length !== 3 || !p[2]) return null; var d = p[2]; return { month: p[1], week: d <= 7 ? 1 : d <= 14 ? 2 : d <= 21 ? 3 : 4 }; }
  function weekday(iso) { var p = String(iso).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); }
  function elOf(code) { var m = /E([1-4])N/.exec(String(code || '')); return m ? 'E' + m[1] : ''; }
  /** Nama elemen ikut templat ("Berdaya Tahan"), walaupun katalog menyimpan huruf besar. */
  function tcase(t) { return String(t || '').toLowerCase().replace(/(^|\s)\S/g, function (c) { return c.toUpperCase(); }); }
  function stBadge(st) { var b = FST[st] || [st, '']; return '<span class="badge ' + b[1] + '">' + esc(b[0]) + '</span>'; }

  // ---------- Dashboard: Sesi hari ini, Borang Draf, Liputan dirancang / dilaksanakan
  function todayCard(f) {
    if (!f || !f.canForm) return '';
    var out = '<div class="card fcard">' + cardHead('menu-rekod-pelaksanaan', 'Sesi hari ini', f.isCurrentYear && !(f.todaySessions === null && S.copy) ? esc(dayShort(f.today)) : '');
    if (!f.isCurrentYear) out += '<p class="small muted">Pilih tahun semasa untuk melihat sesi hari ini.</p>';
    else {
      if (f.todaySessions === null && S.copy) out += '<p class="small muted">Jadual hari ini sedang dikemas kini…</p>'; // salinan hari lain
      else if (!f.todaySessions || !f.todaySessions.length) {
        out += '<p class="small">' + (f.classCount ? 'Tiada sesi dijadualkan hari ini.' : 'Belum ada kelas. Cipta kelas dan jadual sesi dahulu.') + '</p>' + (f.classCount ? '' : '<button class="btn sm" data-go="kelas">Pengurusan Kelas</button>');
      } else {
        out += f.todaySessions.map(function (x) {
          return '<div class="pc-row"><div class="pc-top"><b>' + esc(x.label) + '</b><span class="small muted">' + esc(x.time) + (x.practice ? ' · ' + esc(x.practice) : '') + '</span>' +
            (x.form ? '<span class="pc-n">' + stBadge(x.form.status) + '</span>' : '') + '</div>' +
            (x.form ? '<button class="btn sm" data-form="' + esc(x.form.id) + '">Buka borang</button>' : '<button class="btn primary sm" data-newform="' + esc(x.classId) + '">Isi borang</button>') + '</div>';
        }).join('');
      }
    }
    out += '</div>';
    return out;
  }
  function formCards(f, noToday) {
    if (!f) return '';
    var out = noToday ? '' : todayCard(f);
    if (f.canForm) {
      out += '<div class="card fcard">' + cardHead('menu-rekod-pelaksanaan', 'Borang draf', '<b>' + f.drafts.count + '</b>') + (f.drafts.count ?
        f.drafts.items.map(function (x) { return '<div class="pc-row"><button class="linkbtn" data-form="' + esc(x.id) + '">' + esc(dateMs(x.date)) + ' · ' + esc(x.label) + ' · ' + esc(x.practice) + (x.amend ? ' (pindaan)' : '') + '</button></div>'; }).join('')
        : '<p class="small muted">Tiada borang Draf.</p>') + '<button class="btn sm" data-go="borang">Senarai borang</button></div>';
    }
    if (f.coverage && f.coverage.length) {
      out += '<div class="card plancard">' + cardHead('menu-analitik-statistik', 'Liputan amalan', '42 amalan') + f.coverage.map(function (c) {
        return '<div class="pc-row"><div class="pc-top"><b>' + esc(c.label) + '</b></div>' +
          '<div class="small muted">Dirancang: ' + (c.planned === null ? 'tiada rancangan' : c.planned + '/42') + '</div><div class="bar"><span class="bar-f" data-w="' + Math.round((c.planned || 0) * 100 / 42) + '"></span></div>' +
          '<div class="small muted">Dilaksanakan (borang Lengkap): ' + c.implemented + '/42</div><div class="bar"><span class="bar-f impl" data-w="' + Math.round(c.implemented * 100 / 42) + '"></span></div></div>';
      }).join('') + '</div>';
    }
    return out;
  }
  function bindFormCards() {
    $all('[data-form]').forEach(function (b) { b.onclick = function () { openForm(b.dataset.form); }; });
    $all('[data-newform]').forEach(function (b) { b.onclick = function () { newForm(b.dataset.newform); }; });
  }

  // ---------- 6B-b: dashboard ikut peranan PBK (F1–F3). Paparan sahaja: PbkRole bukan kebenaran (PD-6B-14); data guru sendiri.
  /** PD-6B-17: ringkasan pelayar untuk e-mel amaran SA — dilaporkan oleh pelayar, tidak disahkan; tiada simpanan klien. */
  function browserHint() {
    try {
      var n = navigator, ua = n.userAgent || '', d = n.userAgentData, b = '', os = '';
      if (d && d.brands && d.brands.length) {
        var br = d.brands.filter(function (x) { return !/Not|Chromium/i.test(x.brand); })[0] || d.brands[0];
        b = br.brand + ' ' + br.version; os = d.platform || '';
      }
      if (!b) { var m = /(Edg|OPR|SamsungBrowser|Firefox|Chrome|Version)\/(\d+)/.exec(ua); if (m) b = ({ Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[m[1]] || m[1]) + ' ' + m[2]; }
      if (!os) os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
      var mob = d && typeof d.mobile === 'boolean' ? d.mobile : /Mobi/.test(ua);
      return [b, os, mob ? 'mudah alih' : 'desktop'].filter(Boolean).join(' · ').slice(0, 80);
    } catch (e) { return ''; }
  }
  function pbkField(roles, val) {
    return field({ name: 'pbkRole', label: 'Peranan dalam PPK', type: 'select', value: val || 'GAB',
      options: (roles || []).map(function (r) { return { value: r.code, label: r.name + ' (' + r.code + ')' }; }),
      info: '<p>Menentukan susun atur dashboard sahaja. Bukan kebenaran sistem dan tidak memberi akses kepada data guru lain.</p>' });
  }
  var DM = { m: 0, d: null, role: null };
  var DM_MON = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];
  var DM_MONTHS = ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember'];
  var DM_ST = { DONE: ['\u2714', 'Lengkap', 'ok'], DRAFT: ['\u25d4', 'Draf', 'warn'], NONE: ['\u25cb', 'Belum', 'none'] };
  function stMark(st) { var x = DM_ST[st] || DM_ST.NONE; return '<span class="dm-st ' + x[2] + '"><span aria-hidden="true">' + x[0] + '</span> ' + x[1] + '</span>'; }
  function basisText(b) { return /^TAKWIM/.test(b || '') ? 'Ikut takwim disahkan' : 'Takwim belum disahkan: minggu dikira ikut tarikh'; }
  function roleTop(r) {
    if (!r || r.lama) return '';
    if (r.error) return '<div class="alert warn">' + esc(r.error) + '</div>';
    return r.pbkRole === 'GAB' ? weekCard(r.week) : monthSection(r);
  }
  function weekCard(w) {
    var hd = function (right) { return '<div class="section dash-week" role="region" aria-label="Minggu ini">' + cardHead('menu-rpt', 'Minggu ini', right, 'h2'); }, h = hd('');
    if (!w || w.locked) return h + '<p class="small muted">Amalan dirancang dipaparkan selepas langganan aktif.</p><button class="btn sm" data-go="pakej">Lihat pakej</button></div>';
    if (w.notCurrent) return h + '<p class="small muted">Pilih tahun semasa untuk melihat amalan minggu ini.</p></div>';
    if (w.holiday) return h + '<p><b>Minggu cuti — tiada amalan dirancang.</b></p><p class="small muted">' + esc(basisText(w.basis)) + '</p></div>';
    h = hd(esc(w.monthName + ' M' + w.week));
    h += '<p class="small muted">' + esc((w.range ? dateMs(w.range.from) + (w.range.to !== w.range.from ? ' – ' + dateMs(w.range.to) : '') + ' · ' : '') + basisText(w.basis)) + '</p>';
    if (w.reserve) return h + '<p><b>Minggu simpanan</b> — tiada amalan baharu dirancang minggu ini.</p></div>';
    if (!w.hasPlans) return h + '<p class="small">Belum ada Rancangan Tahunan.</p><button class="btn sm" data-go="rancangan-tahunan">Cipta rancangan</button></div>';
    if (w.startsOn) return h + '<p><b>PPK bermula pada Minggu 2</b> (' + esc(dateMs(w.startsOn)) + ').</p></div>';
    if (!w.grades.length) return h + '<p class="small">Tiada amalan dirancang bagi minggu ini dalam Rancangan Tahunan anda.</p></div>';
    return h + '<div class="dw-grades">' + w.grades.map(function (g) {
      return '<div class="dw-grade"><h3>' + esc(g.label) + '</h3>' + g.items.map(function (it) {
        var act = !w.canForm ? '' : g.classes.length ? '<div class="actions">' + g.classes.map(function (k) {
          return '<button class="btn primary sm" data-slotform="' + esc(k.id) + '" data-item="' + esc(it.id) + '">Isi Borang Laporan' + (g.classes.length > 1 ? ' · ' + esc(k.label) : '') + '</button>';
        }).join(' ') + '</div>' : '<p class="small muted">Cipta kelas ' + esc(g.label) + ' untuk mengisi borang.</p>';
        return '<div class="dw-item"><div class="dw-top"><b>' + esc(it.code) + '</b><span class="small muted">' + esc(it.element) + '</span>' + stMark(it.status) + '</div>' +
          (it.text ? '<p class="small dw-text">' + esc(it.text) + '</p>' : '') + act + '</div>';
      }).join('') + '</div>';
    }).join('') + '</div></div>';
  }
  function monthSection(r) {
    var m = r.month;
    var h = '<div class="section dash-month" role="region" aria-label="Bulan ini"><div class="dm-head"><h2>' + icon('menu-analitik-statistik') + 'Bulan ini</h2>';
    if (!m || m.locked) return h + '</div><p class="small muted">Amalan dirancang dipaparkan selepas langganan aktif.</p><button class="btn sm" data-go="pakej">Lihat pakej</button></div>';
    DM.d = m; DM.role = r; if (!DM.m || DM.y !== m.year) { DM.m = m.currentMonth; DM.y = m.year; }
    h += '<div class="dm-ctl"><select id="dm-month" aria-label="Bulan">' + DM_MONTHS.map(function (n, i) {
      return '<option value="' + (i + 1) + '"' + (i + 1 === DM.m ? ' selected' : '') + '>' + n + ' ' + m.year + '</option>'; }).join('') + '</select>' +
      (r.canPrint && m.grades.length ? '<button class="btn sm" id="dm-print">Cetak ringkasan bulan</button>' + (isPhone() ? '' : '<button class="btn sm dk" id="dm-pdf">Muat turun PDF</button>') : '') + '</div></div>' +
      '<p class="small muted">' + esc(r.pbkRoleName) + ' · data anda sendiri sahaja · ' + esc(basisText(m.basis)) + '</p>';
    if (!m.grades.length) return h + '<p class="small">Belum ada Rancangan Tahunan.</p><button class="btn sm" data-go="rancangan-tahunan">Cipta rancangan</button></div>';
    return h + '<div id="dm-body">' + monthBody() + '</div>' + monthGrid(m) + '</div>';
  }
  function monthBody() {
    var m = DM.d, mi = DM.m;
    return '<div class="dm-grades">' + m.grades.map(function (g) {
      var mo = g.months[mi - 1];
      return '<div class="dm-grade"><h3>' + esc(g.label) + ' <span class="small muted">' + mo.done + '/' + mo.planned + ' dilaksanakan</span></h3>' + mo.cells.map(function (c) {
        var lab = '<span class="dm-w">M' + c.week + '</span>', lab5 = '<span class="dm-w" title="Minggu ke-5 bulan ini">M5</span>';
        if (c.holiday) return '<div class="dm-cell hol">' + lab + '<span class="muted">Cuti</span></div>';
        if (!c.items.length) return '<div class="dm-cell">' + lab + '<span class="muted">—</span>' + (c.reserve ? '<span class="small muted">simpanan</span>' : '') + '</div>';
        return c.items.map(function (it) {
          return '<div class="dm-cell">' + (it.w5 ? lab5 : lab) + '<b>' + esc(it.code) + '</b>' + stMark(it.status) + (c.reserve ? '<span class="small muted">+ simpanan</span>' : '') + '</div>';
        }).join('');
      }).join('') + '</div>';
    }).join('') + '</div>';
  }
  function monthGrid(m) {
    var lv = m.grades.length && /^Tingkatan/.test(m.grades[0].label) ? 'Tingkatan' : 'Tahun';
    return '<div class="table-wrap dm-gridwrap" tabindex="0" role="region" aria-label="Kemajuan ikut ' + lv + '"><table class="dm-grid"><caption class="small muted">Kemajuan ikut ' + lv +
      ': amalan dilaksanakan (borang Lengkap) / dirancang setiap bulan</caption><thead><tr><th scope="col">' + lv + '</th>' +
      DM_MON.map(function (n, i) { return '<th scope="col"' + (i + 1 === DM.m ? ' class="cur"' : '') + '>' + n + '</th>'; }).join('') + '<th scope="col">Jumlah</th><th scope="col">Elemen</th></tr></thead><tbody>' +
      m.grades.map(function (g) {
        var b = g.byElement || {};
        return '<tr><th scope="row">' + esc(g.label) + '</th>' + g.months.map(function (mo, i) {
          return '<td' + (i + 1 === DM.m ? ' class="cur"' : '') + '>' + (mo.planned ? mo.done + '/' + mo.planned : '<span class="muted">·</span>') + '</td>';
        }).join('') + '<td><b>' + g.implemented + '/' + g.total + '</b></td><td class="small">' +
          ['E1', 'E2', 'E3', 'E4'].map(function (e) { return e + ' ' + (b[e] || 0) + '/' + m.target[e]; }).join(' · ') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      // Telefon: 12 bulan dalam grid 4 × 3 (tiada skrol mendatar)
      '<div class="dm-mini" role="group" aria-label="Kemajuan ikut ' + lv + '"><h3>Kemajuan ikut ' + lv + '</h3><p class="small muted">Dilaksanakan / dirancang setiap bulan</p>' + m.grades.map(function (g) {
        var b = g.byElement || {};
        return '<section class="dm-g"><div class="dm-gh"><b>' + esc(g.label) + '</b><span>Jumlah <b>' + g.implemented + '/' + g.total + '</b></span></div><ul>' + g.months.map(function (mo, i) {
          return '<li data-mm="' + (i + 1) + '"' + (i + 1 === DM.m ? ' class="cur"' : '') + '><span>' + DM_MON[i] + '</span><b>' + (mo.planned ? mo.done + '/' + mo.planned : '—') + '</b></li>'; }).join('') + '</ul>' +
          '<p class="small dm-e">' + ['E1', 'E2', 'E3', 'E4'].map(function (e) { return '<span>' + e + ' ' + (b[e] || 0) + '/' + m.target[e] + '</span>'; }).join('') + '</p></section>'; }).join('') + '</div>';
  }
  function shortcutCard(r) {
    var gb = r && r.pbkRole && r.pbkRole !== 'GAB';
    var row = function (route, ic, label) { return '<li><button type="button" class="sc-row" data-go="' + route + '">' + icon(ic) + '<span>' + label + '</span></button></li>'; };
    return '<div class="card">' + cardHead('kumpulan-b-perancangan', 'Pintasan') + '<ul class="sc-list">' + row('rancangan-tahunan', 'menu-rpt', 'Rancangan Tahunan') +
      row('bank-aktiviti', 'menu-bank-aktiviti', 'Bank Aktiviti') + row('bank-lembaran-kerja', 'menu-bank-lembaran-kerja', 'Bank Lembaran Kerja') +
      (gb ? row('katalog', 'kumpulan-b-perancangan', 'Katalog Amalan') : '') + '</ul></div>';
  }
  function bindRoleBlock(r) {
    $all('[data-slotform]').forEach(function (b) { b.onclick = function () { newForm(b.dataset.slotform, '', b.dataset.item); }; });
    var sel = $('#dm-month');
    if (sel) sel.onchange = function () {
      DM.m = Number(sel.value); $('#dm-body').innerHTML = monthBody();
      $all('.dm-grid .cur').forEach(function (x) { x.classList.remove('cur'); });
      $all('.dm-grid tr').forEach(function (tr) { var c = tr.children[DM.m]; if (c) c.classList.add('cur'); });
      $all('[data-mm]').forEach(function (x) { x.classList.toggle('cur', Number(x.dataset.mm) === DM.m); });
    };
    if (kunciCetak(['#dm-print', '#dm-pdf'])) return;
    if ($('#dm-print')) $('#dm-print').onclick = function () { printMonth(DM.m); };
    if ($('#dm-pdf')) $('#dm-pdf').onclick = function () { printMonth(DM.m, true); };
  }
  function printMonth(month, pdf) {
    var b = $(pdf ? '#dm-pdf' : '#dm-print'); if (b) b.disabled = true;
    call('dash.monthPrint', { month: month }).then(function (r) {
      if (b) b.disabled = false;
      if (!r.ok) return toast(r.message || 'Ringkasan tidak dapat dijana.');
      var root = $('#print-root');
      if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
      var stTxt = { DONE: 'Lengkap', DRAFT: 'Draf', NONE: 'Belum' };
      root.innerHTML = '<div class="rb-doc"><div class="rb-label">' + esc(r.label) + '</div>' +
        '<h1 class="rb-h">Ringkasan Pelaksanaan Bulanan — ' + esc(r.monthName + ' ' + r.year) + '</h1>' +
        '<p class="rb-meta">' + esc(r.teacherName) + ' · ' + esc(r.pbkRoleName) + (r.schoolName ? '<br>' + esc(r.schoolName) : '') + '<br>' + esc(basisText(r.basis)) + '</p>' +
        r.grades.map(function (g) {
          return '<div class="p-blk"><h2 class="rb-g">' + esc(g.label) + ' — ' + g.done + '/' + g.planned + ' dilaksanakan bulan ini · ' + g.implemented + '/' + g.total + ' setahun</h2>' +
            '<table class="rb-t"><thead><tr><th>Minggu</th><th>Amalan</th><th>Pernyataan amalan</th><th>Status</th></tr></thead><tbody>' +
            g.rows.map(function (x) {
              return '<tr><td>M' + (x.w5 ? 5 : x.week) + (x.reserve ? ' (simpanan)' : '') + '</td><td>' + esc(x.code || (x.holiday ? 'Cuti' : '—')) + '</td><td>' + esc(x.text) + '</td><td>' + esc(stTxt[x.status] || '') + '</td></tr>';
            }).join('') + '</tbody></table></div>';
        }).join('') +
        '<p class="rb-note">Lengkap = ada borang Lengkap bagi amalan ini dalam tahun ' + r.year + '; Draf = borang masih Draf; Belum = tiada borang. Data guru ini sahaja; tiada data murid.</p>' +
        '<div class="rb-foot"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="12" height="12"> ' + esc(r.label) + ' · Dijana melalui KARIS pada ' + esc(r.generatedAt) + '</div></div>';
      printTail(root.firstChild, '.p-blk');
      doPrint('rb', pdfName(['Ringkasan', r.monthName, r.year]), pdf);
    });
  }

  // ------------------------------------------------------------ Iterasi 9A: Senarai Murid, profil asas, cetakan (pakej Medium dan Premium)
  // Nama murid berada dalam memori halaman sahaja (RC). Teks yang ditampal atau fail CSV dibaca di sini; HANYA nama dihantar ke pelayan.
  // Simpan, arkib dan padam menunggu jawapan pelayan (PD-9-21: tidak optimistik; butang dikunci semasa menunggu).
  var SM = { d: null, cls: '', q: '', st: 'ACTIVE', id: '' };
  var STU_BAN = [[/kad pengenalan|my ?kid|my ?kad|sijil lahir|\bno\.? ?(kp|ic|k\/p)\b|\b(kp|ic|nric)\b/i, 'nombor pengenalan'], [/alamat|address|poskod/i, 'alamat'], [/tel|phone|h\/?p\b|bimbit|whatsapp/i, 'telefon'], [/lahir|birth|dob|umur/i, 'tarikh lahir'],
    [/bapa|ibu|penjaga|waris|parent/i, 'ibu bapa atau penjaga'], [/e-?mel|e-?mail/i, 'e-mel'], [/jantina|gender|sex/i, 'jantina'], [/kaum|bangsa|race|etnik/i, 'kaum'], [/agama|relig/i, 'agama'], [/sihat|penyakit|oku|health|alahan/i, 'kesihatan']];
  /** Peraturan yang sama dengan pelayan (SvcMurid.js stuNameNorm_ dan stuNameError_); ujian unit membandingkan kedua-duanya. */
  function stuNorm(v) { return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\ufeff]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function stuErr(n) {
    if (!n) return 'Isi nama murid.';
    if (n.length > 100) return 'Nama melebihi 100 aksara.';
    if (/@/.test(n)) return 'Mengandungi e-mel. Isi nama sahaja.';
    if (/\d(?:[\s\-\/.]?\d){7,}/.test(n)) return 'Mengandungi nombor panjang. Isi nama sahaja.';
    if (/\b(jalan|jln|lorong|lrg|poskod|persiaran)\b/i.test(n) || (/\d/.test(n) && /\b(taman|tmn|kampung|kg|blok|flat|pangsapuri|felda|batu)\b/i.test(n))) return 'Mengandungi alamat. Isi nama sahaja.';
    if (!/[^\s\d\W_]|[^\x00-\x7f]|\d/.test(n)) return 'Isi nama murid.';
    return '';
  }
  /** Teks tampal/CSV → { cols: [{label, ban}], rows, name }. Tab (Excel), koma bertitik atau koma; satu lajur = satu nama setiap baris. */
  function stuParse(text) {
    var t = String(text || '').replace(/^\ufeff/, ''), L = t.split(/\r\n|\r|\n/).filter(function (x) { return x.trim(); }), sep = '';
    if (/\t/.test(t)) sep = '\t';
    else [';', ','].some(function (c) { // nama seperti "Contoh, Ali" tidak dipecahkan kecuali semua baris mempunyai bilangan lajur yang sama
      var n = L.map(function (x) { return x.replace(/"[^"]*"/g, '').split(c).length; });
      if (L.length > 1 && n[0] > 1 && n.every(function (x) { return x === n[0]; })) { sep = c; return true; } return false;
    });
    var rows = (sep ? parseCsv(t, sep) : L.map(function (x) { return [/^\s*"[^]*"\s*$/.test(x) ? x.trim().slice(1, -1).replace(/""/g, '"') : x]; })).map(function (r) { return r.map(stuNorm); }).filter(function (r) { return r.some(Boolean); });
    var w = rows.reduce(function (a, r) { return Math.max(a, r.length); }, 0), isName = function (c) { return /^(nama( (penuh|murid|pelajar))?|(student |full )?name)$/i.test(c.replace(/[*:]/g, '').trim()); };
    var h = -1; rows.slice(0, 10).some(function (r, i) { if (r.some(isName)) { h = i; return true; } return false; }); // tajuk senarai sekolah di atas pengepala turut dilangkau
    var head = h >= 0 ? rows[h] : null, body = h >= 0 ? rows.slice(h + 1) : rows, cols = [], best = -1, name = 0;
    for (var j = 0; j < w; j++) {
      var lb = head ? head[j] || '' : '', ban = STU_BAN.filter(function (b) { return lb && !isName(lb) && b[0].test(lb); })[0];
      cols.push({ label: lb && lb.length <= 40 && !/\d{6}/.test(lb) ? lb : 'Lajur ' + (j + 1), ban: ban ? ban[1] : '' });
      var sc = head && isName(lb) ? 1e6 : body.reduce(function (a, r) { var v = r[j] || ''; return a + (v && !/\d/.test(v) && !/@/.test(v) ? Math.min(v.length, 40) + (/\s/.test(v) ? 10 : 0) : 0); }, 0);
      if (sc > best) { best = sc; name = j; }
    }
    return { cols: cols, rows: body, name: name };
  }
  function stuKey(n) { return n.toLocaleLowerCase(); }
  function smLoad(then) {
    call('student.list', { year: yearSel() }).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(SM.m, r) : errorBox(r);
      SM.d = r;
      if (!r.classes.some(function (k) { return k.id === SM.cls; })) SM.cls = r.classes.length ? r.classes[0].id : '';
      if (then) then(); else smRender();
    });
  }
  function smCls(id) { return SM.d.classes.filter(function (k) { return k.id === id; })[0] || null; }
  function smIn(id, st) { return SM.d.students.filter(function (x) { return x.c === id && (!st || x.s === st); }); }
  function smClsOpts(all) { return SM.d.classes.filter(function (k) { return all || k.status === 'ACTIVE'; }).map(function (k) { return { value: k.id, label: k.label + (k.status === 'ARCHIVED' ? ' (diarkib)' : '') }; }); }
  function smSort(a) { return a.slice().sort(function (x, y) { return x.n.localeCompare(y.n, 'ms', { numeric: true }); }); }
  var STU_HINT = 'Nama penuh, nama panggilan atau kod. Jangan masukkan nombor MyKid, alamat, telefon atau maklumat kesihatan.';

  PAGES['senarai-murid'] = function (m) { SM.m = m || SM.m; if (m && m.state === 'LOCKED') return PAGES.modul(m); smLoad(); };
  function smAck() {
    content('<div class="section sm-ack"><h2>Akuan sebelum merekod murid</h2><p>Akuan ini dibuat sekali sahaja. Tarikh dan masa disimpan.</p>' +
      '<ul><li>Rekod nama (atau nama panggilan atau kod), kelas dan tahun sahaja.</li><li>Jangan masukkan nombor MyKid, alamat, telefon, foto, maklumat kesihatan atau agama.</li><li>Hanya anda boleh melihat murid anda dalam KARIS.</li></ul>' +
      '<form id="ackf" novalidate><div class="form-alert hidden" role="alert"></div><div class="field"><label class="chk"><input type="checkbox" id="f-accepted" name="accepted"> <span>' + esc(SM.d.ackText) + '</span></label><div class="error" id="f-accepted-err"></div></div>' +
      '<div class="actions"><button class="btn primary" type="submit">Sahkan akuan</button> <button class="btn" type="button" data-go="privasi">Baca Notis Privasi</button></div></form></div>');
    bindGo();
    onSubmit($('#ackf'), function (v, form) {
      if (!v.accepted) return showErrors(form, { ok: false, errors: { accepted: 'Tandakan akuan untuk meneruskan.' } });
      return call('student.ack', { accepted: true }, { write: true }).then(function (r) { if (!r.ok) return showErrors(form, r); toast('Akuan disimpan.'); go('senarai-murid'); });
    });
  }
  function smRender() {
    var d = SM.d;
    if (!d.ack) return smAck();
    var k = smCls(SM.cls), n = k ? smIn(k.id, 'ACTIVE').length : 0, arc = k ? smIn(k.id, 'ARCHIVED').length : 0, w = d.canWrite && k && k.status === 'ACTIVE';
    var notes = (d.readOnly ? '<div class="alert info">Tahun lepas: baca sahaja. Anda masih boleh mencetak dan memadam murid.</div>' : '') +
      (!d.entitled ? '<div class="alert warn">Pakej semasa anda tidak merangkumi fungsi murid. Anda boleh melihat, mencetak dan memadam murid, tetapi tidak boleh menambah atau menyunting.</div>' : '');
    if (!k) {
      content(notes + '<div class="section empty">' + icon('menu-pengurusan-kelas') + '<h2>Belum ada kelas bagi ' + d.year + '</h2><p class="muted">Cipta kelas dahulu, kemudian tambah murid.</p>' + (d.readOnly ? '' : '<button class="btn primary" data-go="kelas">Pengurusan Kelas</button>') + '</div>');
      return bindGo();
    }
    var more = [
      n ? { label: 'Cetak senarai kelas', run: function () { smPrint('LIST'); } } : null,
      n ? { label: 'Muat turun PDF senarai kelas', run: function () { smPrint('LIST', 0, true); } } : null,
      n ? { label: 'Senarai semak kosong', run: smCheckModal } : null,
      w ? { label: 'Bawa murid dari tahun lepas', run: smPromote } : null,
      n + arc ? { label: 'Padam semua murid kelas ini', risky: true, run: function () { smDelete(smIn(k.id)); } } : null
    ];
    content(notes + '<div class="section"><div class="toolbar sm-bar"><label class="sm-f" for="sm-cls"><span class="small muted">Kelas</span><select id="sm-cls">' +
      smClsOpts(true).map(function (o) { return '<option value="' + esc(o.value) + '"' + (o.value === k.id ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select></label>' +
      '<label class="sm-f" for="sm-q"><span class="small muted">Cari dalam semua kelas</span><input id="sm-q" type="search" autocomplete="off" value="' + esc(SM.q) + '"></label>' +
      '<label class="sm-f" for="sm-st"><span class="small muted">Status</span><select id="sm-st">' + [['ACTIVE', 'Aktif'], ['ARCHIVED', 'Diarkib'], ['', 'Semua']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === SM.st ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<span class="flex1"></span><span class="sm-act acts">' + (w ? '<button class="btn primary sm" id="sm-new">+ Tambah murid</button><button class="btn sm" id="sm-paste">Tampal senarai</button>' : '') +
      UI.menu(more, '', { aria: 'Cetak dan tindakan lain', cls: 'act-menu', inner: '<span class="am-w">Cetak / Tindakan <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16"><path d="M7 10l5 5 5-5z"/></svg></span><span class="am-n">' + ACT_INNER + '</span>' }) + '</span></div>' +
      '<div id="sm-list"></div><p class="small muted sm-foot">' + n + ' murid aktif' + (arc ? ' · ' + arc + ' diarkib' : '') + ' dalam ' + esc(k.label) + ' · Data ini dipadam pada ' + esc(d.purgeDate) + '.</p></div>');
    smList();
    $('#sm-cls').onchange = function () { SM.cls = this.value; SM.q = ''; this.blur(); smRender(); $('#sm-cls').focus(); };
    $('#sm-st').onchange = function () { SM.st = this.value; smList(); };
    $('#sm-q').oninput = function () { SM.q = this.value; smList(); };
    if (w) { $('#sm-new').onclick = function () { smModal(null); }; $('#sm-paste').onclick = smPaste; }
  }
  function smList() {
    var d = SM.d, q = stuKey(stuNorm(SM.q)), box = $('#sm-list'), rows = smSort(d.students.filter(function (x) { return (q ? stuKey(x.n).indexOf(q) >= 0 : x.c === SM.cls) && (!SM.st || x.s === SM.st); }));
    if (!box) return;
    var badge = function (x) { return x.s === 'ARCHIVED' ? '<span class="badge">Diarkib</span>' : '<span class="badge ok">Aktif</span>'; }, lab = function (x) { var k = smCls(x.c); return k ? k.label : '—'; };
    box.innerHTML = UI.table({ caption: 'Senarai murid', rows: rows, cls: 'sm-tbl', label: function (x) { return x.n; }, empty: q ? 'Tiada murid sepadan.' : SM.st === 'ARCHIVED' ? 'Tiada murid diarkib dalam kelas ini.' : 'Belum ada murid dalam kelas ini.' + (d.canWrite ? ' Gunakan "Tampal senarai" untuk menambah seluruh kelas.' : ''),
      primary: smOpen, mob: function (x) { return { t: esc(x.n), s: [esc(lab(x))], b: x.s === 'ARCHIVED' ? badge(x) : '' }; }, cols: [
        { label: 'Bil.', w: 10, num: true, prio: 2, html: function (x, i) { return i + 1; } },
        { label: 'Nama', html: function (x) { return esc(x.n); } },
        { label: 'Kelas', w: 20, html: function (x) { return esc(lab(x)); } },
        { label: 'Status', w: 14, html: badge }],
      actions: smActs });
  }
  function smActs(x) {
    var d = SM.d, arch = x.s === 'ARCHIVED';
    return [S.route === 'profil-murid' ? null : { label: 'Buka profil', run: function () { smOpen(x); } },
      d.canWrite ? { label: 'Tukar nama atau kelas', run: function () { smModal(x); } } : null,
      !d.canWrite ? null : arch ? { label: 'Pulihkan murid', run: function () { smStatus(x, 'ACTIVE'); } } : { label: 'Arkibkan murid', risky: true, confirm: { title: 'Arkibkan murid?', body: 'Arkibkan ' + x.n + '? Murid tidak lagi muncul dalam cetakan kelas. Rekod kekal dan boleh dipulihkan.', ok: 'Ya, arkibkan' }, run: function () { smStatus(x, 'ARCHIVED'); } },
      { label: 'Padam murid', risky: true, run: function () { smDelete([x]); } }];
  }
  function smOpen(x) { SM.id = x.id; go('profil-murid'); }
  /** Selepas pelayan MENGESAHKAN tulisan (tidak optimistik). ubah(senarai) → senarai baharu daripada jawapan pelayan, tanpa panggilan kedua; tiada ubah → baca semula.
   *  Cache bacaan sudah dibuang oleh tulisan (rcDrop), jadi lawatan seterusnya tetap membaca pelayan. */
  function smAfter(msg, ubah) {
    closeModal(); toast(msg); if (S.route !== 'senarai-murid' && S.route !== 'profil-murid') return;
    S.pageSeq++;
    if (!ubah) return pageOf(S.route).fn(pageOf(S.route).m);
    SM.d.students = ubah(SM.d.students); if (S.route === 'profil-murid') spRender(); else smRender();
  }
  function smSet(id, o) { return function (a) { return a.map(function (y) { return y.id === id ? Object.assign({}, y, o) : y; }); }; }
  function smStatus(x, to) {
    toast(to === 'ACTIVE' ? 'Memulihkan…' : 'Mengarkibkan…');
    call('student.status', function () { return { year: SM.d.year, id: x.id, status: to, baseVersion: Q.versi(x.id, x.v) }; }, { write: true }).then(function (r) { if (!r.ok) return toast(r.message || 'Ralat.'); smAfter(to === 'ACTIVE' ? 'Murid dipulihkan.' : 'Murid diarkib.', smSet(x.id, { s: to, v: r.version })); });
  }
  /** Padam kekal: pop-up Ya/Batal menamakan murid dan kesan merentas tahun; tidak optimistik; tekan berganda dihalang. */
  function smDelete(list) {
    if (!list.length) return;
    var one = list.length === 1, k = smCls(list[0].c);
    openModal('<h2>' + (one ? 'Padam murid?' : 'Padam semua murid?') + '</h2><form id="smd" novalidate><div class="form-alert hidden" role="alert"></div><p>' + (one ? 'Padam <b>' + esc(list[0].n) + '</b>?' : 'Padam <b>' + list.length + ' murid</b> dalam kelas <b>' + esc(k ? k.label : '') + '</b>, termasuk yang diarkib?') + '</p>' +
      '<p>Rekod dalam <b>semua tahun</b> dipadam, termasuk pemerhatian dan rumusan jika ada. Tindakan ini tidak boleh dibatalkan.</p>' +
      '<div class="modal-actions"><button type="button" class="btn" id="smdx">Batal</button><button type="submit" class="btn danger">Ya, padam</button></div></form>');
    $('#smdx').onclick = closeModal; $('#smdx').focus();
    onSubmit($('#smd'), function (v, form) {
      $('#smdx').disabled = true;
      return call('student.delete', { ids: list.map(function (x) { return x.id; }) }, { write: true }).then(function (r) {
        if (!r.ok) { $('#smdx').disabled = false; return showErrors(form, r); }
        if (S.route === 'profil-murid') { closeModal(); SM.id = ''; toast('Murid dipadam.'); return go('senarai-murid'); }
        var del = {}; list.forEach(function (y) { del[y.id] = 1; });
        smAfter(one ? 'Murid dipadam.' : r.count + ' murid dipadam.', function (a) { return a.filter(function (y) { return !del[y.id]; }); });
      });
    });
  }
  function smModal(x) {
    var again = false;
    openModal('<h2>' + (x ? 'Tukar nama atau kelas' : 'Tambah murid') + '</h2><form id="smf" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ name: 'name', label: 'Nama murid', value: x ? x.n : '', hint: STU_HINT, required: true, autocomplete: 'off', extra: ' maxlength="100"' }) +
      field({ name: 'classId', label: 'Kelas', type: 'select', value: x ? x.c : SM.cls, options: smClsOpts(false).concat(x && smCls(x.c) && smCls(x.c).status !== 'ACTIVE' ? [{ value: x.c, label: smCls(x.c).label + ' (diarkib)' }] : []) }) +
      '<div class="modal-actions"><button type="button" class="btn" id="smx">Batal</button><button type="submit" class="btn primary">Simpan</button></div></form>');
    $('#smx').onclick = closeModal;
    onSubmit($('#smf'), function (v, form) {
      var n = stuNorm(v.name), e = stuErr(n), dup = smIn(v.classId).some(function (y) { return (!x || y.id !== x.id) && stuKey(y.n) === stuKey(n); });
      if (e) return showErrors(form, { ok: false, errors: { name: e } });
      if (dup && again !== n) { again = n; return showErrors(form, { ok: false, errors: { name: 'Nama yang sama wujud dalam kelas ini. Tekan Simpan sekali lagi jika betul.' } }); }
      var p = { year: SM.d.year, classId: v.classId, name: n }; if (x) { p.id = x.id; p.baseVersion = x.v; }
      if (S.bg) {
        var nid = x ? '' : uuid(), sid = x ? x.id : 'STU-' + nid, lbl = 'Murid: ' + n + ' (' + (smCls(v.classId) || {}).label + ')';
        if (!x && smIn(v.classId, 'ACTIVE').length >= SM.d.max) return showErrors(form, { ok: false, message: 'Kelas ini sudah mempunyai ' + SM.d.max + ' murid aktif.' });
        if (nid) p.nid = nid; SM.cls = v.classId; smAfter(x ? 'Murid dikemas kini.' : 'Murid ditambah.', x ? smSet(sid, { n: n, c: v.classId }) : function (a) { return a.concat([{ id: sid, c: v.classId, n: n, s: 'ACTIVE', v: 1 }]); });
        simpanLatar('student.save', { p: p, key: 'stu|' + sid, id: sid, nid: nid, idf: 'id', label: lbl, isi: n, onOk: function (r) { if (SM.d) SM.d.students.forEach(function (y) { if (y.id === sid) y.v = Q.versi(sid, r.version); }); } });
        return Promise.resolve();
      }
      return call('student.save', p, { write: true }).then(function (r) { if (!r.ok) return showErrors(form, r); SM.cls = v.classId; smAfter(x ? 'Murid dikemas kini.' : 'Murid ditambah.', x ? smSet(x.id, { n: n, c: v.classId, v: r.version }) : function (a) { return a.concat([{ id: r.id, c: v.classId, n: n, s: 'ACTIVE', v: r.version }]); }); });
    });
  }
  /** Tampal senarai: pratonton penuh dalam pelayar. Lajur selain nama tidak pernah dihantar. */
  function smPaste() {
    var k = smCls(SM.cls), have = {}, P = null, L = [], room = SM.d.max - smIn(k.id, 'ACTIVE').length;
    smIn(k.id).forEach(function (x) { have[stuKey(x.n)] = 1; });
    openModal('<h2>Tampal senarai murid · ' + esc(k.label) + '</h2><form id="spf" novalidate><div class="form-alert hidden" role="alert"></div><div id="sp1"><div class="field"><label for="sp-t">Tampal daripada Excel, atau satu nama setiap baris</label><textarea id="sp-t" rows="8" autocomplete="off" spellcheck="false"></textarea>' +
      '<div class="hint">' + esc(STU_HINT) + ' Lajur lain dibuang dalam peranti ini dan tidak dihantar.</div></div><div class="field"><label for="sp-f">Atau pilih fail CSV</label><input type="file" id="sp-f" accept=".csv,.txt,text/csv,text/plain"><div class="hint">Fail Excel (.xlsx): buka fail, salin senarai, kemudian tampal di atas.</div></div></div>' +
      '<div id="sp2" class="hidden"></div><div class="modal-actions"><button type="button" class="btn hidden" id="sp-b">Kembali</button><span class="flex1"></span><button type="button" class="btn" id="sp-x">Batal</button><button type="button" class="btn primary" id="sp-n">Pratonton</button><button type="submit" class="btn primary hidden" id="sp-s" disabled>Simpan</button></div></form>', true);
    var form = $('#spf'), step = function (two) { $('#sp1').classList.toggle('hidden', two); ['#sp2', '#sp-b', '#sp-s'].forEach(function (s) { $(s).classList.toggle('hidden', !two); }); $('#sp-n').classList.toggle('hidden', two); if (!two) $('#sp-t').focus(); };
    var fail = function (t) { showErrors(form, { ok: false, message: t }); };
    var build = function () { // baris daripada lajur nama; nombor bilangan "1." di hadapan dibuang
      L = P.rows.map(function (r) { return stuNorm(String(r[P.name] || '').replace(/^\d{1,3}[.)]\s+/, '')); }).filter(Boolean).map(function (n) { return { n: n, keep: false }; }); eval_(); draw();
    };
    var eval_ = function () { var seen = {}; L.forEach(function (x) { var c = stuKey(x.n); x.e = stuErr(x.n); x.d = !x.e && (have[c] ? 'Nama sama wujud dalam kelas ini' : seen[c] ? 'Nama berulang dalam senarai ini' : ''); if (!x.e) seen[c] = 1; }); };
    var picked = function () { return L.filter(function (x) { return !x.e && (!x.d || x.keep); }); };
    var sum = function () {
      var ok = picked().length, bad = L.filter(function (x) { return x.e; }).length, dup = L.filter(function (x) { return x.d && !x.keep; }).length, over = ok > room;
      $('#sp-sum').innerHTML = '<b>' + ok + ' sedia disimpan</b>' + (dup ? ' · ' + dup + ' nama berulang tidak disimpan' : '') + (bad ? ' · ' + bad + ' perlu dibetulkan atau dibuang' : '') + (over ? '<br><span class="error">Maksimum ' + SM.d.max + ' murid bagi satu kelas. Ruang yang tinggal: ' + room + '.</span>' : '');
      $('#sp-s').disabled = !ok || !!bad || over;
    };
    var rowHtml = function (x, i) {
      return '<li class="sp-r ' + (x.e ? 'bad' : x.d && !x.keep ? 'dup' : 'ok') + '" data-i="' + i + '"><span class="sp-i" aria-hidden="true">' + (x.e ? '✗' : x.d && !x.keep ? '!' : '✓') + '</span>' +
        '<span class="sp-n">' + (x.e || x.edit ? '<input type="text" maxlength="100" aria-label="Nama baris ' + (i + 1) + '" value="' + esc(x.n) + '"' + (x.e ? ' aria-invalid="true"' : '') + '>' : esc(x.n)) + (x.e || x.d ? '<span class="sp-m">' + esc(x.e || x.d) + '</span>' : '') + '</span>' +
        (x.d ? '<label class="chk small"><input type="checkbox" data-keep' + (x.keep ? ' checked' : '') + '> <span>Masukkan juga</span></label>' : '') + '<button type="button" class="btn sm" data-del aria-label="Buang baris ' + (i + 1) + '">Buang</button></li>';
    };
    var rows = function () { $('#sp-l').innerHTML = L.map(rowHtml).join(''); sum(); };
    var draw = function () {
      var other = P.cols.filter(function (c, j) { return j !== P.name; }), ban = other.filter(function (c) { return c.ban; });
      $('#sp2').innerHTML = (P.cols.length > 1 ? '<div class="field"><label for="sp-c">Lajur nama</label><select id="sp-c">' + P.cols.map(function (c, j) { return '<option value="' + j + '"' + (j === P.name ? ' selected' : '') + '>' + esc(c.label) + '</option>'; }).join('') + '</select></div>' +
        '<p class="alert ' + (ban.length ? 'warn' : 'info') + '">Dibuang, tidak dihantar: <b>' + esc(other.map(function (c) { return c.label; }).join(', ')) + '</b>.' + (ban.length ? ' KARIS tidak menerima ' + esc(ban.map(function (c) { return c.ban; }).filter(function (b, i, a) { return a.indexOf(b) === i; }).join(', ')) + '.' : '') + '</p>' : '') +
        '<p id="sp-sum" role="status"></p><ul id="sp-l" class="sp-l"></ul>';
      rows();
      if ($('#sp-c')) $('#sp-c').onchange = function () { P.name = Number(this.value); build(); $('#sp-c').focus(); };
      var ul = $('#sp-l'), at = function (e) { var li = e.target.closest('.sp-r'); return li ? Number(li.dataset.i) : -1; };
      ul.onchange = function (e) {
        var i = at(e); if (i < 0) return;
        if (e.target.matches('[data-keep]')) L[i].keep = e.target.checked; else { L[i].n = stuNorm(e.target.value); L[i].edit = true; eval_(); }
        // Kekalkan fokus: elemen yang difokus selepas suntingan dicari semula pada baris yang sama.
        setTimeout(function () { var a = document.activeElement, li = a && a.closest && a.closest('.sp-r'), j = li ? li.dataset.i : null, tg = a && a.tagName + (a.type || ''); rows(); if (j !== null) { var f = $all('.sp-r[data-i="' + j + '"] input, .sp-r[data-i="' + j + '"] button', ul).filter(function (y) { return y.tagName + (y.type || '') === tg; })[0]; if (f) f.focus(); } }, 0);
      };
      ul.onclick = function (e) { if (!e.target.closest('[data-del]')) return; var i = at(e); L.splice(i, 1); eval_(); rows(); var f = $all('[data-del]', ul)[Math.min(i, L.length - 1)] || $('#sp-b'); if (f) f.focus(); };
    };
    $('#sp-x').onclick = closeModal; $('#sp-b').onclick = function () { showErrors(form, null); step(false); };
    $('#sp-f').onchange = function () {
      var f = this.files[0], inp = this; if (!f) return;
      if (/\.xlsx?$/i.test(f.name) || f.size > 1024 * 1024) { inp.value = ''; return fail(f.size > 1024 * 1024 ? 'Saiz fail melebihi 1 MB.' : 'Fail Excel tidak boleh dibaca terus. Buka fail itu, salin senarai, kemudian tampal di atas.'); }
      readText(f).then(function (t) { if ($('#sp-t')) { $('#sp-t').value = t; inp.value = ''; showErrors(form, null); $('#sp-n').click(); } });
    };
    $('#sp-n').onclick = function () {
      P = stuParse($('#sp-t').value); showErrors(form, null);
      if (!P.rows.length) return fail('Tampal sekurang-kurangnya satu nama.');
      if (P.rows.length > 300) return fail('Senarai terlalu panjang. Tampal satu kelas sahaja.');
      build(); step(true); var f = $('#sp-c') || $('#sp-l [aria-invalid]') || $('#sp-b'); f.focus();
    };
    onSubmit(form, function () {
      if ($('#sp2').classList.contains('hidden')) return;
      var names = picked().map(function (x) { return x.n; });
      if (S.bg) {
        var nids = names.map(uuid);
        smAfter(names.length + ' murid ditambah.', function (a) { return a.concat(names.map(function (n, i) { return { id: 'STU-' + nids[i], c: k.id, n: n, s: 'ACTIVE', v: 1 }; })); });
        simpanLatar('student.import', { p: { year: SM.d.year, classId: k.id, names: names, nids: nids }, key: 'imp|' + nids[0], nid: nids[0], label: 'Import ' + names.length + ' murid ke ' + k.label, isi: names.join('\n') });
        return Promise.resolve();
      }
      return call('student.import', { year: SM.d.year, classId: k.id, names: names }, { write: true }).then(function (r) { if (!r.ok) return showErrors(form, { ok: false, message: r.message }); smAfter(r.count + ' murid ditambah.', r.ids && r.ids.length === names.length ? function (a) { return a.concat(names.map(function (n, i) { return { id: r.ids[i], c: k.id, n: n, s: 'ACTIVE', v: 1 }; })); } : null); });
    });
  }
  /** Naik tahun: hanya nama dan ID rawak dibawa; pemerhatian tidak disalin. */
  function smPromote() {
    var k = smCls(SM.cls), from = SM.d.year - 1, src = null, inYear = {};
    SM.d.students.forEach(function (x) { inYear[x.id] = 1; });
    openModal('<h2>Bawa murid dari ' + from + ' · ' + esc(k.label) + '</h2><form id="npf" novalidate><div class="form-alert hidden" role="alert"></div><div id="np-b"><p role="status">Memuatkan murid ' + from + '…</p></div><div class="modal-actions"><button type="button" class="btn" id="np-x">Batal</button><button type="submit" class="btn primary" id="np-s" disabled>Bawa murid</button></div></form>', true);
    $('#np-x').onclick = closeModal;
    var draw = function (cid) {
      var c = src.classes.filter(function (x) { return x.id === cid; })[0], st = smSort(src.students.filter(function (x) { return x.c === cid && x.s === 'ACTIVE'; }));
      $('#np-b').innerHTML = '<div class="field"><label for="np-c">Kelas ' + from + '</label><select id="np-c">' + src.classes.filter(function (x) { return src.students.some(function (y) { return y.c === x.id && y.s === 'ACTIVE'; }); }).map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === c.id ? ' selected' : '') + '>' + esc(x.label) + '</option>'; }).join('') + '</select></div>' +
        '<p class="small muted">Hanya nama dibawa. Rekod ' + from + ' kekal dalam tahun itu.</p><p id="np-n" role="status"></p><ul class="sp-l">' + st.map(function (x) { return '<li class="sp-r"><label class="chk"><input type="checkbox" value="' + esc(x.id) + '"' + (inYear[x.id] ? ' disabled' : ' checked') + '> <span>' + esc(x.n) + (inYear[x.id] ? ' <span class="small muted">sudah ada dalam ' + SM.d.year + '</span>' : '') + '</span></label></li>'; }).join('') + '</ul>';
      var cnt = function () { var n = $all('#np-b input:checked').length; $('#np-n').textContent = n + ' murid dipilih.'; $('#np-s').disabled = !n; };
      $('#np-c').onchange = function () { draw(this.value); $('#np-c').focus(); }; $('#np-b ul').onchange = cnt; cnt();
    };
    call('student.list', { year: from }).then(function (r) {
      if (!$('#np-b')) return;
      var first = r.ok && r.students.filter(function (x) { return x.s === 'ACTIVE'; })[0];
      if (!first) { $('#np-b').innerHTML = '<p>' + esc(r.ok ? 'Tiada murid aktif dalam rekod ' + from + '.' : r.message || 'Rekod ' + from + ' tidak tersedia.') + '</p>'; return; }
      src = r; draw(first.c);
    });
    onSubmit($('#npf'), function (v, form) {
      var ids = $all('#np-b input:checked').map(function (x) { return x.value; });
      return call('student.promote', { fromYear: from, year: SM.d.year, classId: k.id, ids: ids }, { write: true }).then(function (r) { if (!r.ok) return showErrors(form, r); smAfter(r.count + ' murid dibawa ke ' + k.label + '.'); });
    }); $('#np-s').disabled = true;
  }

  // ---------- Profil murid (asas; bahagian pemerhatian dibina dalam 9B dan 9C)
  PAGES['profil-murid'] = function (m) { if (m && m.state === 'LOCKED') return PAGES.modul(m); SM.pm = m || SM.pm; SM.m = SM.m || m; smLoad(spRender); };
  function spRender() {
    var d = SM.d, x = d.students.filter(function (y) { return y.id === SM.id; })[0];
    if (!d.ack) return smAck();
    if (!x) {
      var all = smSort(d.students.filter(function (y) { return y.s === 'ACTIVE'; }));
      content('<div class="section"><h2>Pilih murid</h2>' + (all.length ? '<div class="toolbar"><label class="sm-f" for="pm-c"><span class="small muted">Kelas</span><select id="pm-c">' + smClsOpts(true).map(function (o) { return '<option value="' + esc(o.value) + '"' + (o.value === SM.cls ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select></label></div><div id="pm-l"></div>'
        : '<p class="muted">Belum ada murid bagi ' + d.year + '.</p><button class="btn primary" data-go="senarai-murid">Senarai Murid</button>') + '</div>'); bindGo();
      if (all.length) { var ls = function () { $('#pm-l').innerHTML = UI.table({ caption: 'Pilih murid', empty: 'Tiada murid aktif dalam kelas ini.', rows: all.filter(function (y) { return y.c === SM.cls; }), label: function (y) { return y.n; }, primary: smOpen, mob: function (y) { return { t: esc(y.n), s: [] }; }, cols: [{ label: 'Nama', html: function (y) { return esc(y.n); } }] }); }; ls(); $('#pm-c').onchange = function () { SM.cls = this.value; ls(); }; }
      return;
    }
    var k = smCls(x.c), lock = function (t, s) { return '<div class="section sm-lock"><h2>' + icon('util-kunci') + ' ' + t + '</h2><p class="muted">' + s + '</p><p><span class="badge">Akan datang</span></p></div>'; };
    content('<div class="section"><div class="toolbar"><h2 class="flex1">' + esc(x.n) + (x.s === 'ARCHIVED' ? ' <span class="badge">Diarkib</span>' : '') + '</h2><button class="btn sm" data-go="senarai-murid">Senarai Murid</button>' + UI.menu(smActs(x), x.n) + '</div>' +
      '<dl class="kv"><dt>Kelas</dt><dd>' + esc(k ? k.label : '—') + '</dd><dt>Tahun</dt><dd>' + d.year + '</dd><dt>Dipadam pada</dt><dd>' + esc(d.purgeDate) + '</dd></dl></div>' +
      (obOpen('STUDENT_HISTORY') ? '<div class="section"><div class="toolbar"><h2 class="flex1">Sejarah pemerhatian</h2><button type="button" class="btn primary sm" id="ob-add" hidden>+ Rekod pemerhatian</button></div><div id="ob-his">' + UI.skeleton(2) + '</div></div>'
        : lock('Sejarah pemerhatian', 'Pemerhatian mengikut elemen dan tarikh. Untuk pakej Premium.')) +
      (obOpen('SUMMARY_INDIVIDUAL') ? '<div class="section"><div class="toolbar"><h2 class="flex1">Rumusan individu</h2><button type="button" class="btn sm" id="su-go">Buka rumusan</button></div><p class="small muted">Draf disusun daripada rekod pemerhatian murid ini. Anda menyunting dan mengesahkannya sendiri.</p></div>' : lock('Rumusan individu', 'Draf rumusan daripada rekod pemerhatian anda. Untuk pakej Premium.')));
    if ($('#su-go')) $('#su-go').onclick = function () { suGo(x.id, 'profil-murid'); };
    bindGo(); obHistory(x);
  }

  // ------------------------------------------------------------ Iterasi 9B: pemerhatian murid (pakej Premium)
  // Nama, tanda dan catatan berada dalam memori halaman sahaja: tidak ditulis ke peranti, dan dibuang selepas 60 minit tidak digunakan (purgeStudents).
  // Setiap simpanan menunggu pelayan (PD-9-23); jika gagal, semua tanda dan catatan kekal pada skrin.
  var OBM = { D: ['✓', 'Diperhatikan', 'ok'], B: ['○', 'Belum diperhatikan', 'warn'], T: ['?', 'Tidak dapat ditentukan', ''] }, OBS_NONE = 'Belum mempunyai pemerhatian yang mencukupi';
  var OB = { req: null, f: null, L: null, P: {}, E: {}, EL: [], dirty: false, saving: false, m: {} };
  /** Skrin yang memaparkan nama murid. */
  var STU_PAGES = ['senarai-murid', 'profil-murid', 'pemerhatian-berkumpulan', 'pemerhatian-individu', 'pemerhatian-isi', 'sejarah-rekod-murid', 'rumusan-individu', 'rumusan-berkumpulan', 'rumusan-isi', 'laporan-kemajuan', 'analitik-statistik'];
  window.addEventListener('beforeunload', function (e) { if (S.route === 'pemerhatian-isi' && OB.dirty) { e.preventDefault(); e.returnValue = ''; } });
  function obOpen(key) { return S.nav.some(function (m) { return m.key === key && m.state === 'OPEN'; }); }
  function obBadge(m) { var x = OBM[m] || ['', m, '']; return '<span class="badge ob-b ' + x[2] + '"><span aria-hidden="true">' + x[0] + '</span> ' + x[1] + '</span>'; }
  function obText(code) { return (OB.P[code] || {}).text || ''; }
  function obCat(level) {
    return call('catalog.load', { level: level }).then(function (r) {
      if (!r.ok) return r;
      r.practices.forEach(function (x) { OB.P[x.code] = Object.assign({ level: level }, x); }); OB.EL = r.elements.map(function (x) { OB.E[x.code] = tcase(x.name); return x.code; }); return r;
    });
  }
  /** Peraturan yang sama seperti pelayan (obsNoteError_). */
  function obNoteErr(n) {
    if (n.length > 300) return 'Catatan melebihi 300 aksara.';
    if (/[^\s@]+@[^\s@]+/.test(n)) return 'Catatan mengandungi e-mel. Buang e-mel itu.';
    if (/\d(?:[\s\-\/.]?\d){8,}/.test(n.replace(/\b\d{1,2}([\/.\-])\d{1,2}\1\d{2,4}\b/g, '#'))) return 'Catatan mengandungi nombor kad pengenalan atau telefon. Buang nombor itu.';
    return '';
  }
  var OB_WARN = [[/\b(sakit|penyakit|asma|autis\w*|adhd|oku|disleksia|epilepsi|ubat|klinik|hospital|doktor|kemurungan|depresi|kaunseling)\b/i, 'maklumat kesihatan'],
    [/\b(cerai|bercerai|penceraian|ibu tunggal|bapa tunggal|yatim|miskin|penjara|keluarga|ibu ?bapa|penjaga)\b/i, 'maklumat keluarga'],
    [/\b(ponteng|gaduh|bergaduh|buli|membuli|rotan|gantung sekolah|merokok|rokok|vape|curi|mencuri|disiplin)\b/i, 'maklumat disiplin'],
    [/\b(malas|bermasalah|nakal|degil|bodoh|lembap|biadab|tiada karakter)\b/i, 'label']];
  var OB_NAME_SKIP = /^(bin|binti|anak|muhammad|muhamad|mohammad|mohamad|mohd|ahmad|abdul|abdullah|nur|nurul|siti|noor|murid|contoh|rekaan|kelas)$/i;
  /** Amaran lembut sahaja (FR-PMH-05): guru boleh terus menyimpan. */
  function obNoteWarn(n, names) {
    var w = OB_WARN.filter(function (x) { return x[0].test(n); }).map(function (x) { return x[1]; }), kata = {};
    (n.toLowerCase().match(/[^\s.,;:!?()"“”]+/g) || []).forEach(function (t) { kata[t] = 1; });
    var ada = (names || []).some(function (x) { return x.toLowerCase().split(/\s+/).some(function (t) { return t.length > 2 && !OB_NAME_SKIP.test(t) && !/^\d+$/.test(t) && kata[t]; }); });
    var out = [];
    if (w.length) out.push('Catatan mungkin mengandungi ' + w.join(' dan ') + '. Tulis tingkah laku yang dilihat sahaja.');
    if (ada) out.push('Catatan mungkin mengandungi nama murid. Elakkan nama dalam catatan.');
    return out;
  }

  // ---------- Senarai pemerhatian (satu kelas)
  PAGES['pemerhatian-berkumpulan'] = function (m) { obPage(m, 'G'); };
  PAGES['pemerhatian-individu'] = function (m) { obPage(m, 'I'); };
  function obPage(m, type) {
    OB.m[type] = m || OB.m[type]; if (m && m.state === 'LOCKED') return PAGES.modul(m);
    SM.m = OB.m[type]; smLoad(function () { if (!SM.d.ack) return smAck(); obList(type); });
  }
  function obLevel(k) { return k && /^Tingkatan/.test(k.gradeLabel) ? 'SM' : 'SR'; }
  function obLoad(clsId) { // senarai kelas dan katalog serentak
    var k = smCls(clsId);
    return Promise.all([call('obs.list', { year: SM.d.year, classId: clsId }), obCat(obLevel(k))]).then(function (r) { var bad = r.filter(function (x) { return !x.ok; })[0]; if (!bad) OB.L = r[0]; return bad || r[0]; });
  }
  function obNotes(L) {
    return (L.readOnly ? '<div class="alert info">Tahun lepas: baca sahaja.</div>' : '') + (!L.entitled ? '<div class="alert warn">Pakej semasa anda tidak merangkumi pemerhatian. Anda boleh melihat dan memadam rekod, tetapi tidak boleh menambah atau membetulkan.</div>' : '');
  }
  function obList(type) {
    var d = SM.d, k = smCls(SM.cls), G = type === 'G';
    if (!k) { content('<div class="section empty">' + icon('menu-pengurusan-kelas') + '<h2>Belum ada kelas bagi ' + d.year + '</h2><p class="muted">Cipta kelas dan tambah murid dahulu.</p>' + (d.readOnly ? '' : '<button class="btn primary" data-go="kelas">Pengurusan Kelas</button>') + '</div>'); return bindGo(); }
    var kepala = function (btn) { return '<div class="section"><div class="toolbar sm-bar"><label class="sm-f" for="ob-cls"><span class="small muted">Kelas</span><select id="ob-cls">' +
      smClsOpts(true).map(function (o) { return '<option value="' + esc(o.value) + '"' + (o.value === k.id ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select></label><span class="flex1"></span><span class="acts">' + btn + '</span></div>'; };
    var tukar = function () { $('#ob-cls').onchange = function () { SM.cls = this.value; this.blur(); obList(type); }; };
    content(kepala('') + '<div id="ob-l">' + UI.skeleton(3) + '</div></div>'); tukar();
    var seq = S.pageSeq, id = k.id;
    obLoad(id).then(function (L) {
      if (seq !== S.pageSeq || SM.cls !== id) return;
      if (!L.ok) return L.code === 'ENTITLEMENT' ? lockedPage(OB.m[type], L) : errorBox(L);
      var n = smIn(id, 'ACTIVE').length, rows = (G ? L.group : L.single).slice().sort(function (a, b) { return b.on.localeCompare(a.on); });
      content(obNotes(L) + kepala(L.canWrite && n ? '<button class="btn primary" id="ob-new">+ Rekod pemerhatian</button>' : '') + '<div id="ob-l"></div>' +
        '<p class="small muted sm-foot">' + rows.length + ' rekod dalam ' + esc(k.label) + ' bagi ' + L.year + '. Murid yang tidak ditanda tidak direkodkan.</p></div>'); tukar();
      var nama = function (r) { return smName(r.s); }, ringkas = function (r) { return ['D', 'B', 'T'].filter(function (m) { return r.n[m]; }).map(function (m) { return r.n[m] + ' ' + OBM[m][1]; }).join(' · '); };
      $('#ob-l').innerHTML = UI.table({ caption: G ? 'Pemerhatian berkumpulan' : 'Pemerhatian individu', rows: rows, cls: 'ob-tbl', label: function (r) { return dateMs(r.on) + (G ? '' : ' ' + nama(r)); },
        empty: !n ? 'Kelas ini belum mempunyai murid aktif. Tambah murid dalam Senarai Murid dahulu.' : 'Belum ada pemerhatian bagi kelas ini.' + (L.canWrite ? ' Tekan "Rekod pemerhatian" untuk bermula.' : ''),
        primary: function (r) { obGo({ type: type, id: r.id }); }, mob: function (r) { return { t: G ? esc(dateMs(r.on)) : esc(nama(r)), s: [G ? esc(ringkas(r)) : esc(dateMs(r.on)), esc(obText(r.p))], b: G ? '' : obBadge(r.m) }; },
        cols: [{ label: 'Tarikh', w: 12, html: function (r) { return esc(dateMs(r.on)); } }].concat(G ? [] : [{ label: 'Murid', w: 25, html: function (r) { return esc(nama(r)); } }], [
          { label: 'Amalan', html: function (r) { return '<span class="pcode">' + esc(r.p) + '</span> ' + esc(obText(r.p)); } },
          { label: G ? 'Tanda' : 'Status', w: 20, html: function (r) { return G ? esc(ringkas(r)) : obBadge(r.m); } }]),
        actions: function (r) { return [{ label: L.canWrite ? 'Buka dan betulkan' : 'Buka', run: function () { obGo({ type: type, id: r.id }); } }, L.readOnly ? null : { label: 'Padam pemerhatian', risky: true, run: function () { obDelete({ id: r.id, v: r.v, on: r.on, p: r.p }); } }]; } });
      if ($('#ob-new')) $('#ob-new').onclick = function () { obGo({ type: type, classId: id }); };
    });
  }
  function smName(id) { var x = SM.d.students.filter(function (y) { return y.id === id; })[0]; return x ? x.n : 'Murid tiada dalam senarai'; }
  function obBack(q) { return q.back || (q.type === 'I' ? 'pemerhatian-individu' : 'pemerhatian-berkumpulan'); }
  function obGo(q) { OB.req = q; OB.f = null; OB.dirty = false; CHILD['pemerhatian-isi'] = obBack(q); if (S.route === 'pemerhatian-isi') { S.pageSeq++; return PAGES['pemerhatian-isi'](); } go('pemerhatian-isi'); }
  /** PD-9-28: Ya/Batal; tidak optimistik. */
  function obDelete(r, after) {
    openModal('<h2>Padam pemerhatian?</h2><form id="obd" novalidate><div class="form-alert hidden" role="alert"></div><p>Padam pemerhatian <b>' + esc(dateMs(r.on)) + '</b>: ' + esc(obText(r.p) || r.p) + '</p><p>Semua tanda, catatan dan pembetulannya turut dipadam. Tindakan ini tidak boleh dibatalkan.</p>' +
      '<div class="modal-actions"><button type="button" class="btn" id="obdx">Batal</button><button type="submit" class="btn danger">Ya, padam</button></div></form>');
    $('#obdx').onclick = closeModal; $('#obdx').focus();
    onSubmit($('#obd'), function (v, form) {
      $('#obdx').disabled = true;
      return call('obs.delete', { year: SM.d.year, id: r.id, baseVersion: r.v }, { write: true }).then(function (x) {
        if (!x.ok) { $('#obdx').disabled = false; return showErrors(form, x); }
        closeModal(); toast('Pemerhatian dipadam.'); if (after) return after(); S.pageSeq++; pageOf(S.route).fn(pageOf(S.route).m);
      });
    });
  }

  // ---------- Rekod atau betulkan satu pemerhatian
  PAGES['pemerhatian-isi'] = function () {
    var q = OB.req; if (!q) return go('pemerhatian-berkumpulan');
    $('#pagetitle').textContent = q.type === 'I' ? 'Pemerhatian Individu' : 'Pemerhatian Berkumpulan';
    smLoad(function () {
      if (!SM.d.ack) return smAck();
      var get = q.id ? call('obs.get', { year: SM.d.year, id: q.id }) : Promise.resolve({ ok: true }), st = q.studentId && SM.d.students.filter(function (x) { return x.id === q.studentId; })[0];
      get.then(function (r) {
        if (!r.ok) return errorBox(r);
        var cid = q.id ? r.classId : st ? st.c : q.classId; if (smCls(cid)) SM.cls = cid;
        return obLoad(cid).then(function (L) {
          if (!L.ok) return L.code === 'ENTITLEMENT' ? lockedPage({ label: 'Pemerhatian' }, L) : errorBox(L);
          var today = L.today, on = r.on || (q.date && q.date <= today && q.date.slice(0, 4) === String(L.year) ? q.date : today);
          OB.f = { id: q.id || '', v: r.v || 0, cid: cid, sid: r.studentId || q.studentId || '', on: on, p: r.p || q.practice || '', note: r.note || '', marks: Object.assign({}, r.marks), mark: r.mark || '', pick: 'D', rev: r.revisions || [], edit: L.canWrite && (!q.id || r.canWrite), formId: q.formId || '' };
          if (!q.id && !OB.f.p) { var w = obWeek(on); if (w.length === 1) OB.f.p = w[0]; }
          var ul = OB.semula; OB.semula = null; OB.dirty = !!ul;
          if (ul) { var L0 = OB.f; OB.f = Object.assign({}, L0, ul.f, { v: L0.v, id: L0.id, rev: L0.rev, edit: L0.edit }); }
          obForm();
        });
      });
    });
  };
  /** Sel yang meliputi dua minggu persekolahan (PD-9-36): separuh pertama untuk minggu pertama, bakinya untuk minggu ke-5. Amalan minggu ini didahulukan. */
  function minggu5(items, cells, on) {
    var c = (cells || []).filter(function (x) { return on >= x.from && on <= x.to; })[0]; if (!c || !cells.some(function (x) { return x.reserve && x.month === c.month && x.week === c.week; })) return items;
    var n = Math.ceil(items.length / 2); return c.reserve ? items.slice(n).concat(items.slice(0, n)) : items;
  }
  /** Amalan yang dirancang bagi minggu tarikh ini (peta takwim yang disahkan, jika ada). */
  function obWeek(on) {
    var c = (OB.L.weekCells || []).filter(function (x) { return on >= x.from && on <= x.to; })[0] || cellOf(on), seen = {};
    return c ? minggu5(OB.L.plan.filter(function (x) { return x.m === c.month && x.w === c.week && !seen[x.c] && (seen[x.c] = 1); }), OB.L.weekCells, on).map(function (x) { return x.c; }) : [];
  }
  function obPracOpts() {
    var f = OB.f, wk = obWeek(f.on), all = Object.keys(OB.P).map(function (c) { return OB.P[c]; }).filter(function (x) { return (x.grade === OB.L.cls.grade && x.level === OB.L.cls.level) || x.code === f.p; });
    var opt = function (c, sel) { return '<option value="' + esc(c) + '"' + (sel ? ' selected' : '') + '>' + esc(c + ' — ' + obText(c)) + '</option>'; };
    return '<option value="">Pilih amalan</option>' + (wk.length ? '<optgroup label="Minggu ini dalam Rancangan Tahunan">' + wk.map(function (c) { return opt(c, c === f.p); }).join('') + '</optgroup>' : '') +
      ['E1', 'E2', 'E3', 'E4'].map(function (e) { return '<optgroup label="' + esc(e + ' ' + (OB.E[e] || '')) + '">' + all.filter(function (x) { return x.element === e; }).map(function (x) { return opt(x.code, x.code === f.p && wk.indexOf(f.p) < 0); }).join('') + '</optgroup>'; }).join('');
  }
  function obRadio(name, cur, ed) {
    return '<div class="ob-seg" role="radiogroup" aria-label="Status">' + ['D', 'B', 'T'].map(function (m) { return '<label class="ob-s ' + m + '"><input type="radio" name="' + name + '" value="' + m + '"' + (m === cur ? ' checked' : '') + (ed ? '' : ' disabled') + '><span><b aria-hidden="true">' + OBM[m][0] + '</b> ' + OBM[m][1] + '</span></label>'; }).join('') + '</div>';
  }
  /** Murid pada skrin: murid aktif kelas ini, serta murid yang sudah ditanda dalam rekod lama (mungkin telah bertukar kelas atau diarkib). */
  function obStudents() { var f = OB.f; return smSort(SM.d.students.filter(function (x) { return (x.c === f.cid && x.s === 'ACTIVE') || f.marks[x.id]; })); }
  function obForm() {
    var q = OB.req, f = OB.f, G = q.type === 'G', ed = f.edit, k = smCls(f.cid), y = SM.d.year, today = OB.L.today, st = obStudents(), max = String(y) === today.slice(0, 4) ? today : y + '-12-31';
    var medan = '<div class="ob-top"><div class="field"><label for="f-date">Tarikh</label>' + (ed ? '<input type="date" id="f-date" name="date" value="' + esc(f.on) + '" min="' + y + '-01-01" max="' + max + '" required>' : '<p>' + esc(dateMs(f.on)) + '</p>') + '<div class="error" id="f-date-err"></div></div>' +
      (G ? '' : '<div class="field"><label for="f-student">Murid</label>' + (ed && !f.id ? '<select id="f-student" name="student"><option value="">Pilih murid</option>' + st.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === f.sid ? ' selected' : '') + '>' + esc(x.n) + '</option>'; }).join('') + '</select>' : '<p>' + esc(smName(f.sid)) + '</p>') + '<div class="error" id="f-student-err"></div></div>') +
      '<div class="field ob-pr"><label for="f-practice">Amalan</label>' + (ed ? '<select id="f-practice" name="practice">' + obPracOpts() + '</select>' : '') + '<p class="small" id="ob-ptxt"></p><div class="error" id="f-practice-err"></div></div></div>';
    var tanda = G ? '<h2 class="ob-h">Tanda murid</h2>' + (ed ? '<p class="small muted">Pilih status, kemudian tekan nama murid. Tekan sekali lagi untuk membuang tanda. Murid yang tidak ditanda tidak direkodkan.</p>' + '<div class="ob-stick">' + obRadio('ob-pick', f.pick, true) + '<p class="small" id="ob-n" role="status"></p></div>' : '<p class="small" id="ob-n"></p>') +
      '<div class="error" id="f-marks-err" role="alert"></div><div class="ob-names" id="ob-names"></div>' : '<div class="field"><span class="ob-lb">Status</span>' + obRadio('ob-mark', f.mark, ed) + '<div class="error" id="f-mark-err" role="alert"></div></div>';
    var nota = '<div class="field"><label for="f-note">Catatan (pilihan)</label>' + (ed ? '<textarea id="f-note" name="note" rows="3" maxlength="300" aria-describedby="ob-hint" placeholder="Contoh: Membantu rakan mengemas meja tanpa disuruh.">' + esc(f.note) + '</textarea><div class="hint" id="ob-hint"><span id="ob-cnt">' + f.note.length + '</span>/300 · Tulis tingkah laku yang dilihat. Jangan masukkan nombor kad pengenalan, telefon, maklumat kesihatan atau keluarga.</div><div class="ob-warn" id="ob-warn" role="status"></div>' : '<p class="ob-note">' + esc(f.note || '-') + '</p>') + '<div class="error" id="f-note-err"></div></div>';
    content('<div class="bf-back"><button type="button" class="linkbtn backlink" id="ob-back">← Kembali</button></div>' + obNotes(OB.L) +
      '<form id="obf" class="section ob-form" novalidate><div class="toolbar"><h2 class="flex1">' + (f.id ? ed ? 'Betulkan pemerhatian' : 'Pemerhatian' : 'Rekod pemerhatian') + ' · ' + esc(k ? k.label : 'Kelas tiada dalam senarai') + '</h2>' +
      (f.id && !OB.L.readOnly ? UI.menu([{ label: 'Padam pemerhatian', risky: true, run: function () { obDelete({ id: f.id, v: f.v, on: f.on0 || f.on, p: f.p0 || f.p }, function () { OB.dirty = false; go(obBack(q)); }); } }], '', { aria: 'Tindakan pemerhatian' }) : '') + '</div>' +
      '<fieldset id="ob-fs"><div class="form-alert hidden" role="alert"></div>' + medan + tanda + nota + '</fieldset>' +
      (ed ? '<div class="ob-save"><button class="btn primary" type="submit" id="ob-save">' + (f.id ? 'Simpan pembetulan' : 'Simpan') + '</button></div>' : '') + '</form>' + obRevs());
    f.on0 = f.on0 || f.on; f.p0 = f.p0 || f.p;
    $('#ob-back').onclick = function () { go(obBack(q)); };
    obPtxt(); if (G) obNames();
    if (!ed) return;
    var kotor = function () { OB.dirty = true; };
    var bersih = function (k) { obErr(k, ''); };
    $('#f-date').onchange = function () { f.on = this.value; kotor(); bersih('date'); $('#f-practice').innerHTML = obPracOpts(); };
    $('#f-practice').onchange = function () { f.p = this.value; kotor(); bersih('practice'); obPtxt(); };
    if ($('#f-student')) $('#f-student').onchange = function () { f.sid = this.value; kotor(); bersih('student'); obNoteLive(); };
    $all('input[name="ob-pick"]').forEach(function (x) { x.onchange = function () { f.pick = x.value; }; });
    $all('input[name="ob-mark"]').forEach(function (x) { x.onchange = function () { f.mark = x.value; kotor(); $('#f-mark-err').textContent = ''; }; });
    $('#f-note').oninput = function () { f.note = this.value; kotor(); obNoteLive(); }; obNoteLive();
    if (G) $('#ob-names').onclick = function (e) {
      var b = e.target.closest && e.target.closest('[data-s]'); if (!b || OB.saving) return;
      var id = b.dataset.s; if (f.marks[id] === f.pick) delete f.marks[id]; else f.marks[id] = f.pick; kotor(); obNameSet(b, id); obCountTxt(); $('#f-marks-err').textContent = '';
    };
    $('#obf').addEventListener('submit', function (e) { e.preventDefault(); obSave(false); });
  }
  function obPtxt() { var f = OB.f, x = OB.P[f.p]; $('#ob-ptxt').innerHTML = x ? '<span class="pcode">' + esc(x.code) + '</span> ' + esc(x.text) + ' <span class="muted">· ' + esc(OB.E[x.element] || '') + '</span>' : f.p ? esc(f.p) : ''; }
  function obErr(k, msg) { var e = $('#f-' + k + '-err'), i = $('#f-' + k); if (e) e.textContent = msg; if (i) { if (msg) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid'); } }
  /** Ralat dan amaran catatan dikira semula pada setiap perubahan teks. */
  function obNoteLive() { var f = OB.f, w = $('#ob-warn'); if (!w) return; $('#ob-cnt').textContent = f.note.length; obErr('note', obNoteErr(f.note.trim())); w.innerHTML = obNoteWarn(f.note, obStudents().map(function (x) { return x.n; })).map(function (t) { return '<p>' + esc(t) + '</p>'; }).join(''); }
  function obNameSet(b, id) {
    var m = OB.f.marks[id]; b.className = 'ob-nm' + (m ? ' on ' + m : ''); b.setAttribute('aria-label', smName(id) + ': ' + (m ? OBM[m][1] : 'belum ditanda'));
    $('.ob-i', b).textContent = m ? OBM[m][0] : ''; $('.ob-t', b).textContent = m ? OBM[m][1] : '';
  }
  function obNames() {
    var ed = OB.f.edit, st = obStudents(), t = ed ? 'button' : 'div'; if (!ed) st = st.filter(function (x) { return OB.f.marks[x.id]; });
    $('#ob-names').innerHTML = st.map(function (x) { return '<' + t + (ed ? ' type="button"' : ' role="listitem"') + ' data-s="' + esc(x.id) + '"><span class="ob-i" aria-hidden="true"></span><span class="ob-x"><span>' + esc(x.n) + (x.c !== OB.f.cid ? ' <span class="small muted">(kini dalam kelas lain)</span>' : '') + '</span><span class="ob-t small"></span></span></' + t + '>'; }).join('') || '<p class="muted">Tiada murid.</p>';
    $all('[data-s]', $('#ob-names')).forEach(function (b) { obNameSet(b, b.dataset.s); }); if (!ed) $('#ob-names').setAttribute('role', 'list'); obCountTxt();
  }
  function obCountTxt() { var f = OB.f, n = { D: 0, B: 0, T: 0 }, all = Object.keys(f.marks); all.forEach(function (id) { n[f.marks[id]]++; }); $('#ob-n').innerHTML = '<b>' + all.length + '</b> daripada ' + obStudents().length + ' murid ditanda' + (all.length ? ': ' + ['D', 'B', 'T'].filter(function (m) { return n[m]; }).map(function (m) { return n[m] + ' ' + OBM[m][1]; }).join(', ') : '') + '.'; }
  function obRevs() {
    var f = OB.f; if (!f.rev.length) return '';
    return '<details class="section"><summary>Sejarah pembetulan (' + f.rev.length + ')</summary><ul class="ob-rev">' + f.rev.map(function (r) {
      return '<li><b>Sebelum ' + esc(fmtTs(r.at)) + '</b><br>' + esc(dateMs(r.on)) + ' · ' + esc(obText(r.p) || r.p) + '<br>' + Object.keys(r.marks).map(function (id) { return esc(smName(id)) + ': ' + OBM[r.marks[id]][1]; }).join('; ') + (r.note ? '<br>Catatan: ' + esc(r.note) : '') + '</li>';
    }).join('') + '</ul></details>';
  }
  /** Semakan pelayar → amaran rekod sama (PD-9-26) → simpan. Tekan berganda dihalang; medan dikunci semasa menunggu. */
  function obSave(dupOk) {
    var q = OB.req, f = OB.f, G = q.type === 'G', form = $('#obf'), e = {}, n = f.note.trim(), ne = obNoteErr(n); if (OB.saving) return;
    if (!f.on) e.date = 'Pilih tarikh.'; else if (f.on > OB.L.today) e.date = 'Tarikh tidak boleh selepas hari ini.'; else if (f.on.slice(0, 4) !== String(SM.d.year)) e.date = 'Tarikh mesti dalam tahun ' + SM.d.year + '.';
    if (!G && !f.sid) e.student = 'Pilih murid.'; if (!f.p) e.practice = 'Pilih amalan.'; if (G && !Object.keys(f.marks).length) e.marks = 'Tandakan sekurang-kurangnya seorang murid.'; if (!G && !f.mark) e.mark = 'Pilih status.'; if (ne) e.note = ne;
    showErrors(form, { ok: !Object.keys(e).length, errors: e }); if (Object.keys(e).length) { var x = $all('.error', form).filter(function (z) { return z.textContent; })[0]; if (x && x.scrollIntoView) x.scrollIntoView({ block: 'center' }); return; }
    var ada = !dupOk && (G ? OB.L.group : OB.L.single).filter(function (r) { return r.id !== f.id && r.on === f.on && r.p === f.p && (G || r.s === f.sid); })[0]; if (ada) return obDup(ada.id);
    var p = { year: SM.d.year, date: f.on, practice: f.p, note: n }; if (G) { p.classId = f.cid; p.marks = f.marks; if (f.formId && !f.id) p.formId = f.formId; } else { p.studentId = f.sid; p.mark = f.mark; }
    if (f.id) { p.id = f.id; p.baseVersion = f.v; } if (dupOk) p.dupOk = true;
    if (S.bg) return obLatar(p, dupOk);
    var btn = $('#ob-save'), fs = $('#ob-fs'); OB.saving = true; busy(btn, true, 'Menyimpan…'); fs.disabled = true;
    var siap = function () { OB.saving = false; if (OB.f !== f || !document.contains(btn)) return false; busy(btn, false); fs.disabled = false; return true; };
    return call(G ? 'obs.groupSave' : 'obs.singleSave', p, { write: true }).then(function (r) {
      if (!r.ok) { WQ.failed++; if (!siap()) return; if (r.code === 'DUPLICATE') return obDup(r.id); showErrors(form, r); var a = $('.form-alert', form); if (a && !a.classList.contains('hidden')) { a.textContent += ' Tanda dan catatan anda masih ada pada skrin ini.'; a.scrollIntoView({ block: 'center' }); } return; }
      siap(); if (OB.f !== f) return; OB.dirty = false; toast(f.id ? 'Pembetulan disimpan.' : 'Pemerhatian disimpan.'); if (S.route === 'pemerhatian-isi') go(obBack(q));
    }, function () { WQ.failed++; siap(); });
  }
  /** P3: tanda dan catatan dipaparkan sebagai disimpan; penghantaran dalam baris gilir memori (tiada nama atau tanda pada storan peranti). */
  function obLatar(p) {
    var q = OB.req, f = OB.f, G = q.type === 'G', L = OB.L, nid = f.id ? '' : uuid(), id = f.id || (G ? 'OBG-' : 'OBI-') + nid, c = { D: 0, B: 0, T: 0 };
    p.marks = p.marks && Object.assign({}, p.marks); if (nid) p.nid = nid;
    if (G) Object.keys(p.marks).forEach(function (k) { c[p.marks[k]]++; });
    var row = G ? { id: id, on: f.on, p: f.p, n: c, v: f.v || 1 } : { id: id, on: f.on, p: f.p, s: f.sid, m: f.mark, v: f.v || 1 }, A = G ? L.group : L.single, lama = A.filter(function (x) { return x.id === id; })[0];
    if (lama) Object.assign(lama, row); else A.push(row);
    var isi = Object.assign({}, f, { marks: Object.assign({}, f.marks) }), kl = smCls(f.cid);
    simpanLatar(G ? 'obs.groupSave' : 'obs.singleSave', { p: p, key: 'obs|' + id, id: id, nid: nid, idf: 'id', label: 'Pemerhatian ' + (G ? (kl ? kl.label : 'kelas') : smName(f.sid)) + ', ' + dateMs(f.on), isi: p.note,
      onOk: function (r) { row.v = r.version; A.forEach(function (x) { if (x.id === id) x.v = r.version; }); },
      buka: function (it) { OB.semula = { f: isi, nid: it.nid }; Q.buang(it); obGo({ type: q.type, id: it.nid ? '' : id, classId: f.cid, studentId: f.sid, back: obBack(q) }); } });
    OB.dirty = false; toast(f.id ? 'Pembetulan disimpan.' : 'Pemerhatian disimpan.'); go(obBack(q)); return Promise.resolve();
  }
  function obDup(id) {
    var q = OB.req; openModal('<h2>Rekod yang sama sudah ada</h2><p>Pemerhatian bagi ' + (q.type === 'G' ? 'kelas' : 'murid') + ', amalan dan tarikh ini sudah direkodkan.</p><p class="small muted">Jika anda membuka rekod sedia ada, isian pada skrin ini dibuang.</p>' +
      '<div class="modal-actions ob-dup"><button type="button" class="btn" id="od-x">Batal</button><button type="button" class="btn" id="od-o">Buka rekod sedia ada</button><button type="button" class="btn primary" id="od-y">Ya, simpan juga</button></div>');
    $('#od-x').onclick = closeModal; $('#od-x').focus(); $('#od-o').onclick = function () { closeModal(); obGo({ type: q.type, id: id, back: q.back }); }; $('#od-y').onclick = function () { closeModal(); obSave(true); };
  }

  // ---------- Sejarah murid (dalam profil) dan kad dashboard
  PAGES['sejarah-rekod-murid'] = function (m) { if (m && m.state === 'LOCKED') return PAGES.modul(m); SM.id = ''; SM.m = m || SM.m; smLoad(spRender); };
  function obHistory(x) {
    var box = $('#ob-his'); if (!box) return;
    var y = SM.d.year, lama = (S.years ? S.years.options : []).filter(function (o) { return o.active && o.year < y; }).map(function (o) { return o.year; }), seq = S.pageSeq;
    Promise.all([call('obs.history', { year: y, studentId: x.id }), obCat(obLevel(smCls(x.c)))]).then(function (r) {
      if (seq !== S.pageSeq || !document.contains(box)) return;
      if (!r[0].ok) { box.innerHTML = '<p class="muted">' + esc(r[0].message || 'Ralat.') + '</p>'; return; }
      box.innerHTML = obHisHtml(r[0]) + lama.map(function (z) { return '<div class="ob-old" id="ob-y' + z + '"><button type="button" class="btn sm" data-oy="' + z + '">Papar rekod ' + z + '</button></div>'; }).join(''); obHisBind(box);
      if (r[0].canWrite && x.s === 'ACTIVE' && obOpen('OBS_INDIVIDUAL')) { var a = $('#ob-add'); a.hidden = false; a.onclick = function () { obGo({ type: 'I', studentId: x.id, back: 'profil-murid' }); }; }
      $all('[data-oy]', box).forEach(function (b) { b.onclick = function () {
        busy(b, true, 'Memuatkan…'); var z = Number(b.dataset.oy);
        call('obs.history', { year: z, studentId: x.id }).then(function (h) { var el = $('#ob-y' + z); if (!el) return; if (!h.ok && h.code !== 'NOT_FOUND') { busy(b, false); return toast(h.message || 'Ralat.'); } el.innerHTML = '<h3>Tahun ' + z + '</h3>' + (h.ok ? obHisHtml(h) : '<p class="muted">Tiada rekod murid ini bagi ' + z + '.</p>'); obHisBind(el); });
      }; });
    });
  }
  function obHisHtml(h) {
    var all = h.group.map(function (r) { return Object.assign({ g: 1 }, r); }).concat(h.single).sort(function (a, b) { return b.on.localeCompare(a.on); });
    if (!all.length) return '<p class="muted">' + OBS_NONE + '.</p>';
    return OB.EL.map(function (e) { // nama dan susunan daripada katalog
      var L = all.filter(function (r) { return elOf(r.p) === e; }), n = function (m) { return L.filter(function (r) { return r.m === m; }).length; };
      return '<section class="ob-el"><h3>' + esc(OB.E[e] || e) + '</h3>' + (L.length ? '<p class="small muted">' + L.length + ' rekod: ' + ['D', 'B', 'T'].filter(n).map(function (m) { return n(m) + ' ' + OBM[m][1]; }).join(', ') + '</p><ul class="ob-h">' + L.map(function (r) {
        return '<li' + (h.year === SM.d.year ? ' class="ob-k"><button type="button" class="ob-hb" data-oid="' + esc(r.id) + '" data-g="' + (r.g || '') + '">' : '><div class="ob-hb">') + '<span class="ob-hd">' + esc(dateMs(r.on)) + ' ' + obBadge(r.m) + '</span><span>' + esc(obText(r.p) || r.p) + '</span><span class="small muted">' + (r.g ? 'Berkumpulan' : 'Individu') + '</span>' + (r.note ? '<span class="small">Catatan: ' + esc(r.note) + '</span>' : '') + (h.year === SM.d.year ? '</button>' : '</div>') + '</li>';
      }).join('') + '</ul>' : '<p class="small muted">' + OBS_NONE + '.</p>') + '</section>';
    }).join('');
  }
  function obHisBind(box) { $all('[data-oid]', box).forEach(function (b) { b.onclick = function () { obGo({ type: b.dataset.g ? 'G' : 'I', id: b.dataset.oid, back: 'profil-murid' }); }; }); }
  /** Kad "Murid belum diperhatikan": dimuatkan SELEPAS dashboard; bilangan sahaja; tidak disimpan dalam salinan peranti. */
  function obCardHtml(sub) { return sub && sub.status === 'ACTIVE' && sub.packageId === 'PREMIUM' && obOpen('OBS_GROUP') ? '<div class="card fcard" id="ob-card">' + cardHead('menu-pemerhatian-berkumpulan', 'Murid belum diperhatikan', '') + '<div id="ob-card-b"><p class="small muted">Memuatkan…</p></div></div>' : ''; }
  function obCardLoad() {
    if (!$('#ob-card')) return;
    call('obs.unseen', { year: yearSel() }).then(function (r) {
      var c = $('#ob-card'); if (!c) return; if (!r.ok) return c.remove();
      var L = r.classes, sisa = L.filter(function (k) { return k.none; });
      $('#ob-card-b').innerHTML = (!L.length ? '<p class="small muted">Belum ada murid. Tambah murid dalam Senarai Murid dahulu.</p>' : !sisa.length ? '<p class="small">Semua murid sudah mempunyai rekod pemerhatian tahun ini.</p>' :
        '<p class="small muted">Murid tanpa sebarang rekod pemerhatian tahun ini.</p>' + sisa.slice(0, 5).map(function (k) { return '<div class="pc-row"><div class="pc-top"><b>' + esc(k.label) + '</b><span class="pc-n">' + k.none + ' daripada ' + k.total + '</span></div></div>'; }).join('') + (sisa.length > 5 ? '<p class="small muted">dan ' + (sisa.length - 5) + ' kelas lagi.</p>' : '')) +
        '<button class="btn sm" data-go="' + (L.length ? 'pemerhatian-berkumpulan' : 'senarai-murid') + '">' + (L.length ? 'Rekod pemerhatian' : 'Senarai Murid') + '</button>'; bindGo(c);
    });
  }

  // ---------- Cetakan murid: senarai kelas (A4 potret) dan senarai semak kosong bulanan (A4 landskap, PD-9-2)
  function smCheckModal() {
    var now = new Date(), y = SM.d.year, m = now.getFullYear() === y ? now.getMonth() + 1 : 1;
    openModal('<h2>Senarai semak kosong</h2><p class="small muted">Nama murid × amalan bulan itu, untuk diisi dengan pen. Tiada tanda disimpan dalam KARIS.</p><form id="ssf" novalidate>' + field({ name: 'month', label: 'Bulan', type: 'select', value: m, options: MONTHS_MS.map(function (t, i) { return { value: i + 1, label: t + ' ' + y }; }) }) +
      '<div class="modal-actions"><button type="button" class="btn" id="ss-x">Batal</button>' + (isPhone() ? '' : '<button type="button" class="btn" id="ss-p">Muat turun PDF</button>') + '<button type="submit" class="btn primary">Cetak</button></div></form>');
    $('#ss-x').onclick = closeModal;
    var run = function (pdf) { return smPrint('CHECK', Number($('#f-month').value), pdf, closeModal); };
    if ($('#ss-p')) $('#ss-p').onclick = function () { var b = this; busy(b, true); run(true).then(function () { busy(b, false); }); };
    onSubmit($('#ssf'), function () { return run(false); });
  }
  function smPrint(kind, month, pdf, before) {
    var p = { year: SM.d.year, classId: SM.cls, kind: kind }; if (month) p.month = month;
    if (!before) toast('Menyediakan cetakan…');
    return call('student.print', p).then(function (r) {
      if (!r.ok) return toast(r.message || 'Cetakan tidak dapat disediakan.');
      if (before) before();
      var root = $('#print-root'); if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
      var chk = kind === 'CHECK', names = r.names.slice().sort(function (a, b) { return a.localeCompare(b, 'ms', { numeric: true }); }), sch = r.schoolName ? '<br>' + esc(r.schoolName) : '', ttl = (chk ? 'Senarai Semak Pemerhatian — ' + esc(r.monthName + ' ' + r.year) : 'Senarai Murid — ' + esc(r.className) + ' (' + r.year + ')');
      var foot = '<div class="rb-foot"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="12" height="12"> Dijana melalui KARIS pada ' + esc(r.generatedAt) + '</div>', meta = '<p class="rb-meta">' + esc(r.teacherName) + sch + '<br>Kelas: ' + esc(r.className) + ' · ' + esc(r.gradeLabel) + ' · ' + names.length + ' murid</p>', body;
      if (!chk) body = '<table class="rb-t sm-pt"><thead><tr><th class="sm-no">Bil.</th><th>Nama</th><th class="sm-nt">Catatan</th></tr></thead><tbody>' + names.map(function (n, i) { return '<tr><td class="sm-no">' + (i + 1) + '</td><td>' + esc(n) + '</td><td></td></tr>'; }).join('') + '</tbody></table>';
      else {
        var c = r.practices.length ? r.practices : [1, 2, 3, 4].map(function (w) { return { week: w, text: '' }; });
        body = '<p class="rb-note sm-key">Tanda: <b>✓</b> Diperhatikan &nbsp; <b>–</b> Belum diperhatikan &nbsp; <b>?</b> Tidak dapat ditentukan &nbsp; kosong = tiada rekod' + (r.practices.length ? '' : '. Tiada amalan dirancang bagi bulan ini; tulis amalan dalam pengepala lajur') + '</p>' +
          '<table class="rb-t sm-pt sm-ck"><thead><tr><th class="sm-no">Bil.</th><th class="sm-nm">Nama</th>' + c.map(function (x) { return '<th>Minggu ' + x.week + '<br><span class="sm-am">' + (esc(x.text) || '&nbsp;<br>&nbsp;<br>&nbsp;') + '</span></th>'; }).join('') + '</tr></thead><tbody>' +
          names.map(function (n, i) { return '<tr><td class="sm-no">' + (i + 1) + '</td><td>' + esc(n) + '</td>' + c.map(function () { return '<td></td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
      }
      root.innerHTML = '<div class="' + (chk ? 'sk-doc' : 'rb-doc') + '"><h1 class="rb-h">' + ttl + '</h1>' + meta + body + foot + '</div>';
      return doPrint(chk ? 'sk' : 'rb', pdfName(chk ? ['SenaraiSemak', r.className, r.monthName, r.year] : ['SenaraiMurid', r.className, r.year]), pdf);
    });
  }

  // ------------------------------------------------------------ Iterasi 9C: rumusan, Laporan Kemajuan (Premium) dan analitik (semua pakej)
  // Draf dikira oleh pelayan daripada rekod setiap kali dibuka. Nama dan teks berada dalam memori halaman sahaja. Setiap simpanan menunggu pelayan.
  var SU = { from: '', to: '', terms: [], own: false, L: null, o: null, r: null, sid: '', ed: false, baru: false, dirty: false, saving: false, m: {} };
  var SU_KIND = { WAIT: ['Sedang disahkan…', 'info'], GENERATED: ['Draf dijana', ''], EDITED: ['Draf disunting', 'info'], CONFIRMED: ['Disahkan', 'ok'] };
  function suClear() { SU.L = null; SU.o = null; SU.r = null; SU.ed = false; SU.dirty = false; SU.saving = false; }
  window.addEventListener('beforeunload', function (e) { if (SU.dirty) { e.preventDefault(); e.returnValue = ''; } });
  function suBadge(kind, stale) { var k = SU_KIND[kind]; return (k ? '<span class="badge ' + k[1] + '">' + k[0] + '</span>' : '<span class="badge">Belum disimpan</span>') + (stale ? ' <span class="badge warn">Mungkin lapuk</span>' : ''); }
  function suSpan(a, b) { return dateMs(a) + ' hingga ' + dateMs(b); }
  function suSet(r) { SU.from = r.from; SU.to = r.to; SU.terms = r.terms || []; }
  function suPeriod() { var y = SM.d ? SM.d.year : yearSel(); if (SU.from.slice(0, 4) !== String(y)) { SU.from = SU.to = ''; SU.own = false; } return SU.from ? { from: SU.from, to: SU.to } : {}; }
  function suPlaceholder(ok) { return ok ? '' : '<div class="alert info">Ayat rumusan sedang disemak. Skrin ini memaparkan penanda sementara dan belum boleh digunakan.</div>'; }
  /** Pilihan kelas dan tempoh. Penggal diambil daripada takwim yang disahkan Super Admin (PD-9-19). */
  function suBar(extra, noClass) {
    var i = SU.own ? -1 : SU.terms.map(function (t) { return t.from === SU.from && t.to === SU.to; }).indexOf(true), y = SM.d ? SM.d.year : yearSel();
    return '<div class="section su-bar"><div class="toolbar sm-bar">' + (noClass ? '' : '<label class="sm-f" for="su-c"><span class="small muted">Kelas</span><select id="su-c">' + smClsOpts(true).map(function (o) { return '<option value="' + esc(o.value) + '"' + (o.value === SM.cls ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select></label>') +
      '<label class="sm-f" for="su-p"><span class="small muted">Tempoh</span><select id="su-p">' + SU.terms.map(function (t, j) { return '<option value="' + j + '"' + (j === i ? ' selected' : '') + '>Penggal ' + t.n + ' (' + esc(ddmm(t.from)) + '–' + esc(ddmm(t.to)) + ')</option>'; }).join('') + '<option value="own"' + (i < 0 ? ' selected' : '') + '>Tarikh sendiri</option></select></label>' +
      '<form class="su-own" id="su-own"' + (i < 0 ? '' : ' hidden') + '><label class="sm-f" for="su-f"><span class="small muted">Dari</span><input type="date" id="su-f" value="' + esc(SU.from) + '" min="' + y + '-01-01" max="' + y + '-12-31" required></label><label class="sm-f" for="su-t"><span class="small muted">Hingga</span><input type="date" id="su-t" value="' + esc(SU.to) + '" min="' + y + '-01-01" max="' + y + '-12-31" required></label><button class="btn" type="submit">Papar</button></form>' + (extra || '') + '</div></div>';
  }
  function suBarBind(reload) {
    if ($('#su-c')) $('#su-c').onchange = function () { var c = this.value, el = this; suLeave().then(function (ok) { if (!ok) { el.value = SM.cls; return; } SM.cls = c; reload(); }); };
    $('#su-p').onchange = function () {
      var el = this; if (el.value === 'own') { $('#su-own').hidden = false; $('#su-f').focus(); return; }
      var t = SU.terms[Number(el.value)]; suLeave().then(function (ok) { if (!ok) return; SU.own = false; SU.from = t.from; SU.to = t.to; reload(); });
    };
    $('#su-own').onsubmit = function (e) {
      e.preventDefault(); var a = $('#su-f').value, b = $('#su-t').value; if (!a || !b) return toast('Pilih kedua-dua tarikh.'); if (a > b) return toast('Tarikh mula mesti sebelum tarikh akhir.');
      suLeave().then(function (ok) { if (!ok) return; SU.own = true; SU.from = a; SU.to = b; reload(); });
    };
  }
  function suLeave() { return SU.dirty ? UI.confirm({ title: 'Rumusan belum disimpan', body: 'Suntingan yang belum disimpan akan hilang.', ok: 'Teruskan' }).then(function (ok) { if (ok) SU.dirty = false; return ok; }) : Promise.resolve(true); }
  function suNoClass() { content('<div class="section empty">' + icon('menu-pengurusan-kelas') + '<h2>Belum ada kelas bagi ' + SM.d.year + '</h2><p class="muted">Cipta kelas, tambah murid dan rekod pemerhatian dahulu.</p>' + (SM.d.readOnly ? '' : '<button class="btn primary" data-go="kelas">Pengurusan Kelas</button>') + '</div>'); bindGo(); }
  /** Muatkan, dan abaikan jawapan jika guru sudah beralih ke skrin lain. */
  function suCall(action, p, then) { var seq = ++S.pageSeq; return call(action, Object.assign({ year: SM.d.year }, p)).then(function (r) { if (seq !== S.pageSeq) return; if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(SM.m, r) : errorBox(r); then(r); }); }
  function suPage(key, m, fn) { SU.m[key] = m || SU.m[key]; if (m && m.state === 'LOCKED') return PAGES.modul(m); SM.m = SU.m[key]; smLoad(function () { if (!SM.d.ack) return smAck(); if (!smCls(SM.cls)) return suNoClass(); fn(); }); }

  /** Pakej kelas (Pelan P3, Bahagian A): status, draf dan versi semua murid dalam satu jawapan, dalam memori halaman sahaja. Murid seterusnya dibuka tanpa menunggu pelayan. */
  function suKelas(then) {
    var p = Object.assign({ classId: SM.cls }, suPeriod());
    suCall('sum.kelas', p, function (r) { suSet(r); rcAlias('sum.kelas', Object.assign({ year: SM.d.year }, p), { year: SM.d.year, classId: r.classId, from: r.from, to: r.to }); then(r); });
  }
  /** Satu rumusan daripada pakej, dalam bentuk jawapan sum.open. null = tiada dalam pakej (murid tidak aktif atau pakej tamat). */
  function suItem(r, type, sid) {
    var it = type === 'G' ? r.G : r.I.filter(function (x) { return x.s === sid; })[0], si = r.S.indexOf(sid); if (!it) return null;
    return { ok: true, year: r.year, type: type, sid: it.s, classId: r.classId, classLabel: r.classLabel, level: r.level, grade: r.grade, from: r.from, to: r.to, terms: r.terms, pick: it.pick, canWrite: r.canWrite, approved: r.approved, notes: r.notes,
      recs: it.recs.map(function (i) { var q = r.R[i]; return type === 'I' ? { id: q[0], on: q[1], p: q[2], m: q[4] ? q[3].charAt(si) : q[3] } : { on: q[1], p: q[2], g: q[4] ? 1 : 0 }; }), draft: it.draft, id: it.id, v: it.v, versions: it.versions };
  }
  /** Peraturan yang sama seperti obsNoteNorm_ pelayan. */
  function suNorm(v) { return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\ufeff]/g, ' ').trim(); }
  function suForget() { Object.keys(RC.map).forEach(function (k) { if (k.indexOf('sum.kelas|') === 0) delete RC.map[k]; }); }
  /** Selepas simpanan berjaya: kemas kini pakej dalam memori dengan versi yang ditulis pelayan. false = tidak dapat dikemas kini (muat semula daripada pelayan). */
  function suPatch(o, r, T) {
    var sid = o.sid, ok = false, siap = [];
    if (!r.rows) { suForget(); return false; }
    var baru = r.rows.map(function (q) {
      var g = q.kind === 'GENERATED'; return { no: q.no, kind: q.kind, at: q.at, lines: g ? o.draft.lines : o.draft.lines.map(function (l, i) { return { t: l.t, e: l.e, text: suNorm(T.t[i]), src: l.src }; }), extra: g ? '' : suNorm(T.extra), pick: o.pick, by: o.draft.by, n: o.draft.n, total: o.draft.total, stale: false };
    });
    Object.keys(RC.map).forEach(function (k) {
      var e = RC.map[k], P = e.res; if (k.indexOf('sum.kelas|') !== 0 || P.classId !== o.classId || P.from !== o.from || P.to !== o.to) return;
      var it = sid === 'G' ? P.G : P.I.filter(function (x) { return x.s === sid; })[0]; if (!it) { delete RC.map[k]; return; }
      if (siap.indexOf(P) < 0) { siap.push(P); it.pick = o.pick; it.draft = o.draft; it.id = r.id; it.v = r.version; it.versions = baru.slice().reverse().concat(it.versions); } // entri alias berkongsi objek yang sama
      e.json = rcJson(P); ok = true;
    });
    return ok;
  }

  PAGES['rumusan-individu'] = function (m) { suPage('I', m, suList); };
  function suList() {
    content(suBar() + '<div class="section">' + UI.skeleton(3) + '</div>'); suBarBind(suList);
    suKelas(function (r) {
      var H = {}, N = {}; r.I.forEach(function (it) { N[it.s] = it.draft.n; if (it.versions[0]) H[it.s] = it.versions[0]; }); obCat(r.level); // katalog dipramuat: murid dibuka tanpa menunggu
      var st = smSort(SM.d.students.filter(function (x) { return x.c === SM.cls && x.s === 'ACTIVE'; })), nS = st.filter(function (x) { return (H[x.id] || {}).kind === 'CONFIRMED'; }).length, rek = function (x) { return N[x.id] ? N[x.id] + ' rekod' : 'Tiada rekod'; }, b = function (x) { var h = H[x.id]; return h ? suBadge(h.kind, h.stale) : N[x.id] ? '<span class="badge">Belum disimpan</span>' : ''; };
      content(suPlaceholder(r.approved) + suBar() + '<div class="section"><p class="small muted">' + esc(suSpan(r.from, r.to)) + ' · ' + nS + ' daripada ' + st.length + ' rumusan disahkan</p>' +
        UI.table({ caption: 'Rumusan individu', empty: 'Belum ada murid aktif dalam kelas ini.', rows: st, label: function (x) { return x.n; }, primary: function (x) { suGo(x.id, 'rumusan-individu'); }, mob: function (x) { return { t: esc(x.n), s: [rek(x)], b: b(x) }; }, cols: [
          { label: 'Nama', html: function (x) { return esc(x.n); } }, { label: 'Pemerhatian', w: 18, html: rek }, { label: 'Rumusan', w: 32, html: b }] }) + '</div>');
      suBarBind(suList);
    });
  }
  function suGo(id, back) { SU.sid = id; SU.o = null; CHILD['rumusan-isi'] = back; go('rumusan-isi'); }
  PAGES['rumusan-isi'] = function () {
    if (!SU.sid) return go('rumusan-individu'); $('#pagetitle').textContent = 'Rumusan Individu';
    smLoad(function () { var x = SM.d.students.filter(function (y) { return y.id === SU.sid; })[0]; if (!x) return go('rumusan-individu'); SM.cls = x.c; suOpen('I'); });
  };
  PAGES['rumusan-berkumpulan'] = function (m) { suPage('G', m, function () { suOpen('G'); }); };

  // ---------- Satu rumusan (murid atau kelas)
  function suReq(type) { return Object.assign({ year: SM.d.year, type: type }, type === 'I' ? { studentId: SU.sid } : { classId: SM.cls }, suPeriod()); }
  function suOpen(type, pick, simpan) {
    content(suBar('', type === 'I') + '<div class="section"><p class="muted" role="status">Menyusun rumusan daripada rekod…</p>' + UI.skeleton(3) + '</div>'); suBarBind(function () { suOpen(type); });
    var p = suReq(type), terus = function () { if (pick) p.pick = pick; suCall('sum.open', p, papar); };
    if (pick) return terus();
    suKelas(function (r) { var o = suItem(r, type, SU.sid); if (o) papar(o); else { p = suReq(type); terus(); } });
    function papar(r) {
      suSet(r); r.sid = type === 'G' ? 'G' : SU.sid;
      obCat(r.level).then(function (c) {
        if (!c.ok) return errorBox(c);
        var v = r.versions[0]; SU.o = r; SU.saving = false; SU.dirty = false; SU.ed = false; SU.baru = false;
        // Versi terkini masih sepadan dengan rekod → sambung daripadanya. Lapuk → versi itu dipaparkan sehingga guru menyusun draf baharu.
        SU.T = suFrom(v && !v.stale && !pick ? v : null);
        if (simpan) { SU.T.t = r.draft.lines.map(function (l, i) { var k = simpan.k[l.t + l.e]; return k === undefined ? r.draft.lines[i].text : k; }); SU.T.extra = simpan.extra; SU.dirty = true; SU.ed = true; }
        suRender();
      });
    }
  }
  /** Teks pada skrin: { t: [ayat mengikut kedudukan draf], extra }. */
  function suFrom(v) {
    var L = SU.o.draft.lines, by = {}; if (v) v.lines.forEach(function (l) { by[l.t + l.e] = l.text; });
    return { t: L.map(function (l) { var k = by[l.t + l.e]; return k === undefined ? l.text : k; }), extra: v ? v.extra : '' };
  }
  /** Peraturan yang sama seperti pelayan (sumShort_ dan sumText_); ujian unit membandingkan kedua-duanya. */
  function suShort(lines) {
    var L = []; [/^[IK]-2$/, /^(I-3|I-5|K-4|K-6)$/, /^K-3$/].some(function (re) { L = lines.filter(function (l) { return l.text && re.test(l.t); }); return L.length; });
    return L;
  }
  function suText(lines, extra, short) { return (short ? suShort(lines) : lines).filter(function (l) { return l.text; }).map(function (l) { return l.text; }).concat(extra ? [extra] : []).join(short ? ' ' : '\n'); }
  function suNow() { var L = SU.o.draft.lines; return L.map(function (l, i) { return { t: l.t, e: l.e, text: SU.T.t[i], src: l.src }; }); }
  function suCopy(lines, extra, short) {
    var t = suText(lines, extra, short); if (!t) return toast('Tiada ayat untuk disalin dalam pilihan ini.');
    var tangan = function () { openModal('<h2>Salin teks</h2><p>Pilih dan salin teks ini.</p><textarea rows="8" readonly id="cp-t">' + esc(t) + '</textarea><div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button></div>'); $('#mclose').onclick = closeModal; $('#cp-t').select(); };
    if (!navigator.clipboard) return tangan(); navigator.clipboard.writeText(t).then(function () { toast('Teks disalin (' + t.length + ' aksara).'); }, tangan);
  }
  function suSrc(src) {
    var R = SU.o.recs.filter(function (r, i) { return src.indexOf(i) >= 0; }); if (!R.length) return '';
    return '<details><summary>Lihat ' + R.length + ' rekod sumber</summary><ul class="su-src">' + R.map(function (r) { return '<li>' + esc(dateMs(r.on)) + ' ' + (r.m ? obBadge(r.m) : '<span class="small muted">' + (r.g ? 'Berkumpulan' : 'Individu') + '</span>') + '<br>' + esc(obText(r.p) || r.p) + '</li>'; }).join('') + '</ul></details>';
  }
  function suRender() {
    var o = SU.o, I = o.type === 'I', v = o.versions[0], x = I ? SM.d.students.filter(function (y) { return y.id === SU.sid; })[0] : null, lapuk = !!(v && v.stale && !SU.baru), w = o.canWrite && o.draft.n > 0 && !!o.approved, w0 = o.canWrite && o.draft.n > 0;
    var L = lapuk ? v.lines : suNow(), ex = lapuk ? v.extra : SU.T.extra, ed = SU.ed && w0 && !lapuk;
    content(suPlaceholder(o.approved) + (!o.canWrite ? '<div class="alert info">Baca sahaja: ' + (SM.d.readOnly ? 'tahun lepas.' : 'pakej semasa anda tidak merangkumi rumusan.') + '</div>' : '') + suBar('', I) +
      '<div class="section" id="su"><div class="toolbar"><h2 class="flex1">' + esc(I ? x.n : 'Kelas ' + o.classLabel) + '</h2>' + (I ? '<button type="button" class="btn sm" id="su-back">Kembali</button>' : '') + '</div>' +
      '<div class="su-meta"><span>' + esc((I ? o.classLabel + ' · ' : '') + suSpan(o.from, o.to)) + '</span>' + (o.draft.n ? '<span class="muted">' + o.draft.n + ' rekod</span>' : '') + (v ? suBadge(v.kind, lapuk) : o.draft.n ? suBadge('GENERATED') : '') + '</div>' +
      (lapuk ? '<div class="alert warn"><p>' + esc(o.notes.stale) + '</p>' + (w0 ? '<button type="button" class="btn sm" id="su-new">Susun draf baharu</button>' : '') + '</div>' : '') + '<form id="suf" novalidate><div class="form-alert hidden" role="alert"></div>' +
      L.map(function (l, i) { return '<div class="su-ln">' + (ed ? '<textarea data-i="' + i + '" maxlength="1500" aria-label="Ayat ' + (i + 1) + '">' + esc(l.text) + '</textarea>' : l.text ? '<p>' + esc(l.text) + '</p>' : '<p class="muted">(Ayat ini dibuang oleh guru)</p>') + (lapuk ? '' : suSrc(l.src)) + '</div>'; }).join('') +
      (ed ? '<div class="field su-ln"><label for="su-extra">Tambahan guru (pilihan)</label><textarea id="su-extra" rows="3" maxlength="600">' + esc(ex) + '</textarea><div class="hint">Tulis tingkah laku yang dilihat sahaja. Jangan masukkan nama, maklumat kesihatan atau keluarga.</div></div>' : ex ? '<div class="su-ln"><p>' + esc(ex) + '</p></div>' : '') +
      (w0 && !lapuk ? '<div class="su-acts">' + (ed ? '<button type="button" class="btn" id="su-draf">Simpan draf</button>' : '<button type="button" class="btn" id="su-ed">Sunting</button>') + '<button type="submit" class="btn primary" id="su-ok">Sahkan rumusan</button>' + (I && ed ? '<button type="button" class="btn" id="su-pick">Pilih amalan peneguhan</button>' : '') + '</div>' : '') + '</form>' +
      '<div class="su-acts"><button type="button" class="btn sm" id="su-c1">Salin teks ringkas</button><button type="button" class="btn sm" id="su-c2">Salin teks penuh</button></div>' + (!o.draft.n && I && o.canWrite ? '<p><button type="button" class="btn primary" id="su-rek">Rekod pemerhatian</button></p>' : '') +
      '<div class="su-notes small muted">' + (o.draft.n ? '<p>' + esc(o.notes.sppb) + '</p>' + (o.draft.by.some(function (b) { return b.ok === false; }) ? '<p>' + esc(o.notes.gap) + '</p>' : '') : '') + '<p>' + esc(o.notes.disclaimer) + '</p></div></div>' +
      (o.versions.length ? '<div class="section"><h2>Versi tersimpan</h2><ul class="su-vers">' + o.versions.map(function (q, i) { return '<li>' + suBadge(q.kind, q.stale) + '<span class="flex1 small">' + esc(fmtTs(q.at)) + '</span><button type="button" class="btn sm" data-v="' + i + '">Lihat</button></li>'; }).join('') + '</ul></div>' : ''));
    suBarBind(function () { suOpen(o.type); }); suBind(L, ex, w);
  }
  function suBind(L, ex, w) {
    var o = SU.o, on = function (id, fn) { var b = $('#' + id); if (b) b.onclick = fn; }, tinggi = function (t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 4 + 'px'; };
    $all('#suf textarea').forEach(function (t) { if (t.dataset.i) tinggi(t); t.oninput = function () { SU.dirty = true; if (t.dataset.i) { SU.T.t[Number(t.dataset.i)] = t.value; tinggi(t); } else SU.T.extra = t.value; }; });
    on('su-back', function () { go(CHILD['rumusan-isi'] || 'rumusan-individu'); });
    on('su-new', function () { SU.baru = true; SU.T = suFrom(null); suRender(); });
    on('su-ed', function () { SU.ed = true; suRender(); var t = $('#suf textarea'); if (t) t.focus({ preventScroll: true }); });
    on('su-rek', function () { obGo({ type: 'I', studentId: SU.sid, back: 'profil-murid' }); });
    on('su-c1', function () { suCopy(L, '', true); }); on('su-c2', function () { suCopy(L, ex, false); });
    on('su-pick', suPick); on('su-draf', function () { suSave(false, this); });
    if (!w) ['su-ok', 'su-draf'].forEach(function (id) { var b = $('#' + id); if (b) { b.disabled = true; b.title = 'Menunggu semakan ayat templat'; } });
    var f = $('#suf'); f.onsubmit = function (e) {
      e.preventDefault(); if (!w || SU.saving) return;
      var x = o.type === 'I' ? SM.d.students.filter(function (y) { return y.id === SU.sid; })[0].n : 'kelas ' + o.classLabel;
      UI.confirm({ title: 'Sahkan rumusan?', body: 'Sahkan rumusan ' + x + ' bagi ' + suSpan(o.from, o.to) + '? Versi yang disahkan tidak boleh diubah, tetapi anda boleh membuat versi baharu kemudian.', ok: 'Ya, sahkan', danger: false }).then(function (ok) { if (ok) suSave(true, $('#su-ok')); });
    };
    $all('[data-v]').forEach(function (b) { b.onclick = function () {
      var q = o.versions[Number(b.dataset.v)];
      openModal('<h2>Versi ' + esc(fmtTs(q.at)) + '</h2><p>' + suBadge(q.kind, q.stale) + '</p>' + (q.stale ? '<p class="small muted">' + esc(o.notes.stale) + '</p>' : '') + '<p class="su-pv">' + esc(suText(q.lines, q.extra, false)) + '</p><div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button><button type="button" class="btn primary" id="vc">Salin teks penuh</button></div>');
      $('#mclose').onclick = closeModal; $('#vc').onclick = function () { closeModal(); suCopy(q.lines, q.extra, false); };
    }; });
  }
  /** P3: rumusan disimpan di latar. Semasa menunggu, versi sementara dipaparkan; "Disahkan" hanya selepas pelayan menjawab (PD-P-13). */
  function suLatar(confirm) {
    var o = SU.o, T = { t: SU.T.t.slice(), extra: SU.T.extra }, v0 = o.versions[0], at = new Date().toISOString(), no = v0 ? v0.no : 0, rows = [], I = o.type === 'I';
    var nama = I ? smName(SU.sid) : 'kelas ' + o.classLabel, teks = T.t.concat([T.extra]).filter(function (x) { return x; });
    if (!T.t.some(function (x) { return suNorm(x); })) return showErrors($('#suf'), { ok: false, message: 'Rumusan tidak boleh kosong.' });
    if (!v0 || v0.stale || (v0.pick || []).join() !== (o.pick || []).join()) rows.push({ no: ++no, kind: 'GENERATED', at: at });
    if (confirm) rows.push({ no: ++no, kind: 'WAIT', at: at }); else if (suNorm(T.extra) || T.t.some(function (x, i) { return suNorm(x) !== o.draft.lines[i].text; })) rows.push({ no: ++no, kind: 'EDITED', at: at });
    var id = 'sum|' + [o.type, o.sid, o.classId, o.from, o.to].join('|'), base = o.v, p = Object.assign(suReq(o.type), { from: o.from, to: o.to, pick: o.pick, sig: o.draft.sig, texts: T.t, extra: T.extra, confirm: confirm, baseVersion: base });
    var ada = suPatch(o, { id: o.id, version: base, rows: rows }, T);
    simpanLatar('sum.save', { p: p, key: id + (confirm ? '|C' : ''), id: id, label: (confirm ? 'Sahkan rumusan ' : 'Rumusan ') + nama, isi: teks.join('\n'),
      onOk: function (r) {
        suKelasItem(o, function (it) { it.id = r.id; it.v = r.version; if (r.rows && r.rows.length === rows.length) rows.forEach(function (w, i) { it.versions.forEach(function (q) { if (q.no === w.no && q.at === at) { q.no = r.rows[i].no; q.kind = r.rows[i].kind; q.at = r.rows[i].at; } }); }); else ada = false; });
        if (!ada) suForget();
        if (confirm) { toast('Rumusan ' + nama + ' disahkan.'); suSegar(o); } else if (!ada) suSegar(o);
      },
      onTolak: function () { suSegar(o); }, buka: function (it) { Q.buang(it); if (I) { SU.sid = o.sid; go('rumusan-isi'); } else go('rumusan-berkumpulan'); } });
    SU.dirty = false; SU.ed = false; toast(confirm ? 'Rumusan sedang disahkan. Anda boleh meneruskan kerja.' : 'Draf disimpan.');
    if (I && confirm) go(CHILD['rumusan-isi'] || 'rumusan-individu'); else suOpen(o.type);
  }
  function suKelasItem(o, f) {
    var siap = []; Object.keys(RC.map).forEach(function (k) {
      var P = RC.map[k].res; if (k.indexOf('sum.kelas|') !== 0 || P.classId !== o.classId || P.from !== o.from || P.to !== o.to || siap.indexOf(P) >= 0) return;
      siap.push(P); var it = o.sid === 'G' ? P.G : P.I.filter(function (x) { return x.s === o.sid; })[0]; if (it) f(it);
    });
  }
  /** Paparan rumusan yang terjejas dilukis semula selepas pelayan menjawab, jika guru tidak sedang menyunting. */
  function suSegar(o) { if (/^rumusan-/.test(S.route) && !pageBusy() && (S.route !== 'rumusan-isi' || SU.sid === o.sid)) rerender(); }
  function suSave(confirm, btn) {
    if (S.bg) return suLatar(confirm);
    var o = SU.o, T = SU.T; if (SU.saving) return; SU.saving = true; busy(btn, true, confirm ? 'Mengesahkan…' : 'Menyimpan…'); showErrors($('#suf'), null); $all('#suf textarea, #su button').forEach(function (e) { if (e !== btn) e.disabled = true; });
    return call('sum.save', Object.assign(suReq(o.type), { from: o.from, to: o.to, pick: o.pick, sig: o.draft.sig, texts: T.t, extra: T.extra, confirm: confirm, baseVersion: o.v }), { write: true }).then(function (r) {
      SU.saving = false; if (r.ok) suPatch(o, r, T); else suForget(); // gagal (cth. rekod berubah di peranti lain): bukaan seterusnya membaca pelayan
      if (SU.o !== o) return;
      if (!r.ok) { busy(btn, false); $all('#suf textarea, #su button').forEach(function (e) { e.disabled = false; }); return showErrors($('#suf'), r); }
      SU.dirty = false; SU.ed = false; toast(confirm ? 'Rumusan disahkan.' : 'Draf disimpan.'); suOpen(o.type); // daripada memori; tiada muatan semula penuh
    });
  }
  /** Amalan peneguhan dipilih oleh guru sendiri (maksimum 3); KARIS tidak mencadangkannya. */
  function suPick() {
    var o = SU.o, P = Object.keys(OB.P).map(function (c) { return OB.P[c]; }).filter(function (p) { return p.level === o.level && p.grade === o.grade; });
    openModal('<h2>Pilih amalan peneguhan</h2><p class="small muted">Pilih hingga tiga amalan. Suntingan anda pada ayat lain dikekalkan.</p><form id="pkf"><div class="form-alert hidden" role="alert"></div>' + OB.EL.map(function (e) {
      return '<h3>' + esc(OB.E[e]) + '</h3>' + P.filter(function (p) { return p.element === e; }).map(function (p) { return '<label class="pr"><input type="checkbox" value="' + esc(p.code) + '"' + (o.pick.indexOf(p.code) >= 0 ? ' checked' : '') + '><span>' + esc(p.text) + '</span></label>'; }).join(''); }).join('') +
      '<div class="modal-actions"><button type="button" class="btn" id="mclose">Batal</button><button type="submit" class="btn primary">Guna pilihan</button></div></form>', true);
    $('#mclose').onclick = closeModal;
    $('#pkf').onsubmit = function (e) {
      e.preventDefault(); var c = $all('#pkf input:checked').map(function (i) { return i.value; }); if (c.length > 3) return showErrors(this, { ok: false, message: 'Pilih tiga amalan sahaja.' });
      var k = {}; o.draft.lines.forEach(function (l, i) { if (l.t !== 'I-4') k[l.t + l.e] = SU.T.t[i]; }); var simpan = { k: k, extra: SU.T.extra }; closeModal(); SU.dirty = false; suOpen('I', c, simpan);
    };
  }

  // ---------- Laporan Kemajuan (rumusan yang disahkan sahaja)
  PAGES['laporan-kemajuan'] = function (m) { suPage('L', m, lpLoad); };
  function lpLoad() {
    content(suBar() + '<div class="section"><p class="muted" role="status">Menyediakan laporan…</p>' + UI.skeleton(3) + '</div>'); suBarBind(lpLoad);
    var lpP = Object.assign({ year: SM.d.year, classId: SM.cls }, suPeriod()); suCall('sum.report', lpP, function (r) { suSet(r); SU.r = r; if (!r.rows.some(function (x) { return x.id === SU.one; })) SU.one = ''; rcAlias('sum.report', lpP, { year: SM.d.year, classId: r.classId, from: r.from, to: r.to }); lpRender(); });
  }
  function lpRows() { var r = SU.r; return r.rows.filter(function (x) { return !SU.one || x.id === SU.one; }); }
  function lpSum(s) { return s ? suText(s.lines, s.extra, false) : ''; }
  function lpRender() {
    var r = SU.r, R = lpRows(), any = r.rows.some(function (x) { return x.sum; }) || r.group;
    content(suPlaceholder(r.approved) + suBar() + '<div class="section"><div class="toolbar sm-bar"><h2 class="flex1">Laporan Kemajuan — ' + esc(r.className) + '</h2><label class="sm-f" for="lp-s"><span class="small muted">Murid</span><select id="lp-s"><option value="">Semua murid</option>' + r.rows.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === SU.one ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>' +
      (any && r.approved ? '<span class="acts"><button type="button" class="btn primary sm" id="lp-print">Cetak</button>' + (isPhone() ? '' : '<button type="button" class="btn sm" id="lp-pdf">Muat turun PDF</button>') + '</span>' : '') + '</div>' +
      '<p>' + esc(r.intro) + '</p><p>' + esc(r.cover) + '</p>' + (!SU.one && r.group ? '<h3>Rumusan kelas</h3>' + (r.group.stale ? '<p>' + suBadge('', true).replace(/^.*?<\/span> /, '') + '</p>' : '') + '<p class="su-pv">' + esc(lpSum(r.group)) + '</p>' : '') +
      '<ul class="su-rows">' + R.map(function (x) { return '<li><h3>' + esc(x.name) + (x.sum && x.sum.stale ? ' <span class="badge warn">Mungkin lapuk</span>' : '') + '</h3>' + (x.sum ? '<p class="su-pv">' + esc(lpSum(x.sum)) + '</p><p class="small muted">Disahkan pada ' + esc(fmtDate(x.sum.at)) + '</p>' : '<p class="muted">' + esc(r.none) + '</p>') + '</li>'; }).join('') + '</ul><div class="su-notes small muted"><p>' + esc(r.notes.disclaimer) + '</p></div></div>');
    suBarBind(lpLoad); $('#lp-s').onchange = function () { SU.one = this.value; lpRender(); };
    if ($('#lp-print')) $('#lp-print').onclick = function () { lpPrint(false); }; if ($('#lp-pdf')) $('#lp-pdf').onclick = function () { lpPrint(true); };
  }
  /** A4 potret; pengepala jadual berulang; teks tidak dikecilkan. Nama fail tidak mengandungi nama murid. */
  function lpPrint(pdf) {
    var r = SU.r, R = lpRows().filter(function (x) { return x.sum; }), tiada = lpRows().length - R.length, root = $('#print-root'); if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    if (!R.length && (SU.one || !r.group)) return toast(r.none);
    var para = function (s) { return lpSum(s).split('\n').map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + (s.stale ? '<p><i>' + esc(r.notes.stale) + '</i></p>' : ''); };
    root.innerHTML = '<div class="rb-doc"><h1 class="rb-h">Laporan Kemajuan — ' + esc(r.className) + ' (' + r.year + ')</h1><p class="rb-meta">' + esc(r.teacherName) + (r.schoolName ? '<br>' + esc(r.schoolName) : '') + '<br>' + esc(r.gradeLabel) + ' · Tempoh: ' + esc(r.period.mula + ' hingga ' + r.period.akhir) + '</p>' +
      '<p>' + esc(r.intro) + '</p><p>' + esc(r.cover) + '</p>' + (!SU.one && r.group ? '<h2 class="rb-g">Rumusan kelas</h2>' + para(r.group) : '') +
      (R.length ? '<h2 class="rb-g">Rumusan individu</h2><table class="rb-t lp-t"><thead><tr><th class="sm-no">Bil.</th><th class="lp-nm">Nama</th><th>Rumusan yang disahkan</th></tr></thead><tbody>' + R.map(function (x, i) { return '<tr><td class="sm-no">' + (i + 1) + '</td><td>' + esc(x.name) + '</td><td>' + para(x.sum) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
      (tiada && !SU.one ? '<p>' + tiada + ' murid belum mempunyai rumusan yang disahkan bagi tempoh ini.</p>' : '') + '<p class="rb-note">' + esc(r.notes.disclaimer) + '</p><div class="rb-foot"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="12" height="12"> Dijana melalui KARIS pada ' + esc(r.generatedAt) + '</div></div>';
    bgSend('print.log', { action: 'sum.report', payload: { year: r.year, classId: r.classId, studentId: SU.one || undefined, from: r.from, to: r.to } }, S.token);
    return doPrint('rb', pdfName(['LaporanKemajuan', r.className, SU.one ? 'Individu' : '', r.year]), pdf);
  }

  // ---------- Analitik dan Statistik (FR-ANL-01 hingga 03, 06): bilangan sahaja; tiada skor atau ranking
  var AN = { d: null, cls: '', all: false };
  PAGES['analitik-statistik'] = function (m) {
    if (m && m.state === 'LOCKED') return PAGES.modul(m); AN.m = m || AN.m;
    call('ana.load', { year: yearSel() }).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(AN.m, r) : errorBox(r);
      AN.d = r; var P = anPilihan(), ada = function (id) { return P.some(function (x) { return x.id === id; }); };
      if (!ada(AN.cls)) AN.cls = ada(r.cls) ? r.cls : P.length ? P[0].id : ''; anRender(); // lalai: kelas pertama guru
    });
  };
  /** Kelas aktif; kemudian tahun atau tingkatan yang mempunyai rancangan tetapi belum ada kelas (id "G<n>"). */
  function anPilihan() {
    var r = AN.d; return r.classes.map(function (k) { return { id: k.id, label: k.label, k: k }; }).concat(r.grades.filter(function (g) { return !r.classes.some(function (k) { return k.grade === g.grade; }); }).map(function (g) { return { id: 'G' + g.grade, label: g.label + ' (belum ada kelas)', g: g }; }));
  }
  /** Jadual ringkas yang kekal sebagai jadual pada telefon (tiada skrol mendatar). cols: [tajuk, kelas lajur]; rows: tatasusunan HTML. */
  function anJadual(cls, cap, cols, rows, jumlah) {
    var tr = function (r, h) { return '<tr>' + r.map(function (v, i) { return i || cls === 'an-w' ? '<td class="' + cols[i][1] + '">' + v + '</td>' : '<th scope="row" class="' + cols[i][1] + '">' + v + '</th>'; }).join('') + '</tr>'; };
    return '<table class="an-t ' + cls + '"><caption class="sr-only">' + esc(cap) + '</caption><thead><tr>' + cols.map(function (c) { return '<th scope="col" class="' + c[1] + '">' + esc(c[0]) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.map(function (r) { return tr(r); }).join('') + '</tbody>' + (jumlah ? '<tfoot>' + tr(jumlah) + '</tfoot>' : '') + '</table>';
  }
  function anRender() {
    var r = AN.d, P = anPilihan();
    content((P.length ? '<div class="section"><label class="sm-f an-pilih" for="an-c"><span class="small muted">Tahun/Kelas</span><select id="an-c">' + P.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === AN.cls ? ' selected' : '') + '>' + esc(x.label) + '</option>'; }).join('') + '</select></label></div>' : '') +
      '<div class="section"><div class="lab"><h2>Amalan dirancang dan dilaksanakan</h2>' + UI.info('Amalan dirancang dan dilaksanakan', '<p>Dirancang: amalan berbeza dalam Rancangan Tahunan semasa bagi tahun atau tingkatan kelas ini.</p><p>Dilaksanakan: amalan yang mempunyai sekurang-kurangnya satu borang Lengkap bagi kelas ini.</p><p>Belum: amalan dirancang yang belum mempunyai borang Lengkap.</p>') + '</div><div id="an-p"></div></div>' +
      '<div class="section"><div class="lab"><h2>Sesi dan minit setiap minggu</h2>' + UI.info('Sesi dan minit setiap minggu', '<p>Dikira daripada masa mula dan tamat borang Lengkap. Peruntukan PPK ialah ' + r.minutes + ' minit seminggu.</p>') + '</div><div id="an-w"></div></div>' +
      (r.premium ? '<div class="section"><div class="lab"><h2>Rekod pemerhatian murid</h2>' + UI.info('Rekod pemerhatian murid', '<p>Bilangan murid yang mempunyai sekurang-kurangnya satu rekod bagi setiap elemen, tanpa mengira statusnya. Ini menunjukkan liputan pemerhatian guru, bukan pencapaian murid.</p>') + '</div><div id="an-o"></div></div>' : ''));
    if ($('#an-c')) $('#an-c').onchange = function () { AN.cls = this.value; bgSend('ana.pilih', { year: r.year, id: AN.cls }, S.token); anIsi(); }; anIsi();
  }
  function anIsi() { anAmalan(); anWeeks(); anObs(); }
  function anAmalan() {
    var r = AN.d, x = anPilihan().filter(function (z) { return z.id === AN.cls; })[0], box = $('#an-p');
    var g = x && (x.g || r.grades.filter(function (z) { return z.grade === x.k.grade; })[0]);
    if (!g) { box.innerHTML = '<p class="muted">' + (x ? 'Belum ada Rancangan Tahunan bagi kelas ini.' : 'Belum ada Rancangan Tahunan.') + '</p><button class="btn sm" data-go="rancangan-tahunan">Cipta rancangan</button>'; return bindGo(); }
    var J = [0, 0, 0], rows = r.elements.map(function (e) { var p = g.plannedBy[e.code] || 0, d = x.k ? x.k.done[e.code] || 0 : 0, b = x.k ? x.k.belum[e.code] || 0 : p; J[0] += p; J[1] += d; J[2] += b; return [esc(e.name), p, d, b]; }), lebih = J[1] + J[2] - J[0];
    box.innerHTML = anJadual('an-p', 'Amalan dirancang dan dilaksanakan', [['Elemen', 'an-el'], ['Dirancang', 'num'], ['Dilaksanakan', 'num'], ['Belum', 'num']], rows, ['Jumlah'].concat(J)) + (lebih > 0 ? '<p class="small muted mt8">' + lebih + ' amalan dilaksanakan di luar rancangan.</p>' : '');
  }
  function anWeeks() {
    var r = AN.d, k = r.classes.filter(function (x) { return x.id === AN.cls; })[0], box = $('#an-w'); if (!k) { box.innerHTML = '<p class="muted">Belum ada kelas aktif.</p>'; return; }
    var W = (r.weeks.length ? r.weeks : Object.keys(k.w).sort().map(function (x) { return { k: x, from: x, to: '' }; })).slice().reverse(), L = AN.all ? W : W.slice(0, 8);
    if (!W.length) { box.innerHTML = '<p class="muted">Belum ada borang Lengkap.</p>'; return; }
    box.innerHTML = anJadual('an-w', 'Sesi dan minit setiap minggu', [['Minggu', 'an-mg num'], ['Tarikh', 'an-tk'], ['Sesi', 'num'], ['Minit', 'num'], ['Status', 'an-st']], L.map(function (w) { var v = k.w[w.k] || [0, 0]; return [w.no || '–', esc(anTarikh(w.from, w.to)), v[0], v[1], anMin(v[1])]; })) +
      (W.length > 8 ? '<button type="button" class="btn sm mt10" id="an-all">' + (AN.all ? 'Papar 8 minggu terkini' : 'Papar semua ' + W.length + ' minggu') + '</button>' : '');
    if ($('#an-all')) $('#an-all').onclick = function () { AN.all = !AN.all; anWeeks(); };
  }
  /** Tahun sudah dinyatakan pada skrin: "14–18 Mac" atau "28 Feb – 4 Mac". */
  function anTarikh(a, b) { var x = UI.date(a).split(' '), z = b ? UI.date(b).split(' ') : null; return !z ? x[0] + ' ' + x[1] : x[1] === z[1] ? x[0] + '–' + z[0] + ' ' + z[1] : x[0] + ' ' + x[1] + ' – ' + z[0] + ' ' + z[1]; }
  function anMin(m) { var t = AN.d.minutes; return m >= t ? '<span class="an-ok">Cukup</span>' : m ? '<span class="an-low">Kurang daripada ' + t + ' minit</span>' : '<span class="muted">Tiada sesi</span>'; }
  /** Bilangan sahaja: tiada nama murid dan tiada ranking (susunan elemen tetap). */
  function anObs() {
    var box = $('#an-o'); if (!box) return; var k = AN.d.classes.filter(function (x) { return x.id === AN.cls; })[0]; if (!k) { box.innerHTML = '<p class="muted">Belum ada kelas aktif.</p>'; return; }
    box.innerHTML = UI.skeleton(2); var id = AN.cls, seq = S.pageSeq;
    call('ana.obs', { year: AN.d.year, classId: id }).then(function (r) {
      if (seq !== S.pageSeq || AN.cls !== id || !document.contains(box)) return; if (!r.ok) { box.innerHTML = '<p class="muted">' + esc(r.message || 'Ralat.') + '</p>'; return; }
      box.innerHTML = !r.total ? '<p class="muted">Belum ada murid aktif dalam kelas ini.</p>' : anJadual('an-o', 'Rekod pemerhatian murid', [['Elemen', 'an-el'], ['Murid ada rekod', 'num'], ['Murid belum diperhatikan', 'num']], r.by.map(function (e) { return [esc(e.name), e.n, r.total - e.n]; })) + '<p class="small muted mt8">' + r.total + ' murid aktif. ' + (r.none.length ? r.none.length + ' murid belum mempunyai sebarang rekod.' : 'Semua murid mempunyai sekurang-kurangnya satu rekod.') + '</p>';
    });
  }

  // ---------- Pengurusan Kelas
  var KL = { d: null, id: '' };
  PAGES.kelas = function (m) { KL.m = m || KL.m; if (KL.local && KL.d) { KL.local = false; return klRender(); } klLoad(); };
  function klLoad(then) {
    call('class.list', { year: yearSel() }).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(KL.m, r) : errorBox(r);
      KL.d = r; if (then) then(); else klRender();
    });
  }
  function klRender() {
    var d = KL.d, ro = d.readOnly || d.expired;
    var head = '<div class="section noprint"><div class="toolbar"><span class="small muted">Kelas ' + d.year + '</span>' +
      (d.readOnly ? '<span class="badge">Tahun lepas — baca sahaja</span>' : d.expired ? ENDED : '') + '<span class="flex1"></span>' +
      (ro ? '' : acts('<button class="btn primary sm" id="kl-new">+ Kelas baharu</button>')) + '</div></div>';
    if (!d.classes.length) {
      content(head + '<div class="section empty">' + icon('menu-pengurusan-kelas') + '<h2>Belum ada kelas bagi ' + d.year + '</h2><p class="muted">Cipta kelas pertama untuk mula mengisi Borang Pelaksanaan Aktiviti.</p></div>');
    } else {
      // 6C-D4: kad bagi setiap kelas → jadual seragam (UI.table; kad pada mudah alih). Klik baris → jadual sesi.
      content(head + '<div class="section">' + UI.table({ caption: 'Senarai kelas', rows: d.classes, cls: 'kl-tbl', label: function (k) { return k.label; },
        primary: function (k) { KL.id = k.id; go('kelas-jadual'); },
        mob: function (k) { return { t: esc(k.label), s: [esc(k.gradeLabel), k.scheduleSet ? esc(k.summary) : ''], b: (k.scheduleSet ? '' : '<span class="badge warn">Jadual belum ditetapkan</span>') + (k.warning ? '<span class="badge warn">Semak jadual</span>' : '') + (k.status === 'ARCHIVED' ? '<span class="badge">Diarkib</span>' : '') }; }, cols: [
          { label: 'Kelas', w: 20, html: function (k) { return UI.cell(esc(k.label), esc(k.gradeLabel) + (k.status === 'ARCHIVED' ? ' · <span class="badge">Diarkib</span>' : '')); } },
          { label: 'Jadual sesi', w: 25, html: function (k) { return (k.scheduleSet ? esc(k.summary) : '<span class="badge warn">Belum ditetapkan</span>') + (k.warning ? ' <span class="badge warn">' + esc(k.warning) + '</span>' : ''); } },
          { label: 'Rancangan Tahunan', w: 20, prio: 2, html: function (k) { return k.plan ? UI.cell((PST[k.plan.status] || [k.plan.status])[0], k.plan.planned + '/42 dirancang · ' + k.implemented + '/42 dilaksanakan') : '<span class="muted">Tiada</span>'; } },
          { label: 'Borang', w: 20, prio: 2, html: function (k) { var c = k.counts; return esc(c.COMPLETE + ' Lengkap · ' + c.DRAFT + ' Draf · ' + c.NOT_IMPLEMENTED + ' Tidak dilaksanakan'); } }],
        actions: function (k) {
          var arch = k.status === 'ARCHIVED';
          return [
            !ro && !arch && d.canForm ? { label: 'Isi borang', run: function () { newForm(k.id); } } : null,
            { label: 'Jadual sesi', run: function () { KL.id = k.id; go('kelas-jadual'); } },
            !k.plan && !d.expired ? { label: 'Cipta Rancangan Tahunan', run: function () { go('rancangan-tahunan'); } } : null,
            !ro ? { label: 'Sunting kelas', run: function () { klModal(k); } } : null,
            ro ? null : arch ? { label: 'Pulihkan kelas', run: function () { klArch(k, 'restore'); } }
              : { label: 'Arkibkan kelas', risky: true, confirm: { title: 'Arkibkan kelas', body: 'Arkibkan kelas ' + k.label + '? Borang sedia ada kekal.', ok: 'Arkib' }, run: function () { klArch(k, 'archive'); } },
            d.readOnly || k.hasForms ? null : { label: 'Padam kelas', risky: true, confirm: { title: 'Padam kelas', body: 'Padam kelas ' + k.label + '? Kelas ini tiada borang.', ok: 'Padam' }, run: function () { klArch(k, 'delete'); } }
          ];
        } }) + '</div>');
    }
    setWidths($('#content')); bindGo(); bindFormCards();
    var nb = $('#kl-new'); if (nb) nb.onclick = function () { klModal(null); };
    $all('[data-sched]').forEach(function (b) { b.onclick = function () { KL.id = b.dataset.sched; go('kelas-jadual'); }; });
    function klArch(k, act) {
        call('class.archive', { year: yearSel(), classId: k.id, action: act, baseVersion: k.version }, { write: true }).then(function (r) { if (!r.ok) return toast(r.message); toast('Disimpan.'); klLoad(); });
    };
  }
  /** Pelayan mengesahkan simpanan kelas: guna nilai pelayan, kecuali jika suntingan lebih baharu masih menunggu. */
  function klSah(k, r) {
    var c = r.cls || {}, tunggu = Q.ada(function (y) { return y.id === k.id; });
    var semasa = KL.d && KL.d.classes.filter(function (x) { return x.id === k.id; })[0];
    [k, semasa].forEach(function (x, i) { if (x && (i === 0 || x !== k)) { if (tunggu) x.version = c.version || r.version; else Object.assign(x, c); } });
    if (!tunggu && S.route === 'kelas' && KL.d && !pageBusy()) klRender();
  }
  function klFind(id) { return KL.d.classes.filter(function (k) { return k.id === id; })[0]; }
  function klModal(k) {
    var d = KL.d;
    openModal('<h2>' + (k ? 'Sunting kelas' : 'Kelas baharu') + '</h2><form id="klf" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ name: 'grade', label: d.level === 'SM' ? 'Tingkatan' : 'Tahun', type: 'select', placeholder: 'Pilih', value: k ? k.grade : '', options: d.grades.map(function (g) { return { value: g.grade, label: g.label }; }), required: true,
        hint: k && k.hasForms ? 'Tidak boleh diubah kerana kelas ini sudah mempunyai borang.' : '' }) +
      field({ name: 'name', label: 'Nama kelas', value: k ? k.name : '', hint: 'Contoh "1 Amanah" (maksimum 50 aksara)', required: true, extra: ' maxlength="50"' }) +
      '<p class="small muted">Tahun rekod: <b>' + d.year + '</b> (ikut pemilih tahun)</p>' +
      '<div class="modal-actions"><button type="button" class="btn" id="klc">Batal</button><button type="submit" class="btn primary">Simpan</button></div></form>');
    if (k && k.hasForms) $('#f-grade').disabled = true;
    $('#klc').onclick = closeModal;
    onSubmit($('#klf'), function (v, form) {
      var payload = { year: d.year, name: v.name, grade: Number(k && k.hasForms ? k.grade : v.grade) };
      if (k) { payload.classId = k.id; payload.baseVersion = k.version; }
      if (k && k.scheduleSet && payload.grade === Number(k.grade)) {
        // C4: suntingan nama kelas — optimistik; gagal → nama asal dipulihkan.
        var old = { name: k.name, label: k.label };
        k.name = v.name.trim().replace(/\s+/g, ' '); k.label = new RegExp('^' + k.grade + '(\\s|$)').test(k.name) ? k.name : k.grade + ' ' + k.name;
        closeModal(); toast('Kelas disimpan.'); if (S.route === 'kelas') klRender();
        optimistic('class.save', function () { payload.baseVersion = k.version; return payload; },
          function (r) { if (r.cls) Object.assign(k, r.cls); if (S.route === 'kelas' && KL.d) klRender(); },
          function (r) { k.name = old.name; k.label = old.label; if (S.route === 'kelas' && KL.d) klRender(); toast('Kelas TIDAK disimpan: ' + (r.message || 'Ralat.')); },
          { p: payload, key: 'cls|' + k.id, id: k.id, idf: 'classId', label: 'Kelas: ' + k.label, onOk: function (r) { if (r.cls) klSah(k, r); }, buka: function () { klLoad(function () { go('kelas'); }); } });
        return Promise.resolve();
      }
      if (S.bg && !k) {
        var nm = v.name.trim().replace(/\s+/g, ' '), g = payload.grade, GR = d.grades.filter(function (x) { return x.grade === g; })[0], er = {};
        if (!nm || nm.length > 50) er.name = 'Isi nama kelas (maksimum 50 aksara).'; if (!GR) er.grade = 'Pilih ' + (d.level === 'SM' ? 'Tingkatan 1–5' : 'Tahun 1–6') + '.';
        if (!Object.keys(er).length && d.classes.some(function (x) { return x.grade === g && x.name.toLowerCase() === nm.toLowerCase(); })) er.name = 'Kelas "' + nm + '" bagi ' + GR.label + ' sudah wujud dalam ' + d.year + '.';
        if (Object.keys(er).length) return Promise.resolve(showErrors(form, { ok: false, errors: er }));
        var nid = uuid(), rakan = d.classes.filter(function (x) { return x.grade === g; })[0];
        var b = { id: 'CLS-' + nid, level: d.level, grade: g, name: nm, label: new RegExp('^' + g + '(\\s|$)').test(nm) ? nm : g + ' ' + nm, gradeLabel: GR.label, status: 'ACTIVE', sessions: [], assemblyDay: '', needsAssembly: d.level === 'SM' || g > 2, scheduleSet: false, minutes: 0, summary: '', warning: '',
          version: 1, year: d.year, counts: { COMPLETE: 0, DRAFT: 0, NOT_IMPLEMENTED: 0 }, hasForms: false, plan: rakan ? rakan.plan : null, implemented: rakan ? rakan.implemented : 0 };
        payload.nid = nid; d.classes.push(b);
        Object.keys(RC.map).forEach(function (q) { var R = RC.map[q].res; if (q.indexOf('student.list|') === 0 && R.year === d.year && R.classes) R.classes.push({ id: b.id, label: b.label, grade: g, gradeLabel: b.gradeLabel, status: 'ACTIVE' }); if (q.indexOf('form.list|') === 0 && R.year === d.year && R.classes) R.classes.push(b); });
        simpanLatar('class.save', { p: payload, key: 'cls|' + b.id, id: b.id, nid: nid, idf: 'classId', label: 'Kelas baharu: ' + b.label, onOk: function (r) { klSah(b, r); } });
        closeModal(); toast('Kelas disimpan.'); KL.id = b.id; go('kelas-jadual'); return Promise.resolve();
      }
      return call('class.save', payload, { write: true }).then(function (r) {
        if (!r.ok) return showErrors(form, r);
        closeModal(); toast('Kelas disimpan.');
        if (!k || !r.cls || !r.cls.scheduleSet) klLoad(function () { KL.id = r.classId; go('kelas-jadual'); }); else klLoad();
      });
    });
  }

  // ---------- Jadual sesi (FR-KLS-09; PD-3-6, PD-3-8, PD-3-9)
  PAGES['kelas-jadual'] = function () {
    var show = function () {
      var k = KL.d && klFind(KL.id);
      if (!k) return go('kelas');
      $('#pagetitle').textContent = 'Jadual sesi — ' + k.label;
      jdRender(k);
    };
    if (KL.d && klFind(KL.id)) show(); else klLoad(show);
  };
  function jdRender(k) {
    var d = KL.d, ro = d.readOnly || d.expired || k.status !== 'ACTIVE';
    var def = (d.grades.filter(function (g) { return g.grade === k.grade; })[0] || {}).defaults || { days: d.schoolDays, example: ['07:30', '07:45'], note: '' };
    var byDay = {}; k.sessions.forEach(function (s) { byDay[s.day] = s; });
    var ticked = function (day) { return k.sessions.length ? !!byDay[day] : def.days.indexOf(day) >= 0; };
    var order = d.schoolDays.concat([0, 1, 2, 3, 4, 5, 6].filter(function (x) { return d.schoolDays.indexOf(x) < 0; }));
    var ex = def.example[0] + '–' + def.example[1];
    content('<div class="section"><p class="small"><b>' + esc(k.gradeLabel) + '</b></p>' +
      '<p class="small muted">Masa sesi <b>wajib diisi</b> mengikut jadual waktu sekolah anda.</p>' +
      '<form id="jdf" novalidate><div class="form-alert hidden" role="alert"></div>' +
      (k.needsAssembly ? field({ name: 'assemblyDay', label: 'Hari perhimpunan rasmi (wajib)', type: 'select', placeholder: 'Pilih', value: k.assemblyDay,
        options: [{ value: 'NONE', label: 'Tiada' }].concat(d.schoolDays.map(function (x) { return { value: String(x), label: DAYS_MS[x] }; })), hint: 'Tiada sesi pada hari perhimpunan', required: true }) : '') +
      '<div class="tablewrap"><table class="tbl jd-tbl"><caption class="sr-only">Jadual sesi mingguan</caption><thead><tr><th>Hari</th><th>Bersesi</th><th>Mula</th><th>Tamat</th><th class="num">Minit</th></tr></thead><tbody>' +
      order.map(function (day) {
        var s = byDay[day] || {}, sch = d.schoolDays.indexOf(day) >= 0;
        return '<tr class="' + (sch ? '' : 'dim') + '" data-day="' + day + '"><td>' + DAYS_MS[day] + (sch ? '' : ' <span class="small muted">(bukan hari persekolahan lalai)</span>') + '</td>' +
          '<td><input type="checkbox" class="jd-on" aria-label="' + DAYS_MS[day] + ' bersesi"' + (ticked(day) ? ' checked' : '') + '></td>' +
          '<td data-l="Mula"><input type="time" class="jd-s" aria-label="Mula ' + DAYS_MS[day] + '" value="' + esc(s.start || '') + '" title="Contoh ' + def.example[0] + '"></td>' +
          '<td data-l="Tamat"><input type="time" class="jd-e" aria-label="Tamat ' + DAYS_MS[day] + '" value="' + esc(s.end || '') + '" title="Contoh ' + def.example[1] + '"></td>' +
          '<td class="jd-min num" data-l="Minit">-</td></tr><tr class="jd-err-row"><td colspan="5"><div class="error" id="f-time' + day + '-err"></div><div class="error" id="f-day' + day + '-err"></div></td></tr>';
      }).join('') + '</tbody></table></div><div class="error" id="f-sessions-err"></div>' +
      '<div id="jd-sum" class="mt12"></div>' +
      '<div class="toolbar mt12">' + (ro ? '<span class="badge">Baca sahaja</span><span class="flex1"></span><button type="button" class="btn" id="jd-back">Kembali</button>'
        : '<div class="acts"><button type="button" class="btn sm" id="jd-copy">Salin masa baris pertama ke semua hari bersesi</button><span class="flex1"></span><button type="button" class="btn" id="jd-back">Kembali</button><button type="submit" class="btn primary">Simpan jadual</button></div>') + '</div></form></div>');
    var form = $('#jdf');
    $('#jd-back').onclick = function () { go('kelas'); };
    if (ro) $all('input, select', form).forEach(function (x) { x.disabled = true; });
    var sync = function () {
      var ad = $('#f-assemblyDay') ? $('#f-assemblyDay').value : '', total = 0;
      $all('tr[data-day]', form).forEach(function (tr) {
        var day = tr.dataset.day, on = $('.jd-on', tr), isA = ad !== '' && ad !== 'NONE' && ad === day;
        if (isA) on.checked = false;
        if (!ro) { on.disabled = isA; $('.jd-s', tr).disabled = $('.jd-e', tr).disabled = !on.checked; }
        var m = toMin($('.jd-e', tr).value) - toMin($('.jd-s', tr).value);
        $('.jd-min', tr).textContent = isA ? 'Perhimpunan' : on.checked ? (m > 0 ? m : '—') : '';
        if (on.checked && m > 0) total += m;
        if (!on.checked || m > 0) { var e1 = $('#f-time' + day + '-err'); if (e1) e1.textContent = ''; }
      });
      $('#jd-sum').innerHTML = '<b>Jumlah seminggu: ' + total + ' minit</b>';
    };
    $all('input, select', form).forEach(function (x) { x.addEventListener('input', sync); x.addEventListener('change', sync); });
    sync();
    if (ro) return;
    $('#jd-copy').onclick = function () {
      var rows = $all('tr[data-day]', form).filter(function (tr) { return $('.jd-on', tr).checked; });
      var src = rows.filter(function (tr) { return $('.jd-s', tr).value && $('.jd-e', tr).value; })[0];
      if (!src) return toast('Isi masa bagi sekurang-kurangnya satu hari dahulu.');
      rows.forEach(function (tr) { $('.jd-s', tr).value = $('.jd-s', src).value; $('.jd-e', tr).value = $('.jd-e', src).value; });
      sync();
    };
    onSubmit(form, function (v, f) {
      var sessions = $all('tr[data-day]', form).filter(function (tr) { return $('.jd-on', tr).checked; })
        .map(function (tr) { return { day: Number(tr.dataset.day), start: $('.jd-s', tr).value, end: $('.jd-e', tr).value }; });
      var payload = { year: d.year, classId: k.id, sessions: sessions, baseVersion: k.version };
      if (k.needsAssembly) payload.assemblyDay = $('#f-assemblyDay').value;
      var incomplete = sessions.some(function (x) { return !x.start || !x.end || x.end <= x.start; }) || (k.needsAssembly && !payload.assemblyDay);
      if (incomplete || !sessions.length) {
        // Pengesahan pelayan diperlukan untuk memaparkan ralat medan: tunggu jawapan.
        return call('class.schedule', payload, { write: true }).then(function (r) {
          if (!r.ok) return showErrors(f, r);
          toast('Jadual disimpan (' + r.minutes + ' minit seminggu).' + (r.warning ? ' ' + r.warning : ''));
          klLoad(function () { go('kelas'); });
        });
      }
      // C4: optimistik — senarai kelas terus dipaparkan; ringkasan jadual dikemas kini apabila pelayan menjawab.
      var old = { sessions: k.sessions, assemblyDay: k.assemblyDay, scheduleSet: k.scheduleSet, summary: k.summary, minutes: k.minutes, warning: k.warning };
      k.sessions = sessions; k.assemblyDay = payload.assemblyDay || k.assemblyDay; k.scheduleSet = true; k.summary = S.bg ? jdRingkas(sessions) : 'Menyimpan jadual…'; k.warning = ''; if (S.bg) k.minutes = sessions.reduce(function (a, x) { return a + toMin(x.end) - toMin(x.start); }, 0);
      toast('Jadual disimpan.');
      optimistic('class.schedule', function () { payload.baseVersion = k.version; return payload; },
        function (r) { if (r.cls) Object.assign(k, r.cls); if (r.warning) toast(r.warning); if (S.route === 'kelas' && KL.d) klRender(); },
        function (r) { Object.assign(k, old); if (S.route === 'kelas' && KL.d) klRender(); toast('Jadual TIDAK disimpan: ' + (r.message || 'Ralat.')); },
        { p: payload, key: 'jad|' + k.id, id: k.id, label: 'Jadual sesi: ' + k.label, onOk: function (r) { klSah(k, r); if (r.warning) toast(r.warning); }, buka: function () { klLoad(function () { KL.id = k.id; go('kelas-jadual'); }); } });
      KL.local = true; go('kelas', false, true); // senarai daripada data tempatan (tanpa menunggu pelayan)
      return Promise.resolve();
    });
  }

  // ---------- Senarai borang
  var BL = { classId: '', month: 0, status: '', page: 1 };
  function blPayload() { return { year: yearSel(), classId: BL.classId, month: BL.month, status: BL.status, page: BL.page }; }
  PAGES.borang = function (m) {
    BL.m = m || BL.m;
    call('form.list', blPayload()).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(BL.m, r) : errorBox(r);
      BL.d = r;
      var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(l) + '</option>'; };
      var active = r.classes.filter(function (k) { return k.status === 'ACTIVE'; });
      var list;
      if (!r.classes.length) list = '<div class="section empty">' + icon('menu-rekod-pelaksanaan') + '<h2>Belum ada kelas</h2><p class="muted">Cipta kelas dan jadual sesi dalam Pengurusan Kelas dahulu.</p><button class="btn primary" data-go="kelas">Pengurusan Kelas</button></div>';
      else if (!r.forms.length) list = '<div class="section empty"><h2>Tiada borang</h2><p class="muted">Tiada borang bagi penapis ini.</p></div>';
      else list = '<div class="section"><p class="small muted">' + r.total + ' borang</p>' + UI.table({ caption: 'Senarai borang', rows: r.forms, cls: 'bl-tbl', primary: function (f) { openForm(f.id); },
        label: function (f) { return f.classLabel + ', ' + dateMs(f.date); },
        mob: function (f) { return { t: esc(f.classLabel) + ' · ' + esc(dateMs(f.date)), s: [esc(f.practice), esc(DAYS_MS[weekday(f.date)]) + ' ' + esc(timeMs(f.start, f.end))], b: UI.badge('form', f.status) + (f.pendingAmend ? '<span class="badge warn">Pindaan</span>' : '') }; }, cols: [ // 6C-D1: klik baris → buka borang; terkini dahulu (pelayan)
          { label: 'Tarikh', w: 15, html: function (f) { return '<span class="nowrap">' + esc(dateMs(f.date)) + '</span>'; } },
          { label: 'Hari', w: 10, html: function (f) { return esc(DAYS_MS[weekday(f.date)]); } },
          { label: 'Masa', w: 15, html: function (f) { return '<span class="nowrap">' + esc(timeMs(f.start, f.end)) + '</span>'; } },
          { label: 'Kelas', w: 15, html: function (f) { return esc(f.classLabel); } },
          { label: 'Amalan', w: 12, html: function (f) { return '<span class="pcode">' + esc(f.practice) + '</span>'; } },
          { label: 'Status', html: function (f) { return stBadge(f.status) + (f.versionNo > 1 ? ' <span class="badge">Dipinda</span>' : '') + (f.pendingAmend ? ' <span class="badge warn">Pindaan dalam draf</span>' : ''); } },
          { label: 'Cetak', w: 10, cls: 'c-print', html: function (f) { return r.canPrint && f.status !== 'NOT_IMPLEMENTED' ? '<button type="button" class="btn sm" data-fprint="' + esc(f.rowId) + '" aria-label="Cetak borang ' + esc(f.classLabel + ', ' + dateMs(f.date)) + '">Cetak</button>' : '<span class="muted">—</span>'; } }] }) +
        (r.total > r.pageSize ? UI.pager({ page: r.page, pages: Math.ceil(r.total / r.pageSize), total: r.total, unit: 'borang', prev: 'bl-prev', next: 'bl-next' }) : '') + '</div>';
      content('<div class="section noprint">' + UI.filterBar('<select id="bl-class" aria-label="Kelas">' + opt('', 'Semua kelas', BL.classId) + r.classes.map(function (k) { return opt(k.id, k.label + (k.status === 'ARCHIVED' ? ' (diarkib)' : ''), BL.classId); }).join('') + '</select>',
        '<select id="bl-month" aria-label="Bulan">' + opt(0, 'Semua bulan', BL.month) + MONTHS_MS.map(function (n, i) { return opt(i + 1, n, BL.month); }).join('') + '</select>' +
        '<select id="bl-status" aria-label="Status">' + opt('', 'Semua status', BL.status) + ['DRAFT', 'COMPLETE', 'NOT_IMPLEMENTED'].map(function (k) { return opt(k, UI.label('form', k), BL.status); }).join('') + '</select>', (BL.month ? 1 : 0) + (BL.status ? 1 : 0)) +
        '<div class="toolbar bl-filters">' + (r.readOnly ? '<span class="badge">Tahun lepas — baca sahaja</span>' : r.expired ? ENDED : '') + '<span class="flex1"></span>' +
        acts(!r.readOnly && !r.expired && active.length ? '<button class="btn primary sm" id="bl-new">+ Borang baharu</button>' : '', [r.canPrint && r.classes.length ? { id: 'bl-print', label: 'Cetak kumpulan' } : null]) + '</div></div>' + list);
      bindGo(); bindFormCards();
      var re = function () { BL.page = 1; PAGES.borang(); };
      $('#bl-class').onchange = function (e) { BL.classId = e.target.value; re(); };
      $('#bl-month').onchange = function (e) { BL.month = Number(e.target.value); re(); };
      $('#bl-status').onchange = function (e) { BL.status = e.target.value; re(); };
      if ($('#bl-prev')) $('#bl-prev').onclick = function () { BL.page--; PAGES.borang(); };
      if ($('#bl-next')) $('#bl-next').onclick = function () { BL.page++; PAGES.borang(); };
      if ($('#bl-new')) $('#bl-new').onclick = function () {
        if (active.length === 1) return newForm(active[0].id);
        openModal('<h2>Borang baharu</h2><form id="bnf" novalidate>' + field({ name: 'classId', label: 'Kelas', type: 'select', placeholder: 'Pilih kelas', options: active.map(function (k) { return { value: k.id, label: k.label }; }), value: BL.classId, required: true }) +
          '<div class="modal-actions"><button type="button" class="btn" id="bnc">Batal</button><button type="submit" class="btn primary">Teruskan</button></div></form>');
        $('#bnc').onclick = closeModal;
        onSubmit($('#bnf'), function (v) { if (v.classId) { closeModal(); newForm(v.classId); } return Promise.resolve(); });
      };
      if ($('#bl-print')) $('#bl-print').onclick = function () { batchPrintModal(r); };
      var fver = {}; r.forms.forEach(function (f) { fver[f.rowId] = f.version; });
      var fp = function (id) { return { year: r.year, rowId: id }; };
      // 8A.1: pramuat dari senarai — 3 borang terkini pada halaman ini, dan mana-mana borang sebaik butangnya disentuh.
      if (BL.page === 1) $all('[data-fprint]').slice(0, 3).forEach(function (b) { printPre('form.print', fp(b.dataset.fprint), fver[b.dataset.fprint]); });
      $all('[data-fprint]').forEach(function (b) { b.addEventListener('pointerdown', function () { printPre('form.print', fp(b.dataset.fprint), fver[b.dataset.fprint]); });
        b.onclick = function () { busy(b, true, 'Menyediakan cetakan…'); printData('form.print', fp(b.dataset.fprint), fver[b.dataset.fprint]).then(function (p) { busy(b, false); if (!p.ok) return toast(p.message); printForms(p); }); }; });
    });
  };
  function batchPrintModal(r) {
    var y = r.year;
    openModal('<h2>Cetak kumpulan</h2><form id="bpf" novalidate><div class="form-alert hidden" role="alert"></div>' +
      field({ name: 'classId', label: 'Kelas', type: 'select', placeholder: 'Pilih kelas', options: r.classes.map(function (k) { return { value: k.id, label: k.label }; }), value: BL.classId, required: true }) +
      '<div class="grid2">' + field({ name: 'from', label: 'Dari tarikh', type: 'date', value: y + '-01-01', extra: ' min="' + y + '-01-01" max="' + y + '-12-31"' }) +
      field({ name: 'to', label: 'Hingga tarikh', type: 'date', value: y + '-12-31', extra: ' min="' + y + '-01-01" max="' + y + '-12-31"' }) + '</div>' +
      '<div class="field check"><input type="checkbox" id="f-incd" name="includeDraft"><label for="f-incd">Sertakan borang Draf (bertera air "DRAF")</label></div>' +
      '<p class="small muted">Satu borang satu halaman A4. Borang "Tidak dilaksanakan" tidak dicetak.</p>' +
      '<div class="modal-actions"><button type="button" class="btn" id="bpc">Batal</button>' + (isPhone() ? '' : '<button type="submit" class="btn" id="bp-pdf">Muat turun PDF</button>') + '<button type="submit" class="btn primary" id="bp-cetak">Cetak</button></div></form>');
    var bpPdf = false; if ($('#bp-pdf')) { $('#bp-pdf').onclick = function () { bpPdf = true; }; $('#bp-cetak').onclick = function () { bpPdf = false; }; }
    $('#bpc').onclick = closeModal;
    onSubmit($('#bpf'), function (v, form) {
      if (!v.classId) { showErrors(form, { ok: false, errors: { classId: 'Pilih kelas.' } }); return Promise.resolve(); }
      return call('form.print', { year: y, classId: v.classId, from: v.from, to: v.to, includeDraft: $('#f-incd').checked }).then(function (p) {
        if (!p.ok) return showErrors(form, p);
        closeModal(); printForms(p, bpPdf);
      });
    });
  }

  // ---------- Isi borang (M07)
  var BF = { d: null, dirty: false };
  function newForm(classId, date, planItemId) { BF.req = { mode: 'new', classId: classId, date: date || '', planItemId: planItemId || '' }; go('borang-isi'); }
  function openForm(formId, rowId) { BF.req = { mode: 'load', formId: formId, rowId: rowId || '' }; go('borang-isi'); }
  window.addEventListener('beforeunload', function (e) { if (S.route === 'borang-isi' && BF.dirty) { e.preventDefault(); e.returnValue = ''; } });
  PAGES['borang-isi'] = function () {
    var q = BF.req; if (!q) return go('borang');
    var y = yearSel(), ulang = BF.semula; BF.semula = null; // isi yang ditolak pelayan, dibuka semula seperti yang ditaip
    var p = ulang && ulang.d.isNew ? Promise.resolve(ulang.d) : q.mode === 'new' ? call('form.new', { year: y, classId: q.classId, date: q.date, planItemId: q.planItemId || '' }) : call('form.load', { year: y, formId: q.formId, rowId: q.rowId });
    p.then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage({ label: 'Borang Pelaksanaan Aktiviti' }, r) : errorBox(r);
      BF.d = r; BF.dirty = false;
      BF.P = {}; r.catalog.practices.forEach(function (x) { BF.P[x.code] = x; });
      BF.E = {}; r.catalog.elements.forEach(function (x) { BF.E[x.code] = tcase(x.name); });
      BF.V = {}; r.catalog.values.forEach(function (x) { BF.V[x.id] = x.name; });
      var f = r.isNew ? r.prefill : r.form;
      BF.v = { date: f.date, start: f.start, end: f.end, durationReason: f.durationReason || '', practice: f.practice, planItemId: f.planItemId || '', element: f.element,
        note: f.note || '', showCode: f.showCode !== false, manualPractice: !r.isNew, suggestedDate: f.suggestedDate || '', suggestedStart: f.suggestedStart || '',
        activityId: f.activityId || '', worksheetId: f.worksheetId || '', bankPractice: f.practice || '' };
      $('#pagetitle').textContent = 'Borang Pelaksanaan Aktiviti — ' + r.cls.label;
      if (ulang) { BF.v = ulang.v; BF.dirty = true; }
      bfRender(); if (ulang && $('#bff')) showErrors($('#bff'), ulang.res);
    });
  };
  function bfEditable() { var r = BF.d; return r.isNew ? true : !!r.editable && !r.expired; }
  /** Sel bagi tarikh: peta minggu takwim disahkan (PD-6B-11) jika ada, jika tidak peraturan hari bulan. */
  function bfCellOf(iso) {
    var wc = BF.d && BF.d.takwim && BF.d.takwim.weekCells;
    if (wc && wc.length) { for (var i = 0; i < wc.length; i++) if (iso >= wc[i].from && iso <= wc[i].to) return { month: wc[i].month, week: wc[i].week }; }
    return cellOf(iso);
  }
  function bfCandidates() { var c = bfCellOf(BF.v.date); return c ? minggu5(BF.d.planItems.filter(function (it) { return it.month === c.month && it.week === c.week; }).sort(function (a, b) { return a.sort - b.sort; }), BF.d.takwim && BF.d.takwim.weekCells, BF.v.date) : []; }
  function bfRender() {
    var r = BF.d, v = BF.v, ed = bfEditable(), f = r.form, h = r.header;
    // Pautan bank mengikut amalan: tukar amalan → pautan aktiviti/lembaran kerja lama dibuang (Catatan Aktiviti kekal).
    if (v.bankPractice !== v.practice) { if (v.activityId || v.worksheetId) { v.activityId = ''; v.worksheetId = ''; v.activityTitle = ''; v.worksheetTitle = ''; } v.bankPractice = v.practice; }
    var statusLine = r.isNew ? '<span class="badge">Baharu (belum disimpan)</span>' : stBadge(f.status) + ' <span class="small muted">' +
      (r.isAmendment ? 'Pindaan: borang Lengkap sebelumnya kekal sehingga pindaan ditanda Lengkap · dikemas kini ' : !f.current && f.status === 'COMPLETE' ? 'Digantikan · dikemas kini ' : 'Dikemas kini ') + esc(fmtTs(f.updatedAt)) + '</span>';
    var dur = toMin(v.end) - toMin(v.start);
    var row = function (label, val) { return '<div class="bf-row"><div class="bf-l">' + label + '</div><div class="bf-c">:</div><div class="bf-v">' + val + '</div></div>'; };
    var els = ['E1', 'E2', 'E3', 'E4'].map(function (e) {
      return '<label class="bf-el"><input type="radio" name="bf-el" value="' + e + '"' + (v.element === e ? ' checked' : '') + (ed ? '' : ' disabled') + '> ' + esc(BF.E[e] || e) + '</label>';
    }).join('');
    var yr = r.year;
    var left = '<div class="section bf-form"><div class="bf-school">' + (h.schoolName ? esc(h.schoolName) : '<span class="badge warn">Nama sekolah tiada — lengkapkan Profil Guru</span>') + '</div>' +
      '<div class="bf-title">Pelaksanaan Aktiviti<br>Program Pembentukan Karakter (15 minit)<br>' + esc(h.levelTitle) + '</div>' +
      '<form id="bff" novalidate><div class="form-alert hidden" role="alert"></div>' +
      row('Tarikh', ed ? '<input type="date" id="f-date" name="date" value="' + esc(v.date) + '" min="' + yr + '-01-01" max="' + yr + '-12-31" required><div class="error" id="f-date-err"></div>' : esc(dateMs(v.date))) +
      row('Masa', ed ? '<span class="bf-time"><input type="time" id="f-start" value="' + esc(v.start) + '" aria-label="Masa mula"> – <input type="time" id="f-end" value="' + esc(v.end) + '" aria-label="Masa tamat"></span><div class="error" id="f-time-err"></div>' +
        (dur > 15 ? '<div class="alert warn">Julat masa melebihi 15 minit.</div>' + field({ name: 'durationReason', label: 'Sebab (wajib; tidak dicetak)', value: v.durationReason, extra: ' maxlength="300"' }) : '') : esc(timeMs(v.start, v.end))) +
      row(esc(h.fieldLabel), esc(r.cls.label)) +
      row('Elemen Teras Karakter', '<div class="bf-els">' + els + '</div>' + (v.element && v.practice && elOf(v.practice) !== v.element ? '<span class="badge warn">Diubah guru</span>' : '') + '<div class="error" id="f-element-err"></div>') +
      row('Catatan Aktiviti', ed ? '<textarea id="f-note" maxlength="1000" rows="5" aria-describedby="bf-hint" placeholder="Contoh: Murid mengucapkan terima kasih kepada pekerja kantin selepas membeli makanan.">' + esc(v.note) + '</textarea><div class="small muted" id="bf-hint"><span id="bf-cnt">' + v.note.length + '</span>/1000 · <b>Jangan masukkan nama atau maklumat peribadi murid.</b> Tiada skor.</div><div class="error" id="f-note-err"></div>'
        : '<div class="bf-note">' + esc(v.note || '-') + '</div>') +
      '</form>' +
      ((f && f.warnings && f.warnings.length) ? '<div class="alert warn">' + f.warnings.map(esc).join('<br>') + '</div>' : '') +
      (r.note ? '<div class="alert info">' + esc(r.note) + '</div>' : '') +
      (f && f.status === 'NOT_IMPLEMENTED' ? '<div class="alert warn"><b>Tidak dilaksanakan.</b> Sebab (tidak dicetak): ' + esc(f.reason) + '</div>' : '') +
      '</div>';
    var cand = bfCandidates(), c = bfCellOf(v.date), sel = BF.P[v.practice], plan = r.plan;
    var amalan = '<div class="section bf-side"><h3>Amalan</h3>' +
      '<p class="small">' + (plan ? 'Rancangan Tahunan ' + esc(r.cls.gradeLabel) + ': <span class="badge ' + (plan.status === 'FINAL' ? 'ok' : 'warn') + '">' + (PST[plan.status] || [plan.status])[0] + '</span>' : '<span class="badge warn">Tiada Rancangan Tahunan ' + esc(r.cls.gradeLabel) + '</span>') + '</p>' +
      (c ? '<p class="small muted">Tarikh dipetakan ke <b>' + MONTHS_MS[c.month - 1] + ' Minggu ' + c.week + '</b> (hari 1–7 → 1, 8–14 → 2, 15–21 → 3, 22–akhir → 4)</p>' : '') +
      (r.planChanged ? '<div class="alert warn">Rancangan berubah: amalan borang ini tiada lagi pada baris asal Rancangan Tahunan. Kekalkan atau pilih semula.</div>' : '') +
      (cand.length ? '<div class="bf-cands">' + cand.map(function (it) {
        var p = BF.P[it.code] || {};
        return '<label class="bf-cand"><input type="radio" name="bf-cand" value="' + esc(it.code) + '" data-item="' + esc(it.id) + '"' + (v.practice === it.code ? ' checked' : '') + (ed ? '' : ' disabled') + '> <span><span class="pcode">' + esc(it.code) + '</span> ' + esc(p.text || '') + '</span></label>';
      }).join('') + '</div>' : '<p class="small">' + (plan ? 'Tiada amalan dirancang bagi ' + (c ? MONTHS_MS[c.month - 1] + ' Minggu ' + c.week : 'tarikh ini') + '.' : 'Tiada Rancangan Tahunan.') + ' Pilih amalan daripada katalog.</p>') +
      (ed ? '<label class="small" for="bf-other">Pilih amalan lain (42 amalan ' + esc(r.cls.gradeLabel) + ')</label><select id="bf-other"><option value="">—</option>' + r.catalog.elements.map(function (e) {
        return '<optgroup label="' + esc(e.code + ' ' + e.name) + '">' + r.catalog.practices.filter(function (p) { return p.element === e.code; }).map(function (p) {
          return '<option value="' + esc(p.code) + '"' + (p.code === v.practice ? ' selected' : '') + '>' + esc(p.code + ' — ' + p.text) + '</option>';
        }).join('') + '</optgroup>';
      }).join('') + '</select><div class="error" id="f-practice-err"></div>' : '') +
      (sel ? '<div class="bf-sel"><span class="small muted">Amalan dipilih</span><br><span class="pcode">' + esc(sel.code) + '</span> ' + esc(sel.text) + '<br><span class="small muted">' + esc(BF.E[sel.element] || '') + ' · ' + esc(BF.V[sel.value] || '') + '</span></div>' : '<p class="small"><span class="badge warn">Belum ada amalan dipilih</span></p>') +
      '</div>' +
      bfBankHtml(r, v, ed) +
      (r.sessionNote ? '<div class="alert info">' + esc(r.sessionNote) + '</div>' : '') +
      (r.sameDay && r.sameDay.length ? '<div class="alert info">Borang lain bagi kelas ini pada tarikh ini: ' + r.sameDay.map(function (x) { return esc(timeMs(x.start, x.end)) + ' (' + (FST[x.status] || [x.status])[0] + ')'; }).join(', ') + '</div>' : '');
    // 6C-C1: satu butang utama kelihatan; tindakan lain dalam menu "Tindakan" (tiada panel melekat yang menutup medan).
    var main = '', more = [];
    if (r.isNew) main = '<button class="btn primary" id="bf-save">Simpan draf</button>';
    else if (r.readOnly) main = '<span class="badge">Tahun lepas — baca sahaja</span>';
    else if (r.expired) { main = ENDED; if (r.editable && (r.isAmendment || f.versionNo === 1)) more.push(['bf-discard', r.isAmendment ? 'Batal pindaan' : 'Buang draf', 1]); }
    else if (ed) {
      main = '<button class="btn primary" id="bf-save">Simpan draf</button>';
      more.push(['bf-complete', 'Tandakan Lengkap']);
      if (r.isAmendment) more.push(['bf-discard', 'Batal pindaan', 1]);
      else { more.push(['bf-notimpl', 'Tidak dilaksanakan']); if (f.versionNo === 1) more.push(['bf-discard', 'Buang draf', 1]); }
    }
    else if (f.status === 'NOT_IMPLEMENTED') main = '<button class="btn" id="bf-reopen">Buka semula sebagai Draf</button>';
    else if (f.status === 'COMPLETE' && f.current) main = r.hasPendingAmend ? '<button class="btn" id="bf-openamend">Buka pindaan (draf)</button>' : '<button class="btn" id="bf-amend">Pinda (versi baharu)</button>';
    if (!r.isNew && r.canPrint && f.status !== 'NOT_IMPLEMENTED') {
      if (main) more.push(['bf-print', 'Cetak' + (f.status === 'DRAFT' ? ' (DRAF)' : '')]);
      else main = '<button class="btn" id="bf-print">Cetak</button>';
      if (!isPhone()) more.push(['bf-pdf', 'Muat turun PDF' + (f.status === 'DRAFT' ? ' (DRAF)' : '')]);
    }
    if (!r.isNew && !r.readOnly && !r.expired && f.current !== false && f.status !== 'NOT_IMPLEMENTED' && S.years && r.year === S.years.current && S.sub && S.sub.packageId === 'PREMIUM' && obOpen('OBS_GROUP')) more.push(['bf-obs', 'Rekod pemerhatian']);
    var btns = actsMenu(main, more, ['bf-complete', 'bf-print']);
    var codeT = '<label class="toggle"><input type="checkbox" id="bf-code"' + (v.showCode ? ' checked' : '') + (ed ? '' : ' disabled') + '> Papar kod amalan di kaki halaman</label>';
    var vers = !r.isNew && r.versions.length > 1 ? '<details class="section"><summary>Sejarah versi (' + r.versions.length + ')</summary><ul class="bf-vers">' + r.versions.map(function (x) {
      return '<li><button class="linkbtn" data-ver="' + esc(x.rowId) + '">' + esc(fmtTs(x.completedAt || x.updatedAt)) + '</button> ' + stBadge(x.status) + (x.current ? ' <span class="badge ok">Semasa</span>' : x.status === 'COMPLETE' ? ' <span class="small muted">(digantikan)</span>' : '') + '</li>';
    }).join('') + '</ul></details>' : '';
    content('<div class="noprint bf-back"><button type="button" class="linkbtn backlink" id="bf-back">← Kembali ke senarai borang</button></div>' +
      '<div class="section noprint bf-bar"><div class="toolbar">' + statusLine + '<span class="flex1"></span>' + btns + '</div></div>' +
      '<div class="bf-body">' + left + '<div class="bf-aside">' + amalan + '</div></div>' +
      '<div class="section bf-actions"><div class="toolbar">' + codeT + '</div>' +
      '</div>' + vers);
    bfBind();
  }
  function bfCollect() {
    var v = BF.v;
    if ($('#f-date')) v.date = $('#f-date').value;
    if ($('#f-start')) v.start = $('#f-start').value;
    if ($('#f-end')) v.end = $('#f-end').value;
    if ($('#f-durationReason')) v.durationReason = $('#f-durationReason').value;
    if ($('#f-note')) v.note = $('#f-note').value;
    var el = $('input[name="bf-el"]:checked'); if (el) v.element = el.value;
    if ($('#bf-code')) v.showCode = $('#bf-code').checked;
    return v;
  }
  function bfPayload() {
    var v = bfCollect(), r = BF.d;
    var p = { year: r.year, date: v.date, start: v.start, end: v.end, durationReason: v.durationReason, practice: v.practice, planItemId: v.planItemId, element: v.element, note: v.note, showCode: v.showCode,
      activityId: v.activityId || '', worksheetId: v.worksheetId || '' };
    if (r.isNew) { p.classId = r.cls.id; p.suggestedDate = v.suggestedDate; p.suggestedStart = v.suggestedStart; }
    else { p.rowId = r.form.rowId; p.baseVersion = r.form.version; }
    return p;
  }
  function bfAfter(res, msg) {
    if (!res.ok) { showErrors($('#bff'), res); toast(res.message || 'Semak medan borang.'); return false; }
    BF.dirty = false; if (msg) toast(msg + (res.warnings && res.warnings.length ? ' ' + res.warnings.join(' ') : ''));
    return true;
  }
  function bfPre() { var r = BF.d; if ($('#bf-print') && r && !r.isNew && r.form && r.form.rowId) printPre('form.print', { year: r.year, rowId: r.form.rowId }, r.form.version); }
  function bfReload(formId, rowId) { BF.req = { mode: 'load', formId: formId || BF.d.form.id, rowId: rowId || '' }; PAGES['borang-isi'](); }
  /** Muatan diambil semasa klik; rowId/versi dinilai apabila giliran tulisan tiba (selepas simpanan optimistik sebelumnya). */
  function bfSave() {
    var p = bfPayload(), r = BF.d; if (!r.isNew) p.baseVersion = Q.versi(r.form.rowId, r.form.version);
    return call('form.save', function () { if (!r.isNew) { p.rowId = r.form.rowId; p.baseVersion = Q.versi(r.form.rowId, r.form.version); } return p; }, { write: true }).then(function (res) {
      if (res.ok && !r.isNew) { r.form.version = res.version; r.form.rowId = res.rowId; }
      return res;
    });
  }
  /** P3: keterangan simpanan draf bagi baris gilir. Jika ditolak, isi borang boleh dibuka semula tepat seperti yang ditaip. */
  function bfLatar(p, r, nid) {
    if (!nid) { p.rowId = r.form.rowId; p.baseVersion = r.form.version; }
    var v = Object.assign({}, BF.v), rid = nid ? 'IMR-' + nid : r.form.rowId;
    return { p: p, key: 'frm|' + rid, id: rid, nid: nid, idf: 'rowId', label: 'Borang ' + r.cls.label + ', ' + dateMs(p.date), isi: p.note,
      buka: function (it) { var d = it.nid ? Object.assign({}, r, { isNew: true }) : r; BF.semula = { d: d, v: v, res: it.res }; Q.buang(it); go('borang-isi'); } };
  }
  function bfBaharu() {
    var p = bfPayload(), r = BF.d, e = {}, sel = BF.P[p.practice];
    if (!p.date || p.date.slice(0, 4) !== String(r.year)) e.date = 'Tarikh mesti dalam tahun ' + r.year + '.'; if (!p.start || !p.end || p.end <= p.start) e.time = 'Isi masa mula dan masa tamat.'; if (!sel) e.practice = 'Pilih amalan.'; if (!p.element) e.element = 'Pilih elemen.';
    if (toMin(p.end) - toMin(p.start) > 15 && !p.durationReason) e.durationReason = 'Isi sebab julat masa melebihi 15 minit.';
    if ((r.sameDay || []).some(function (x) { return x.date === p.date && x.start < p.end && p.start < x.end; })) e.time = 'Borang lain bagi kelas ini pada masa yang sama sudah wujud.';
    if (Object.keys(e).length) { bfAfter({ ok: false, errors: e }); return Promise.resolve(); }
    var nid = uuid(), now = new Date().toISOString(), c = bfCellOf(p.date) || {}, x = bfLatar(p, r, nid); p.nid = nid;
    var f = { rowId: 'IMR-' + nid, id: 'IMP-' + nid, versionNo: 1, current: true, amends: '', classId: r.cls.id, level: r.cls.level, planItemId: p.planItemId || '', planMonth: c.month || 0, planWeek: c.week || 0, practice: p.practice, date: p.date, start: p.start, end: p.end, durationReason: p.durationReason || '', suggestedDate: p.suggestedDate || '',
      suggestedStart: p.suggestedStart || '', teacherEdited: false, element: p.element, elementOverride: false, note: p.note || '', showCode: p.showCode, warnings: [], status: 'DRAFT', statusLabel: 'Draf', reason: '', completedAt: '', updatedAt: now, version: 1, activityId: p.activityId, activitySource: '', worksheetId: p.worksheetId };
    BF.d = Object.assign({}, r, { isNew: false, form: f, editable: true, isAmendment: false, hasPendingAmend: false, planChanged: false, versions: [{ rowId: f.rowId, versionNo: 1, status: 'DRAFT', current: true, completedAt: '', updatedAt: now }], sameDay: [], sessionNote: '', note: '' });
    BF.req = { mode: 'load', formId: f.id, rowId: '' }; BF.dirty = false;
    blTambah(f, r); var d0 = BF.d;
    simpanLatar('form.save', Object.assign(x, { onOk: function (res) { f.version = Q.versi(f.rowId, res.version); if (res.warnings && res.warnings.length) toast(res.warnings.join(' ')); setTimeout(function () { if (BF.d === d0 && S.route === 'borang-isi') bfPre(); }, 300); } }));
    toast('Draf disimpan.'); bfRender(); return Promise.resolve();
  }
  /** Draf baharu kelihatan dalam senarai borang sebelum pelayan mengesahkannya. */
  function blTambah(f, r) {
    Object.keys(RC.map).forEach(function (k) {
      if (k.indexOf('form.list|') !== 0) return; var q = JSON.parse(k.slice(10)), R = RC.map[k].res;
      if (R.year !== r.year || (q.classId && q.classId !== f.classId) || (Number(q.month) && Number(q.month) !== Number(f.date.slice(5, 7))) || (q.status && q.status !== 'DRAFT') || Number(q.page || 1) !== 1) return;
      var i = 0, s = f.date + f.start; while (i < R.forms.length && R.forms[i].date + R.forms[i].start > s) i++;
      R.forms.splice(i, 0, Object.assign({ classLabel: r.cls.label, pendingAmend: false }, f)); R.total++;
    });
  }
  function bfBind() {
    var r = BF.d, v = BF.v;
    $('#bf-back').onclick = function () { go('borang'); };
    var mark = function () { BF.dirty = true; };
    $all('#bff input, #bff textarea, #bf-code').forEach(function (x) { x.addEventListener('input', mark); x.addEventListener('change', mark); });
    if ($('#f-note')) $('#f-note').addEventListener('input', function (e) { $('#bf-cnt').textContent = e.target.value.length; });
    if ($('#f-date')) $('#f-date').onchange = function () {
      bfCollect();
      if (!v.manualPractice) { var cand = bfCandidates(); v.practice = cand.length ? cand[0].code : ''; v.planItemId = cand.length ? cand[0].id : ''; v.element = elOf(v.practice); }
      if (r.isNew) {
        var sess = (r.cls.sessions || []).filter(function (s) { return s.day === weekday(v.date); })[0];
        if (sess) { v.start = sess.start; v.end = sess.end; }
        r.sessionNote = sess ? '' : 'Tiada sesi dalam jadual kelas pada hari ini. Isi masa sesi.';
      }
      BF.dirty = true; bfRender();
    };
    $all('#f-start, #f-end').forEach(function (x) { x.onchange = function () { bfCollect(); BF.dirty = true; bfRender(); }; });
    $all('input[name="bf-cand"]').forEach(function (x) { x.onchange = function () { bfCollect(); v.practice = x.value; v.planItemId = x.dataset.item; v.element = elOf(x.value); v.manualPractice = true; BF.dirty = true; bfRender(); }; });
    if ($('#bf-other')) $('#bf-other').onchange = function (e) {
      if (!e.target.value) return;
      bfCollect(); v.practice = e.target.value;
      var it = bfCandidates().filter(function (x) { return x.code === v.practice; })[0];
      v.planItemId = it ? it.id : ''; v.element = elOf(v.practice); v.manualPractice = true; BF.dirty = true; bfRender();
    };
    $all('input[name="bf-el"]').forEach(function (x) { x.onchange = function () { bfCollect(); BF.dirty = true; bfRender(); }; });
    var btn = function (id, fn, lab) { var b = $(id); if (b) b.onclick = function () { busy(b, true, lab); Promise.resolve(fn()).then(function () { busy(b, false); }, function () { busy(b, false); }); }; };
    btn('#bf-save', function () {
      if (r.isNew && S.bg) return bfBaharu();
      if (r.isNew) return bfSave().then(function (res) { if (bfAfter(res, 'Draf disimpan.')) bfReload(res.formId); });
      // C4: draf sedia ada — optimistik; gagal → borang kembali "belum disimpan" dengan ralat medan.
      var p = bfPayload(), d0 = BF.d;
      BF.dirty = false; toast('Draf disimpan.');
      optimistic('form.save', function () { p.rowId = r.form.rowId; p.baseVersion = r.form.version; return p; },
        function (res) { r.form.version = res.version; r.form.rowId = res.rowId; setTimeout(function () { if (BF.d === d0 && S.route === 'borang-isi') bfPre(); }, 300); if (res.warnings && res.warnings.length) toast(res.warnings.join(' ')); },
        function (res) {
          if (BF.d === d0 && S.route === 'borang-isi') { BF.dirty = true; if ($('#bff')) showErrors($('#bff'), res); }
          toast('Draf TIDAK disimpan: ' + (res.message || 'Semak medan borang.'));
        }, bfLatar(p, r, ''));
    });
    btn('#bf-complete', function () {
      return UI.confirm({ title: 'Tandakan Lengkap', body: 'Borang Lengkap tidak boleh diubah. Pindaan mencipta versi baharu.', ok: 'Tandakan Lengkap', danger: false }).then(function (ok) { if (!ok) return;
      return bfSave().then(function (res) {
        if (!bfAfter(res)) return;
        return call('form.setStatus', { year: r.year, rowId: res.rowId, to: 'COMPLETE', baseVersion: res.version }, { write: true }).then(function (s) {
          if (bfAfter(s, 'Borang ditanda Lengkap.')) bfReload(s.formId); else bfReload(res.formId);
        });
      });
      });
    });
    btn('#bf-notimpl', function () {
      reasonModal('Sesi tidak dilaksanakan', function (reason) {
        return bfSave().then(function (res) {
          if (!res.ok) return res;
          return call('form.setStatus', { year: r.year, rowId: res.rowId, to: 'NOT_IMPLEMENTED', reason: reason, baseVersion: res.version }, { write: true }).then(function (s) {
            if (s.ok) { closeModal(); BF.dirty = false; toast('Ditanda Tidak dilaksanakan.'); bfReload(s.formId); }
            return s;
          });
        });
      });
    });
    btn('#bf-reopen', function () {
      return call('form.setStatus', { year: r.year, rowId: r.form.rowId, to: 'DRAFT', baseVersion: r.form.version }, { write: true }).then(function (s) { if (bfAfter(s, 'Dibuka semula sebagai Draf.')) bfReload(); });
    });
    btn('#bf-amend', function () {
      return UI.confirm({ title: 'Cipta pindaan', body: 'Versi baharu akan dicipta. Versi semasa kekal sehingga pindaan ditanda Lengkap.', ok: 'Cipta pindaan', danger: false }).then(function (ok) { if (!ok) return;
        return call('form.amend', { year: r.year, formId: r.form.id }, { write: true }).then(function (s) { if (bfAfter(s, 'Pindaan dicipta.')) bfReload(s.formId); });
      });
    });
    btn('#bf-openamend', function () { bfReload(r.form.id); });
    if ($('#bf-obs')) $('#bf-obs').onclick = function () { obGo({ type: 'G', classId: r.cls.id, date: r.form.date, practice: r.form.practice, formId: r.form.id, back: 'borang-isi' }); };
    btn('#bf-discard', function () {
      return UI.confirm({ title: r.isAmendment ? 'Batalkan pindaan' : 'Buang draf', body: r.isAmendment ? 'Pindaan ini akan dibatalkan. Versi Lengkap semasa kekal.' : 'Draf borang ini akan dibuang.', ok: r.isAmendment ? 'Batalkan pindaan' : 'Buang draf' }).then(function (ok) { if (!ok) return;
        BF.dirty = false;
        return call('form.discard', { year: r.year, rowId: r.form.rowId, baseVersion: r.form.version }, { write: true }).then(function (s) {
          if (!bfAfter(s, r.isAmendment ? 'Pindaan dibatalkan.' : 'Draf dibuang.')) return;
          if (r.isAmendment) bfReload(); else go('borang');
        });
      });
    });
    [['#bf-print', false], ['#bf-pdf', true]].forEach(function (q) { btn(q[0], function () {
      return (BF.dirty ? UI.confirm({ title: 'Perubahan belum disimpan', body: 'Perubahan belum disimpan tidak akan dicetak.', ok: 'Cetak versi tersimpan', danger: false }) : Promise.resolve(true)).then(function (ok) { if (!ok) return;
        return printData('form.print', { year: r.year, rowId: r.form.rowId }, r.form.version).then(function (p) { if (!p.ok) return toast(p.message); printForms(p, q[1]); });
      });
    }, 'Menyediakan cetakan…'); });
    bfPre();
    $all('[data-ver]').forEach(function (b) { b.onclick = function () { bfReload(r.form.id, b.dataset.ver); }; });
    bfBankBind(r, v);
  }

  // ---------- Cetakan Borang Pelaksanaan Aktiviti (A4 potret; KP6/KP15.5; satu borang satu halaman)
  function printForms(p, pdf) {
    var E = {}; p.elements.forEach(function (e) { E[e.code] = tcase(e.name); });
    var n = p.forms.length;
    var sheets = p.forms.map(function (f, i) {
      var tick = ['E1', 'E2', 'E3', 'E4'].map(function (e) { return '<span class="fp-box">' + (f.element === e ? '&#9745;' : '&#9744;') + ' ' + esc(E[e] || e) + '</span>'; }).join('');
      var r = function (l, v, cls) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th>' + l + '</th><td class="fp-c">:</td><td>' + v + '</td></tr>'; };
      return '<section class="fp-sheet">' + (f.draft ? '<div class="fp-wm" aria-hidden="true">DRAF</div>' : '') +
        '<div class="fp-school">' + esc(p.schoolName) + '</div>' +
        '<div class="fp-title">Pelaksanaan Aktiviti<br>Program Pembentukan Karakter (15 minit)<br>' + esc(f.levelTitle) + '</div>' + // K47 (23 Dis 2026): templat rasmi SLOT4 slaid 3; meminda KP6
        '<table class="fp-table">' + r('Tarikh', esc(f.date)) + r('Masa', esc(f.time)) + r(esc(f.fieldLabel), esc(f.classValue)) +
        r('Elemen Teras Karakter', '<div class="fp-els">' + tick + '</div>') + r('Catatan Aktiviti', '<div class="fp-note">' + esc(f.note) + '</div>', 'fp-noterow') + '</table>' +
        '<div class="fp-foot"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="14" height="14"> Dijana melalui KARIS' + (f.showCode ? ' · ' + esc(f.code) : '') + '<span class="fp-pg">halaman ' + (i + 1) + (n > 1 ? ' / ' + n : '') + '</span></div></section>';
    }).join('');
    var root = $('#print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.innerHTML = '<div class="fp-doc">' + sheets + '</div>';
    doPrint('bpa', n > 1 ? pdfName(['Borang', n + '-borang']) : pdfName(['Borang', (p.forms[0] || {}).date, (p.forms[0] || {}).draft ? 'DRAF' : '']), pdf);
  }

  // ------------------------------------------------------------ Super Admin: Senarai Sekolah (tab Tetapan Sistem)
  function saSettingsTabs(active) {
    return '<div class="tabs page-tabs noprint" role="tablist"><button class="tab' + (active === 'sa-tetapan' ? ' on' : '') + '" data-go="sa-tetapan" role="tab">Tetapan</button>' +
      '<button class="tab' + (active === 'sa-sekolah' ? ' on' : '') + '" data-go="sa-sekolah" role="tab">Senarai Sekolah</button>' +
      '<button class="tab' + (active === 'sa-takwim' ? ' on' : '') + '" data-go="sa-takwim" role="tab">Urus Takwim</button></div>';
  }
  // ------------------------------------------------------------ Super Admin: Urus Takwim (Iterasi 6B-a; tab Tetapan Sistem)
  // Takwim ringkas = 4 bahagian × Kumpulan A/B daripada PDF Kalendar Akademik KPM. Diisi manual (pra-isi OCR tidak tersedia —
  // spike 6B-0). Semakan pelayan wajib lulus; "Sahkan" memerlukan sebab dan PDF rujukan. Versi lama kekal (Diganti).
  var CALY = { year: 0 };
  var CAL_ST = { DRAFT: ['Draf', 'warn'], CONFIRMED: ['Disahkan', 'ok'], SUPERSEDED: ['Diganti', ''] };
  var DOW_MS = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'];
  function calGroupHtml(grp, g, labels, wsDefault, errs, chk, groups) {
    g = g || { terms: [], weekStart: wsDefault[grp] };
    var ws = g.weekStart === undefined || g.weekStart === '' ? wsDefault[grp] : Number(g.weekStart);
    var e = function (k) { return errs[k] ? '<div class="error">' + esc(errs[k]) + '</div>' : ''; };
    var inv = function (k) { return errs[k] ? ' aria-invalid="true"' : ''; };
    return '<fieldset class="cal-grp"><legend>Kumpulan ' + grp + '</legend>' + (groups ? '<p class="small muted">' + esc(groups[grp].states.join(', ')) + '</p>' : '') +
      '<div class="field"><label for="cal-' + grp + '-ws">Hari pertama minggu sekolah</label><select id="cal-' + grp + '-ws" data-ws="' + grp + '"' + inv(grp + '_ws') + '>' +
      DOW_MS.map(function (d, i) { return '<option value="' + i + '"' + (i === ws ? ' selected' : '') + '>' + d + '</option>'; }).join('') + '</select>' + e(grp + '_ws') + '</div>' +
      '<div class="cal-wrap"><table class="cal-t"><caption class="sr-only">Takwim Kumpulan ' + grp + '</caption><thead><tr><th>Bahagian</th><th>Tarikh mula</th><th>Tarikh akhir</th><th>Bilangan minggu (PDF)</th><th>Dikira</th></tr></thead><tbody>' +
      [0, 1, 2, 3].map(function (i) {
        var t = (g.terms || [])[i] || {}, k = grp + (i + 1), comp = chk && chk.computed && chk.computed[grp] ? chk.computed[grp][i] : '';
        return '<tr><th scope="row">' + esc(labels[i]) + '</th>' +
          '<td><input type="date" aria-label="' + esc(labels[i]) + ' Kumpulan ' + grp + ' tarikh mula" data-t="' + grp + '|' + i + '|start" value="' + esc(t.start || '') + '"' + inv(k + '_s') + '>' + e(k + '_s') + '</td>' +
          '<td><input type="date" aria-label="' + esc(labels[i]) + ' Kumpulan ' + grp + ' tarikh akhir" data-t="' + grp + '|' + i + '|end" value="' + esc(t.end || '') + '"' + inv(k + '_e') + '>' + e(k + '_e') + '</td>' +
          '<td><input type="number" min="1" max="26" inputmode="numeric" aria-label="' + esc(labels[i]) + ' Kumpulan ' + grp + ' bilangan minggu" data-t="' + grp + '|' + i + '|weeks" value="' + esc(t.weeks === undefined ? '' : t.weeks) + '"' + inv(k + '_w') + '>' + e(k + '_w') + '</td>' +
          '<td class="num">' + (comp === '' || comp === undefined ? '—' : comp) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (chk && chk.totals ? '<p class="small">Jumlah minggu persekolahan dikira: <b>' + chk.totals[grp] + '</b></p>' : '') + '</fieldset>';
  }
  function calCollect() {
    var o = { A: { terms: [{}, {}, {}, {}] }, B: { terms: [{}, {}, {}, {}] } };
    $all('[data-ws]').forEach(function (s) { o[s.dataset.ws].weekStart = Number(s.value); });
    $all('[data-t]').forEach(function (inp) { var k = inp.dataset.t.split('|'); o[k[0]].terms[Number(k[1])][k[2]] = k[2] === 'weeks' ? (inp.value === '' ? '' : Number(inp.value)) : inp.value; });
    return o;
  }
  PAGES['sa-takwim'] = function () {
    var cy = new Date().getFullYear();
    if (!CALY.year) CALY.year = cy + 1;
    call('admin.cal.get', { year: CALY.year }).then(function (r) {
      if (!r.ok) return errorBox(r);
      var cur = r.current, chk = r.check, errs = (chk && chk.errors) || {};
      var st = cur ? CAL_ST[cur.status] || [cur.status, ''] : null;
      var yrs = [cy - 1, cy, cy + 1, cy + 2];
      content(saSettingsTabs('sa-takwim') + '<div class="section"><div class="toolbar"><h2 class="flex1">Urus Takwim</h2>' +
        '<select id="cal-year" aria-label="Tahun takwim">' + yrs.map(function (y) { return '<option value="' + y + '"' + (y === r.year ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select>' +
        (st ? '<span class="badge ' + st[1] + '">' + st[0] + '</span>' : '<span class="badge">Belum ada takwim</span>') + '</div>' +
        '<p class="small muted">Masukkan 4 bahagian persekolahan (Penggal 1 bahagian 1–2, Penggal 2 bahagian 1–2) bagi setiap kumpulan, tepat seperti dalam PDF Kalendar Akademik KPM. Cuti perayaan tambahan dan cuti umum tidak dimasukkan. Semak setiap nilai terhadap PDF sebelum mengesahkan.</p>' +
        '<div class="toolbar cal-pdf"><label class="btn sm" for="cal-pdf">Muat naik PDF KPM</label><input type="file" id="cal-pdf" accept="application/pdf" class="sr-only">' +
        (cur && cur.pdf ? '<button class="btn sm" type="button" id="cal-view">Buka PDF rujukan</button><span class="small muted">' + esc(cur.pdf.name) + ' · ' + Math.round(cur.pdf.bytes / 1024) + ' KB</span>' : '<span class="small muted">Belum ada PDF rujukan (maksimum 10 MB).</span>') +
        '</div><div id="cal-pdf-link" class="small"></div></div>' +
        '<form id="calf" novalidate class="section"><div class="form-alert hidden" role="alert"></div>' +
        (cur && cur.status === 'CONFIRMED' ? '<div class="alert">Takwim ini telah disahkan. Menyimpan perubahan akan mencipta <b>versi baharu (Draf)</b>; versi disahkan kekal digunakan sehingga versi baharu disahkan.</div>' : '') +
        '<div class="cal-groups">' + calGroupHtml('A', cur && cur.A, r.labels, r.weekStartDefault, errs, chk, r.groups) + calGroupHtml('B', cur && cur.B, r.labels, r.weekStartDefault, errs, chk, r.groups) + '</div>' +
        (chk && chk.warnings && chk.warnings.length ? '<div class="alert warn"><b>Amaran (tidak menghalang):</b><ul>' + chk.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>' : '') +
        (chk ? (chk.ok ? '<p class="ok-t small">Semakan lulus.</p>' : '<p class="small alert err">' + Object.keys(errs).length + ' ralat — betulkan medan bertanda merah.</p>') : '') +
        '<div class="toolbar"><div class="acts"><button class="btn primary" type="submit">Simpan Draf dan semak</button>' +
        (cur && cur.status === 'DRAFT' ? '<button class="btn" type="button" id="cal-confirm"' + (chk && chk.ok && cur.pdf ? '' : ' disabled') + '>Sahkan takwim…</button>' : '') + '</div></div></form>' +
        '<div class="section"><h3>Sejarah versi</h3>' + UI.table({ caption: 'Versi takwim', rows: r.versions, empty: 'Tiada versi.', mob: function (v) { var s = CAL_ST[v.status] || [v.status, '']; return { t: v.confirmedAt ? 'Disahkan ' + esc(fmtTs(v.confirmedAt)) : 'Belum disahkan', s: [], b: '<span class="badge ' + s[1] + '">' + s[0] + '</span>' }; }, cols: [
          { label: 'Status', w: 16, html: function (v) { var s = CAL_ST[v.status] || [v.status, '']; return '<span class="badge ' + s[1] + '">' + s[0] + '</span>'; } },
          { label: 'Disahkan', w: 22, prio: 2, html: function (v) { return v.confirmedAt ? esc(fmtTs(v.confirmedAt)) : '—'; } },
          { label: 'Catatan', html: function (v) { return UI.clamp(v.reason || '—'); } }] }) + '</div>');
      bindGo();
      $('#cal-year').onchange = function () { CALY.year = Number($('#cal-year').value); go('sa-takwim'); };
      $('#cal-pdf').onchange = function () {
        var f = $('#cal-pdf').files[0]; if (!f) return;
        if (f.size > r.pdfMaxBytes) return toast('Fail melebihi 10 MB.');
        toast('Memuat naik PDF…');
        readB64(f).then(function (b64) { return call('admin.cal.upload', { year: r.year, file: { name: f.name, b64: b64 } }, { write: true }); })
          .then(function (res) { if (!res.ok) return toast(res.errors ? res.errors[Object.keys(res.errors)[0]] : (res.message || 'Ralat.')); toast('PDF rujukan disimpan.'); go('sa-takwim'); });
      };
      var vw = $('#cal-view'); if (vw) vw.onclick = function () {
        busy(vw, true, 'Memuatkan…');
        call('admin.cal.pdf', { calendarId: cur.id }).then(function (p) {
          busy(vw, false); if (!p.ok) return toast(p.message || 'Ralat.');
          var bin = atob(p.b64), arr = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          var url = URL.createObjectURL(new Blob([arr], { type: 'application/pdf' }));
          $('#cal-pdf-link').innerHTML = '<a href="' + url + '" target="_blank" rel="noopener">Buka PDF dalam tab baharu</a> (pemapar PDF pelayar; tidak dikongsi)';
          window.open(url, '_blank', 'noopener');
        });
      };
      onSubmit($('#calf'), function (d, form) {
        var o = calCollect();
        return call('admin.cal.save', { year: r.year, calendarId: cur ? cur.id : '', baseVersion: cur ? cur.version : undefined, A: o.A, B: o.B }, { write: true }).then(function (res) {
          if (!res.ok) return showErrors(form, res);
          toast(res.check.ok ? 'Draf disimpan. Semakan lulus.' : 'Draf disimpan. Betulkan ralat sebelum mengesahkan.'); go('sa-takwim');
        });
      });
      var cf = $('#cal-confirm'); if (cf) cf.onclick = function () {
        saConfirm({ title: 'Sahkan takwim?', body: 'Sahkan takwim ' + r.year + '? Takwim ini akan digunakan untuk rancangan lalai dan tarikh minggu semua guru.', ok: 'Ya, sahkan' }, function () {
          return call('admin.cal.confirm', { calendarId: cur.id, baseVersion: cur.version }, { write: true }).then(function (res) {
            if (res.ok) { toast('Takwim ' + r.year + ' disahkan. Guru kini melihat tarikh minggu dalam Rancangan Tahunan.'); go('sa-takwim'); }
            return res;
          });
        });
      };
    });
  };
  var SCH = { q: '', state: '', level: '', status: 'ACTIVE', page: 1 };
  var SCH_ST = { ACTIVE: 'Aktif (disahkan)', UNVERIFIED: 'Belum disahkan', MERGED: 'Digabung', INACTIVE: 'Tidak aktif / ditolak' };
  var STATE_OPTS = [['JHR', 'Johor'], ['KDH', 'Kedah'], ['KTN', 'Kelantan'], ['MLK', 'Melaka'], ['NSN', 'Negeri Sembilan'], ['PHG', 'Pahang'], ['PRK', 'Perak'], ['PLS', 'Perlis'],
    ['PNG', 'Pulau Pinang'], ['SBH', 'Sabah'], ['SWK', 'Sarawak'], ['SGR', 'Selangor'], ['TRG', 'Terengganu'], ['KUL', 'W.P. Kuala Lumpur'], ['LBN', 'W.P. Labuan'], ['PJY', 'W.P. Putrajaya']];
  PAGES['sa-sekolah'] = function () {
    call('admin.schools', SCH).then(function (r) {
      if (!r.ok) return errorBox(r);
      var pages = Math.max(1, Math.ceil(r.total / r.pageSize));
      var stKey = function (x) { return x.verification === 'UNVERIFIED' ? 'UNVERIFIED' : x.mergedInto ? 'MERGED' : x.active ? 'ACTIVE' : (x.verification === 'REJECTED' ? 'REJECTED' : 'INACTIVE'); };
      content(saSettingsTabs('sa-sekolah') + '<div class="section"><div class="toolbar"><span class="flex1"></span><div class="acts"><button class="btn sm" type="button" id="sch-add">+ Tambah</button><button class="btn sm" type="button" id="sch-imp">Import CSV KPM</button></div></div>' +
        '<form id="schf" role="search">' + UI.filterBar('<input type="search" name="q" placeholder="Cari nama atau kod (minimum 3 aksara)" aria-label="Cari sekolah" value="' + esc(SCH.q) + '"><button class="btn" type="submit">Tapis</button>',
        '<select name="state" aria-label="Negeri"><option value="">Semua negeri</option>' + STATE_OPTS.map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === SCH.state ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select>' +
        '<select name="level" aria-label="Tahap"><option value="">SR & SM</option><option value="SR"' + (SCH.level === 'SR' ? ' selected' : '') + '>SR</option><option value="SM"' + (SCH.level === 'SM' ? ' selected' : '') + '>SM</option></select>' +
        '<select name="status" aria-label="Status">' + Object.keys(SCH_ST).map(function (k) { return '<option value="' + k + '"' + (k === SCH.status ? ' selected' : '') + '>' + SCH_ST[k] + '</option>'; }).join('') + '</select>',
        (SCH.state ? 1 : 0) + (SCH.level ? 1 : 0)) + '</form>' +
        '<p class="small muted">' + r.indexCount + ' sekolah aktif boleh dipilih. ' + esc(r.attribution) + '</p>' +
        UI.table({ caption: 'Senarai sekolah', rows: r.rows, label: function (x) { return x.name; },
          empty: SCH.status === 'ACTIVE' && !SCH.q && !SCH.state ? 'Tapis mengikut negeri atau cari nama/kod.' : 'Tiada sekolah dijumpai.',
          mob: function (x) { return { t: UI.school(x.name), s: [esc(x.code || 'Tiada kod'), esc(x.level), esc(x.state)], b: stKey(x) === 'ACTIVE' ? '' : UI.badge('school', stKey(x)) }; }, cols: [
          { label: 'Nama sekolah', w: 34, html: function (x) { return UI.cell(UI.school(x.name), esc(x.code || 'Tiada kod') + (x.suggestedBy ? ' · Cadangan guru' : '')); } },
          { label: 'Negeri · Daerah', w: 20, prio: 2, html: function (x) { return UI.cell(esc(x.state), esc(x.district || '—')); } },
          { label: 'Tahap', w: 8, prio: 3, html: function (x) { return esc(x.level); } },
          { label: 'Jenis', w: 12, prio: 3, html: function (x) { return esc(x.category || '—'); } },
          { label: 'Status', html: function (x) { return UI.badge('school', stKey(x)); } }],
          actions: function (x) {
            return [x.verification === 'UNVERIFIED' ? { label: 'Sahkan atau tolak', run: function () { schoolVerifyModal(x); } } : null,
              !x.mergedInto ? { label: 'Ubah butiran', run: function () { schoolForm(x); } } : null,
              !x.mergedInto ? { label: 'Gabung ke sekolah lain…', risky: true, run: function () { schoolMergeModal(x); } } : null];
          } }) +
        UI.pager({ page: r.page, pages: pages, total: r.total, unit: 'sekolah', prev: 'sprev', next: 'snext' }) + '</div>');
      bindGo();
      $('#schf').onsubmit = function (e) { e.preventDefault(); var f = e.target; SCH = { q: f.q.value, state: f.state.value, level: f.level.value, status: f.status.value, page: 1 }; go('sa-sekolah'); };
      $('#sprev').onclick = function () { SCH.page--; goAtas('sa-sekolah'); };
      $('#snext').onclick = function () { SCH.page++; goAtas('sa-sekolah'); };
      $('#sch-add').onclick = function () { schoolForm(null); };
      $('#sch-imp').onclick = schoolImportModal;
    });
  };
  function schoolFields(s) {
    return '<div class="grid2">' + field({ name: 'name', label: 'Nama sekolah', value: s ? s.name : '' }) + field({ name: 'code', label: 'Kod sekolah KPM', value: s ? s.code : '', hint: 'Contoh ABA0001 (pilihan bagi cadangan)' }) +
      field({ name: 'level', label: 'Tahap', type: 'select', value: s ? s.level : '', placeholder: 'Pilih', options: [{ value: 'SR', label: 'SR' }, { value: 'SM', label: 'SM' }, { value: 'SR_SM', label: 'SR & SM' }] }) +
      field({ name: 'state', label: 'Negeri', type: 'select', value: s ? s.state : '', placeholder: 'Pilih', options: STATE_OPTS.map(function (x) { return { value: x[0], label: x[1] }; }) }) +
      field({ name: 'district', label: 'Daerah / PPD', value: s ? s.district : '' }) + field({ name: 'category', label: 'Jenis/label (contoh SK, SJKC, SMK)', value: s ? s.category : '' }) + '</div>';
  }
  function schoolForm(s) {
    var load2 = s && s.id ? call('admin.schoolGet', { id: s.id }) : Promise.resolve({ ok: true, school: null });
    load2.then(function (g) {
      if (!g.ok) return toast(g.message);
      var sc = g.school;
      openModal('<h2>' + (sc ? 'Ubah sekolah' : 'Tambah sekolah') + '</h2>' + (sc ? '<p class="small muted">Sumber: ' + esc(sc.source) + ' · ' + sc.teacherCount + ' guru memilih sekolah ini.</p>' : '') +
        '<form id="sf" novalidate><div class="form-alert hidden" role="alert"></div>' + schoolFields(sc) +
        (sc ? '<div class="field check"><input type="checkbox" id="f-isActive" name="isActive"' + (sc.active ? ' checked' : '') + '><label for="f-isActive">Aktif (boleh dipilih guru)</label></div>' : '') +
        '<div class="modal-actions"><button type="button" class="btn" id="mclose">Batal</button><button type="submit" class="btn primary">Simpan</button></div></form>', true);
      $('#mclose').onclick = closeModal;
      onSubmit($('#sf'), function (d, form) {
        if (sc) { d.id = sc.id; d.version = sc.version; }
        return UI.confirm(sc ? { title: 'Simpan perubahan sekolah?', body: 'Simpan perubahan pada ' + (d.name || sc.name) + '? Perubahan dipaparkan serta-merta kepada ' + sc.teacherCount + ' guru yang memilih sekolah ini.', ok: 'Ya, simpan', danger: false }
          : { title: 'Tambah sekolah?', body: 'Tambah ' + (d.name || 'sekolah ini') + ' ke senarai? Sekolah ini boleh dipilih oleh semua guru.', ok: 'Ya, tambah', danger: false }).then(function (ok) {
          if (!ok) return;
          return call('admin.schoolSave', d, { write: true }).then(function (res) { if (!res.ok) return showErrors(form, res); closeModal(); toast('Sekolah disimpan.'); go('sa-sekolah'); });
        });
      });
    });
  }
  function schoolVerifyModal(s) {
    openModal('<h2>Cadangan guru: ' + esc(s.name) + '</h2><p class="small muted">Semak dengan senarai rasmi. Jika sekolah ini sudah wujud dalam senarai, gunakan <b>Gabung ke…</b> supaya guru dipindahkan ke rekod rasmi.</p>' +
      '<form id="vf" novalidate><div class="form-alert hidden" role="alert"></div>' + schoolFields(s) +
      '<div class="modal-actions"><button type="button" class="btn" id="mclose">Batal</button><button type="button" class="btn danger" id="vrej">Tolak</button><button type="submit" class="btn primary">Sahkan</button></div></form>', true);
    $('#mclose').onclick = closeModal;
    var send = function (decision) {
      var form = $('#vf'), d = formData(form); d.id = s.id; d.version = s.version; d.decision = decision;
      return UI.confirm(decision === 'VERIFY' ? { title: 'Sahkan cadangan sekolah?', body: 'Sahkan ' + (d.name || s.name) + ' sebagai rekod sekolah aktif? Guru yang mencadangkannya akan melihat sekolah ini sebagai disahkan.', ok: 'Ya, sahkan', danger: false }
        : { title: 'Tolak cadangan sekolah?', body: 'Tolak cadangan ' + s.name + '? Rekod ini dinyahaktif dan tidak boleh dipilih oleh guru.', ok: 'Ya, tolak' }).then(function (ok) { if (!ok) return;
      return call('admin.schoolVerify', d, { write: true }).then(function (res) { if (!res.ok) return showErrors(form, res); closeModal(); toast(decision === 'VERIFY' ? 'Disahkan.' : 'Ditolak.'); go('sa-sekolah'); });
      });
    };
    $('#vrej').onclick = function () { send('REJECT'); };
    onSubmit($('#vf'), function () { return send('VERIFY'); });
  }
  function schoolMergeModal(s) {
    openModal('<h2>Gabung "' + esc(s.name) + '" ke…</h2><p class="small muted">Rekod ini menjadi tidak aktif. Guru yang memilihnya dipindahkan ke sekolah sasaran (direkod dalam sejarah profil dan Audit Log).</p>' +
      '<form id="mf" novalidate><div class="form-alert hidden" role="alert"></div><div class="field"><label for="mq">Cari sekolah sasaran</label><input type="text" id="mq" autocomplete="off" placeholder="Nama atau kod"></div>' +
      '<div id="mres" class="sp-res"></div><input type="hidden" name="targetId" id="f-targetId"><div class="error" id="f-targetId-err"></div><p id="mchosen" class="small"></p>' +
      '<div class="modal-actions"><button type="button" class="btn" id="mclose">Batal</button><button type="submit" class="btn primary">Gabung</button></div></form>', true);
    $('#mclose').onclick = closeModal;
    var timer;
    $('#mq').oninput = function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var q = $('#mq').value.trim(); if (q.length < 3) return;
        call('admin.schools', { q: q, status: 'ACTIVE', page: 1 }).then(function (r) {
          if (!r.ok) return;
          $('#mres').innerHTML = r.rows.filter(function (x) { return x.id !== s.id; }).map(function (x) {
            return '<button type="button" class="sp-item" data-id="' + esc(x.id) + '" data-n="' + esc(x.name + ' (' + x.code + ')') + '"><b title="' + esc(x.name) + '">' + esc(UI.titleSchool(x.name)) + '</b><span class="small muted">' + esc(x.code) + ' · ' + esc(x.district) + ', ' + esc(x.state) + '</span></button>';
          }).join('') || '<p class="small muted">Tiada padanan.</p>';
          $all('#mres .sp-item').forEach(function (b) { b.onclick = function () { $('#f-targetId').value = b.dataset.id; $('#mchosen').textContent = 'Sasaran: ' + b.dataset.n; $('#mres').innerHTML = ''; }; });
        });
      }, 350);
    };
    onSubmit($('#mf'), function (d, form) {
      var send = function () {
        return call('admin.schoolMerge', { sourceId: s.id, targetId: d.targetId, version: s.version }, { write: true }).then(function (res) {
          if (!res.ok) return showErrors(form, res); closeModal(); toast('Digabungkan. ' + res.movedTeachers + ' guru dipindahkan.'); go('sa-sekolah');
        });
      };
      if (!d.targetId) return send();
      return UI.confirm({ title: 'Gabung sekolah?', body: 'Gabung ' + s.name + ' ke ' + $('#mchosen').textContent.replace(/^Sasaran: /, '') + '? Rekod ' + s.name + ' dinyahaktif dan semua guru yang memilihnya dipindahkan ke sekolah sasaran.', ok: 'Ya, gabung' })
        .then(function (ok) { return ok ? send() : undefined; });
    });
  }
  var KPM_STATES = { 'JOHOR': 'JHR', 'KEDAH': 'KDH', 'KELANTAN': 'KTN', 'MELAKA': 'MLK', 'NEGERI SEMBILAN': 'NSN', 'PAHANG': 'PHG', 'PERAK': 'PRK', 'PERLIS': 'PLS', 'PULAU PINANG': 'PNG',
    'SABAH': 'SBH', 'SARAWAK': 'SWK', 'SELANGOR': 'SGR', 'TERENGGANU': 'TRG', 'WILAYAH PERSEKUTUAN KUALA LUMPUR': 'KUL', 'WILAYAH PERSEKUTUAN LABUAN': 'LBN', 'WILAYAH PERSEKUTUAN PUTRAJAYA': 'PJY' };
  function schoolImportModal() {
    openModal('<h2>Import senarai sekolah rasmi (CSV KPM)</h2><p class="small muted">Format set data "Senarai Sekolah Rendah/Menengah KPM" (data.gov.my): lajur NEGERI, PPD, JENIS/LABEL, KODSEKOLAH, NAMASEKOLAH. ' +
      'Kunci padanan: kod sekolah. Rekod sedia ada dikemas kini; rekod baharu ditambah; tiada rekod dipadam. Kelompok 500 baris.</p>' +
      '<form id="sif" novalidate><div class="form-alert hidden" role="alert"></div><div class="grid2">' +
      field({ name: 'level', label: 'Tahap fail', type: 'select', placeholder: 'Pilih', options: [{ value: 'SR', label: 'Sekolah Rendah' }, { value: 'SM', label: 'Sekolah Menengah' }] }) +
      field({ name: 'source', label: 'Sumber (direkod pada setiap baris)', value: 'data.gov.my KPM 2022-06-30 (CC BY)' }) + '</div>' +
      field({ name: 'attribution', label: 'Teks atribusi dipaparkan kepada guru', value: '' }) +
      '<div class="field"><label for="sifile">Fail CSV</label><input type="file" id="sifile" accept=".csv,text/csv"></div>' +
      '<div class="field check"><input type="checkbox" id="f-dry" name="dry" checked><label for="f-dry">Larian kering dahulu (tiada perubahan)</label></div>' +
      '<div id="siprog"></div><div class="modal-actions"><button type="button" class="btn" id="mclose">Tutup</button><button type="submit" class="btn primary">Mula</button></div></form>', true);
    $('#mclose').onclick = closeModal;
    onSubmit($('#sif'), function (d, form) {
      var f = $('#sifile').files[0];
      if (!f || (d.level !== 'SR' && d.level !== 'SM')) return showErrors(form, { ok: false, message: 'Pilih tahap dan fail CSV.' });
      return readText(f).then(function (t) {
        var rows = parseCsv(t), head = rows[0].map(function (h) { return h.trim(); }), out = [], bad = 0;
        rows.slice(1).forEach(function (r) {
          var o = {}; head.forEach(function (h, i) { o[h] = (r[i] || '').trim(); });
          var st = KPM_STATES[String(o.NEGERI || '').toUpperCase()];
          if (!st || !o.KODSEKOLAH || !o.NAMASEKOLAH) { bad++; return; }
          out.push({ code: o.KODSEKOLAH.toUpperCase(), name: o.NAMASEKOLAH.replace(/\s+/g, ' '), level: d.level, state: st, district: String(o.PPD || '').replace(/^PPD\s+/i, ''), category: String(o['JENIS/LABEL'] || '').toUpperCase() });
        });
        var prog = $('#siprog'), tot = { inserted: 0, updated: 0, unchanged: 0, invalid: 0 }, i = 0;
        var next = function () {
          if (i >= out.length) { prog.innerHTML = '<div class="alert ok">' + (d.dry ? 'Larian kering: ' : 'Selesai: ') + 'baharu ' + tot.inserted + ' · dikemas kini ' + tot.updated + ' · tiada perubahan ' + tot.unchanged + ' · tidak sah ' + (tot.invalid + bad) + '</div>'; return; }
          prog.innerHTML = '<p class="small">Memproses ' + Math.min(i + 500, out.length) + '/' + out.length + '…</p>';
          return call('admin.schoolImport', { rows: out.slice(i, i + 500), source: d.source, attribution: d.attribution || undefined, dryRun: !!d.dry, last: i + 500 >= out.length }, { write: true }).then(function (r) {
            if (!r.ok) { prog.innerHTML = '<div class="alert err">' + esc(r.message || 'Ralat.') + '</div>'; return; }
            tot.inserted += r.inserted; tot.updated += r.updated; tot.unchanged += r.unchanged; tot.invalid += r.invalid.length; i += 500; return next();
          });
        };
        return next();
      });
    });
  }

  // ------------------------------------------------------------ Super Admin: Pengurusan Kandungan → Katalog (baca sahaja)
  var SAK = { level: 'SR', stage: '', tab: 'ACT' };
  PAGES['sa-kandungan'] = function () {
    if (SAK.tab !== 'CAT') return saBankPage();
    call('admin.catalogStatus', { level: SAK.level }).then(function (r) {
      if (!r.ok) return errorBox(r);
      var c = r.catalog;
      if (!c.stages.some(function (s) { return s.code === SAK.stage; })) SAK.stage = c.stages[0].code;
      var v = r.versionRow || {};
      content(saContentTabs('CAT') + '<div class="section"><h2>Katalog Senarai Amalan</h2><p class="small">Versi <b>' + esc(r.version) + '</b> · ' + r.practiceCount + ' amalan · SHA-256 <code>' + esc(String(v.Sha256 || '').slice(0, 16)) + '…</code> · dimuatkan ' + fmtTs(v.LoadedAt) + '</p>' +
        '<p class="small muted">' + esc(v.VerificationNote || '') + '. Tiada borang untuk menyunting teks amalan (keputusan 7.2).</p>' +
        UI.table({ caption: 'Ringkasan katalog', rows: r.grades, mob: function (g) { return { t: (g.level === 'SM' ? 'Tingkatan ' : 'Tahun ') + esc(g.grade), s: [esc(g.total) + ' amalan', 'E1 ' + g.E1 + ' · E2 ' + g.E2 + ' · E3 ' + g.E3 + ' · E4 ' + g.E4], b: '<span class="badge ' + (g.ok ? 'ok' : 'err') + '">' + (g.ok ? 'Lulus' : 'Gagal') + '</span>' }; }, cols: [
          { label: 'Tahap', w: 20, html: function (g) { return UI.cell(esc(g.level) + ' ' + esc(g.grade), g.level === 'SM' ? 'Tingkatan' : 'Tahun'); } },
          { label: 'Jumlah', w: 10, num: true, html: function (g) { return esc(g.total); } },
          { label: 'E1', w: 9, num: true, prio: 2, html: function (g) { return esc(g.E1); } },
          { label: 'E2', w: 9, num: true, prio: 2, html: function (g) { return esc(g.E2); } },
          { label: 'E3', w: 9, num: true, prio: 2, html: function (g) { return esc(g.E3); } },
          { label: 'E4', w: 9, num: true, prio: 2, html: function (g) { return esc(g.E4); } },
          { label: 'Validasi', html: function (g) { return '<span class="badge ' + (g.ok ? 'ok' : 'err') + '">' + (g.ok ? 'Lulus' : 'Gagal') + '</span>'; } }] }) +
        '<h3 class="mt12">Pembetulan ejaan (keputusan pemilik)</h3>' + UI.table({ caption: 'Pembetulan ejaan', rows: r.corrections, empty: 'Tiada pembetulan.', mob: function (x) { return { t: esc(x.text), s: [esc(x.code)] }; }, cols: [
          { label: 'Kod', w: 22, html: function (x) { return '<span class="pcode">' + esc(x.code) + '</span>'; } },
          { label: 'Teks KARIS', html: function (x) { return esc(x.text); } },
          { label: 'Teks asal modul', html: function (x) { return esc(x.source); } }] }) + '</div>' +
        '<div class="section noprint"><div class="toolbar"><select id="sak-level" aria-label="Tahap"><option value="SR"' + (SAK.level === 'SR' ? ' selected' : '') + '>Sekolah Rendah</option><option value="SM"' + (SAK.level === 'SM' ? ' selected' : '') + '>Sekolah Menengah</option></select>' +
        '<select id="sak-stage" aria-label="Tahap">' + c.stages.map(function (s) { return '<option value="' + s.code + '"' + (s.code === SAK.stage ? ' selected' : '') + '>' + esc(s.label) + '</option>'; }).join('') + '</select></div></div>' +
        catalogTables(c, c.stages.filter(function (s) { return s.code === SAK.stage; })[0], 0, true));
      bindSaTabs();
      $('#sak-level').onchange = function (e) { SAK.level = e.target.value; SAK.stage = ''; go('sa-kandungan'); };
      $('#sak-stage').onchange = function (e) { SAK.stage = e.target.value; go('sa-kandungan'); };
    });
  };

  // ------------------------------------------------------------ Iterasi 4: Bank Aktiviti (M08) dan Bank Lembaran Kerja (M09)
  // Penapisan, keterlihatan (BANK_SHOW_UNREVIEWED) dan pemilikan di PELAYAN. Satu panggilan bagi setiap skrin.
  var CTX_LBL = { DIRI: 'Diri', KELUARGA: 'Keluarga', RAKAN_SEBAYA: 'Rakan Sebaya', SEKOLAH: 'Sekolah', KOMUNITI: 'Komuniti' };
  var PHASE_LBL = { PERMULAAN: 'Permulaan', AMALI: 'Amali', REFLEKSI: 'Refleksi', PENUTUP: 'Penutup' };
  var SRC_CLS = { OFFICIAL_MBG: 'pri', KARIS_CONTENT: 'ok', TEACHER_CREATED: '' };
  var BK = { ACT: { f: { level: '', sources: [], contexts: [] } }, WS: { f: { level: '', sources: [], contexts: [] } }, sel: null, back: null };
  var SRC_SHORT = { OFFICIAL_MBG: 'Rasmi', KARIS_CONTENT: 'KARIS', TEACHER_CREATED: 'Ciptaan Saya' };
  function bkRoute(type) { return type === 'WS' ? 'bank-lembaran-kerja' : 'bank-aktiviti'; }
  function srcBadge(it) { return '<span class="badge ' + (SRC_CLS[it.src] || '') + '">' + esc(it.srcLabel) + '</span>'; }
  function stLabel(it) { return it.status && it.status !== 'PUBLISHED' ? ' ' + UI.badge('content', it.status) : ''; } // label daripada kod (5B), bukan teks pelayan
  function ctxChips(list) { return (list || []).map(function (c) { return '<span class="bk-ctx">' + esc(CTX_LBL[c] || c) + '</span>'; }).join(''); }
  function bkIsMobile() { return window.matchMedia && window.matchMedia('(max-width: 767px)').matches; }

  PAGES['bank-aktiviti'] = function (m) { bkList('ACT', m); };
  PAGES['bank-lembaran-kerja'] = function (m) { bkList('WS', m); };
  function bkPayload(type, offset) {
    var f = BK[type].f;
    return { year: yearSel(), level: f.level, grade: f.grade, element: f.element, value: f.value, practice: f.practice, contexts: f.contexts,
      sources: f.sources, q: f.q, favOnly: !!f.favOnly, approach: f.approach, offset: offset || 0, limit: 24 };
  }
  function bkList(type, m, append) {
    var B = BK[type]; B.m = m || B.m;
    var f = B.f, payload = bkPayload(type, append ? B.next : 0);
    call(type === 'WS' ? 'bank.ws.list' : 'bank.act.list', payload).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage(B.m, r) : errorBox(r);
      if (!append) {
        B.d = r; B.items = r.items;
        if (!f.level) { f.level = r.level; rcAlias(type === 'WS' ? 'bank.ws.list' : 'bank.act.list', payload, Object.assign({}, payload, { level: r.level })); }
      } else B.items = B.items.concat(r.items);
      B.next = r.nextOffset; B.total = r.total;
      bkRender(type);
    });
  }
  function bkFilterHtml(type) {
    var B = BK[type], d = B.d, f = B.f, F = d.filters;
    var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (String(v) === String(cur || '') ? ' selected' : '') + '>' + esc(l) + '</option>'; };
    var vals = F.values.filter(function (v) { return !f.element || v.element === f.element; });
    var cnt = function (m, k) { return d.facets && d.facets[m] && d.facets[m][k] ? ' (' + d.facets[m][k] + ')' : ''; };
    return '<div class="bk-filters">' +
      (F.grades.length ? '<label class="small" for="bkf-grade">' + (f.level === 'SM' ? 'Tingkatan' : 'Tahun') + '</label><select id="bkf-grade">' + opt('', 'Semua', f.grade) + F.grades.map(function (g) { return opt(g.grade, g.label + cnt('grade', g.grade), f.grade); }).join('') + '</select>' : '') +
      '<label class="small" for="bkf-el">Elemen</label><select id="bkf-el">' + opt('', 'Semua elemen', f.element) + F.elements.map(function (e) { return opt(e.code, e.code + ' ' + tcase(e.name) + cnt('element', e.code), f.element); }).join('') + '</select>' +
      '<label class="small" for="bkf-val">Nilai</label><select id="bkf-val">' + opt('', 'Semua nilai', f.value) + vals.map(function (v) { return opt(v.id, v.name + cnt('value', v.id), f.value); }).join('') + '</select>' +
      (type === 'ACT' ? '<fieldset class="bk-fs"><legend class="small">Konteks situasi</legend>' + F.contexts.map(function (c) {
        return '<label class="bk-chk"><input type="checkbox" data-ctx="' + c.code + '"' + (f.contexts.indexOf(c.code) >= 0 ? ' checked' : '') + '> ' + esc(c.label) + '<span class="muted">' + cnt('context', c.code) + '</span></label>';
      }).join('') + '</fieldset>' : '') +
      '<fieldset class="bk-fs"><legend class="small">Sumber</legend>' + F.sources.filter(function (s) { return type === 'ACT' || s.code !== 'OFFICIAL_MBG'; }).map(function (s) {
        return '<label class="bk-chk"><input type="checkbox" data-src="' + s.code + '"' + (f.sources.indexOf(s.code) >= 0 ? ' checked' : '') + '> ' + esc(s.label) + '<span class="muted">' + cnt('source', s.code) + '</span></label>';
      }).join('') + '</fieldset>' +
      (type === 'ACT' ? '<label class="small" for="bkf-app">Pendekatan</label><select id="bkf-app">' + opt('', 'Semua pendekatan', f.approach) + Object.keys(F.approaches).map(function (k) { return opt(k, F.approaches[k], f.approach); }).join('') + '</select>' : '') +
      '<label class="bk-chk mt10"><input type="checkbox" id="bkf-fav"' + (f.favOnly ? ' checked' : '') + '> Kegemaran saya sahaja</label>' +
      '<button class="btn sm mt10" id="bkf-reset" type="button">Set semula penapis</button></div>';
  }
  function bkReadFilters(type, root) {
    var f = BK[type].f, v = function (id) { var el = $(id, root); return el ? el.value : ''; };
    f.grade = v('#bkf-grade'); f.element = v('#bkf-el'); f.value = v('#bkf-val'); f.approach = v('#bkf-app');
    f.contexts = $all('[data-ctx]', root).filter(function (x) { return x.checked; }).map(function (x) { return x.dataset.ctx; });
    f.sources = $all('[data-src]', root).filter(function (x) { return x.checked; }).map(function (x) { return x.dataset.src; });
    f.favOnly = !!($('#bkf-fav', root) && $('#bkf-fav', root).checked);
    if (f.value && f.element && f.value.indexOf(f.element) !== 0) f.value = '';
  }
  function bkRender(type) {
    var B = BK[type], r = B.d, f = B.f, mob = bkIsMobile();
    var lv = function (v, l) { return '<button class="tab' + (f.level === v ? ' on' : '') + '" data-lv="' + v + '" role="tab">' + l + '</button>'; };
    var nf = (f.grade ? 1 : 0) + (f.element ? 1 : 0) + (f.value ? 1 : 0) + f.contexts.length + f.sources.length + (f.approach ? 1 : 0) + (f.favOnly ? 1 : 0);
    var head = '<div class="section noprint bk-head"><div class="toolbar"><input type="search" id="bk-q" placeholder="' + (type === 'WS' ? 'Cari tajuk lembaran kerja' : 'Cari tajuk aktiviti') + '" value="' + esc(f.q || '') + '" aria-label="Carian">' +
      (mob ? '<button class="btn sm" id="bk-fbtn">Penapis' + (nf ? ' (' + nf + ')' : '') + '</button><span class="bk-brk"></span><span class="bk-n">' + (f.level === 'SM' ? 'Sekolah Menengah' : 'Sekolah Rendah') + ' · ' + B.total + ' item</span>'
        : '<span class="badge">' + (f.level === 'SM' ? 'Sekolah Menengah' : 'Sekolah Rendah') + '</span>') + // 6B-b: tahap ikut Profil sahaja
      (r.readOnly ? '<span class="badge">Tahun lepas — baca sahaja</span>' : r.expired ? ENDED : '<button class="btn primary sm" id="bk-new">+ ' + (type === 'WS' ? 'Muat naik lembaran kerja' : 'Cipta aktiviti') + '</button>') + '</div>' +
      (r.expired ? '<div class="alert info">Pakej anda sudah tamat. Bahan ciptaan anda sahaja dipaparkan; anda boleh melihat, mencetak dan memadamnya.</div>' : '') +
      (r.showUnreviewed && !r.expired ? '<p class="small muted bk-unrev">Item KARIS bertanda <span class="badge warn">Belum disemak</span> belum melalui semakan pedagogi.</p>' : '') + '</div>';
    var EL = {}; ((r.filters && r.filters.elements) || []).forEach(function (e) { EL[e.code] = tcase(e.name); });
    var list = B.items.length ? UI.table({ caption: type === 'WS' ? 'Bank Lembaran Kerja' : 'Bank Aktiviti', rows: B.items, cls: 'bk-tbl', label: function (it) { return it.title; },
      primary: function (it) { BK.sel = { type: type, id: it.id, year: r.year }; go(type === 'WS' ? 'bank-lk-butiran' : 'bank-aktiviti-butiran'); },
      mob: function (it) { return { t: esc(it.title), s: [esc(it.practice), esc(EL[it.element] || it.element || '')],
        b: '<span class="badge ' + (SRC_CLS[it.src] || '') + '">' + esc(SRC_SHORT[it.src] || it.srcLabel) + '</span>' + stLabel(it) + (it.fav ? '<span class="m-star" role="img" aria-label="Kegemaran">★</span>' : '') }; }, cols: [ // 6C-D2
        { label: 'Tajuk', w: 35, html: function (it) { return UI.cell(esc(it.title), stLabel(it) ? stLabel(it).trim() : ''); } },
        { label: 'Amalan', w: 13, html: function (it) { return '<span class="pcode">' + esc(it.practice) + '</span>'; } },
        { label: 'Elemen', w: 17, prio: 2, html: function (it) { return esc(EL[it.element] || it.element || '-'); } },
        { label: 'Jenis', w: 21, html: function (it) { return srcBadge(it); } },
        { label: 'Kegemaran', w: 14, cls: 'c-fav', html: function (it) { return '<button type="button" class="bk-fav' + (it.fav ? ' on' : '') + '" data-fav="' + esc(it.id) + '"' + (r.expired ? ' disabled' : '') + ' aria-pressed="' + (it.fav ? 'true' : 'false') + '" aria-label="Kegemaran: ' + esc(it.title) + '" title="Kegemaran">' + (it.fav ? '★' : '☆') + '</button>'; } }] }) +
      '<p class="small muted mt12">' + B.items.length + ' daripada ' + B.total + '</p>' + (B.next !== null && B.next !== undefined ? '<button class="btn" id="bk-more">Muat lagi</button>' : '')
      : '<div class="empty">' + icon(type === 'WS' ? 'menu-bank-lembaran-kerja' : 'menu-bank-aktiviti') + '<h2>Tiada padanan</h2><p class="muted">Ubah penapis atau carian.</p></div>';
    content(head + '<div class="bk-body">' + (mob ? '' : '<aside class="section bk-side">' + bkFilterHtml(type) + '</aside>') + '<div class="bk-main">' + list + '</div></div>');
    var reload = function () { bkList(type); };
    var qT; $('#bk-q').oninput = function (e) { clearTimeout(qT); qT = setTimeout(function () { f.q = e.target.value; reload(); }, 400); };
    $all('[data-lv]').forEach(function (b) { b.onclick = function () { f.level = b.dataset.lv; f.grade = ''; f.value = ''; reload(); }; });
    if (!mob) bkBindFilters(type, $('.bk-side'), reload);
    if ($('#bk-fbtn')) $('#bk-fbtn').onclick = function () {
      openModal('<h2>Penapis</h2>' + bkFilterHtml(type) + '<div class="modal-actions"><button class="btn" id="bkm-x">Tutup</button><button class="btn primary" id="bkm-ok">Guna penapis</button></div>', false, 'sheet');
      bkBindFilters(type, $('#modal-root'), null);
      $('#bkm-x').onclick = closeModal;
      $('#bkm-ok').onclick = function () { bkReadFilters(type, $('#modal-root')); closeModal(); reload(); };
    };
    if ($('#bk-new')) $('#bk-new').onclick = function () { BK.edit = { type: type, mode: 'new' }; go(type === 'WS' ? 'bank-lk-borang' : 'bank-aktiviti-borang'); };
    if ($('#bk-more')) $('#bk-more').onclick = function () { bkList(type, null, true); };
    $all('[data-fav]').forEach(function (b) { b.onclick = function () { bkFav(type, b.dataset.fav, b); }; });
  }
  function bkBindFilters(type, root, reload) {
    var f = BK[type].f;
    $all('select, input[type=checkbox]', root).forEach(function (x) {
      x.onchange = function () { if (reload) { bkReadFilters(type, root); reload(); } else if (x.id === 'bkf-el') { bkReadFilters(type, root); var vs = $('#bkf-val', root); $all('option', vs).forEach(function (o) { o.hidden = !!(o.value && f.element && o.value.indexOf(f.element) !== 0); }); } };
    });
    $('#bkf-reset', root).onclick = function () { BK[type].f = { level: f.level, sources: [], contexts: [], q: f.q }; if (reload) reload(); else { closeModal(); bkList(type); } };
  }
  function favBtn(id, on) { return '<button type="button" class="bk-fav' + (on ? ' on' : '') + '" id="' + id + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="Kegemaran" title="Kegemaran">' + (on ? '★' : '☆') + '</button>'; }
  function bkFav(type, id, btn) {
    if (S.bg && btn) {
      var on = !btn.classList.contains('on'), L = (BK[type].items || []).filter(function (it) { return it.id === id; }), set = function (v) { L.forEach(function (it) { it.fav = v; }); if (document.contains(btn)) { btn.classList.toggle('on', v); btn.textContent = v ? '★' : '☆'; btn.setAttribute('aria-pressed', v ? 'true' : 'false'); } };
      Object.keys(RC.map).forEach(function (k) { if (/^bank\.(act|ws)\.list\|/.test(k)) (RC.map[k].res.items || []).forEach(function (it) { if (it.id === id) L.push(it); }); });
      set(on); toast(on ? 'Ditambah ke Kegemaran.' : 'Dibuang daripada Kegemaran.');
      simpanLatar('bank.fav.toggle', { p: { year: yearSel(), type: type, id: id, on: on }, key: 'fav|' + id, vf: '', label: 'Kegemaran', buang: function () { set(!on); } });
      return Promise.resolve({ ok: true, id: id, fav: on });
    }
    return call('bank.fav.toggle', { year: yearSel(), type: type, id: id }, { write: true }).then(function (r) {
      if (!r.ok) return toast(r.message || 'Ralat.');
      (BK[type].items || []).forEach(function (it) { if (it.id === r.id) it.fav = r.fav; });
      if (btn) { btn.classList.toggle('on', r.fav); btn.textContent = r.fav ? '★' : '☆'; btn.setAttribute('aria-pressed', r.fav ? 'true' : 'false'); }
      toast(r.fav ? 'Ditambah ke Kegemaran.' : 'Dibuang daripada Kegemaran.');
      return r;
    });
  }

  // ---------- Butiran aktiviti
  // Teks rasmi menandakan istilah condong dengan *…* (contoh *hands-on*); data kekal verbatim, paparan sahaja.
  function escI(s) { return esc(s).replace(/\*([^*\n<>]{1,40})\*/g, '<em>$1</em>'); }
  function kv(label, val, pre) { return val ? '<div class="bk-kv"><div class="bk-k">' + esc(label) + '</div><div class="bk-v' + (pre ? ' pre' : '') + '">' + val + '</div></div>' : ''; }
  function stepsTable(steps) {
    if (!steps || !steps.length) return '';
    // Markup asal dikekalkan: jadual ini turut dicetak dalam Panduan Aktiviti (cetakan tidak berubah, 5B). Kad mudah alih melalui CSS skrin.
    return '<div class="tablewrap"><table class="tbl bk-steps"><thead><tr><th>Fasa</th><th>Minit</th><th>Langkah</th></tr></thead><tbody>' + steps.map(function (s) {
      return '<tr><td>' + escI(s.label || PHASE_LBL[s.phase] || s.phase) + '</td><td data-l="Minit">' + escI(s.minutes) + '</td><td class="pre">' + escI(s.text) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function situationsHtml(sits) {
    if (!sits || !sits.length) return '';
    return '<ol class="bk-sits">' + sits.map(function (s) { return '<li><span class="bk-ctx">' + escI(CTX_LBL[s.context] || s.context) + '</span> ' + escI(s.text) + '</li>'; }).join('') + '</ol>';
  }
  /** 6B-b (tambahan 2, perkara 5): kod item Rasmi (cth. MBG-SR-h28) mengandungi halaman modul — tidak dipaparkan kepada guru. */
  var OFF_CODE = /^MBG-S[RM]-h\d+[A-Za-z0-9-]*$/;
  function tcode(c) { return OFF_CODE.test(String(c || '')) ? '' : String(c || ''); }
  function tlabel(s) { return String(s || '').replace(/MBG-S[RM]-h\d+[A-Za-z0-9-]*\s*(—|-)?\s*/g, ''); }
  function actBodyHtml(r) {
    var it = r.item, x = it.extra || {}, off = it.src === 'OFFICIAL_MBG';
    var A = r.approaches || {};
    var sa = !!r.sa; // 6B-b (tambahan 2, perkara 5): nota sumber/halaman hanya untuk Super Admin (jejak kandungan); tidak dipaparkan kepada guru
    var notes = sa ? (it.codeNote ? '<p class="small bk-note">' + escI(it.codeNote) + '</p>' : '') + (it.practiceNote ? '<p class="small bk-note">' + escI(it.practiceNote) + '</p>' : '') : '';
    var practice = r.practice ? '<span class="pcode">' + escI(r.practice.code) + '</span> ' + escI(r.practice.text) : escI(it.practice);
    return '<div class="bk-kvs">' +
      kv(r.gradeLabel, practice + (r.elementName ? '<br><span class="small muted">' + escI(it.element + ' ' + tcase(r.elementName)) + ' · ' + escI(r.valueName) + '</span>' : '') + notes) +
      (off ? kv(sa ? 'Nilai (halaman modul)' : 'Nilai', escI(it.valueText)) + kv(sa ? 'Amalan (teks halaman)' : 'Amalan', escI(it.practiceTextOnPage)) + kv('Fokus', escI(it.focus)) +
        kv('Bimbingan guru', escI(it.guidanceText), true) + kv('Situasi', situationsHtml(it.situations)) : '') +
      (!off ? kv('Sasaran', escI(x.targetText || '')) + kv('Objektif', escI(it.objective), true) + kv('Tempoh', it.durationMinutes ? escI(x.durationText || it.durationMinutes + ' minit') : '') +
        kv('Bahan', escI(it.materials), true) + kv('Langkah pelaksanaan', stepsTable(it.steps)) + kv('Situasi', situationsHtml(it.situations)) + kv('Fokus', escI(it.focus)) +
        kv('Peranan guru', escI(it.teacherRole), true) + kv('Penglibatan murid', escI(it.studentEngagement), true) + kv('Kaedah refleksi', escI(it.reflectionMethod), true) +
        kv('Fokus pemerhatian', escI(it.observationFocus), true) + kv('Susulan', escI(it.followUp), true) + (sa ? kv('Rujukan asas', escI(it.basisReference), true) : '') +
        kv('Pendekatan', escI(x.approachText || A[it.approach] || '')) + kv('Kumpulan', escI(x.groupingText || '')) + kv('Boleh disesuaikan', escI(it.adaptableGrades)) +
        kv('Catatan Aktiviti (cadangan borang)', escI(it.activityNote)) : '') +
      (it.copiedFromLabel ? kv('Disalin daripada', escI(sa ? it.copiedFromLabel : tlabel(it.copiedFromLabel))) : '') +
      (r.related && r.related.length ? kv('Lembaran kerja berkaitan', r.related.map(function (w) { return '<button class="linkbtn" data-ws="' + escI(w.id) + '">' + escI(w.title) + '</button>'; }).join('<br>')) : '') +
      '</div>' +
      (sa && r.officialNote ? '<p class="small muted bk-src">' + escI(r.officialNote) + '. Teks dipaparkan seperti dalam modul.</p>' : '') +
      (r.positionNote ? '<p class="small muted bk-src">' + escI(r.positionNote) + '</p>' : '');
  }
  PAGES['bank-aktiviti-butiran'] = function () {
    var q = BK.sel; if (!q) return go('bank-aktiviti');
    call('bank.act.get', { year: q.year || yearSel(), id: q.id }).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage({ label: 'Bank Aktiviti' }, r) : errorBox(r);
      BK.cur = r; var it = r.item, own = it.src === 'TEACHER_CREATED';
      $('#pagetitle').textContent = 'Bank Aktiviti — ' + (tcode(it.code) || it.title);
      // 6C-D3: pautan kembali di atas; ★ ikon togol; "Cetak panduan" butang utama; Salin & Sunting dalam menu Tindakan; tiada nota sumber.
      var more = [];
      if (!r.readOnly && !r.expired) more.push(['bd-copy', 'Salin & Sunting']);
      if (own && !r.readOnly) { if (!r.expired) more.push(['bd-edit', 'Sunting']); more.push(['bd-del', 'Padam', 1]); }
      if (r.canCopyToCurrent) more.push(['bd-cty', 'Salin ke tahun semasa']);
      if (r.canPrint && !isPhone()) more.push(['bd-pdf', kl('Muat turun PDF')]);
      var btns = actsMenu(r.canPrint ? '<button class="btn primary sm" id="bd-print">Cetak panduan</button>' : '', more, [own ? 'bd-edit' : 'bd-copy']);
      content('<div class="noprint bf-back"><button type="button" class="linkbtn backlink" id="bd-back">← Bank Aktiviti</button></div>' +
        '<div class="section bk-detail"><div class="bk-top">' + srcBadge(it) + stLabel(it) + '<span class="small muted">' + esc(tcode(it.code)) + '</span><span class="flex1"></span><span class="bk-acts noprint">' + btns + '</span></div>' +
        '<div class="bk-h"><h2>' + esc(it.title) + '</h2>' + (r.expired ? '' : favBtn('bd-fav', r.fav)) + '</div>' + (it.contexts.length ? '<div class="bk-ctxs">' + ctxChips(it.contexts) + '</div>' : '') + actBodyHtml(r) + '</div>');
      $('#bd-back').onclick = function () { go('bank-aktiviti'); };
      if ($('#bd-fav')) $('#bd-fav').onclick = function () { bkFav('ACT', it.id, $('#bd-fav')).then(function (x) { if (x && x.ok) r.fav = x.fav; }); };
      if ($('#bd-copy')) $('#bd-copy').onclick = function () { BK.edit = { type: 'ACT', mode: 'copy', src: it }; go('bank-aktiviti-borang'); };
      if ($('#bd-edit')) $('#bd-edit').onclick = function () { BK.edit = { type: 'ACT', mode: 'edit', src: it }; go('bank-aktiviti-borang'); };
      if ($('#bd-del')) $('#bd-del').onclick = function () {
        UI.confirm({ title: 'Padam aktiviti', body: 'Padam aktiviti "' + it.title + '"? Borang yang telah menggunakan aktiviti ini kekal tidak berubah.', ok: 'Padam' }).then(function (ok) { if (!ok) return;
          call('bank.act.delete', { year: r.year, id: it.id, baseVersion: it.rowVersion }, { write: true }).then(function (x) { if (!x.ok) return toast(x.message); toast('Aktiviti dipadam.'); go('bank-aktiviti'); });
        });
      };
      if ($('#bd-cty')) $('#bd-cty').onclick = function () { bkCopyToYear('ACT', it, r.year); };
      var bdK = kunciCetak(['#bd-print', '#bd-pdf']); // jangan pulang awal: pautan lembaran berkaitan dipasang di bawah
      if (!bdK && $('#bd-print')) printPre('bank.act.print', { year: r.year, id: it.id }, it.rowVersion || 0);
      if (!bdK) [['#bd-print', false], ['#bd-pdf', true]].forEach(function (q) { if ($(q[0])) $(q[0]).onclick = function () { var b = this; busy(b, true, 'Menyediakan cetakan…'); printData('bank.act.print', { year: r.year, id: it.id }, it.rowVersion || 0).then(function (p) { busy(b, false); if (!p.ok) return toast(p.message); printGuide(p, q[1]); }); }; });
      $all('[data-ws]').forEach(function (b) { b.onclick = function () { BK.sel = { type: 'WS', id: b.dataset.ws, year: r.year }; go('bank-lk-butiran'); }; });
    });
  };
  function bkCopyToYear(type, it, fromYear) {
    UI.confirm({ title: 'Salin ke tahun semasa', body: 'Salin "' + it.title + '" daripada ' + fromYear + ' ke tahun semasa? Rekod asal kekal tidak berubah.', ok: 'Salin', danger: false }).then(function (ok) { if (!ok) return;
      call('bank.copyToYear', { type: type, id: it.id, fromYear: fromYear }, { write: true }).then(function (r) {
        if (!r.ok) return toast(r.message || 'Ralat.');
        toast('Disalin ke ' + r.year + '.');
        setYear(r.year).then(function () { BK.sel = { type: type, id: r.id, year: r.year }; go(type === 'WS' ? 'bank-lk-butiran' : 'bank-aktiviti-butiran'); });
      });
    });
  }

  // ---------- Cipta / salin / sunting aktiviti (Ciptaan Saya)
  function bkEnsureFilters(type) {
    if (BK[type].d && BK[type].d.filters) return Promise.resolve(BK[type].d);
    return call(type === 'WS' ? 'bank.ws.list' : 'bank.act.list', { year: yearSel(), limit: 1 }).then(function (r) { if (r.ok) { BK[type].d = r; BK[type].items = BK[type].items || []; } return r; });
  }
  function practiceSelect(F, cur, lvl) {
    return '<select id="f-practice" name="practice" required><option value="">Pilih amalan</option>' + F.grades.map(function (g) {
      return '<optgroup label="' + esc(g.label) + '">' + F.practices.filter(function (p) { return p.grade === g.grade; }).map(function (p) {
        return '<option value="' + esc(p.code) + '"' + (p.code === cur ? ' selected' : '') + '>' + esc(p.code + ' — ' + p.text) + '</option>';
      }).join('') + '</optgroup>';
    }).join('') + '</select>';
  }
  function taField(name, label, val, rows, max, hint) {
    return '<div class="field"><label for="f-' + name + '">' + esc(label) + '</label><textarea id="f-' + name + '" name="' + name + '" rows="' + (rows || 3) + '"' + (max ? ' maxlength="' + max + '"' : '') + '>' + esc(val || '') + '</textarea>' +
      (hint ? '<div class="hint">' + hint + '</div>' : '') + '<div class="error" id="f-' + name + '-err"></div></div>';
  }
  PAGES['bank-aktiviti-borang'] = function () {
    var e = BK.edit; if (!e) return go('bank-aktiviti');
    bkEnsureFilters('ACT').then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage({ label: 'Bank Aktiviti' }, r) : errorBox(r);
      var F = BK.ACT.d.filters, s = e.src || {}, sameLevel = !s.level || s.level === BK.ACT.d.teacherLevel;
      var v = { title: e.mode === 'copy' ? s.title + ' (salinan)' : s.title || '', practice: sameLevel ? s.practice || '' : '', objective: s.objective || '', activityNote: s.activityNote || '',
        durationMinutes: s.durationMinutes || 15, materials: s.materials || '', focus: s.focus || '', teacherRole: s.teacherRole || '', studentEngagement: s.studentEngagement || '',
        reflectionMethod: s.reflectionMethod || '', observationFocus: s.observationFocus || '', followUp: s.followUp || '', approach: s.approach || '', grouping: s.grouping || '', difficulty: s.difficulty || '' };
      var steps = (s.steps || []).map(function (x) { return { phase: x.phase, minutes: x.minutes, text: x.text }; });
      var sits = (s.situations || []).map(function (x) { return { context: x.context, text: x.text }; });
      $('#pagetitle').textContent = e.mode === 'edit' ? 'Sunting aktiviti' : e.mode === 'copy' ? 'Salin & sunting aktiviti' : 'Cipta aktiviti';
      var opt = function (o, cur) { return '<option value="">—</option>' + Object.keys(o).map(function (k) { return '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + esc(o[k]) + '</option>'; }).join(''); };
      var stepRow = function (x, i) {
        return '<div class="bk-step" data-i="' + i + '"><select aria-label="Fasa" class="st-phase">' + Object.keys(PHASE_LBL).map(function (k) { return '<option value="' + k + '"' + (x.phase === k ? ' selected' : '') + '>' + PHASE_LBL[k] + '</option>'; }).join('') + '</select>' +
          '<input type="number" class="st-min" aria-label="Minit" min="0" max="60" value="' + esc(x.minutes) + '"><textarea class="st-text" aria-label="Langkah" rows="2" maxlength="600">' + esc(x.text) + '</textarea><button type="button" class="chip-x" data-rmstep="' + i + '" aria-label="Buang langkah">×</button></div>';
      };
      var sitRow = function (x, i) {
        return '<div class="bk-step" data-i="' + i + '"><select aria-label="Konteks" class="si-ctx">' + Object.keys(CTX_LBL).map(function (k) { return '<option value="' + k + '"' + (x.context === k ? ' selected' : '') + '>' + CTX_LBL[k] + '</option>'; }).join('') + '</select>' +
          '<textarea class="si-text" aria-label="Situasi" rows="2" maxlength="600">' + esc(x.text) + '</textarea><button type="button" class="chip-x" data-rmsit="' + i + '" aria-label="Buang situasi">×</button></div>';
      };
      var render = function () {
        content('<div class="section"><form id="baf" novalidate><div class="form-alert hidden" role="alert"></div>' +
          (e.mode === 'copy' ? '<p class="small muted">Salinan daripada <b>' + esc(s.srcLabel + ' · ' + s.code) + '</b>. Asal tidak berubah; rujukan asal disimpan.' + (!sameLevel ? ' Pilih amalan tahap persekolahan anda.' : '') + '</p>' : '') +
          field({ name: 'title', label: 'Nama aktiviti', value: v.title, required: true, extra: ' maxlength="150"' }) +
          '<div class="field"><label for="f-practice">Kod amalan</label>' + practiceSelect(F, v.practice) + '<div class="error" id="f-practice-err"></div></div>' +
          taField('objective', 'Objektif', v.objective, 2, 2000) +
          '<div class="field"><label for="f-activityNote">Catatan Aktiviti (untuk Borang Pelaksanaan Aktiviti)</label><textarea id="f-activityNote" name="activityNote" rows="3" maxlength="300" aria-describedby="ba-hint" placeholder="Murid …">' + esc(v.activityNote) + '</textarea>' +
          '<div class="hint" id="ba-hint"><span id="ba-cnt">' + v.activityNote.length + '</span>/300 · Bermula "Murid…". <b>Jangan masukkan nama atau maklumat peribadi murid.</b> Tiada skor.</div><div class="error" id="f-activityNote-err"></div></div>' +
          '<div class="grid2">' + field({ name: 'durationMinutes', label: 'Tempoh (minit)', type: 'number', value: v.durationMinutes, extra: ' min="1" max="60"' }) +
          '<div class="field"><label for="f-approach">Pendekatan</label><select id="f-approach" name="approach">' + opt(F.approaches, v.approach) + '</select></div></div>' +
          '<div class="grid2"><div class="field"><label for="f-grouping">Kumpulan</label><select id="f-grouping" name="grouping">' + opt(F.groupings, v.grouping) + '</select></div>' +
          '<div class="field"><label for="f-difficulty">Tahap kesukaran</label><select id="f-difficulty" name="difficulty">' + opt(F.difficulties, v.difficulty) + '</select></div></div>' +
          taField('materials', 'Bahan', v.materials, 2, 2000) +
          '<h3 class="mt12">Langkah pelaksanaan</h3><p class="small muted">Pilihan. Jika diisi, jumlah minit mesti sama dengan tempoh dan ada sekurang-kurangnya satu langkah Amali.</p><div id="ba-steps">' + steps.map(stepRow).join('') + '</div>' +
          '<div class="error" id="f-steps-err"></div><button type="button" class="btn sm" id="ba-addstep">+ Langkah</button>' +
          '<h3 class="mt12">Situasi</h3><div id="ba-sits">' + sits.map(sitRow).join('') + '</div><button type="button" class="btn sm" id="ba-addsit">+ Situasi</button>' +
          taField('focus', 'Fokus', v.focus, 2, 2000) + taField('teacherRole', 'Peranan guru', v.teacherRole, 2, 2000) + taField('studentEngagement', 'Penglibatan murid', v.studentEngagement, 2, 2000) +
          taField('reflectionMethod', 'Kaedah refleksi', v.reflectionMethod, 2, 2000) + taField('observationFocus', 'Fokus pemerhatian', v.observationFocus, 2, 2000) + taField('followUp', 'Susulan', v.followUp, 2, 2000) +
          '<div class="modal-actions"><button type="button" class="btn" id="ba-cancel">Batal</button><button type="submit" class="btn primary">Simpan</button></div></form></div>');
        $('#f-activityNote').oninput = function (ev) { $('#ba-cnt').textContent = ev.target.value.length; };
        $('#ba-cancel').onclick = function () { go(e.mode === 'new' ? 'bank-aktiviti' : 'bank-aktiviti-butiran'); };
        $('#ba-addstep').onclick = function () { collect(); if (steps.length < 12) steps.push({ phase: steps.length ? 'AMALI' : 'PERMULAAN', minutes: 0, text: '' }); render(); };
        $('#ba-addsit').onclick = function () { collect(); if (sits.length < 6) sits.push({ context: 'DIRI', text: '' }); render(); };
        $all('[data-rmstep]').forEach(function (b) { b.onclick = function () { collect(); steps.splice(Number(b.dataset.rmstep), 1); render(); }; });
        $all('[data-rmsit]').forEach(function (b) { b.onclick = function () { collect(); sits.splice(Number(b.dataset.rmsit), 1); render(); }; });
        onSubmit($('#baf'), function (d, form) {
          collect();
          var p = Object.assign({}, d, { year: yearSel(), steps: steps, situations: sits.filter(function (x) { return x.text.trim(); }) });
          if (e.mode === 'edit') { p.id = s.id; p.baseVersion = s.rowVersion; }
          if (e.mode === 'copy') p.copyFrom = s.id;
          return call('bank.act.save', p, { write: true }).then(function (res) {
            if (!res.ok) { showErrors(form, res); return toast(res.message || 'Semak medan.'); }
            toast('Aktiviti disimpan.' + (res.warnings && res.warnings.length ? ' ' + res.warnings.join(' ') : ''));
            BK.sel = { type: 'ACT', id: res.id, year: yearSel() }; go('bank-aktiviti-butiran');
          });
        });
      };
      var collect = function () {
        var form = $('#baf'); if (!form) return;
        var d = formData(form); Object.keys(v).forEach(function (k) { if (d[k] !== undefined) v[k] = d[k]; });
        steps = $all('#ba-steps .bk-step').map(function (row) { return { phase: $('.st-phase', row).value, minutes: Number($('.st-min', row).value) || 0, text: $('.st-text', row).value }; });
        sits = $all('#ba-sits .bk-step').map(function (row) { return { context: $('.si-ctx', row).value, text: $('.si-text', row).value }; });
      };
      render();
    });
  };

  // ---------- Bank Lembaran Kerja: butiran + paparan A4 berstruktur
  // Iterasi 7/7A: pustaka seni garis (SVG lukisan sendiri, garis hitam tanpa isian — mesra cetak hitam-putih dan boleh diwarnakan).
  // Data lembaran kerja menyimpan ID sahaja (b.art / item.art); SVG dijana di sini — tiada SVG/HTML daripada helaian dirender.
  // 7A: tiada figura manusia (keputusan pemilik) — objek, simbol, corak, bingkai dan huruf berongga sahaja.
  var LK_ART = (function () {
    var face = function (x) { return '<circle cx="50" cy="50" r="44"/>' + x; };
    var eyes = '<circle cx="35" cy="40" r="4" fill="#000"/><circle cx="65" cy="40" r="4" fill="#000"/>';
    var drop = function (x, y) { return '<path d="M' + x + ' ' + y + 'q-4 6 0 9q4-3 0-9z"/>'; };
    var star = function (cx, cy, R, r, n) {
      var pts = [], i; for (i = 0; i < 2 * n; i++) { var a = -Math.PI / 2 + i * Math.PI / n, rr = i % 2 ? r : R; pts.push((cx + rr * Math.cos(a)).toFixed(2) + ' ' + (cy + rr * Math.sin(a)).toFixed(2)); }
      return '<path d="M' + pts.join('L') + 'Z"/>';
    };
    // Jalur Gemilang (nisbah 1:2): 14 jalur sama lebar, merah di atas dan putih di bawah; kanton biru = separuh lebar × 8 jalur teratas;
    // anak bulan (bukaan ke arah bintang) dan bintang 14 bucu di dalam kanton. hints = huruf petunjuk warna (M/P/B/K).
    var flag = function (hints) {
      var d = '<rect x="0" y="0" width="280" height="140"/>', i;
      for (i = 1; i < 14; i++) d += '<path d="M' + (i < 8 ? 140 : 0) + ' ' + i * 10 + 'H280"/>';
      d += '<rect x="0" y="0" width="140" height="80"/>';
      d += '<path d="M65.94 20.34A28 28 0 1 0 65.94 59.66A23 23 0 1 1 65.94 20.34Z"/>'; // anak bulan
      d += star(97, 40, 22, 9.5, 14); // bintang 14 bucu
      if (!hints) return d;
      var t = function (x, y, s) { return '<text x="' + x + '" y="' + y + '" font-size="8.6" text-anchor="middle" fill="#000" stroke="none" font-family="Inter,sans-serif">' + s + '</text>'; };
      for (i = 0; i < 14; i++) { d += t(215, i * 10 + 8.1, i % 2 ? 'P' : 'M'); if (i >= 8) d += t(70, i * 10 + 8.1, i % 2 ? 'P' : 'M'); }
      return d + t(8.5, 12, 'B') + t(131.5, 76, 'B') + t(24.6, 43.1, 'K') + t(97, 43.1, 'K');
    };
    var petal = function (cx, cy, s) { s = s || 1; var d = '<circle cx="' + cx + '" cy="' + cy + '" r="' + 4 * s + '"/>'; for (var k = 0; k < 5; k++) { var a = k * 2 * Math.PI / 5 - Math.PI / 2; d += '<circle cx="' + (cx + 8 * s * Math.cos(a)).toFixed(1) + '" cy="' + (cy + 8 * s * Math.sin(a)).toFixed(1) + '" r="' + 4.5 * s + '"/>'; } return d; };
    var leaf = function (x, y, a) { return '<path transform="translate(' + x + ' ' + y + ') rotate(' + a + ')" d="M0 0q8-10 18 0q-10 10-18 0zM0 0h18"/>'; };
    // Corak mewarna (bukan simbol kebangsaan): bunga berulang, geometri berjubin, bingkai daun.
    var corakBunga = (function () { var d = '<rect x="2" y="2" width="156" height="196" rx="6"/>', r, c; for (r = 0; r < 5; r++) for (c = 0; c < 4; c++) { var x = 22 + c * 39 + (r % 2 ? 0 : 0), y = 24 + r * 38; d += petal(x, y, 1.45); if (c < 3) d += leaf(x + 12, y + 18, -20); } return d; })();
    var corakGeo = (function () { var d = '<rect x="2" y="2" width="156" height="196"/>', r, c; for (r = 0; r < 5; r++) for (c = 0; c < 4; c++) { var x = 2 + c * 39, y = 2 + r * 39.2, m = 19.5; d += '<path d="M' + (x + m) + ' ' + (y + 3) + 'L' + (x + 36) + ' ' + (y + m) + 'L' + (x + m) + ' ' + (y + 36) + 'L' + (x + 3) + ' ' + (y + m) + 'Z"/><circle cx="' + (x + m) + '" cy="' + (y + m) + '" r="7"/><rect x="' + x + '" y="' + y + '" width="39" height="39.2"/>'; } return d; })();
    var bingkaiDaun = (function () { var d = '<rect x="4" y="4" width="192" height="132" rx="8"/><rect x="22" y="22" width="156" height="96" rx="4"/>', i; for (i = 0; i < 7; i++) { d += leaf(26 + i * 22, 13, i % 2 ? 10 : -10) + leaf(26 + i * 22, 127, i % 2 ? -10 : 10); } for (i = 0; i < 4; i++) { d += leaf(9, 30 + i * 24, 80) + leaf(191, 30 + i * 24, 100); } return d + petal(13, 13, 0.8) + petal(187, 13, 0.8) + petal(13, 127, 0.8) + petal(187, 127, 0.8); })();
    return {
      'jalur-gemilang': { vb: '0 0 280 140', sw: 1.2, d: flag(true) },
      'jalur-gemilang-garis': { vb: '0 0 280 140', sw: 1.4, d: flag(false) },
      'basuh-tangan': { d: '<path d="M18 12h36v10H44v8H36v-8H18z"/>' + drop(40, 36) + drop(40, 50) + '<path d="M28 94V72q0-5 5-5t5 5v-8q0-5 5-5t5 5v4q0-5 5-5t5 5v4q0-5 5-5t5 5v14q0 14-12 18z"/>' + drop(72, 40) + drop(80, 56) },
      'buah': { d: '<path d="M50 34C36 22 16 32 20 58c4 24 22 32 30 26c8 6 26-2 30-26c4-26-16-36-30-24z"/><path d="M50 34q2-12 8-18"/><path d="M54 24q10-8 18-2q-8 8-18 2z"/>' + drop(12, 22) + drop(88, 26) + drop(10, 44) },
      'tudung-saji': { d: '<ellipse cx="50" cy="82" rx="44" ry="7"/><path d="M14 80Q14 34 50 34Q86 34 86 80"/><circle cx="50" cy="29" r="5"/><path d="M24 58h52M18 70h64M50 34v46M34 38l-10 40M66 38l10 40"/>' },
      'tong-sampah': { d: '<path d="M20 28h60v8H20z"/><path d="M42 28v-6h16v6"/><path d="M26 36l6 54h36l6-54"/><path d="M40 46v36M50 46v36M60 46v36"/>' },
      'pinggan': { d: '<circle cx="50" cy="50" r="47"/><circle cx="50" cy="50" r="36" stroke-dasharray="3 4"/>', sw: 1.2 },
      'mangkuk': { d: '<path d="M14 50h72q-4 30-36 32q-32-2-36-32z"/><path d="M36 86h28"/><path d="M38 42q-6-8 0-14q6-6 0-14M50 42q-6-8 0-14q6-6 0-14M62 42q-6-8 0-14q6-6 0-14"/>' },
      'buku': { d: '<path d="M50 26q-16-8-38-4v60q22-4 38 4q16-8 38-4V22q-22-4-38 4z"/><path d="M50 26v60"/><path d="M20 36q14-2 24 2M20 48q14-2 24 2M56 38q10-4 24-2M56 50q10-4 24-2"/>' },
      'pensel': { d: '<path d="M18 82l8-22 46-46 14 14-46 46z"/><path d="M26 60l14 14M64 22l14 14"/><path d="M18 82l6-2-4-4z" fill="#000"/>' },
      'lampu-isyarat': { d: '<rect x="34" y="4" width="32" height="74" rx="8"/><circle cx="50" cy="20" r="9"/><circle cx="50" cy="41" r="9"/><circle cx="50" cy="62" r="9"/><path d="M50 78v16M38 95h24"/>' },
      'beg': { d: '<rect x="22" y="26" width="56" height="64" rx="10"/><path d="M38 26v-8q0-8 12-8t12 8v8"/><rect x="32" y="58" width="36" height="22" rx="4"/><path d="M32 66h36"/>' },
      'pasu-bunga': { d: '<path d="M30 64h40l-6 30H36z"/><path d="M26 58h48v6H26z"/><path d="M50 58V30"/><path d="M50 44q-16-2-20-16q16 0 20 16z"/><path d="M50 38q14-4 18-18q-14 2-18 18z"/>' + petal(50, 20, 0.9) },
      'cawan': { d: '<path d="M26 22h48l-7 70H33z"/><path d="M29 44h42"/><path d="M42 58q5 5 0 10"/>' },
      'rumah': { d: '<path d="M10 48L50 14l40 34"/><path d="M20 40v52h60V40"/><rect x="42" y="64" width="16" height="28"/><rect x="27" y="52" width="10" height="10"/><rect x="63" y="52" width="10" height="10"/>' },
      'sekolah': { d: '<rect x="12" y="44" width="76" height="48"/><path d="M6 44L50 22l44 22"/><rect x="43" y="70" width="14" height="22"/><path d="M22 54h10v10H22zM68 54h10v10H68zM22 74h10v10H22zM68 74h10v10H68z"/><path d="M50 22V5"/><path d="M50 5h14v8H50"/>' },
      'kedai': { d: '<path d="M14 42h72v50H14z"/><path d="M10 42l8-22h64l8 22"/><path d="M10 42q5 8 10 0q5 8 10 0q5 8 10 0q5 8 10 0q5 8 10 0q5 8 10 0q5 8 10 0q5 8 10 0"/><rect x="22" y="58" width="24" height="18"/><rect x="56" y="58" width="20" height="34"/>' },
      'pokok': { d: '<path d="M50 94V58"/><path d="M38 94h24"/><circle cx="50" cy="36" r="26"/><path d="M50 66l-10-10M50 74l12-12"/>' },
      'paip': { d: '<path d="M12 30h42q16 0 16 16v8"/><path d="M12 22v16"/><path d="M34 30V18M26 18h16"/><path d="M62 54h16"/>' + drop(70, 64) + drop(70, 80) },
      'meja': { d: '<path d="M8 40h84v8H8z"/><path d="M16 48v40M84 48v40M26 48v28M74 48v28"/>' },
      'kerusi': { d: '<path d="M32 10v80"/><path d="M32 10h30v40"/><path d="M32 28h30"/><path d="M32 50h40v40"/>' },
      'mata': { d: '<path d="M8 50q42-40 84 0q-42 40-84 0z"/><circle cx="50" cy="50" r="14"/><circle cx="50" cy="50" r="5" fill="#000"/>' },
      'telinga': { d: '<path d="M36 72q-4-14-4-26q0-30 22-30q22 0 22 26q0 14-12 22q-8 6-8 16q0 12-12 12q-10 0-12-8"/><path d="M46 44q0-12 10-12q10 0 10 10q0 6-6 10"/>' },
      'jam-pasir': { d: '<path d="M26 8h48M26 92h48"/><path d="M32 8q0 26 18 42q-18 16-18 42M68 8q0 26-18 42q18 16 18 42"/><path d="M40 84q10-12 20 0z"/><path d="M44 28h12"/>' },
      'tangan-angkat': { d: '<path d="M34 94V64l-12-16q-4-6 2-9q5-3 9 2l6 8V22q0-6 5-6t5 6v22V14q0-6 5-6t5 6v30V18q0-6 5-6t5 6v28V30q0-6 5-6t5 6v38q0 20-22 26z"/>' },
      'botol': { d: '<path d="M42 8h16v12q8 6 8 16v52q0 4-4 4H38q-4 0-4-4V36q0-10 8-16z"/><path d="M34 50h32M34 72h32"/>' },
      'kertas-renyuk': { sw: 2.2, d: '<path d="M20 34L31 18L46 23L58 9L88 14L84 40L92 56L81 66L82 82L62 80L50 92L36 82L18 84L21 67L8 55L17 46Z"/><path d="M58 9L62 30L84 40M31 18L38 32M8 55L27 58M50 92L49 77M82 82L70 68M81 66L70 68"/><path d="M68 16l14 3M69 23l12 3M34 43l24-5M33 52l32-6M38 61l28-5M40 70l18-3"/>' },
      'tin': { d: '<ellipse cx="50" cy="18" rx="22" ry="7"/><path d="M28 18v64q0 7 22 7t22-7V18"/><path d="M28 36q22 8 44 0M28 64q22 8 44 0"/>' },
      'berus-gigi': { d: '<path d="M10 76l50-34 7 10-50 34q-6 3-8-1t1-9z"/><path d="M60 42l16-11 7 10-16 11"/><path d="M64 34l-5-7M70 30l-5-7M76 26l-5-7M82 22l-5-7"/>' },
      'sabun': { d: '<rect x="14" y="44" width="72" height="36" rx="14"/><circle cx="30" cy="30" r="7"/><circle cx="46" cy="20" r="5"/><circle cx="62" cy="30" r="6"/><circle cx="76" cy="18" r="4"/>' },
      'gunting-kuku': { d: '<path d="M12 54h62q12 0 12-7t-12-7H12z"/><path d="M12 54q30 12 66 4"/><circle cx="76" cy="47" r="3"/><path d="M28 40l44-16"/>' },
      'sikat': { d: '<rect x="12" y="28" width="76" height="16" rx="4"/><path d="M18 44v26M26 44v26M34 44v26M42 44v26M50 44v26M58 44v26M66 44v26M74 44v26M82 44v26"/>' },
      'tuala': { d: '<path d="M18 14h64v72H18z"/><path d="M18 70h64M18 76h64"/><path d="M18 14q-8 0-8 8v6"/>' },
      'tangga-bintang': { vb: '0 0 128 112', sw: 1.6, d: [0, 1, 2, 3, 4, 5].map(function (i) { var h = 14 + i * 13; return '<rect x="' + (4 + i * 20) + '" y="' + (108 - h) + '" width="20" height="' + h + '"/>'; }).join('') + star(114, 15, 12.5, 5.6, 5) },
      'payung': { d: '<path d="M10 52q40-50 80 0q-10-8-20 0q-10-8-20 0q-10-8-20 0q-10-8-20 0z"/><path d="M50 52v32q0 8-8 8t-8-6"/><path d="M50 10V4"/>' },
      'awan-hujan': { d: '<path d="M26 56q-14 0-14-12t14-12q2-16 20-16q14 0 18 12q16-2 18 12q2 16-14 16z"/><path d="M30 66l-4 10M48 66l-4 10M66 66l-4 10M38 82l-4 10M56 82l-4 10"/>' },
      'katil': { d: '<path d="M8 36v54M8 64h84v26M92 64V52q0-6-6-6H40v18"/><rect x="14" y="50" width="22" height="14" rx="6"/>' },
      'kasut': { d: '<path d="M8 74V46q0-4 4-4h14q4 14 20 16l30 6q16 4 16 14v4H8z"/><path d="M8 80h84"/><path d="M34 50l4-6M42 54l4-6"/>' },
      'dulang': { d: '<path d="M6 68h88l-6 12H12z"/><circle cx="32" cy="54" r="13"/><path d="M58 66V42h20v24"/><path d="M58 50h20"/>' },
      'jam-loceng': { d: '<circle cx="50" cy="54" r="34"/><path d="M50 54V32M50 54l14 8"/><path d="M18 28q0-16 16-16M82 28q0-16-16-16"/><path d="M28 86l-6 8M72 86l6 8"/>' },
      'loceng': { d: '<path d="M50 10q-24 0-24 30v24l-8 12h64l-8-12V40q0-30-24-30z"/><path d="M42 82q8 12 16 0"/><path d="M50 4v6"/>' },
      'mentol': { d: '<path d="M36 64q-14-10-14-26a28 28 0 0 1 56 0q0 16-14 26v10H36z"/><path d="M38 82h24M41 90h18"/><path d="M44 64l-4-22h20l-4 22"/>' },
      'kipas': { d: '<circle cx="50" cy="40" r="32"/><circle cx="50" cy="40" r="5"/><path d="M50 35q-8-20 4-24q10 4-4 24M55 42q20 4 20 14q-10 6-20-14M45 44q-14 16-22 8q0-12 22-8"/><path d="M50 72v14M34 90h32"/>' },
      'suis': { d: '<rect x="26" y="12" width="48" height="76" rx="6"/><rect x="40" y="30" width="20" height="40" rx="3"/><path d="M40 50h20"/>' },
      'hadiah': { d: '<rect x="16" y="42" width="68" height="48"/><rect x="10" y="28" width="80" height="14"/><path d="M50 28v62"/><path d="M50 28q-20-20-26-6q4 8 26 6zM50 28q20-20 26-6q-4 8-26 6z"/>' },
      'kek': { d: '<rect x="14" y="56" width="72" height="34" rx="4"/><path d="M14 66q9 8 18 0q9 8 18 0q9 8 18 0q9 8 18 0"/><path d="M32 56V40M50 56V40M68 56V40"/><path d="M32 30q-4 5 0 9q4-4 0-9zM50 30q-4 5 0 9q4-4 0-9zM68 30q-4 5 0 9q4-4 0-9z"/>' },
      'piala': { d: '<path d="M30 10h40v22q0 22-20 22t-20-22z"/><path d="M30 16H16q0 20 16 22M70 16h14q0 20-16 22"/><path d="M50 54v14M36 68h28v8H36zM30 76h40v12H30z"/>' },
      'pelitup': { d: '<path d="M22 36q28-10 56 0v24q-28 16-56 0z"/><path d="M22 40q-14-2-14 10t14 10M78 40q14-2 14 10t-14 10"/><path d="M30 46q20-6 40 0M30 54q20-6 40 0"/>' },
      'bas': { d: '<rect x="8" y="18" width="84" height="60" rx="8"/><path d="M8 46h84"/><rect x="16" y="26" width="20" height="14"/><rect x="40" y="26" width="20" height="14"/><rect x="64" y="26" width="20" height="14"/><circle cx="28" cy="82" r="8"/><circle cx="72" cy="82" r="8"/><path d="M14 62h10M76 62h10"/>' },
      'mikrofon': { d: '<rect x="38" y="6" width="24" height="46" rx="12"/><path d="M28 40q0 24 22 24t22-24"/><path d="M50 64v16M36 86h28"/>' },
      'kunci': { d: '<circle cx="28" cy="50" r="16"/><circle cx="28" cy="50" r="6"/><path d="M44 50h46M78 50v12M88 50v10"/>' },
      'gembok': { d: '<rect x="22" y="44" width="56" height="46" rx="6"/><path d="M34 44V32q0-18 16-18t16 18v12"/><circle cx="50" cy="62" r="5"/><path d="M50 67v10"/>' },
      'telefon': { d: '<rect x="30" y="6" width="40" height="88" rx="8"/><path d="M30 18h40M30 78h40"/><circle cx="50" cy="86" r="3"/>' },
      'kalendar': { d: '<rect x="12" y="18" width="76" height="72" rx="4"/><path d="M12 34h76M30 10v16M70 10v16"/><path d="M24 46h10v10H24zM45 46h10v10H45zM66 46h10v10H66zM24 66h10v10H24zM45 66h10v10H45z"/>' },
      'bola': { d: '<circle cx="50" cy="50" r="40"/><path d="M50 32l17 12-6 20H39l-6-20z"/><path d="M50 32V10M67 44l20-6M61 64l12 16M39 64l-12 16M33 44l-20-6"/>' },
      'baju': { d: '<path d="M34 10l-24 16 10 18 10-6v52h40V38l10 6 10-18-24-16q-6 10-16 10t-16-10z"/>' },
      'tandas': { d: '<path d="M26 10h30v28H26z"/><path d="M16 38h66q0 28-22 32v20H38V70q-22-4-22-32z"/>' },
      'penyapu': { d: '<path d="M72 8L46 58"/><path d="M46 58l-22 4-12 28 36-14z"/><path d="M24 66l18 12M18 78l14 8"/>' },
      'hati': { d: '<path d="M50 86L16 52q-14-16 0-30q16-14 34 6q18-20 34-6q14 14 0 30z"/>' },
      'bintang': { d: star(50, 52, 42, 18, 5) },
      'perisai': { vb: '0 0 120 100', sw: 1.4, d: '<path d="M60 2Q34 13 6 13V46Q8 78 60 98Q112 78 114 46V13Q86 13 60 2Z"/>' },
      'bingkai-bulat': { d: '<circle cx="50" cy="50" r="47"/>', sw: 1.2 },
      'muka-gembira': { d: face(eyes + '<path d="M30 60q20 22 40 0"/>') },
      'muka-sedih': { d: face(eyes + '<path d="M32 74q18-16 36 0"/>' + drop(68, 50)) },
      'muka-marah': { d: face(eyes + '<path d="M24 28l18 8M76 28l-18 8M34 70h32"/>') },
      'muka-takut': { d: face(eyes + '<path d="M26 28q8-6 16-2M74 28q-8-6-16-2"/><ellipse cx="50" cy="68" rx="9" ry="11"/>') },
      'muka-malu': { d: face('<path d="M29 42q6-5 12 0M59 42q6-5 12 0"/><circle cx="28" cy="58" r="7" stroke-dasharray="2 3"/><circle cx="72" cy="58" r="7" stroke-dasharray="2 3"/><path d="M42 64q8 6 16 0"/>') },
      'muka-biasa': { d: face(eyes + '<path d="M36 66h28"/>') },
      'muka-bangga': { d: face('<path d="M29 42q6-5 12 0M59 42q6-5 12 0"/><path d="M28 58q22 26 44 0z"/>') },
      'bunga': { vb: '0 0 40 40', d: petal(20, 20) + '<path d="M20 30q-2 6-8 8"/>' },
      'corak-bunga': { vb: '0 0 160 200', sw: 1.1, d: corakBunga },
      'corak-geometri': { vb: '0 0 160 200', sw: 1.1, d: corakGeo },
      'bingkai-daun': { vb: '0 0 200 140', sw: 1.2, d: bingkaiDaun }
    };
  })();
  function lkArt(id, cls) {
    var a = LK_ART[id]; if (!a) return '';
    return '<svg class="lk-art' + (cls ? ' ' + cls : '') + '" viewBox="' + (a.vb || '0 0 100 100') + '" fill="none" stroke="#000" stroke-width="' + (a.sw || 2.5) +
      '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + a.d + '</svg>';
  }
  // 7A: huruf berongga untuk diwarnakan (alternatif adegan manusia). Teks di-escape; "/" = baris baharu (maks. 3 baris, 14 aksara).
  // 8A.2 (keputusan pemilik 24 Dis 2026): Inter 900 (OFL; fail fon yang sama, css "Inter Tebal") pada desktop DAN PDF. Kedudukan setiap huruf ditetapkan daripada lebar glif
  // (unit 2048/em), bukan ukuran pelayar, supaya sama pada semua peranti. Garis dilukis dahulu dan isian putih menutup separuh dalamnya: garis luar kelihatan 2.6 unit.
  var LK_ADV = {'0':1456,'1':926,'2':1324,'3':1370,'4':1438,'5':1324,'6':1382,'7':1218,'8':1390,'9':1382,'!':780,'-':972,'?':1230,A:1628,B:1368,C:1531,D:1480,E:1255,F:1196,G:1545,H:1536,I:596,J:1220,K:1555,L:1158,M:1958,N:1576,O:1588,P:1344,Q:1612,R:1368,S:1364,T:1406,U:1478,V:1628,W:2216,X:1610,Y:1588,Z:1422};
  function lkWord(word) {
    var FS = 112, GAP = 6, rows = String(word || '').toUpperCase().split('/').slice(0, 3).map(function (s) { return s.trim().slice(0, 14); }).filter(Boolean).map(function (s) {
      var x = 0, xs = Array.from(s).map(function (c) { var q = x; x += (c === ' ' ? 600 : LK_ADV[c] || 1500) * FS / 2048 + GAP; return q; }); return { s: s, xs: xs, w: x - GAP };
    });
    var W = Math.max.apply(null, rows.map(function (r) { return r.w; }).concat([148])) + 12, H = rows.length * 106;
    return '<svg class="lk-art lk-word" viewBox="0 0 ' + W.toFixed(1) + ' ' + H + '" aria-hidden="true" focusable="false">' + rows.map(function (r, i) {
      return '<text x="' + r.xs.map(function (x) { return (x + (W - r.w) / 2).toFixed(1); }).join(' ') + '" y="' + (i * 106 + 94) + '" font-family="Inter Tebal,Inter,sans-serif" font-weight="900" font-size="' + FS + '" fill="#fff" stroke="#000" stroke-width="5.2" stroke-linejoin="round" paint-order="stroke">' + esc(r.s) + '</text>';
    }).join('') + '</svg>';
  }
  // 7A semakan-2: blok yang memberi ruang tulis/lukis/warna; jika ada dalam helaian, senarai kotak tanda (CHOOSE) tidak menjarak untuk mengisi halaman.
  function wsWrites(b) {
    return ['COLOUR', 'DRAW', 'CARD', 'TABLE'].indexOf(b.type) >= 0 || (b.items || []).some(function (it) { return it.lines; }) ||
      !!(b.lines && ['CHECKLIST', 'MATCH', 'EMOTION_CARD'].indexOf(b.type) < 0);
  }
  // 7A semakan-2: lebar lajur (%) jadual tulisan — lajur label sempit, lajur yang diisi murid terluas; jawapan pendek (masa, hari, pilihan dalam kurungan) separuh.
  function wsColW(cols, rows) {
    var lab = rows.reduce(function (m, r) { return Math.max(m, String(r || '').length); }, 0), first = !lab ? 0 : lab <= 3 ? 9 : cols.length > 4 ? 15 : cols.length === 2 ? 34 : 23;
    var wt = cols.map(function (c, i) { return first && i === 0 ? 0 : /^(masa|hari|tarikh)\b|\(.*[,\/].*\)/i.test(c) ? 0.55 : 1; }), sum = wt.reduce(function (a, b) { return a + b; }, 0);
    return cols.map(function (c, i) { return first && i === 0 ? first : Math.round((100 - first) * wt[i] / sum * 10) / 10; });
  }
  function wsBlockHtml(b, tight, dense) {
    // 7A: baris tulis berkembang mengisi ruang (min. n baris); "fixed" = n baris tepat.
    var LN = function (n, fixed) { var k = Math.max(1, Math.min(12, Number(n) || 2)); return '<div class="lk-lines lk-n' + k + (fixed ? ' fixed' : '') + '">' + new Array((fixed ? k : 40) + 1).join('<div class="lk-line"></div>') + '</div>'; };
    var img = function (t) { return '<div class="lk-img">' + esc(t) + '</div>'; };
    var title = b.title ? '<h4>' + esc(b.title) + '</h4>' : '';
    var pr = b.prompt ? '<p>' + esc(b.prompt) + '</p>' : '';
    var sent = b.sentence ? '<p class="lk-sent2">' + esc(b.sentence) + '</p>' : '';
    var sec = function (inner, w, cls) { return '<section class="lk-block lk-t-' + String(b.type || '').toLowerCase() + ' lk-w' + w + (cls ? ' ' + cls : '') + '">' + title + inner + '</section>'; };
    var tick = '<span class="lk-tick" aria-hidden="true"></span>';
    var sq = '<span class="lk-sq" aria-hidden="true"></span>';
    var icon = function (it) { return it.art ? lkArt(it.art, 'lk-ico') : it.image ? img(it.image) : ''; };
    var opts = function (list, check) {
      var short = list.every(function (o) { return String(o).length <= 22; });
      return '<ul class="lk-opts' + (tight || b.lines ? ' tight' : ' lk-gw') + (short ? ' grid' : '') + (short && list.some(function (o) { return String(o).length > 16; }) ? ' g2' : '') + '">' + list.map(function (o) { return '<li>' + (check === false ? '' : sq) + '<span>' + esc(o) + '</span></li>'; }).join('') + '</ul>';
    };
    if (b.type === 'COLOUR') {
      var pic = b.word ? '<div class="lk-fit">' + lkWord(b.word) + '</div>'
        : b.items ? '<div class="lk-cgrid' + (b.items.length > 4 ? ' c3' : '') + '">' + b.items.map(function (it) { return '<div class="lk-ccell"><div class="lk-fit">' + lkArt(it.art) + '</div>' + (it.label ? '<div class="lk-clab">' + esc(it.label) + '</div>' : '') + '</div>'; }).join('') + '</div>'
          : '<div class="lk-fit">' + lkArt(b.art) + '</div>';
      return sec(pr + '<div class="lk-colour">' + pic + '</div>' + (b.hint ? '<p class="lk-key">' + esc(b.hint) + '</p>' : '') + sent + (b.lines ? LN(b.lines, true) : ''), 4);
    }
    if (b.type === 'CHECKLIST') {
      var cols = b.columns || ['Perkara', 'Ya', 'Belum'];
      return sec(pr + '<div class="lk-gw"><table class="lk-tbl lk-chk lk-k' + (cols.length - 1) + '"><thead><tr>' + cols.map(function (c, i) { return '<th' + (i ? ' class="c"' : '') + '>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        (b.items || []).map(function (it) { return '<tr><td><div class="lk-chk-l">' + (it.art ? lkArt(it.art, 'lk-ico') : '') + '<span>' + esc(it.label || '') + '</span></div></td>' + cols.slice(1).map(function () { return '<td class="c">' + tick + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
        sent + (b.lines ? LN(b.lines, true) : ''), 2);
    }
    if (b.type === 'MATCH' && b.options && b.items) {
      return sec(pr + '<div class="lk-match lk-gw"><div class="lk-match-col">' +
        b.items.map(function (it) { return '<div class="lk-match-l">' + icon(it) + (it.label ? '<span>' + esc(it.label) + '</span>' : '') + '<span class="lk-dot"></span></div>'; }).join('') +
        '</div><div class="lk-match-col">' + b.options.map(function (o) { return '<div class="lk-match-r"><span class="lk-dot"></span><span class="lk-bubble">' + esc(o) + '</span></div>'; }).join('') + '</div></div>' +
        sent + (b.lines ? LN(b.lines, true) : ''), 2);
    }
    if (b.type === 'FILL_BLANK') {
      return sec((b.options ? '<div class="lk-bank">' + (b.prompt ? '<div class="lk-bank-h">' + esc(b.prompt) + '</div>' : '') + b.options.map(function (o) { return '<span>' + esc(o) + '</span>'; }).join('') + '</div>' : pr) +
        '<ol class="lk-fill lk-gw' + ((b.items || []).length && b.items.every(function (it) { return /\(\s*_+\s*\)/.test(it.label || ''); }) ? ' nonum' : '') + '">' + (b.items || []).map(function (it) { return '<li>' + (it.art ? lkArt(it.art, 'lk-ico') : '') + '<span>' + esc(it.label || '') + '</span></li>'; }).join('') + '</ol>' +
        (b.followup ? '<p class="lk-fu">' + esc(b.followup) + '</p>' : '') + (b.lines ? LN(b.lines) : ''), 2, dense ? 'lk-dense' : '');
    }
    if (b.type === 'CARD') {
      var corner = function (p) { return '<span class="lk-corner ' + p + '">' + lkArt(b.art === 'bingkai-bunga' || !LK_ART[b.art] ? 'bunga' : b.art) + '</span>'; };
      return sec('<div class="lk-cut"><span class="lk-scis" aria-hidden="true">✂</span><div class="lk-card">' + corner('tl') + corner('tr') + corner('bl') + corner('br') +
        (b.prompt ? '<div class="lk-card-h">' + esc(b.prompt) + '</div>' : '') + (b.box ? '<div class="lk-card-f">' + esc(b.box) + ' <span class="lk-fillin"></span></div>' : '') +
        (b.sentence ? '<div class="lk-card-f">' + esc(b.sentence) + '</div>' : '') + LN(b.lines || 2) +
        (b.hint ? '<div class="lk-card-f lk-card-from">' + esc(b.hint) + ' <span class="lk-fillin"></span></div>' : '') + '</div></div>', 3, 'lk-b-card');
    }
    if (b.type === 'EMOTION_CARD' && b.items && b.items.some(function (it) { return it.art; })) {
      return sec(pr + '<div class="lk-faces">' + b.items.map(function (it) { return '<div class="lk-face">' + lkArt(it.art) + '<div>' + esc(it.label || '') + '</div></div>'; }).join('') + '</div>' +
        sent + (b.lines ? LN(b.lines, true) : ''), 0);
    }
    if (b.type === 'DRAW') {
      return sec(pr + (b.art ? '<div class="lk-fit lk-drawart">' + lkArt(b.art) + '</div>' : '<div class="lk-drawbox"></div>') + sent + (b.lines ? LN(b.lines, true) : ''), 3);
    }
    var items = (b.items || []).map(function (it) {
      return '<div class="lk-item">' + icon(it) + (it.label ? '<div>' + esc(it.label) + '</div>' : '') + (it.hint ? '<div class="small">' + esc(it.hint) + '</div>' : '') + (it.lines ? LN(it.lines) : '') + '</div>';
    }).join('');
    var itemLines = (b.items || []).some(function (it) { return it.lines; });
    var body = '', w = 0;
    if (b.type === 'TABLE' && b.columns) { w = 3; body = '<div class="lk-gw"><table class="lk-tbl lk-wr"><colgroup>' + wsColW(b.columns, b.rows || []).map(function (p) { return '<col width="' + p + '%">'; }).join('') + '</colgroup><thead><tr>' + b.columns.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      (b.rows || ['', '', '']).map(function (rw) { return '<tr>' + b.columns.map(function (c, i) { return '<td>' + (i === 0 ? esc(rw) : '') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>'; }
    else if (b.options) { w = tight ? 0 : 1; body = opts(b.options, b.check); }
    else if (b.rows) { w = 1; body = opts(b.rows, false); }
    body += sent;
    if (b.box) body += '<div class="lk-box">' + esc(b.box) + '</div>';
    if (items) { body = '<div class="lk-items' + (itemLines ? ' lk-gw stack' : '') + '">' + items + '</div>' + body; if (itemLines) w = 3; }
    if (b.followup) body += '<p class="lk-fu">' + esc(b.followup) + '</p>'; // Iterasi 7: soalan susulan sebelum baris jawapan
    if (b.lines && !b.items) { body += LN(b.lines); w = Math.max(w, 2); }
    return sec(pr + body, w);
  }
  // 7A: kod lembaran kekal dalaman (tidak dicetak/dipaparkan kepada guru); kaki "Kandungan KARIS · bukan bahan terbitan KPM" ikut pilihan guru (lalai: papar).
  // Helaian = kawasan cetak A4 (jidar 15 mm); blok berkembang mengisi halaman (CSS .lk-sheet/.lk-w*).
  function wsSheetHtml(it, school, showFoot) {
    var big = it.level === 'SR' && Number(it.grade) <= 2; // Iterasi 7: Tahun 1–2 — fon besar, ruang luas
    var foot = it.src === 'KARIS_CONTENT' && showFoot !== false;
    return '<div class="lk-sheet' + (big ? ' lk-big' : '') + '">' + (school ? '<div class="lk-school">' + escI(school) + '</div>' : '') + '<div class="lk-head"><b>' + escI(it.title) + '</b></div>' +
      '<div class="lk-name"><span>Nama: <i></i></span><span>Kelas: <i></i></span><span>Tarikh: <i></i></span></div>' +
      (it.studentInstructions ? '<p class="lk-ins"><b>Arahan:</b> ' + escI(it.studentInstructions) + '</p>' : '') +
      '<div class="lk-body">' + (it.contentBlocks || []).map(function (b, i, all) { return wsBlockHtml(b, all.some(wsWrites), all.some(function (x) { return x.type === 'TABLE'; })); }).join('') + '</div>' +
      (foot ? '<div class="lk-foot">Kandungan KARIS · bukan bahan terbitan KPM</div>' : '') + '</div>';
  }
  PAGES['bank-lk-butiran'] = function () {
    var q = BK.sel; if (!q) return go('bank-lembaran-kerja');
    call('bank.ws.get', { year: q.year || yearSel(), id: q.id }).then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage({ label: 'Bank Lembaran Kerja' }, r) : errorBox(r);
      var it = r.item, own = it.src === 'TEACHER_CREATED';
      $('#pagetitle').textContent = 'Bank Lembaran Kerja — ' + it.title;
      var more = [], wmain = '';
      var bolehCetak = r.canPrint || cobaan();
      if (it.kind === 'STRUCTURED' && bolehCetak) wmain = '<button class="btn primary sm" id="wd-print">Cetak A4</button>';
      else if (it.hasFile) wmain = '<button class="btn primary sm" id="wd-file">Muat turun fail</button>';
      if (it.kind === 'STRUCTURED' && bolehCetak && !isPhone()) more.push(['wd-pdf', kl('Muat turun PDF')]);
      if (!r.readOnly && !r.expired && it.kind === 'STRUCTURED' && it.src === 'KARIS_CONTENT') more.push(['wd-copy', 'Salin & Sunting']);
      if (own && !r.readOnly) { if (!r.expired) more.push(['wd-edit', 'Sunting']); more.push(['wd-del', 'Padam', 1]); }
      if (r.canCopyToCurrent) more.push(['wd-cty', 'Salin ke tahun semasa']);
      if (it.hasFile && wmain.indexOf('wd-file') < 0) more.push(['wd-file', 'Muat turun fail']);
      var btns = actsMenu(wmain, more, [own ? 'wd-edit' : 'wd-copy']);
      var guide = '<div class="bk-kvs">' + kv(r.gradeLabel, r.practice ? '<span class="pcode">' + esc(r.practice.code) + '</span> ' + esc(r.practice.text) : esc(it.practice)) +
        kv('Objektif', esc(it.objective), true) + kv('Ruang jawapan', esc(it.responseSpace), true) + kv('Panduan guru', esc(it.teacherGuide), true) +
        kv('Perbincangan susulan', esc(it.followUpDiscussion), true) + kv('Catatan', esc(it.notes), true) +
        (r.activity ? kv('Aktiviti berkaitan', '<button class="linkbtn" id="wd-act">' + esc((tcode(r.activity.code) ? r.activity.code + ' — ' : '') + r.activity.title) + '</button>') : '') +
        (it.copiedFromLabel ? kv('Disalin daripada', esc(tlabel(it.copiedFromLabel))) : '') +
        (it.hasFile ? kv('Fail', esc((it.fileName || it.code) + ' · ' + (it.fileMime === 'application/pdf' ? 'PDF' : it.fileMime === 'image/png' ? 'PNG' : 'JPG') + ' · ' + Math.round(it.fileBytes / 1024) + ' KB')) : '') + '</div>'; // 6C-D3: tiada nota sumber (positionNote/licenseNote) kepada guru
      content('<div class="noprint bf-back"><button type="button" class="linkbtn backlink" id="wd-back">← Bank Lembaran Kerja</button></div>' +
        '<div class="section"><div class="bk-top">' + srcBadge(it) + stLabel(it) + '<span class="flex1"></span><span class="bk-acts noprint">' + btns + '</span></div>' +
        '<div class="bk-h"><h2>' + esc(it.title) + '</h2>' + (r.expired ? '' : favBtn('wd-fav', r.fav)) + '</div>' + guide + '</div>' +
        (it.kind === 'STRUCTURED' ? '<div class="section lk-preview"><div class="bk-top"><h3>Pratonton A4</h3><span class="flex1"></span>' +
          (it.src === 'KARIS_CONTENT' ? '<label class="toggle noprint"><input type="checkbox" id="wd-foot"' + (WS_FOOT ? ' checked' : '') + '> Papar kaki cetakan</label>' : '') +
          '</div><div class="scroll-frame" tabindex="0" role="region" aria-label="Pratonton A4" id="wd-sheet">' + wsSheetHtml(it, '', WS_FOOT) + '</div></div>' : '') +
        (it.hasFile && /^image\//.test(it.fileMime) ? '<div class="section"><h3>Pratonton</h3><div id="wd-img" class="proof"><div class="spinner"></div></div></div>' : ''));
      $('#wd-back').onclick = function () { go('bank-lembaran-kerja'); };
      if ($('#wd-fav')) $('#wd-fav').onclick = function () { bkFav('WS', it.id, $('#wd-fav')); };
      if ($('#wd-act')) $('#wd-act').onclick = function () { BK.sel = { type: 'ACT', id: r.activity.id, year: r.year }; go('bank-aktiviti-butiran'); };
      if ($('#wd-copy')) $('#wd-copy').onclick = function () { BK.edit = { type: 'WS', mode: 'copy', src: it }; go('bank-lk-borang'); };
      if ($('#wd-edit')) $('#wd-edit').onclick = function () { BK.edit = { type: 'WS', mode: 'edit', src: it }; go('bank-lk-borang'); };
      if ($('#wd-del')) $('#wd-del').onclick = function () {
        UI.confirm({ title: 'Padam lembaran kerja', body: 'Padam lembaran kerja "' + it.title + '"?', ok: 'Padam' }).then(function (ok) { if (!ok) return;
          call('bank.ws.delete', { year: r.year, id: it.id, baseVersion: it.rowVersion }, { write: true }).then(function (x) { if (!x.ok) return toast(x.message); toast('Lembaran kerja dipadam.'); go('bank-lembaran-kerja'); });
        });
      };
      if ($('#wd-cty')) $('#wd-cty').onclick = function () { bkCopyToYear('WS', it, r.year); };
      if ($('#wd-foot')) $('#wd-foot').onchange = function () { WS_FOOT = this.checked; $('#wd-sheet').innerHTML = wsSheetHtml(it, '', WS_FOOT); };
      if (!kunciCetak(['#wd-print', '#wd-pdf']) && $('#wd-print')) { // data cetakan datang daripada pelayan (bank.ws.print), dipramuat supaya tiada kelewatan
        printPre('bank.ws.print', { year: r.year, id: it.id }, it.rowVersion || 0);
        [['#wd-print', false], ['#wd-pdf', true]].forEach(function (q) { if ($(q[0])) $(q[0]).onclick = function () { var b = this; busy(b, true, 'Menyediakan cetakan…'); printData('bank.ws.print', { year: r.year, id: it.id }, it.rowVersion || 0).then(function (p) { busy(b, false); if (!p.ok) return toast(p.message); printWorksheet(p.item, WS_FOOT, p.schoolName, q[1]); }); }; });
      }
      var fileBlob = function () {
        return call('bank.ws.file', { year: r.year, id: it.id }).then(function (f) {
          if (!f.ok) { toast(f.message || 'Fail tidak dapat dibuka.'); return null; }
          var bin = atob(f.b64), arr = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          return { blob: new Blob([arr], { type: f.mime }), name: f.name || (it.code + (f.mime === 'application/pdf' ? '.pdf' : f.mime === 'image/png' ? '.png' : '.jpg')) };
        });
      };
      if ($('#wd-file')) $('#wd-file').onclick = function () {
        fileBlob().then(function (x) { if (!x) return; var a = document.createElement('a'); a.href = URL.createObjectURL(x.blob); a.download = x.name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000); });
      };
      if ($('#wd-img')) fileBlob().then(function (x) { if (x && $('#wd-img')) $('#wd-img').innerHTML = '<img alt="Pratonton lembaran kerja" src="' + URL.createObjectURL(x.blob) + '">'; });
    });
  };
  var WS_FOOT = true; // pilihan "Papar kaki cetakan" (memori sahaja; lalai ditanda)
  function printWorksheet(it, showFoot, school, pdf) {
    var root = $('#print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.innerHTML = '<div class="lk-doc">' + wsSheetHtml(it, school || '', showFoot) + '</div>';
    doPrint('lk', pdfName(['Lembaran', it.src === 'TEACHER_CREATED' ? 'Ciptaan-Saya' : it.code || it.id]), pdf);
  }
  function printGuide(p, pdf) {
    var root = $('#print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    var it = p.item;
    root.innerHTML = '<div class="pa-doc"><div class="pa-school">' + esc(p.schoolName || '') + '</div><div class="pa-title">Panduan Aktiviti</div>' +
      '<h1 class="pa-h">' + esc(it.title) + '</h1><p class="pa-src">' + esc(it.srcLabel) + (tcode(it.code) ? ' · ' + esc(it.code) : '') + (it.status && it.status !== 'PUBLISHED' ? ' · ' + esc(it.statusLabel) : '') + '</p>' +
      actBodyHtml(p) + '<div class="pa-foot"><img src="' + ASSET + 'karis-logo-utama.svg" alt="KARIS" width="12" height="12"> Dijana melalui KARIS</div></div>';
    $all('#print-root button').forEach(function (b) { b.outerHTML = esc(b.textContent); });
    printTail(root.firstChild, '.bk-kv');
    doPrint('pa', pdfName(['Panduan', it.src === 'TEACHER_CREATED' ? 'Ciptaan-Saya' : tcode(it.code) || it.id]), pdf);
  }

  // ---------- Cipta / salin / sunting lembaran kerja (fail ATAU salinan berstruktur; PD-4-9)
  PAGES['bank-lk-borang'] = function () {
    var e = BK.edit; if (!e) return go('bank-lembaran-kerja');
    bkEnsureFilters('ACT').then(function (r) {
      if (!r.ok) return r.code === 'ENTITLEMENT' ? lockedPage({ label: 'Bank Lembaran Kerja' }, r) : errorBox(r);
      var F = BK.ACT.d.filters, s = e.src || {}, structured = e.mode === 'copy' || s.kind === 'STRUCTURED';
      var blocks = JSON.parse(JSON.stringify(s.contentBlocks || [])), fileB64 = null;
      var sameLevel = !s.level || s.level === BK.ACT.d.teacherLevel;
      $('#pagetitle').textContent = e.mode === 'edit' ? 'Sunting lembaran kerja' : e.mode === 'copy' ? 'Salin & sunting lembaran kerja' : 'Muat naik lembaran kerja';
      var txt = function (path, val, label, long) {
        return '<label class="small">' + esc(label) + '</label>' + (long ? '<textarea data-p="' + path + '" rows="2" maxlength="300">' + esc(val) + '</textarea>' : '<input data-p="' + path + '" value="' + esc(val) + '" maxlength="300">');
      };
      var blockEd = function (b, i) {
        var o = '<fieldset class="bk-fs lk-ed"><legend class="small">Bahagian ' + (i + 1) + '</legend>';
        ['title', 'prompt', 'sentence', 'box', 'followup', 'hint', 'word'].forEach(function (k) { if (b[k] !== undefined) o += txt(i + '.' + k, b[k], k === 'title' ? 'Tajuk' : k === 'prompt' ? 'Arahan' : k === 'sentence' ? 'Ayat' : k === 'box' ? 'Kotak' : k === 'followup' ? 'Susulan' : k === 'word' ? 'Perkataan (huruf berongga; / = baris baharu)' : 'Petunjuk', k !== 'title' && k !== 'word'); });
        ['options', 'rows', 'columns'].forEach(function (k) { (b[k] || []).forEach(function (x, j) { o += txt(i + '.' + k + '.' + j, x, (k === 'columns' ? 'Lajur ' : k === 'rows' ? 'Baris ' : 'Pilihan ') + (j + 1)); }); });
        (b.items || []).forEach(function (it, j) { Object.keys(it).forEach(function (k) { if (typeof it[k] === 'string' && k !== 'art') o += txt(i + '.items.' + j + '.' + k, it[k], 'Item ' + (j + 1) + (k === 'image' ? ' (kotak gambar)' : k === 'hint' ? ' (petunjuk)' : '')); }); });
        return o + '</fieldset>';
      };
      content('<div class="section"><form id="bwf" novalidate><div class="form-alert hidden" role="alert"></div>' +
        (e.mode === 'copy' ? '<p class="small muted">Salinan daripada <b>' + esc(s.srcLabel + ' · ' + s.title) + '</b>. Teks boleh disunting; bahagian tidak boleh ditambah atau dibuang.</p>' : '') +
        field({ name: 'title', label: 'Tajuk', value: e.mode === 'copy' ? s.title + ' (salinan)' : s.title || '', required: true, extra: ' maxlength="150"' }) +
        '<div class="field"><label for="f-practice">Kod amalan</label>' + practiceSelect(F, sameLevel ? s.practice || '' : '') + '<div class="error" id="f-practice-err"></div></div>' +
        '<div class="field"><label for="f-activityId">Aktiviti berkaitan (pilihan)</label><select id="f-activityId" name="activityId"><option value="">—</option></select><div class="error" id="f-activityId-err"></div></div>' +
        taField('objective', 'Objektif', s.objective, 2, 2000) + taField('studentInstructions', 'Arahan murid', s.studentInstructions, 2, 2000) +
        (structured ? '<h3 class="mt12">Kandungan lembaran</h3>' + blocks.map(blockEd).join('') + '<div class="error" id="f-contentBlocks-err"></div>'
          : '<div class="field"><label for="f-file">Fail lembaran kerja (PDF, JPG atau PNG, maksimum 5 MB)' + (s.hasFile ? ' — biarkan kosong untuk mengekalkan fail sedia ada' : '') + '</label><input type="file" id="f-file" accept="application/pdf,image/png,image/jpeg"><div class="hint">Fail disimpan dalam folder tidak dikongsi; hanya anda boleh membukanya.</div><div class="error" id="f-file-err"></div></div>') +
        taField('teacherGuide', 'Panduan guru', s.teacherGuide, 2, 2000) + taField('followUpDiscussion', 'Perbincangan susulan', s.followUpDiscussion, 2, 2000) +
        (!structured ? taField('notes', 'Catatan', s.notes, 2, 2000) : '') +
        '<div class="modal-actions"><button type="button" class="btn" id="bw-cancel">Batal</button><button type="submit" class="btn primary">Simpan</button></div></form></div>');
      var loadActs = function () {
        var code = $('#f-practice').value, sel = $('#f-activityId'), cur = sel.value || s.activityId || '';
        if (!code) { sel.innerHTML = '<option value="">—</option>'; return; }
        call('bank.act.list', { year: yearSel(), practice: code, limit: 48 }).then(function (x) {
          if (!x.ok || !$('#f-activityId')) return;
          sel.innerHTML = '<option value="">—</option>' + x.items.map(function (a) { return '<option value="' + esc(a.id) + '"' + (a.id === cur ? ' selected' : '') + '>' + esc(a.srcLabel + ' · ' + a.title) + '</option>'; }).join('');
        });
      };
      $('#f-practice').onchange = loadActs; loadActs();
      $('#bw-cancel').onclick = function () { go(e.mode === 'new' ? 'bank-lembaran-kerja' : 'bank-lk-butiran'); };
      if ($('#f-file')) $('#f-file').onchange = function (ev) {
        var file = ev.target.files[0]; fileB64 = null; $('#f-file-err').textContent = '';
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { $('#f-file-err').textContent = 'Saiz fail maksimum 5 MB.'; ev.target.value = ''; return; }
        readB64(file).then(function (b) { fileB64 = { b64: b, name: file.name }; });
      };
      onSubmit($('#bwf'), function (d, form) {
        var p = { year: yearSel(), title: d.title, practice: d.practice, activityId: d.activityId, objective: d.objective, studentInstructions: d.studentInstructions,
          teacherGuide: d.teacherGuide, followUpDiscussion: d.followUpDiscussion, notes: d.notes };
        if (structured) {
          $all('[data-p]', form).forEach(function (el) {
            var path = el.dataset.p.split('.'), o = blocks[Number(path[0])];
            for (var i = 1; i < path.length - 1; i++) o = o[isNaN(path[i]) ? path[i] : Number(path[i])];
            var last = path[path.length - 1]; o[isNaN(last) ? last : Number(last)] = el.value;
          });
          p.contentBlocks = blocks;
        } else if (fileB64) p.file = fileB64;
        if (e.mode === 'edit') { p.id = s.id; p.baseVersion = s.rowVersion; }
        if (e.mode === 'copy') p.copyFrom = s.id;
        return call('bank.ws.save', p, { write: true }).then(function (res) {
          if (!res.ok) { showErrors(form, res); return toast(res.message || 'Semak medan.'); }
          toast('Lembaran kerja disimpan.');
          BK.sel = { type: 'WS', id: res.id, year: yearSel() }; go('bank-lk-butiran');
        });
      });
    });
  };

  // ---------- Isi Borang: panel cadangan aktiviti (FR-BAK-07; PD-4-11)
  function bfBankHtml(r, v, ed) {
    var bi = r.bankIndex;
    var linked = '';
    if (v.activityId || v.worksheetId) {
      var aT = tlabel(v.activityTitle) || (r.bankLinked && r.bankLinked.activity && r.bankLinked.activity.id === v.activityId ? r.bankLinked.activity.title : v.activityId);
      var wT = v.worksheetTitle || (r.bankLinked && r.bankLinked.worksheet && r.bankLinked.worksheet.id === v.worksheetId ? r.bankLinked.worksheet.title : v.worksheetId);
      linked = '<div class="bf-sel"><span class="small muted">Dipautkan (data sokongan, tidak dicetak)</span>' +
        (v.activityId ? '<br>Aktiviti: ' + esc(aT) + (ed ? ' <button class="linkbtn" id="bfb-unact">Buang</button>' : '') : '') +
        (v.worksheetId ? '<br>Lembaran kerja: ' + esc(wT) + (ed ? ' <button class="linkbtn" id="bfb-unws">Buang</button>' : '') : '') + '</div>';
    }
    if (!ed) return linked ? '<div class="section bf-side"><h3>Bank Aktiviti</h3>' + linked + '</div>' : '';
    if (!bi) return '<div class="section bf-side bf-bank"><h3>Cadangan aktiviti</h3><p class="small muted">Bank Aktiviti tidak tersedia bagi pakej anda.</p>' + linked + '</div>';
    if (!v.practice) return '<div class="section bf-side bf-bank"><h3>Cadangan aktiviti</h3><p class="small muted">Pilih amalan untuk melihat cadangan aktiviti.</p>' + linked + '</div>';
    var acts = bi.activities[v.practice] || [], wss = bi.worksheets[v.practice] || [];
    var grp = {}; acts.forEach(function (a) { (grp[a.srcLabel] = grp[a.srcLabel] || []).push(a); });
    var html = Object.keys(grp).map(function (k) {
      return '<div class="bfb-grp"><div class="small muted">' + esc(k) + '</div>' + grp[k].map(function (a) {
        return '<div class="bfb-item"><div><b>' + esc(a.title) + '</b>' + (a.status && a.status !== 'PUBLISHED' ? ' <span class="badge warn">Belum disemak</span>' : '') +
          '<div class="small muted">' + [tcode(a.code), a.situations.length ? a.situations.length + ' situasi' : ''].filter(Boolean).map(esc).join(' · ') + '</div></div>' +
          '<button class="btn sm" data-use="' + esc(a.id) + '">Guna dalam borang</button></div>';
      }).join('') + '</div>';
    }).join('');
    return '<div class="section bf-side"><h3>Cadangan aktiviti</h3>' + (html || '<p class="small muted">Tiada aktiviti dalam bank bagi ' + esc(v.practice) + '. Tulis Catatan Aktiviti sendiri.</p>') +
      (wss.length ? '<label class="small" for="bfb-ws">Lembaran kerja (pilihan, tidak dicetak)</label><select id="bfb-ws"><option value="">—</option>' + wss.map(function (w) {
        return '<option value="' + esc(w.id) + '"' + (w.id === v.worksheetId ? ' selected' : '') + '>' + esc(w.srcLabel + ' · ' + w.title) + '</option>'; }).join('') + '</select>' : '') +
      linked + '<p class="small muted">"Guna dalam borang" mengisi Catatan Aktiviti; anda boleh menyuntingnya.</p></div>';
  }
  function bfBankBind(r, v) {
    var bi = r.bankIndex;
    var find = function (id) { return ((bi && bi.activities[v.practice]) || []).filter(function (a) { return a.id === id; })[0]; };
    var apply = function (a, text) {
      bfCollect();
      var doIt = function () { v.note = text; v.activityId = a.id; v.activityTitle = a.title; BF.dirty = true; bfRender(); toast('Catatan Aktiviti diisi. Semak dan sunting jika perlu.'); };
      if (v.note && v.note.trim() && v.note.trim() !== text) UI.confirm({ title: 'Ganti Catatan Aktiviti', body: 'Ganti Catatan Aktiviti sedia ada dengan teks aktiviti dipilih?', ok: 'Ganti', danger: false }).then(function (ok) { if (ok) doIt(); });
      else doIt();
    };
    $all('[data-use]').forEach(function (b) {
      b.onclick = function () {
        var a = find(b.dataset.use); if (!a) return;
        if (a.src === 'OFFICIAL_MBG' && a.situations.length) {
          openModal('<h2>' + esc(a.title) + '</h2><p class="small muted">Pilih situasi untuk Catatan Aktiviti (boleh disunting selepas ini).</p><form id="bfs" novalidate>' + a.situations.map(function (s, i) {
            return '<label class="bf-cand"><input type="radio" name="sit" value="' + i + '"' + (i === 0 ? ' checked' : '') + '> <span><span class="bk-ctx">' + esc(CTX_LBL[s.context] || s.context) + '</span> ' + esc(s.text) + '</span></label>';
          }).join('') + '<div class="modal-actions"><button type="button" class="btn" id="bfs-x">Batal</button><button type="submit" class="btn primary">Guna situasi ini</button></div></form>', true);
          $('#bfs-x').onclick = closeModal;
          onSubmit($('#bfs'), function () { var i = Number(($('input[name=sit]:checked') || {}).value || 0); closeModal(); apply(a, a.situations[i].text); return Promise.resolve(); });
        } else apply(a, a.note || '');
      };
    });
    if ($('#bfb-ws')) $('#bfb-ws').onchange = function (e) { bfCollect(); v.worksheetId = e.target.value; v.worksheetTitle = e.target.selectedOptions[0] ? e.target.selectedOptions[0].textContent : ''; BF.dirty = true; bfRender(); };
    if ($('#bfb-unact')) $('#bfb-unact').onclick = function () { bfCollect(); v.activityId = ''; v.activityTitle = ''; BF.dirty = true; bfRender(); };
    if ($('#bfb-unws')) $('#bfb-unws').onclick = function () { bfCollect(); v.worksheetId = ''; v.worksheetTitle = ''; BF.dirty = true; bfRender(); };
  }

  // ---------- Super Admin: Pengurusan Kandungan — Bank Aktiviti / Lembaran Kerja
  var SAB = { type: 'ACT', source: '', status: '', level: '', q: '' };
  function saContentTabs(active) {
    return '<div class="tabs page-tabs noprint" role="tablist"><button class="tab' + (active === 'CAT' ? ' on' : '') + '" data-sat="CAT" role="tab">Katalog Senarai Amalan</button>' +
      '<button class="tab' + (active === 'ACT' ? ' on' : '') + '" data-sat="ACT" role="tab">Bank Aktiviti</button><button class="tab' + (active === 'WS' ? ' on' : '') + '" data-sat="WS" role="tab">Bank Lembaran Kerja</button></div>';
  }
  function bindSaTabs() { $all('[data-sat]').forEach(function (b) { b.onclick = function () { SAK.tab = b.dataset.sat; if (b.dataset.sat !== 'CAT') SAB.type = b.dataset.sat; goAtas('sa-kandungan'); }; }); }
  function saBankPage() {
    call('admin.content.list', { type: SAB.type, source: SAB.source, status: SAB.status, level: SAB.level, q: SAB.q }).then(function (r) {
      if (!r.ok) return errorBox(r);
      var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(l) + '</option>'; };
      content(saContentTabs(SAB.type) +
        '<details class="section sab-set"><summary>Papar kandungan "Belum disemak" kepada guru: <b>' + (r.showUnreviewed ? 'Ya' : 'Tidak') + '</b></summary><div class="toolbar">' +
        '<button class="btn sm" id="sab-flag">' + (r.showUnreviewed ? 'Tukar kepada Tidak' : 'Tukar kepada Ya') + '</button></div>' +
        '<p class="small muted">Produksi: Tidak (senarai semak deploy). Kandungan Rasmi tidak boleh disunting; hanya pembetulan ejaan satu perkataan yang direkod. Ciptaan Guru tidak dipaparkan di sini.</p></details>' +
        '<div class="section">' + UI.filterBar('<input type="search" id="sab-q" value="' + esc(SAB.q) + '" placeholder="Cari tajuk atau kod" aria-label="Carian">',
        '<select id="sab-src" aria-label="Sumber">' + opt('', 'Semua sumber', SAB.source) + Object.keys(r.sources).map(function (k) { return opt(k, r.sources[k], SAB.source); }).join('') + '</select>' +
        '<select id="sab-st" aria-label="Status">' + opt('', 'Semua status', SAB.status) + Object.keys(r.statusLabels).map(function (k) { return opt(k, UI.label('content', k), SAB.status); }).join('') + '</select>' +
        '<select id="sab-lv" aria-label="Tahap">' + opt('', 'SR dan SM', SAB.level) + opt('SR', 'Sekolah Rendah', SAB.level) + opt('SM', 'Sekolah Menengah', SAB.level) + '</select>', (SAB.source ? 1 : 0) + (SAB.status ? 1 : 0) + (SAB.level ? 1 : 0)) +
        '<p class="small muted">' + r.rows.length + ' item</p>' + UI.table({ caption: 'Kandungan bank', rows: r.rows, empty: 'Tiada item bagi penapis ini.', primary: function (x) { saBankItem(x.id); }, label: function (x) { return x.code; },
          mob: function (x) { return { t: esc(x.title), s: [esc(x.practice), esc(SRC_SHORT[x.src] || x.srcLabel)], b: UI.badge('content', x.status) }; }, cols: [
          { label: 'Tajuk', w: 34, html: function (x) { return UI.cell('<span class="clamp2" title="' + esc(x.title) + '">' + esc(x.title) + '</span>', '<span class="pcode">' + esc(x.code) + '</span>'); } },
          { label: 'Sumber', w: 15, prio: 2, html: function (x) { return esc(x.srcLabel); } },
          { label: 'Tahap · Amalan', w: 18, prio: 3, html: function (x) { return UI.cell(esc(x.level) + ' ' + esc(x.grade), esc(x.practice)); } },
          { label: 'Status', w: 20, html: function (x) { return UI.badge('content', x.status) + (x.corrections ? ' <span class="badge">' + x.corrections + ' pembetulan</span>' : ''); } },
          { label: 'Versi', num: true, prio: 2, html: function (x) { return esc(x.version); } }],
          actions: function (x) { return [{ label: 'Buka item', run: function () { saBankItem(x.id); } }]; } }) + '</div>');
      bindSaTabs();
      var re = function () { saBankPage(); };
      var qT; $('#sab-q').oninput = function (e) { clearTimeout(qT); qT = setTimeout(function () { SAB.q = e.target.value; re(); }, 400); };
      $('#sab-src').onchange = function (e) { SAB.source = e.target.value; re(); };
      $('#sab-st').onchange = function (e) { SAB.status = e.target.value; re(); };
      $('#sab-lv').onchange = function (e) { SAB.level = e.target.value; re(); };
      $('#sab-flag').onclick = function () {
        saConfirm(r.showUnreviewed ? { title: 'Sembunyikan kandungan Belum disemak?', body: 'Sembunyikan kandungan KARIS berstatus Belum disemak daripada semua guru? Item Diterbitkan kekal dipaparkan.', ok: 'Ya, sembunyikan' }
          : { title: 'Papar kandungan Belum disemak?', body: 'Papar kandungan KARIS berstatus Belum disemak kepada semua guru (dengan lencana "Belum disemak")?', ok: 'Ya, papar' }, function () {
          return call('admin.content.flag', { value: !r.showUnreviewed }, { write: true }).then(function (x) { if (x.ok) { toast('Tetapan dikemas kini.'); re(); } return x; });
        });
      };
    });
  }
  function saBankItem(id) {
    call('admin.content.get', { type: SAB.type, id: id }).then(function (r) {
      if (!r.ok) return toast(r.message || 'Ralat.');
      var it = r.item, karis = it.src === 'KARIS_CONTENT', ws = SAB.type === 'WS';
      var body = ws ? '<div class="bk-kvs">' + kv('Objektif', esc(it.objective), true) + kv('Arahan murid', esc(it.studentInstructions), true) + kv('Panduan guru', esc(it.teacherGuide), true) + '</div>' + wsSheetHtml(it)
        : actBodyHtml({ item: it, gradeLabel: (it.level === 'SM' ? 'Tingkatan ' : 'Tahun ') + it.grade, practice: null, officialNote: '', positionNote: it.positionNote, related: [], sa: true });
      openModal('<h2>' + esc(it.code) + ' — ' + esc(it.title) + '</h2><p>' + srcBadge(it) + ' ' + UI.badge('content', it.status) + ' <span class="small muted">versi ' + esc(it.version) + '</span></p>' +
        (karis && r.missing.length ? '<div class="alert warn">Medan wajib belum lengkap untuk Diterbitkan: ' + esc(r.missing.join(', ')) + '</div>' : '') +
        '<div class="toolbar"><div class="acts">' + (karis ? '<button class="btn sm" id="sai-edit">Sunting</button><button class="btn sm primary" id="sai-rev">Rekod semakan</button>' : '') +
        (!ws && !karis ? '<button class="btn sm" id="sai-spell">Rekod pembetulan ejaan</button>' : '') +
        (it.status !== 'RETIRED' ? '<button class="btn sm danger" id="sai-arc">Arkib</button>' : '') + '<span class="flex1"></span><button class="btn sm" id="sai-x">Tutup</button></div></div>' +
        '<div class="sa-item-body">' + body + '</div>' +
        (it.textSource && it.textSource.length ? '<h3 class="mt12">Pembetulan ejaan direkod</h3><ul class="small">' + it.textSource.map(function (t) { return '<li>' + esc(t.field) + ': asal "' + esc(t.original) + '"' + (t.from ? ' (' + esc(t.from) + ' → ' + esc(t.to) + ')' : '') + (t.note ? ' — ' + esc(t.note) : '') + '</li>'; }).join('') + '</ul>' : '') +
        '<h3 class="mt12">Sejarah semakan</h3>' + (r.reviews.length ? '<ul class="small">' + r.reviews.map(function (x) { return '<li>' + esc(x.date || fmtTs(x.at)) + ' · ' + esc(x.toLabel) + ' · ' + esc(x.reviewer) + ' (v' + esc(x.version) + ')' + (x.comments ? ' — ' + esc(x.comments) : '') + '</li>'; }).join('') + '</ul>' : '<p class="small muted">Belum ada semakan.</p>') +
        '<h3 class="mt12">Versi terdahulu</h3>' + (r.versions.length ? '<ul class="small">' + r.versions.map(function (x) { return '<li>v' + esc(x.version) + ' · ' + esc(fmtTs(x.at)) + ' · ' + esc(x.note) + '</li>'; }).join('') + '</ul>' : '<p class="small muted">Tiada.</p>'), true);
      $('#sai-x').onclick = closeModal;
      var after = function (x, msg) { if (x.ok) { toast(msg); closeModal(); saBankPage(); } return x; };
      if ($('#sai-edit')) $('#sai-edit').onclick = function () {
        var fields = ws ? [['title', 'Tajuk'], ['objective', 'Objektif'], ['studentInstructions', 'Arahan murid'], ['responseSpace', 'Ruang jawapan'], ['teacherGuide', 'Panduan guru'], ['followUpDiscussion', 'Perbincangan susulan']]
          : [['title', 'Tajuk'], ['objective', 'Objektif'], ['activityNote', 'Catatan Aktiviti (≤ 300, "Murid…")'], ['materials', 'Bahan'], ['teacherRole', 'Peranan guru'], ['studentEngagement', 'Penglibatan murid'],
            ['reflectionMethod', 'Kaedah refleksi'], ['observationFocus', 'Fokus pemerhatian'], ['followUp', 'Susulan'], ['basisReference', 'Rujukan asas']];
        openModal('<h2>Sunting ' + esc(it.code) + '</h2><p class="small muted">Suntingan mencipta versi kandungan baharu dan status kembali "Belum disemak". Versi lama disimpan.</p><form id="saef" novalidate><div class="form-alert hidden" role="alert"></div>' +
          fields.map(function (f) { return taField(f[0], f[1], it[f[0]], f[0] === 'title' ? 1 : 3); }).join('') + field({ name: 'note', label: 'Nota perubahan' }) +
          '<div class="modal-actions"><button type="button" class="btn" id="saef-x">Batal</button><button type="submit" class="btn primary">Simpan versi baharu</button></div></form>', true);
        $('#saef-x').onclick = closeModal;
        onSubmit($('#saef'), function (d, form) {
          var ch = {}; fields.forEach(function (f) { if (String(d[f[0]] || '') !== String(it[f[0]] || '')) ch[f[0]] = d[f[0]]; });
          return call('admin.content.save', { type: SAB.type, id: it.id, fields: ch, note: d.note, baseVersion: r.rowVersion }, { write: true }).then(function (x) { if (!x.ok) return showErrors(form, x); after(x, 'Versi ' + x.version + ' disimpan (Belum disemak).'); });
        });
      };
      if ($('#sai-rev')) $('#sai-rev').onclick = function () {
        openModal('<h2>Rekod semakan — ' + esc(it.code) + '</h2><form id="sarf" novalidate><div class="form-alert hidden" role="alert"></div>' +
          field({ name: 'status', label: 'Status', type: 'select', options: [{ value: 'DRAFT', label: 'Belum disemak' }, { value: 'REVIEWED', label: 'Disemak' }, { value: 'PUBLISHED', label: 'Diterbitkan' }], value: it.status === 'RETIRED' ? 'DRAFT' : it.status }) +
          field({ name: 'reviewerName', label: 'Nama penyemak' }) + field({ name: 'reviewDate', label: 'Tarikh semakan', type: 'date', value: new Date().toISOString().slice(0, 10) }) +
          taField('comments', 'Ulasan', '', 3, 2000) + '<div class="modal-actions"><button type="button" class="btn" id="sarf-x">Batal</button><button type="submit" class="btn primary">Rekod</button></div></form>');
        $('#sarf-x').onclick = closeModal;
        onSubmit($('#sarf'), function (d, form) {
          return call('admin.content.review', Object.assign({ type: SAB.type, id: it.id, baseVersion: r.rowVersion }, d), { write: true }).then(function (x) { if (!x.ok) return showErrors(form, x); after(x, 'Status: ' + x.statusLabel + '.'); });
        });
      };
      if ($('#sai-arc')) $('#sai-arc').onclick = function () {
        saConfirm({ title: 'Arkib kandungan?', body: 'Arkib ' + it.code + ' — ' + it.title + '? Item ini disembunyikan daripada semua guru serta-merta.', ok: 'Ya, arkib' }, function () {
          return call('admin.content.archive', { type: SAB.type, id: it.id, baseVersion: r.rowVersion }, { write: true }).then(function (x) { return after(x, 'Diarkib.'); });
        });
      };
      if ($('#sai-spell')) $('#sai-spell').onclick = function () {
        var opts = [{ value: 'title', label: 'Tajuk' }, { value: 'valueText', label: 'Nilai' }, { value: 'practiceTextOnPage', label: 'Amalan (teks halaman)' }, { value: 'focus', label: 'Fokus' }, { value: 'guidanceText', label: 'Bimbingan guru' }]
          .concat((it.situations || []).map(function (s) { return { value: 's' + s.n, label: 'Situasi ' + s.n }; }));
        openModal('<h2>Rekod pembetulan ejaan — ' + esc(it.code) + '</h2><p class="small muted">Satu perkataan sahaja. Teks asal modul disimpan dan dipaparkan dalam rekod.</p><form id="sasf" novalidate><div class="form-alert hidden" role="alert"></div>' +
          field({ name: 'field', label: 'Medan', type: 'select', options: opts }) + '<div class="grid2">' + field({ name: 'from', label: 'Perkataan asal' }) + field({ name: 'to', label: 'Perkataan betul' }) + '</div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="sasf-x">Batal</button><button type="submit" class="btn primary">Rekod</button></div></form>');
        $('#sasf-x').onclick = closeModal;
        onSubmit($('#sasf'), function (d, form) {
          var send = function () { return call('admin.content.spellfix', Object.assign({ id: it.id, baseVersion: r.rowVersion }, d), { write: true }).then(function (x) { if (!x.ok) return showErrors(form, x); after(x, 'Pembetulan ejaan direkod (v' + x.version + ').'); }); };
          if (!d.from || !d.to) return send();
          return UI.confirm({ title: 'Rekod pembetulan ejaan?', body: 'Tukar "' + d.from + '" kepada "' + d.to + '" dalam ' + it.code + '? Versi kandungan baharu dicipta dan dipaparkan kepada guru; teks asal modul disimpan.', ok: 'Ya, rekod', danger: false })
            .then(function (ok) { return ok ? send() : undefined; });
        });
      };
    });
  }

  // ------------------------------------------------------------ 6C-C4: tarikh dalam BM bagi semua medan tarikh
  // Kawalan tarikh asli memaparkan format mengikut bahasa peranti/pelayar (tidak boleh dipaksa); teks BM dipaparkan di bawahnya.
  var DOW_FULL = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'];
  function dateMsText(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return '';
    var p = v.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return DOW_FULL[d.getUTCDay()] + ', ' + p[2] + ' ' + MONTHS_MS[p[1] - 1] + ' ' + p[0];
  }
  function dateHints(root) {
    $all('input[type=date]', root || document).forEach(function (el) {
      if (el.closest('table')) return; // jadual takwim SA: lajur sempit
      var h = el.nextElementSibling;
      if (!h || !h.classList.contains('date-ms')) { h = document.createElement('span'); h.className = 'date-ms'; h.setAttribute('aria-hidden', 'true'); el.insertAdjacentElement('afterend', h); }
      var t = dateMsText(el.value); if (h.textContent !== t) h.textContent = t;
    });
  }
  ['input', 'change'].forEach(function (ev) { document.addEventListener(ev, function (e) { if (e.target && e.target.type === 'date') dateHints(e.target.parentNode); }, true); });
  var dhRaf = 0;
  if (window.MutationObserver) new MutationObserver(function () { if (!dhRaf) dhRaf = requestAnimationFrame(function () { dhRaf = 0; dateHints(document); }); }).observe(document.body, { childList: true, subtree: true });

  // ------------------------------------------------------------ Modal
  var modalPrev = null;
  // 6C-E: klik di luar atau Esc = Batal (tidak pernah mencetuskan Ya). Isian diubah → "Buang perubahan?" dahulu.
  // Fokus papan kekunci terperangkap dalam pop-up dan kembali ke butang asal selepas ditutup.
  var modalDirty = false, modalAsking = false;
  function modalOpen() { var r = $('#modal-root'); return !!(r && r.firstChild); }
  function modalDismiss() {
    if (!modalOpen() || modalAsking || UI.isDialogOpen()) return;
    var cancel = function () {
      var b = $all('#modal-root .modal-actions .btn').filter(function (x) { return !x.classList.contains('primary') && !x.classList.contains('danger') && x.type !== 'submit'; })[0];
      if (b) b.click(); else closeModal();
    };
    if (!modalDirty) return cancel();
    modalAsking = true;
    UI.confirm({ title: 'Buang perubahan?', body: 'Perubahan dalam pop-up ini belum disimpan dan akan hilang.', ok: 'Buang perubahan', cancel: 'Kembali' }).then(function (ok) {
      modalAsking = false;
      if (ok) { modalDirty = false; cancel(); } else { var f = $('#modal-root .modal input, #modal-root .modal textarea, #modal-root .modal select, #modal-root .modal button'); if (f) f.focus(); }
    });
  }
  document.addEventListener('keydown', function (e) {
    if (!modalOpen() || UI.isDialogOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); modalDismiss(); return; }
    if (e.key === 'Tab') {
      var f = $all('#modal-root .modal a[href], #modal-root .modal button, #modal-root .modal input, #modal-root .modal select, #modal-root .modal textarea, #modal-root .modal [tabindex]:not([tabindex="-1"])')
        .filter(function (x) { return !x.disabled && x.tabIndex >= 0 && x.offsetParent !== null; });
      if (!f.length) return;
      var a = f[0], z = f[f.length - 1], cur = document.activeElement, inside = cur && cur.closest && cur.closest('#modal-root .modal');
      if (!inside) { e.preventDefault(); (e.shiftKey ? z : a).focus(); }
      else if (e.shiftKey && cur === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && cur === z) { e.preventDefault(); a.focus(); }
    }
  });
  ['input', 'change'].forEach(function (ev) { document.addEventListener(ev, function (e) { if (e.target && e.target.closest && e.target.closest('#modal-root .modal')) modalDirty = true; }, true); });
  document.addEventListener('mousedown', function (e) { if (modalOpen() && e.target && e.target.classList && e.target.classList.contains('modal-bg') && e.target.closest('#modal-root')) modalDismiss(); });
  function openModal(html, wide, cls) {
    var root = $('#modal-root');
    if (!root.firstChild) modalPrev = document.activeElement;
    modalDirty = false;
    root.innerHTML = '<div class="modal-bg' + (cls ? ' ' + cls : '') + '"><div class="modal' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '') + '" role="dialog" aria-modal="true">' + html + '</div></div>'; UI.fitLabels(root);
    var first = $('.modal input, .modal button', root); if (first) first.focus({ preventScroll: true }); var mb = $('.modal', root); if (mb) mb.scrollTop = 0;
  }
  function closeModal() { $('#modal-root').innerHTML = ''; modalDirty = false; var p = modalPrev; modalPrev = null; if (p && p.focus && document.contains(p)) p.focus(); }
  /** Kumpulan butang halaman. Desktop: seperti biasa (sebaris). Telefon (≤ 600 px, CSS): main lebar penuh; selebihnya satu baris lebar sama; yang jarang dalam "⋯".
   *  list = [{ id, label, rare, risky, cls }]; butang yang jarang kekal dalam DOM (tersembunyi di telefon) supaya pengendali (#id) sama. */
  function acts(main, list) {
    list = (list || []).filter(Boolean); if (!main && !list.length) return '';
    var rare = list.filter(function (x) { return x.rare; }), vis = list.length - rare.length;
    return '<div class="acts' + (main && !vis && rare.length ? ' solo' : '') + '">' + (main || '') + list.map(function (x) { return '<button type="button" class="btn sm ' + (x.cls || '') + (x.rare ? ' dk' : '') + '" id="' + x.id + '">' + esc(x.label) + '</button>'; }).join('') +
      (rare.length ? '<span class="ph">' + UI.menu(rare.map(function (x) { return { label: x.label, risky: !!x.risky, run: function () { var b = $('#' + x.id); if (b) b.click(); } }; }), '', { aria: 'Tindakan lain', cls: 'act-menu', inner: ACT_INNER }) + '</span>' : '') + '</div>';
  }
  /** Skrin yang menggunakan menu "Tindakan" di desktop: di telefon, tindakan dalam show (ID) menjadi butang dan bakinya dalam "⋯". */
  function actsMenu(main, more, show) {
    var pub = (more || []).filter(function (a) { return show.indexOf(a[0]) >= 0; }), rest = (more || []).filter(function (a) { return show.indexOf(a[0]) < 0; });
    if (!main && !(more || []).length) return '';
    return '<div class="acts' + (main && !pub.length && rest.length ? ' solo' : '') + '">' + main + (more && more.length ? '<span class="dk">' + actMenu(more) + '</span>' : '') +
      pub.map(function (a) { return '<button type="button" class="btn sm ph" data-px="' + a[0] + '">' + esc(a[1]) + '</button>'; }).join('') +
      (rest.length ? '<span class="ph">' + UI.menu(rest.map(function (a) { return { label: a[1], risky: !!a[2], run: function () { var b = $('#' + a[0]); if (b) b.click(); } }; }), '', { aria: 'Tindakan lain', cls: 'act-menu', inner: ACT_INNER }) + '</span>' : '') + '</div>';
  }
  var ACT_INNER = '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-px]'), t = b && $('#' + b.dataset.px); if (t) t.click(); });
  /** 6C: menu "Tindakan" — more = [[id, label, risky]]. Butang asal disimpan tersembunyi supaya pengendali (#id) kekal sama. */
  function actMenu(more) {
    if (!more || !more.length) return '';
    return UI.menu(more.map(function (a) { return { label: a[1], risky: !!a[2], run: function () { var b = $('#' + a[0]); if (b) b.click(); } }; }), '', { aria: 'Tindakan', cls: 'act-menu', inner: 'Tindakan <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16"><path d="M7 10l5 5 5-5z"/></svg>' }) +
      '<span hidden>' + more.map(function (a) { return '<button type="button" id="' + a[0] + '" tabindex="-1">' + esc(a[1]) + '</button>'; }).join('') + '</span>';
  }
  /** 6B-b (tambahan 2, perkara 4): pengesahan SA — pop-up Ya/Batal (Batal difokus) menggantikan medan sebab. AUDIT merekod siapa/apa/bila. */
  function saConfirm(o, run) {
    return UI.confirm(o).then(function (ok) {
      if (!ok) return;
      return run().then(function (res) { if (res && !res.ok) toast(res.message || (res.errors && Object.keys(res.errors).map(function (k) { return res.errors[k]; }).join(' ')) || 'Ralat.'); return res; });
    });
  }
  /** Sebab guru (cth. "Tidak dilaksanakan") — kekal; BUKAN tindakan SA. */
  function reasonModal(title, submit) {
    openModal('<h2>' + esc(title) + '</h2><form id="rf" novalidate><div class="form-alert hidden" role="alert"></div>' + field({ name: 'reason', label: 'Sebab (wajib, direkod dalam audit)' }) +
      '<div class="modal-actions"><button type="button" class="btn" id="rcancel">Batal</button><button type="submit" class="btn primary">Sahkan</button></div></form>');
    $('#rcancel').onclick = closeModal;
    onSubmit($('#rf'), function (d, form) {
      return submit(d.reason).then(function (res) { if (res && !res.ok) showErrors(form, res); else if ($('#rf')) closeModal(); });
    });
  }

  // ------------------------------------------------------------ PWA: pemasangan, luar talian, service worker
  var deferredInstall = null;
  function bindInstall() {
    var b = $('#install-btn'); if (!b) return;
    b.onclick = function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function () { deferredInstall = null; $all('#install-btn, #install-wrap').forEach(function (x) { x.classList.add('hidden'); }); });
    };
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferredInstall = e; window.__karisInstallable = true; // dibaca oleh semakan QA (kriteria pemasangan Chrome)
    $all('#install-btn, #install-wrap').forEach(function (x) { x.classList.remove('hidden'); });
  });
  window.addEventListener('appinstalled', function () { deferredInstall = null; toast('KARIS telah dipasang.'); });
  function netBanner() { var o = $('#offline'); if (o) o.classList.toggle('hidden', navigator.onLine !== false); }
  window.addEventListener('online', netBanner); window.addEventListener('offline', netBanner); netBanner();
  // Versi baharu: service worker memaklumkan halaman; halaman dimuat semula sendiri apabila selamat (tiada isian, dialog atau simpanan yang belum selesai).
  // Sekali sahaja bagi setiap versi (karis.rl) supaya tidak berulang. Skrin semasa dibuka semula (karis.go).
  var UPD = { v: '', at: Date.now(), act: 0, reg: null, chk: 0 };
  function updSafe() {
    var idle = Date.now() - UPD.act;
    if (WQ.pending || Q.tolak().length || $('#print-root iframe')) return false;
    if (S.token && $('#shell')) return !pageBusy() && !$('.rowmenu') && (Date.now() - UPD.at < 15000 || document.hidden || idle > 15000);
    if (!$('#app form')) return true;
    if (!$all('#app form input').some(function (x) { return x.type !== 'checkbox' && x.value; })) return true;
    return !!$('#login') && !$('#login').classList.contains('hidden') && idle > 30000; // pengisian automatik pelayar; borang lain tidak diganggu
  }
  function updReload(route) {
    if (!UPD.v || load('karis.rl') === UPD.v) return false;
    store('karis.rl', UPD.v);
    if (load('karis.rl') !== UPD.v) return false; // storan disekat: elak gelung
    if (S.token && route) store('karis.go', CHILD[route] || route);
    location.reload(); return true;
  }
  function updTry() { if (UPD.v && updSafe()) updReload(S.route); }
  /** Skrin yang dibuka sebelum muat semula versi baharu (sekali guna). */
  function updRoute(def) { var r = load('karis.go'); if (!r) return def; store('karis.go', null); return S.nav.some(function (m) { return m.route === r && m.state === 'OPEN'; }) ? r : def; }
  ['pointerdown', 'keydown', 'input'].forEach(function (ev) { document.addEventListener(ev, function () { UPD.act = Date.now(); }, { capture: true, passive: true }); });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (!e.data || e.data.type !== 'karis-update') return;
      if (e.ports && e.ports[0]) e.ports[0].postMessage('ok');
      if (e.data.v !== CFG.APP_VERSION) { UPD.v = String(e.data.v); updTry(); }
    });
    setInterval(updTry, 5000);
    var updCheck = function () { if (UPD.reg && Date.now() - UPD.chk > 300000 && navigator.onLine !== false) { UPD.chk = Date.now(); UPD.reg.update().catch(function () {}); } };
    document.addEventListener('visibilitychange', function () { if (document.hidden) updTry(); else updCheck(); });
    setInterval(updCheck, 1800000);
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).then(function (r) { UPD.reg = r; UPD.chk = Date.now(); }).catch(function () { /* PWA tanpa SW tetap berfungsi dalam talian */ }); });
  }
  if (CFG.ENV !== 'PROD') { var rb = $('#env-ribbon'); rb.textContent = CFG.ENV + ' · data rekaan'; rb.classList.remove('hidden'); }

  // ------------------------------------------------------------ Mula
  var saved = load('karis.t'), kept = lsGet(DEV_KEEP);
  if (saved) resumeTab(saved); else if (kept && /^[0-9a-f]{64}$/.test(kept.t)) startKept(kept); else renderLogin();
  setTimeout(revFlush, 3000);
  function resumeTab(t) { S.token = t; S.lastAct = Date.now(); rcTok(); app.innerHTML = '<div class="boot">' + UI.skeleton(4) + '</div>'; refreshSession(); }
})();
