/**
 * KARIS — baris gilir simpanan (P3: simpan di latar). Logik sahaja: tiada DOM, tiada storan; data berada dalam memori tab ini sahaja.
 *
 * Dua jenis simpanan berkongsi SATU turutan:
 *  - bg: skrin sudah menunjukkan "Disimpan". Talian gagal → dicuba semula sehingga berjaya (2, 5, 15, 30, 60 s, kemudian setiap minit). Pelayan menolak →
 *    masuk senarai `tolak` dan kekal di situ sehingga guru memilih (cuba semula, buka semula atau buang). Tiada kehilangan senyap.
 *  - tunggu: guru menunggu jawapan pelayan (padam, Lengkap, Muktamad, dan lain-lain). Hasil dipulangkan sekali, seperti biasa.
 * Penghantaran semula menggunakan opId yang sama dan ID rekod daripada peranti, jadi pelayan tidak mencipta rekod kedua.
 */
(function () {
  'use strict';
  var ULANG = /^(NETWORK|OFFLINE|TIMEOUT|SERVER_UNAVAILABLE|LOCK_TIMEOUT|MAINTENANCE|LATER)$/, TAHAN = /^(SESSION_EXPIRED|PRIVACY_REQUIRED|MUST_CHANGE_PASSWORD)$/;
  var JEDA = [2000, 5000, 15000, 30000, 60000], KELOMPOK = 10;

  /**
   * o: hantar(action, payload, tok, opId, bg) → Promise<jawapan> (tidak pernah reject); uid(); ubah() dipanggil setiap kali keadaan berubah;
   *    tahan(jawapan) dipanggil apabila sesi, notis atau kata laluan menghentikan baris gilir; kini() masa ms; jam(fn, ms) dan batalJam(id).
   */
  window.KarisGilir = function (o) {
    var L = [], T = [], V = {}, hantar = [], jam = null, sekat = false, ditahan = false, siri = 0;
    var kini = o.kini || Date.now, mula = o.jam || function (f, ms) { return setTimeout(f, ms); }, henti = o.batalJam || clearTimeout;
    function ubah() { o.ubah(); }
    function selesai(it, res) { var f = it.ok1; it.ok1 = []; f.forEach(function (x) { x(res); }); }
    function panggil(f, res) { if (f) try { f(res); } catch (e) { setTimeout(function () { throw e; }, 0); } }
    function rujuk(it, id) { return !!id && JSON.stringify(typeof it.p === 'function' ? {} : it.p).indexOf(id) >= 0; }

    /** Muatan yang dihantar: nombor versi terkini yang diketahui daripada simpanan sendiri. Versi peranti lain tidak pernah diteka. */
    function muatan(it) {
      if (typeof it.p === 'function') return it.p();
      var p = Object.assign({}, it.p), f = it.vf;
      if (it.id && !it.nid && f) p[f] = Math.max(Number(p[f]) || 0, V[it.id] || 0);
      return p;
    }
    /** Suntingan baharu menggantikan suntingan sama yang belum dihantar. Rekod yang belum dicipta kekal sebagai satu ciptaan. */
    function gabung(lama, baru) {
      if (lama.nid) { var p = Object.assign({}, lama.p, baru.p); if (baru.idf) delete p[baru.idf]; if (baru.vf) delete p[baru.vf]; lama.p = p; }
      else lama.p = baru.p;
      ['onOk', 'onTolak', 'label', 'buka', 'isi', 'buang'].forEach(function (k) { if (baru[k] !== undefined) lama[k] = baru[k]; });
      lama.op = ''; lama.cuba = 0; lama.ok1 = lama.ok1.concat(baru.ok1);
      return lama;
    }

    /**
     * x: action, p (objek; atau fungsi bagi simpanan "tunggu"), tok, bg, dan bagi bg: key (rekod), id (ID rekod), nid (UUID jika rekod baharu), idf/vf (nama medan ID dan versi),
     *    label, isi (teks yang ditaip, untuk disalin jika ditolak), onOk, onTolak, buka, buang. Pulang janji: jawapan pelayan (bg: jawapan akhir pertama).
     */
    function tolakMasuk(x) {
      var it = Object.assign({ no: ++siri, at: kini(), cuba: 0, ralat: 0, op: '', dihantar: false, ok1: [] }, x);
      var janji = new Promise(function (r) { it.ok1.push(r); });
      if (!it.bg && (sekat || ditahan)) { selesai(it, { ok: false, code: 'QUEUE', message: 'Perubahan terdahulu belum sampai ke pelayan. Tunggu sehingga sambungan pulih, kemudian cuba lagi.' }); return janji; }
      if (it.bg && it.key) {
        var t = T.filter(function (y) { return y.key === it.key && y.action === it.action; })[0];
        if (t) { T.splice(T.indexOf(t), 1); delete t.res; t.dihantar = false; gabung(t, it); L.push(t); ubah(); jalan(); return janji; } // suntingan baharu mengambil alih yang ditolak
        var s = L.filter(function (y) { return y.bg && y.key === it.key && y.action === it.action && !y.dihantar; }).pop();
        // Digabungkan hanya jika tiada tindakan lain bagi rekod ini selepasnya (turutan kekal).
        if (s && !L.slice(L.indexOf(s) + 1).some(function (y) { return !y.bg || y.id === it.id; })) { gabung(s, it); ubah(); return janji; }
      }
      L.push(it); ubah(); jalan();
      return janji;
    }

    function buangJam() { if (jam) { henti(jam); jam = null; } }
    function jalan() {
      if (hantar.length || ditahan || jam || !L.length) return;
      var it = L[0], K = [it];
      if (it.bg && it.action === 'sum.save') for (var i = 1; i < L.length && K.length < KELOMPOK && L[i].bg && L[i].action === 'sum.save' && L[i].tok === it.tok; i++) {
        if (K.some(function (y) { return y.key === L[i].key; })) break; // rekod yang sama: simpanan kedua memerlukan versi daripada yang pertama
        K.push(L[i]);
      }
      hantar = K; K.forEach(function (y) { if (!y.op) y.op = o.uid(); y.dihantar = true; y.mula = kini(); });
      ubah();
      var janji;
      if (K.length > 1) janji = o.hantar('sum.saveMany', { items: K.map(function (y) { return { op: y.op, p: muatan(y) }; }) }, it.tok, o.uid(), true)
        .then(function (r) { return r && r.ok && Array.isArray(r.results) ? K.map(function (y, i) { return r.results[i] || { ok: false, code: 'LATER' }; }) : K.map(function () { return r; }); });
      else janji = o.hantar(it.action, muatan(it), it.tok, it.op, it.bg).then(function (r) { return [r]; });
      janji.then(null, function () { return K.map(function () { return { ok: false, code: 'NETWORK' }; }); }).then(function (R) { terima(K, R); });
    }

    function keluar(it) { var i = L.indexOf(it); if (i >= 0) L.splice(i, 1); return i >= 0; }
    function terima(K, R) {
      if (hantar !== K) return; // baris gilir telah dibuang semasa menunggu
      hantar = [];
      var ulang = false, tunda = null, siap = [];
      K.forEach(function (it, i) {
        var r = R[i] || { ok: false, code: 'NETWORK' };
        if (!it.bg) { keluar(it); if (r.ok) sekat = false; siap.push([it, r]); return; }
        if (r.ok) {
          sekat = false; keluar(it); if (it.id && Number(r.version)) V[it.id] = Number(r.version);
          siap.push([it, r]); return;
        }
        if (TAHAN.test(r.code)) { tunda = r; return; }
        if (r.code === 'ERROR' && ++it.ralat < 3) { ulang = true; it.cuba++; return; }
        if (ULANG.test(r.code)) { if (r.code === 'LATER') it.op = ''; else { ulang = true; it.cuba++; it.sebab = r.code; } return; }
        ditolak(it, r); siap.push([it, r]);
      });
      if (tunda) { ditahan = true; buangJam(); lepasTunggu(); }
      else if (ulang && L.length) {
        sekat = true; lepasTunggu();
        jam = mula(function () { jam = null; jalan(); }, JEDA[Math.min(L[0].cuba, JEDA.length) - 1] || JEDA[0]);
      }
      siap.forEach(function (x) { selesai(x[0], x[1]); if (x[0].bg) panggil(x[1].ok ? x[0].onOk : x[0].onTolak, x[1]); });
      ubah(); if (tunda) o.tahan(tunda);
      jalan();
    }
    /** Talian tersekat: guru yang sedang menunggu jawapan diberitahu terus, bukan dibiarkan menunggu tanpa had. */
    function lepasTunggu() {
      L.filter(function (y) { return !y.bg; }).forEach(function (y) { keluar(y); selesai(y, { ok: false, code: 'QUEUE', message: 'Perubahan terdahulu belum sampai ke pelayan. Tindakan ini belum dibuat. Cuba lagi apabila sambungan pulih.' }); });
    }
    /** Ditolak: keluarkan rekod ini dan semua simpanan yang bergantung kepadanya, supaya simpanan lain boleh diteruskan. */
    function ditolak(it, r) {
      var i = L.indexOf(it); if (i < 0) return; it.res = r; it.op = ''; it.dihantar = false; L.splice(i, 1);
      for (var j = i; j < L.length;) {
        var y = L[j];
        if (y.bg && y.key === it.key && y.action === it.action) { L.splice(j, 1); gabung(it, y); it.res = r; continue; }
        j++;
      }
      T.push(it);
      if (it.nid) L.filter(function (y) { return y.bg && rujuk(y, it.nid); }).forEach(function (y) {
        keluar(y); y.res = { ok: false, code: 'DEPEND', message: 'Rekod yang berkaitan belum disimpan.' }; y.op = ''; T.push(y);
      });
    }

    return {
      push: tolakMasuk,
      /** Bilangan yang belum disahkan pelayan; tunggu = simpanan yang guru sedang menunggu jawapannya. */
      n: function () { return L.length; }, tunggu: function () { return L.filter(function (y) { return !y.bg; }).length; },
      tolak: function () { return T.slice(); }, sekat: function () { return sekat || ditahan; }, ditahan: function () { return ditahan; }, sebab: function () { return L.length ? L[0].sebab || '' : ''; },
      /** Masa perubahan paling lama yang belum disahkan (bagi amaran apabila aplikasi dibuka semula). */
      sejak: function () { return L.concat(T).reduce(function (a, y) { return y.bg && (!a || y.at < a) ? y.at : a; }, 0); },
      bg: function () { return L.filter(function (y) { return y.bg; }).length; },
      ada: function (f) { return L.some(f); }, cari: function (key) { return L.concat(T).filter(function (y) { return y.key === key; }).pop() || null; },
      versi: function (id, v) { return Math.max(Number(v) || 0, V[id] || 0); },
      /** Talian pulih, telefon bangun atau tab dibuka semula: cuba sekarang, jangan tunggu jeda. */
      bangun: function () { if (jam) { buangJam(); jalan(); } },
      cubaSemula: function (it, v) {
        var i = T.indexOf(it); if (i < 0) return; T.splice(i, 1);
        if (v && it.id) V[it.id] = Number(v); // guru memilih versinya: versi semasa pelayan menjadi asas
        delete it.res; it.op = ''; it.cuba = 0; it.ralat = 0; it.dihantar = false; L.push(it);
        T.filter(function (y) { return y.res && y.res.code === 'DEPEND' && it.nid && rujuk(y, it.nid); }).forEach(function (y) { T.splice(T.indexOf(y), 1); delete y.res; y.dihantar = false; L.push(y); });
        ubah(); jalan();
      },
      buang: function (it) {
        var i = T.indexOf(it); if (i < 0) return; T.splice(i, 1);
        if (it.nid) T.filter(function (y) { return rujuk(y, it.nid); }).forEach(function (y) { T.splice(T.indexOf(y), 1); }); // bergantung pada rekod yang dibuang
        panggil(it.buang, it.res); ubah();
      },
      /** Sesi tamat: simpan dalam memori, hantar semula selepas guru yang SAMA log masuk. */
      tahan: function () { if (!L.length && !T.length) return; ditahan = true; buangJam(); hantar = []; lepasTunggu(); ubah(); },
      sambung: function (tok) { ditahan = false; sekat = false; L.concat(T).forEach(function (y) { y.tok = tok; }); L.forEach(function (y) { y.cuba = 0; }); buangJam(); ubah(); jalan(); },
      kosong: function () { buangJam(); L = []; T = []; V = {}; hantar = []; sekat = false; ditahan = false; ubah(); }
    };
  };
})();
