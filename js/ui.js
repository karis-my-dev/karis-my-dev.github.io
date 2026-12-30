/**
 * KARIS — komponen paparan dikongsi (Iterasi 5B, Blueprint 16): jadual/kad responsif, menu tindakan baris,
 * dialog pengesahan seragam, lencana status BM, format tarikh tunggal (Asia/Kuala_Lumpur), nama sekolah.
 * Paparan sahaja: tiada logik kebenaran, tiada storan, tiada panggilan pelayan.
 */
(function () {
  'use strict';
  function esc(v) { return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ------------------------------------------------------------ Tarikh dan masa (PD-5B-1)
  var MON = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];
  var TZ = 'Asia/Kuala_Lumpur';
  var fmtParts;
  try { fmtParts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } catch (e) { fmtParts = null; }
  /** Bahagian tarikh/masa KL: { y, m, d, H, M } atau null. Tarikh sahaja (YYYY-MM-DD) TIDAK ditukar zon. */
  function parts(v) {
    if (v === undefined || v === null || v === '') return null;
    var s = String(v), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return { y: +m[1], m: +m[2], d: +m[3], H: null, M: null };
    var dt = v instanceof Date ? v : new Date(s);
    if (isNaN(dt.getTime())) return null;
    if (fmtParts) {
      var o = {}; fmtParts.formatToParts(dt).forEach(function (p) { o[p.type] = p.value; });
      return { y: +o.year, m: +o.month, d: +o.day, H: +o.hour % 24, M: +o.minute };
    }
    var k = new Date(dt.getTime() + 8 * 3600000); // KL = UTC+8 tetap (tiada waktu jimat siang)
    return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate(), H: k.getUTCHours(), M: k.getUTCMinutes() };
  }
  /** "17 Dis 2026"; nilai tidak sah dipulangkan asal; kosong → "-". */
  function date(v) { var p = parts(v); if (!p) return v ? String(v) : '-'; return p.d + ' ' + MON[p.m - 1] + ' ' + p.y; }
  /** "5:07 ptg" (12 jam; 00:00–11:59 pg, 12:00–23:59 ptg). */
  function time(H, M) { return ((H % 12) || 12) + ':' + (M < 10 ? '0' : '') + M + ' ' + (H < 12 ? 'pg' : 'ptg'); }
  /** "17 Dis 2026, 5:07 ptg"; tarikh sahaja → "17 Dis 2026". */
  function dateTime(v) { var p = parts(v); if (!p) return v ? String(v) : '-'; return date(v) + (p.H === null ? '' : ', ' + time(p.H, p.M)); }

  // ------------------------------------------------------------ Lencana status (peta tunggal; label daripada kod pelayan)
  // Warna: ok hijau · warn kuning · err merah lembut · info ungu · '' kelabu
  var STATUS = {
    account: { ACTIVE: ['Aktif', 'ok'], DEACTIVATED: ['Dinyahaktif', 'err'], DELETING: ['Sedang dipadam', 'warn'], LOCKED: ['Dikunci', 'warn'] },
    sub: { ACTIVE: ['Aktif', 'ok'], UPCOMING: ['Belum bermula', 'warn'], EXPIRED: ['Tamat', ''], SUSPENDED: ['Digantung', 'err'], NONE: ['Tiada langganan', ''], CANCELLED: ['Dibatalkan', ''], REPLACED: ['Diganti', ''], PENDING: ['Menunggu kelulusan akaun', 'warn'] },
    pay: { AWAITING_PROOF: ['Menunggu bukti', 'warn'], PENDING: ['Menunggu semakan', 'warn'], APPROVED: ['Diluluskan', 'ok'], REJECTED: ['Ditolak', 'err'], CANCELLED: ['Dibatalkan', ''], EXPIRED: ['Luput', ''], VOID: ['Kelulusan dibatalkan', 'err'] },
    form: { DRAFT: ['Draf', ''], COMPLETE: ['Lengkap', 'ok'], NOT_IMPLEMENTED: ['Tidak dilaksanakan', 'warn'] },
    plan: { DRAFT: ['Draf', 'warn'], FINAL: ['Muktamad', 'ok'], SUPERSEDED: ['Diganti', ''] },
    content: { DRAFT: ['Belum disemak', 'warn'], REVIEWED: ['Disemak', 'info'], PUBLISHED: ['Diterbitkan', 'ok'], RETIRED: ['Diarkib', ''] },
    'class': { ACTIVE: ['Aktif', 'ok'], ARCHIVED: ['Diarkib', ''] },
    school: { ACTIVE: ['Aktif', 'ok'], UNVERIFIED: ['Belum disahkan', 'warn'], REJECTED: ['Ditolak', 'err'], MERGED: ['Digabung', ''], INACTIVE: ['Tidak aktif', ''] },
    outcome: { SUCCESS: ['Berjaya', 'ok'], DENIED: ['Ditolak', 'err'], ERROR: ['Gagal', 'err'], FAILED: ['Gagal', 'err'], FAILURE: ['Gagal', 'err'] },
    role: { TEACHER: ['Guru', ''], SUPER_ADMIN: ['Super Admin', 'info'] },
    backupKind: { DAILY: ['Harian', ''], MANUAL: ['Manual', ''], POST_PURGE: ['Selepas pemadaman', ''] },
    backupResult: { SUCCESS: ['Berjaya', 'ok'], FAILED: ['Gagal', 'err'], ERROR: ['Gagal', 'err'], RUNNING: ['Sedang berjalan', 'warn'] },
    purgeRun: { RUNNING: ['Sedang berjalan', 'warn'], COMPLETED: ['Selesai', 'ok'], COMPLETED_WITH_ERRORS: ['Selesai dengan ralat', 'err'] },
    purgeTrigger: { SCHEDULED: ['Berjadual', ''], MANUAL: ['Manual', ''], TIME: ['Berjadual', ''] },
    payment: { true: ['Dibuka', 'ok'], false: ['Ditutup', 'warn'] }
  };
  function label(domain, code) { var m = STATUS[domain] && STATUS[domain][code]; return m ? m[0] : (code === undefined || code === null || code === '' ? '-' : String(code)); }
  function badge(domain, code, extra) {
    var m = STATUS[domain] && STATUS[domain][code];
    if (!m && code && window.KARIS_CONFIG && window.KARIS_CONFIG.ENV === 'DEV' && window.console) console.warn('KARIS: kod status tidak dipetakan', domain, code);
    return '<span class="badge ' + (m ? m[1] : '') + '">' + esc(m ? m[0] : code) + (extra ? ' ' + esc(extra) : '') + '</span>';
  }

  // ------------------------------------------------------------ Nama sekolah (PD-5B-2: skrin sahaja; nama asal dalam title)
  var KEEP = ['SK', 'SMK', 'SJK', 'SJKC', 'SJKT', 'SR', 'SM', 'SMA', 'SMKA', 'SABK', 'SBP', 'MRSM', 'KAFA', 'KV', 'LKTP', 'FELDA', 'FELCRA', 'RISDA', 'RKT', 'SMJK', 'SMT', 'SMV', 'SRA', 'SRK', 'SRJK', 'SKM', 'SPK', 'PPKI', 'KPM', 'JKR', 'ATM', 'TLDM', 'TUDM', 'POLIS', 'KG', 'JLN', 'BT', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'];
  function tword(w) {
    if (!w) return w;
    if (/^\(.*\)$/.test(w) || /\d/.test(w)) return w;                     // (C), (T), (M), (REKAAN), nombor
    var core = w.replace(/[^A-Za-z(]/g, '').replace(/\(.*$/, '');
    if (KEEP.indexOf(core.toUpperCase()) >= 0 && core === core.toUpperCase()) return w; // SJK(C), SMK, KAFA …
    return w.toLowerCase().replace(/(^|[-'’\/.])([a-z])/g, function (_, a, b) { return a + b.toUpperCase(); });
  }
  function titleSchool(n) {
    n = String(n || '');
    if (!n || /[a-z]/.test(n)) return n; // hanya nama HURUF BESAR penuh ditukar
    return n.split(/(\s+)/).map(function (t) { return /^\s+$/.test(t) ? t : tword(t); }).join('');
  }
  /** Singkatan nama sekolah bagi ucapan dashboard DI TELEFON sahaja. Turutan penting: awalan lebih panjang dahulu. Awalan lain tidak disingkatkan. */
  var SCH_AB = [['SEKOLAH MENENGAH KEBANGSAAN AGAMA', 'SMKA'], ['SEKOLAH MENENGAH JENIS KEBANGSAAN', 'SMJK'], ['SEKOLAH MENENGAH KEBANGSAAN', 'SMK'],
    ['SEKOLAH JENIS KEBANGSAAN (CINA)', 'SJK(C)'], ['SEKOLAH JENIS KEBANGSAAN (TAMIL)', 'SJK(T)'], ['SEKOLAH KEBANGSAAN', 'SK']];
  function abbrSchool(n) {
    n = String(n || '').replace(/\s+/g, ' ').trim(); var u = n.toUpperCase();
    for (var i = 0; i < SCH_AB.length; i++) if (u.indexOf(SCH_AB[i][0] + ' ') === 0) return SCH_AB[i][1] + n.slice(SCH_AB[i][0].length);
    return n;
  }
  /** HTML nama sekolah: huruf biasa, maks 2 baris, nama asal dalam title. */
  function school(n, cls) { return n ? '<span class="clamp2 ' + (cls || '') + '" title="' + esc(n) + '">' + esc(titleSchool(n)) + '</span>' : '-'; }

  // ------------------------------------------------------------ Sel
  function cell(main, sub, opts) {
    opts = opts || {};
    return '<span class="c-main' + (opts.clamp ? ' clamp2' : '') + '"' + (opts.title ? ' title="' + esc(opts.title) + '"' : '') + '>' + main + '</span>' +
      (sub ? '<span class="c-sub' + (opts.subNowrap ? ' nowrap' : '') + '">' + sub + '</span>' : '');
  }
  function clamp(text, n) { return '<span class="clamp' + (n || 2) + '" title="' + esc(text) + '">' + esc(text) + '</span>'; }

  // ------------------------------------------------------------ Keadaan seragam
  function skeleton(rows) {
    var r = ''; for (var i = 0; i < (rows || 4); i++) r += '<div class="sk-row"><span class="sk sk-a"></span><span class="sk sk-b"></span><span class="sk sk-c"></span></div>';
    return '<div class="skeleton section" role="status" aria-label="Memuatkan" aria-busy="true">' + r + '</div>';
  }
  function empty(text, actionHtml) { return '<div class="ui-empty" role="status"><p>' + esc(text || 'Tiada rekod.') + '</p>' + (actionHtml || '') + '</div>'; }
  /** akses = true: tiada kebenaran. Mencuba lagi tidak membantu, jadi butang membawa ke Dashboard. */
  function error(msg, akses) { return '<div class="ui-error alert err" role="alert"><p>' + esc(msg || 'Ralat.') + '</p>' + (akses ? '<button type="button" class="btn sm" data-ui-home>Kembali ke Dashboard</button>' : '<button type="button" class="btn sm" data-ui-retry>Cuba lagi</button>') + '</div>'; }

  // ------------------------------------------------------------ Jadual (desktop penuh · tablet padat · mudah alih senarai baris padat)
  var TABLES = {}, tseq = 0;
  /**
   * spec: { cols: [{ label, html(row,i), prio: 1|2|3, cls, w: 5|8|10|12|15|20|25|30|35|40 (% lebar) }], rows, empty, primary(row,i), actions(row,i) → [{label, run, risky, confirm}],
   *         label(row) → nama untuk aria-label, cls, caption }
   * prio 3 disembunyikan < 1024 px. Mudah alih (< 768 px): senarai baris padat — baris 1 tajuk, baris 2 maklumat ringkas.
   *  spec.mob(row,i) → { t: html tajuk, s: [html ringkas], b: html lencana, w: lencana boleh turun baris }; lalai: lajur pertama + lajur prio 1.
   *  Dengan primary: ketik baris membuka item (›). Tanpa primary: ketik baris mengembangkan semua lajur (▾) jika ada maklumat lain.
   */
  function mobAuto(cols, r, i) {
    var o = { t: cols[0].html(r, i), s: [], b: '' };
    cols.slice(1).forEach(function (c) {
      if ((c.prio || 1) > 1) return;
      var h = c.html(r, i); if (!h || /^<span class="muted">—<\/span>$/.test(h)) return;
      if (/^<span class="badge/.test(h)) o.b += h; else o.s.push(c.num ? esc(c.label) + ' ' + h : h);
    });
    return o;
  }
  function mobCell(spec, r, i) {
    var m = spec.mob ? spec.mob(r, i) : mobAuto(spec.cols, r, i), exp = !spec.primary && !spec.noExp && spec.cols.length > 2;
    var inner = '<span class="m-tx"><span class="m-t">' + m.t + '</span><span class="m-s' + (m.w ? ' lencana' : '') + '">' + (m.s && m.s.filter(Boolean).length ? '<span class="m-x">' + m.s.filter(Boolean).join(' · ') + '</span>' : '') + (m.b || '') + '</span></span>';
    if (!spec.primary && !exp) return '<td class="m-cell"><span class="m-row">' + inner + '</span></td>';
    return '<td class="m-cell"><button type="button" class="m-row" ' + (exp ? 'data-m-exp aria-expanded="false"' : 'data-m-open') + '>' + inner + '<span class="m-chev" aria-hidden="true"></span></button></td>';
  }
  function table(spec) {
    var id = 'uit' + (++tseq); TABLES[id] = spec; gc();
    var hasAct = !!spec.actions;
    var cols = spec.cols, rows = spec.rows || [];
    var head = '<thead><tr>' + cols.map(function (c, j) { return '<th scope="col" class="' + colCls(c, j) + (c.w ? ' w-' + c.w : '') + '">' + esc(c.label) + '</th>'; }).join('') +
      (hasAct ? '<th scope="col" class="c-act"><span class="sr-only">Tindakan</span></th>' : '') + '</tr></thead>';
    if (!rows.length) return '<div class="ui-table-wrap">' + empty(spec.empty) + '</div>';
    var body = rows.map(function (r, i) {
      var acts = hasAct ? spec.actions(r, i).filter(Boolean) : [];
      var nm = spec.label ? spec.label(r) : '';
      return '<tr data-ui-t="' + id + '" data-ui-i="' + i + '"' + (spec.primary ? ' class="ui-click"' : '') + '>' + mobCell(spec, r, i) +
        cols.map(function (c, j) { return '<td class="' + colCls(c, j) + '"' + ' data-l="' + esc(c.label) + '">' + c.html(r, i) + '</td>'; }).join('') +
        (hasAct ? '<td class="c-act">' + (acts.length ? menuBtnHtml(nm) : '') + '</td>' : '') + '</tr>';
    }).join('');
    return '<div class="ui-table-wrap"><table class="ui-t ' + (spec.cls || '') + '">' + (spec.caption ? '<caption class="sr-only">' + esc(spec.caption) + '</caption>' : '') + head + '<tbody>' + body + '</tbody></table></div>';
  }
  function menuBtnHtml(nm, opt) {
    opt = opt || {};
    return '<button type="button" class="rowmenu-btn' + (opt.cls ? ' ' + esc(opt.cls) : '') + '" data-ui-menu aria-haspopup="menu" aria-expanded="false" aria-label="' + (opt.aria ? esc(opt.aria) : 'Tindakan' + (nm ? ' untuk ' + esc(nm) : '')) + '">' +
      (opt.inner || '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>') + '</button>';
  }
  /** Butang menu ⋯ berdiri sendiri (kad, pengepala): items = [{label, run, risky, confirm}]. opt: {aria, cls, inner} (6B-b: menu akaun bar atas). */
  function menu(items, name, opt) {
    items = (items || []).filter(Boolean); if (!items.length) return '';
    var id = 'uim' + (++tseq); TABLES[id] = { rows: [null], actions: function () { return items; } }; gc();
    return '<span class="ui-menu" data-ui-t="' + id + '" data-ui-i="0">' + menuBtnHtml(name, opt) + '</span>';
  }
  function gc() { // buang pendaftaran jadual/menu yang tiada lagi dalam DOM
    if (tseq % 40) return;
    Object.keys(TABLES).forEach(function (k) { if (!document.querySelector('[data-ui-t="' + k + '"]')) delete TABLES[k]; });
  }
  function colCls(c, j) { return (j === 0 ? 'c-title ' : '') + 'p' + (c.prio || 1) + (c.num ? ' num' : '') + (c.cls ? ' ' + c.cls : ''); }
  function rowOf(el) { var tr = el.closest('[data-ui-t]'); if (!tr) return null; var sp = TABLES[tr.dataset.uiT]; return sp ? { spec: sp, i: +tr.dataset.uiI, row: sp.rows[+tr.dataset.uiI], tr: tr } : null; }

  // ------------------------------------------------------------ Menu tindakan baris (portal, position: fixed)
  var menuEl = null, menuBtn = null;
  function closeMenu(refocus) {
    if (!menuEl) return;
    menuEl.remove(); menuEl = null;
    if (menuBtn) { menuBtn.setAttribute('aria-expanded', 'false'); if (refocus) menuBtn.focus(); }
    menuBtn = null;
  }
  function openMenu(btn, items, focusLast) {
    closeMenu(false);
    menuBtn = btn; btn.setAttribute('aria-expanded', 'true');
    var m = document.createElement('div'); m.className = 'rowmenu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', btn.getAttribute('aria-label') || 'Tindakan');
    var normal = items.filter(function (a) { return !a.risky; }), risky = items.filter(function (a) { return a.risky; });
    var html = normal.map(function (a, k) { return mi(a, k); }).join('') + (normal.length && risky.length ? '<div class="rowmenu-sep" role="separator"></div>' : '') +
      risky.map(function (a, k) { return mi(a, normal.length + k); }).join('');
    m.innerHTML = html; document.body.appendChild(m); menuEl = m;
    var all = normal.concat(risky);
    m.addEventListener('click', function (e) {
      var b = e.target.closest('[role=menuitem]'); if (!b) return;
      var a = all[+b.dataset.k]; var opener = menuBtn; closeMenu(true);
      runAction(a, opener);
    });
    m.addEventListener('keydown', function (e) {
      var its = Array.prototype.slice.call(m.querySelectorAll('[role=menuitem]')), k = its.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); its[(k + 1) % its.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); its[(k - 1 + its.length) % its.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); its[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); its[its.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
      else if (e.key === 'Tab') { closeMenu(false); }
    });
    place(btn, m);
    var its = m.querySelectorAll('[role=menuitem]'); (focusLast ? its[its.length - 1] : its[0]).focus();
  }
  function mi(a, k) { return '<button type="button" role="menuitem" tabindex="-1" class="rowmenu-item' + (a.risky ? ' risky' : '') + '" data-k="' + k + '">' + esc(a.label) + '</button>'; }
  function place(btn, m) {
    var r = btn.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = window.innerHeight;
    m.style.visibility = 'hidden'; m.style.left = '0px'; m.style.top = '0px';
    var mw = m.offsetWidth, mh = m.offsetHeight;
    var left = Math.min(Math.max(8, r.right - mw), vw - mw - 8);
    var top = r.bottom + 4; if (top + mh > vh - 8 && r.top - mh - 4 >= 8) top = r.top - mh - 4; // buka ke atas jika perlu
    if (top + mh > vh - 8) top = Math.max(8, vh - mh - 8);
    m.style.left = left + 'px'; m.style.top = top + 'px'; m.style.visibility = '';
  }
  function runAction(a, opener) {
    var go = function () { try { a.run(); } catch (e) { if (window.console) console.error(e); } };
    if (a.confirm) confirm(a.confirm).then(function (ok) { if (ok) go(); else if (opener && document.contains(opener)) opener.focus(); });
    else go();
  }

  // ------------------------------------------------------------ Label butang pendek di telefon (≤ 600 px; desktop tidak berubah)
  var SHORT = { 'Setuju dan teruskan': 'Setuju', 'Simpan dan muktamadkan': 'Muktamadkan', 'Cipta versi baharu': 'Cipta', 'Ganti semua item': 'Ganti', 'Guna situasi ini': 'Guna', 'Simpan versi baharu': 'Simpan',
    'Ya, log keluar semua': 'Log keluar', 'Ya, tetapkan semula': 'Tetapkan', 'Ya, batalkan kelulusan': 'Ya, batalkan', 'Tinggalkan halaman': 'Tinggalkan', 'Cetak versi tersimpan': 'Cetak', 'Buang perubahan': 'Buang',
    'Tandakan Lengkap': 'Lengkap', 'Cetak (DRAF)': 'Cetak', 'Sahkan import': 'Import', 'Muat turun PDF': 'PDF', 'Rekod pembetulan ejaan': 'Ejaan', 'Cetak ringkasan bulan': 'Cetak', 'Salin masa baris pertama ke semua hari bersesi': 'Salin masa',
    'Lihat pakej dan harga': 'Lihat harga', 'Baca Terma Perkhidmatan': 'Baca Terma' };
  var NAR = window.matchMedia ? window.matchMedia('(max-width: 600px)') : { matches: false };
  function label2(t) { return NAR.matches && SHORT[t] || t; }
  function fitLabels(root) {
    Array.prototype.forEach.call(root.querySelectorAll('.modal-actions .btn, .acts .btn, .dm-ctl .btn'), function (b) {
      if (b.children.length || b.disabled && b.dataset.label) return;
      var w = b.dataset.w || b.textContent; if (!SHORT[w]) return;
      b.dataset.w = w; b.textContent = label2(w); if (!b.dataset.al && !b.getAttribute('aria-label')) { b.dataset.al = '1'; b.setAttribute('aria-label', w); }
    });
  }
  if (NAR.addEventListener) NAR.addEventListener('change', function () { fitLabels(document); });

  // ------------------------------------------------------------ Dialog pengesahan seragam (menggantikan window.confirm)
  var dlgOpen = null;
  /** confirm({ title, body, ok, cancel, danger }) → Promise<boolean>. Escape/klik latar = Batal. Fokus terperangkap. */
  function confirm(o) {
    if (typeof o === 'string') o = { body: o };
    var prev = document.activeElement;
    return new Promise(function (resolve) {
      var root = document.createElement('div'); root.className = 'modal-bg ui-confirm';
      root.innerHTML = '<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="uic-t" aria-describedby="uic-b">' +
        '<h2 id="uic-t">' + esc(o.title || 'Sahkan tindakan') + '</h2><p id="uic-b">' + esc(o.body || '') + '</p>' +
        '<div class="modal-actions"><button type="button" class="btn" data-no>' + esc(o.cancel || 'Batal') + '</button>' +
        '<button type="button" class="btn ' + (o.danger === false ? 'primary' : 'danger') + '" data-yes>' + esc(o.ok || 'Teruskan') + '</button></div></div>';
      document.body.appendChild(root); dlgOpen = root; fitLabels(root);
      var done = function (v) { root.remove(); dlgOpen = null; document.removeEventListener('keydown', key, true); if (prev && prev.focus && document.contains(prev)) prev.focus(); resolve(v); };
      var key = function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
        else if (e.key === 'Tab') { var f = root.querySelectorAll('button'); var a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
      };
      document.addEventListener('keydown', key, true);
      root.querySelector('[data-no]').onclick = function () { done(false); };
      root.querySelector('[data-yes]').onclick = function () { done(true); };
      root.addEventListener('mousedown', function (e) { if (e.target === root) done(false); });
      root.querySelector('[data-no]').focus(); // lalai selamat: Batal
    });
  }

  // ------------------------------------------------------------ Penapis (satu baris; boleh dilipat pada mudah alih) dan penomboran
  function filterBar(mainHtml, moreHtml, activeCount) {
    return '<div class="fbar">' + '<div class="fbar-main">' + mainHtml + '</div>' +
      (moreHtml ? '<details class="fbar-more"' + (window.matchMedia && window.matchMedia('(min-width: 768px)').matches ? ' open' : '') + '><summary class="btn sm">Penapis' + (activeCount ? ' (' + activeCount + ')' : '') + '</summary><div class="fbar-body">' + moreHtml + '</div></details>' : '') + '</div>';
  }
  function pager(o) {
    return '<nav class="pager" aria-label="Penomboran halaman"><span class="small muted">Halaman ' + o.page + ' daripada ' + o.pages + (o.total !== undefined ? ' · ' + o.total + ' ' + esc(o.unit || 'rekod') : '') + '</span>' +
      '<span class="pager-btns"><button type="button" class="btn sm" id="' + o.prev + '"' + (o.page <= 1 ? ' disabled' : '') + '>Sebelum</button>' +
      '<button type="button" class="btn sm" id="' + o.next + '"' + (o.page >= o.pages ? ' disabled' : '') + '>Seterusnya</button></span></nav>';
  }

  // ------------------------------------------------------------ Pengikatan global (delegasi)
  document.addEventListener('click', function (e) {
    var mb = e.target.closest('[data-ui-menu]');
    if (mb) {
      e.preventDefault(); e.stopPropagation();
      if (menuBtn === mb) { closeMenu(true); return; }
      var x = rowOf(mb); if (!x) return;
      openMenu(mb, x.spec.actions(x.row, x.i).filter(Boolean));
      return;
    }
    if (menuEl && !e.target.closest('.rowmenu')) closeMenu(false);
    var mr = e.target.closest('[data-m-open], [data-m-exp]');
    if (mr) {
      var z = rowOf(mr); if (!z) return;
      if (mr.hasAttribute('data-m-open')) z.spec.primary(z.row, z.i);
      else mr.setAttribute('aria-expanded', z.tr.classList.toggle('m-open') ? 'true' : 'false');
      return;
    }
    var tr = e.target.closest('tr.ui-click');
    if (tr && !e.target.closest('a, button, input, select, textarea, label, summary')) { var y = rowOf(tr); if (y && y.spec.primary) y.spec.primary(y.row, y.i); }
  });
  document.addEventListener('keydown', function (e) {
    var mb = e.target.closest && e.target.closest('[data-ui-menu]');
    if (mb && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); var x = rowOf(mb); if (x) openMenu(mb, x.spec.actions(x.row, x.i).filter(Boolean), e.key === 'ArrowUp'); }
  });
  window.addEventListener('resize', function () { closeMenu(false); });
  document.addEventListener('scroll', function (e) { if (menuEl && !(e.target.closest && e.target.closest('.rowmenu'))) closeMenu(false); }, true);

  // ------------------------------------------------------------ Nota ⓘ (cadangan pemilik 4(b)): satu pop-up; ditutup oleh klik di luar, Esc atau butang yang sama
  var infoBtn = null, infoEl = null;
  function info(label, html) {
    return '<button type="button" class="info-b" data-info="' + esc(html) + '" aria-label="Maklumat: ' + esc(label) + '" aria-expanded="false"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="7.6" r="1.25" fill="currentColor"/><path d="M12 11v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>';
  }
  function closeInfo(focus) {
    if (!infoEl) return; var b = infoBtn; infoEl.remove(); infoEl = infoBtn = null;
    b.setAttribute('aria-expanded', 'false'); if (focus && document.contains(b)) b.focus({ preventScroll: true });
  }
  function openInfo(b) {
    infoBtn = b; infoEl = document.createElement('div'); infoEl.className = 'info-pop'; infoEl.tabIndex = -1;
    infoEl.setAttribute('role', 'note'); infoEl.setAttribute('aria-label', b.getAttribute('aria-label')); infoEl.innerHTML = b.dataset.info; // dibina oleh klien daripada teks tetap dan nilai yang sudah di-escape
    document.body.appendChild(infoEl); b.setAttribute('aria-expanded', 'true');
    var r = b.getBoundingClientRect(), w = infoEl.offsetWidth, h = infoEl.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
    infoEl.style.left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, vw - w - 12)) + 'px';
    infoEl.style.top = Math.max(12, r.bottom + h + 4 <= vh - 12 ? r.bottom + 4 : r.top - h - 4) + 'px';
    infoEl.focus({ preventScroll: true });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-info]');
    if (b) { e.preventDefault(); var sama = b === infoBtn; closeInfo(sama); if (!sama) openInfo(b); return; }
    if (infoEl && !e.target.closest('.info-pop')) closeInfo(false);
  }, true);
  document.addEventListener('keydown', function (e) { if (infoEl && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeInfo(true); } }, true);
  window.addEventListener('resize', function () { closeInfo(false); });
  document.addEventListener('scroll', function (e) { if (infoEl && e.target !== infoEl) closeInfo(false); }, true);

  window.KarisUI = Object.freeze({ info: info, closeInfo: closeInfo, esc: esc, date: date, dateTime: dateTime, parts: parts, MON: MON, STATUS: STATUS, label: label, badge: badge,
    titleSchool: titleSchool, abbrSchool: abbrSchool, label2: label2, fitLabels: fitLabels, school: school, cell: cell, clamp: clamp, skeleton: skeleton, empty: empty, error: error,
    table: table, menu: menu, confirm: confirm, filterBar: filterBar, pager: pager, closeMenu: closeMenu, isDialogOpen: function () { return !!dlgOpen; } });
})();
