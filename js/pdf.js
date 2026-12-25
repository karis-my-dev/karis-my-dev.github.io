/**
 * KARIS — PDF vektor dalam peranti (Iterasi 8A.2, pendekatan A). Tiada pustaka luar; tiada data dihantar ke mana-mana.
 * Pelayar menyusun dokumen cetakan dalam iframe tersembunyi pada saiz A4 sebenar (CSS cetakan KARIS yang sama dengan cetakan desktop). Kod ini membaca
 * kedudukan setiap aksara, garis dan seni garis, kemudian menulis PDF. Teks kekal teks. Bentuk aksara: js/pdf-glif.js.
 * Aksara tanpa bentuk (Cina, Tamil, Jawi, emoji…) → ralat dengan e.tiada; aplikasi MESTI beralih kepada cetakan biasa. Tidak pernah dibuang secara senyap.
 *   KarisPdf.jana(html, jenis, nama) → Promise<{blob, halaman}>   jenis: '' rancangan | bpa borang | lk lembaran | pa panduan | rb ringkasan
 */
(function () {
  'use strict';
  var K = 72 / 96, MM = 96 / 25.4, N = function (x) { return String(Math.round(x * 1000) / 1000); };
  // Halaman (mm) — sama dengan @page dalam css/app.css. sel = unit yang bermula di halaman baharu.
  var JENIS = {
    '': { w: 297, h: 210, l: 10, t: 10, b: 10, sel: '.ptable' }, bpa: { w: 210, h: 297, l: 18, t: 18, b: 14, sel: '.fp-sheet' },
    lk: { w: 210, h: 297, l: 15.5, t: 15.5, b: 15.5, sel: '.lk-sheet' }, pa: { w: 210, h: 297, l: 16, t: 16, b: 16, sel: '.pa-doc' }, rb: { w: 210, h: 297, l: 16, t: 16, b: 16, sel: '.rb-doc' },
    sk: { w: 297, h: 210, l: 12, t: 12, b: 12, sel: '.sk-doc' }
  };
  function rgba(c) { var m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; var a = m[1].split(/[ ,\/]+/).map(Number); return a.length > 3 && a[3] === 0 ? null : { c: a.slice(0, 3).map(function (x) { return N(x / 255); }).join(' '), a: a.length > 3 ? a[3] : 1 }; }
  function warna(c) { var x = rgba(c); return x && x.c; }
  function kali(a, b) { return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]; } // a dahulu, kemudian b
  /* Laluan SVG (M L H V C S Q T A Z) → operasi PDF */
  function laluan(d) {
    var t = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e-?\d+)?/g) || [], i = 0, x = 0, y = 0, sx = 0, sy = 0, px, py, c, o = [], L = '';
    var n = function () { return parseFloat(t[i++]); }, C = function (a, b, e, f, g, h) { o.push([a, b, e, f, g, h].map(N).join(' ') + ' c'); x = g; y = h; };
    while (i < t.length) {
      if (/[a-zA-Z]/.test(t[i])) c = t[i++]; else if (c === 'M') c = 'L'; else if (c === 'm') c = 'l';
      var r = c === c.toLowerCase(), bx = r ? x : 0, by = r ? y : 0, u = c.toUpperCase(), a, b, e, f;
      if (u === 'M') { x = bx + n(); y = by + n(); sx = x; sy = y; o.push(N(x) + ' ' + N(y) + ' m'); }
      else if (u === 'L') { x = bx + n(); y = by + n(); o.push(N(x) + ' ' + N(y) + ' l'); }
      else if (u === 'H') { x = bx + n(); o.push(N(x) + ' ' + N(y) + ' l'); }
      else if (u === 'V') { y = by + n(); o.push(N(x) + ' ' + N(y) + ' l'); }
      else if (u === 'C') { a = bx + n(); b = by + n(); px = bx + n(); py = by + n(); e = bx + n(); f = by + n(); C(a, b, px, py, e, f); }
      else if (u === 'S') { a = /[CS]/.test(L) ? 2 * x - px : x; b = /[CS]/.test(L) ? 2 * y - py : y; px = bx + n(); py = by + n(); e = bx + n(); f = by + n(); C(a, b, px, py, e, f); }
      else if (u === 'Q' || u === 'T') { if (u === 'Q') { px = bx + n(); py = by + n(); } else { px = /[QT]/.test(L) ? 2 * x - px : x; py = /[QT]/.test(L) ? 2 * y - py : y; } e = bx + n(); f = by + n(); C(x + 2 / 3 * (px - x), y + 2 / 3 * (py - y), e + 2 / 3 * (px - e), f + 2 / 3 * (py - f), e, f); }
      else if (u === 'A') { var rx = n(), ry = n(), ph = n() * Math.PI / 180, la = n(), sw = n(); e = bx + n(); f = by + n(); lengkok(rx, ry, ph, la, sw, x, y, e, f).forEach(function (q) { C.apply(null, q); }); x = e; y = f; }
      else if (u === 'Z') { o.push('h'); x = sx; y = sy; }
      L = u;
    }
    return o.join('\n');
  }
  function lengkok(rx, ry, ph, la, sw, x1, y1, x2, y2) {
    if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
    var c = Math.cos(ph), s = Math.sin(ph), dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, xp = c * dx + s * dy, yp = -s * dx + c * dy, l = xp * xp / (rx * rx) + yp * yp / (ry * ry);
    if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
    var q = Math.max(0, (rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp) / (rx * rx * yp * yp + ry * ry * xp * xp)), k = (!!la === !!sw ? -1 : 1) * Math.sqrt(q), cxp = k * rx * yp / ry, cyp = -k * ry * xp / rx;
    var cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2, t1 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx), dt = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx) - t1;
    if (sw && dt < 0) dt += 2 * Math.PI; if (!sw && dt > 0) dt -= 2 * Math.PI;
    var n = Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-6), d = dt / n, h = 4 / 3 * Math.tan(d / 4), out = [], P = function (u, v) { return [cx + c * rx * u - s * ry * v, cy + s * rx * u + c * ry * v]; };
    for (var i = 0; i < n; i++) { var a = t1 + i * d, b = a + d, A = P(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), B = P(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), E = P(Math.cos(b), Math.sin(b)); out.push(A.concat(B, E)); }
    return out;
  }
  function kotak(x, y, w, h, r) { // segi empat bucu bulat
    r = Math.min(r || 0, w / 2, h / 2); if (r <= 0) return [x, y, w, h].map(N).join(' ') + ' re';
    return laluan('M' + (x + r) + ' ' + y + 'H' + (x + w - r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + w) + ' ' + (y + r) + 'V' + (y + h - r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + w - r) + ' ' + (y + h) + 'H' + (x + r) + 'A' + r + ' ' + r + ' 0 0 1 ' + x + ' ' + (y + h - r) + 'V' + (y + r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + r) + ' ' + y + 'Z');
  }
  function bentuk(e) {
    var g = function (k) { return parseFloat(e.getAttribute(k)) || 0; }, t = e.tagName;
    if (t === 'path') return laluan(e.getAttribute('d'));
    if (t === 'rect') return kotak(g('x'), g('y'), g('width'), g('height'), g('rx') || g('ry'));
    if (t === 'line') return laluan('M' + g('x1') + ' ' + g('y1') + 'L' + g('x2') + ' ' + g('y2'));
    if (t === 'polyline' || t === 'polygon') return laluan('M' + e.getAttribute('points') + (t === 'polygon' ? 'Z' : ''));
    var rx = t === 'circle' ? g('r') : g('rx'), ry = t === 'circle' ? rx : g('ry'), x = g('cx'), y = g('cy');
    return laluan('M' + (x - rx) + ' ' + y + 'A' + rx + ' ' + ry + ' 0 1 1 ' + (x + rx) + ' ' + y + 'A' + rx + ' ' + ry + ' 0 1 1 ' + (x - rx) + ' ' + y + 'Z');
  }
  /* Simbol di luar fon KARIS: dilukis supaya sama pada semua telefon. Koordinat em, y ke bawah dari garis dasar; lebar .96 em. */
  var SIM = { '\u2610': 'M.12 -.72H.84V0H.12Z', '\u2611': 'M.12 -.72H.84V0H.12ZM.26 -.36L.43 -.17L.72 -.58', '\u2192': 'M.08 -.36H.9M.62 -.62L.9 -.36L.62 -.1', '\u2190': 'M.9 -.36H.08M.36 -.62L.08 -.36L.36 -.1',
    '\u2713': 'M.18 -.3L.4 -.06L.8 -.7', '\u2714': 'M.18 -.3L.4 -.06L.8 -.7', '\u2717': 'M.2 -.68L.76 -.04M.76 -.68L.2 -.04', '\u2718': 'M.2 -.68L.76 -.04M.76 -.68L.2 -.04',
    '\u2702': 'M.3 -.18A.13 .13 0 1 1 .299 -.181ZM.3 -.62A.13 .13 0 1 1 .299 -.621ZM.28 -.26L.95 -.68M.28 -.54L.95 -.12' };
  var GL = function () { return window.KARIS_GLIF; };
  function kunciFon(s) { var w = parseInt(s.fontWeight, 10) || 400; return /^["']?Plus Jakarta/.test(s.fontFamily) ? (w >= 650 ? 'J700' : 'J600') : w >= 550 ? '600' : '400'; }
  function ada(c) { return /\s/.test(c) || !!SIM[c] || !!(c.length === 1 && GL()['400'][c.charCodeAt(0)]); }

  /* ---- Lukis satu unsur ke halaman. B = matriks px unit → pt halaman; [y0, y1] = bahagian unit yang kelihatan. */
  function salin(X, el, U, B, y0, y1) {
    var doc = X.doc, win = doc.defaultView, ox = U.left, oy = U.top, out = X.pg.o, C0 = doc.createRange(), cs = function (e, p) { return win.getComputedStyle(e, p); };
    out.push('q ' + B.map(N).join(' ') + ' cm ' + [-2, y0, U.width + 4, y1 - y0].map(N).join(' ') + ' re W n');
    var luar = function (a, b) { return b < y0 - 1 || a > y1 + 1; };
    var garis = function (x1, y1a, x2, y2a, q) { out.push('q ' + q.c + ' RG ' + N(q.w) + ' w ' + (q.g === 'dashed' ? '[' + N(q.w * 3) + ' ' + N(q.w * 2.5) + '] 0 d ' : q.g === 'dotted' ? '1 J [0 ' + N(q.w * 2) + '] 0 d ' : '') + [x1, y1a].map(N).join(' ') + ' m ' + [x2, y2a].map(N).join(' ') + ' l S Q'); };
    function kotakEl(e, s) {
      var r = e.getBoundingClientRect(); if ((!r.width && !r.height) || luar(r.top - oy, r.bottom - oy)) return;
      var x = r.left - ox, y = r.top - oy, col = s.borderCollapse === 'collapse' && s.display === 'table-cell', rad = parseFloat(s.borderTopLeftRadius) || 0; if (/%/.test(s.borderTopLeftRadius)) rad = r.width * parseFloat(s.borderTopLeftRadius) / 100;
      // Cetakan desktop tanpa "grafik latar": latar biasa menjadi putih (melindungi garis di belakang ikon gunting); print-color-adjust: exact kekal warnanya.
      var bg = warna(s.backgroundColor); if (bg) out.push('q ' + ((s.webkitPrintColorAdjust || s.printColorAdjust) === 'exact' ? bg : '1 1 1') + ' rg ' + kotak(x, y, r.width, r.height, rad) + ' f Q');
      if (e.tagName === 'TABLE' && s.borderCollapse === 'collapse') return;
      var sd = ['Top', 'Right', 'Bottom', 'Left'].map(function (k) { var g = s['border' + k + 'Style'], c = warna(s['border' + k + 'Color']); return { w: g === 'none' || g === 'hidden' || !c ? 0 : parseFloat(s['border' + k + 'Width']), g: g, c: c }; });
      if (!col && sd[0].w && sd.every(function (q) { return q.w === sd[0].w && q.g === sd[0].g && q.c === sd[0].c; })) { var w = sd[0].w; out.push('q ' + sd[0].c + ' RG ' + N(w) + ' w ' + (sd[0].g === 'dashed' ? '[' + N(w * 3) + ' ' + N(w * 2.5) + '] 0 d ' : '') + kotak(x + w / 2, y + w / 2, r.width - w, r.height - w, rad - w / 2) + ' S Q'); return; }
      var X1 = x + r.width, Y1 = y + r.height, h = function (q) { return col ? 0 : q.w / 2; };
      if (col) out.push('2 J');
      if (sd[0].w) garis(x, y + h(sd[0]), X1, y + h(sd[0]), sd[0]); if (sd[2].w) garis(x, Y1 - h(sd[2]), X1, Y1 - h(sd[2]), sd[2]);
      if (sd[3].w) garis(x + h(sd[3]), y, x + h(sd[3]), Y1, sd[3]); if (sd[1].w) garis(X1 - h(sd[1]), y, X1 - h(sd[1]), Y1, sd[1]);
      if (col) out.push('0 J');
    }
    function tulis(ch, xs, ws, base, fs, k, wn, it) { // kedudukan kiri dan lebar sebenar setiap aksara (termasuk kerning pelayar)
      var i = 0, c = (wn && wn.c) || '0 0 0', gs = wn && wn.a < 1 ? X.alfa(wn.a) + ' gs ' : ''; if (gs) out.push('q ' + gs);
      while (i < ch.length) {
        if (SIM[ch[i]]) { out.push('q ' + c + ' RG ' + [fs, 0, 0, fs, xs[i] + (ws[i] ? (ws[i] - .96 * fs) / 2 : 0), base].map(N).join(' ') + ' cm ' + (/[\u2714\u2718]/.test(ch[i]) ? .13 : /[\u2713\u2717]/.test(ch[i]) ? .09 : .045) + ' w 1 j 1 J ' + laluan(SIM[ch[i]]) + ' S Q'); i++; continue; }
        var j = i, a = [], buf = '', f = X.fon(k, ch[i]); if (!f) { X.tiada[ch[i]] = 1; i++; continue; }
        while (j < ch.length && !SIM[ch[j]]) { var q = X.fon(k, ch[j]); if (!q) break; buf += (q.c < 16 ? '0' : '') + q.c.toString(16); if (j + 1 < ch.length && !SIM[ch[j + 1]]) { var e = q.w - (xs[j + 1] - xs[j]) / fs * 1000; if (Math.abs(e) > 1) { a.push('<' + buf + '>' + Math.round(e)); buf = ''; } } j++; }
        if (buf) a.push('<' + buf + '>');
        out.push('BT ' + c + ' rg /' + f.id + ' ' + N(fs) + ' Tf ' + [1, 0, it ? .25 : 0, -1, xs[i], base].map(N).join(' ') + ' Tm [' + a.join('') + '] TJ ET'); i = j;
      }
      if (gs) out.push('Q');
    }
    function teks(n, s) {
      var t = n.nodeValue; if (!/\S/.test(t)) return; var fs = parseFloat(s.fontSize), k = kunciFon(s), wn = rgba(s.color), up = s.textTransform === 'uppercase', it = s.fontStyle === 'italic', ch = [], xs = [], ws = [], top = null, ta = 0, th = 0, b, m = (k[0] === 'J' ? 1.038 - .222 : .96875 - .2412) / 2;
      if (!wn) return;
      var buang = function () { while (ch.length && ch[ch.length - 1] === ' ') { ch.pop(); xs.pop(); ws.pop(); } if (ch.length && ta < y1 - 1 && ta + th > y0 + 1) tulis(ch, xs, ws, b, fs, k, wn, it); ch = []; xs = []; ws = []; };
      for (var i = 0; i < t.length; i++) {
        C0.setStart(n, i); C0.setEnd(n, i + 1); var r = C0.getClientRects(); r = r[r.length - 1]; if (!r || (!r.width && /\s/.test(t[i]))) continue;
        if (top === null || Math.abs(r.top - top) > fs * .5) { buang(); top = r.top; ta = top - oy; th = r.height; b = ta + th / 2 + fs * m; }
        var c = /\s/.test(t[i]) ? ' ' : t[i]; if (!ch.length && c === ' ') continue; if (up && c.toUpperCase().length === 1) c = c.toUpperCase(); ch.push(c); xs.push(r.left - ox); ws.push(r.width);
      } buang();
    }
    /* Huruf berongga: seperti paint-order="stroke" — semua garis dahulu, kemudian isian putih (garis bertindih dalam glif tidak kelihatan). */
    function berongga(e, ch, M, k, sw) {
      var a = '', b = ''; ch.forEach(function (c, i) {
        var fs = parseFloat(cs(e).fontSize), g = GL().H[c.charCodeAt(0)] || GL()['600'][c.charCodeAt(0)]; if (c === ' ') return; if (!g) { X.tiada[c] = 1; return; }
        var sy = fs / 2048, x0 = e.getStartPositionOfChar(i).x, dy = e.getStartPositionOfChar(i).y, p = g[1].slice(g[1].indexOf('\n') + 1).replace(/\n?f\*?\s*$/, '').split('\n').map(function (l) { var t = l.split(' '), op = t.pop(); return t.map(function (v, z) { return N(z % 2 ? v * sy + dy : v * sy + x0); }).join(' ') + ' ' + op; }).join('\n');
        a += p + ' S\n'; b += p + ' f\n';
      });
      out.push('q ' + M + ' cm ' + k + ' RG 1 1 1 rg 1 j ' + N(sw) + ' w\n' + a + b + 'Q');
    }
    function svg(root, hitam) {
      var R = root.getBoundingClientRect(); if (luar(R.top - oy, R.bottom - oy)) return;
      Array.prototype.forEach.call(root.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text,image,use'), function (e) {
        if (e.closest('defs')) return; if (/^(image|use)$/.test(e.tagName)) throw new Error('imej SVG tidak disokong'); var s = cs(e), m = e.getScreenCTM(); if (!m) return; var Mx = [m.a, m.b, m.c, m.d, m.e - ox, m.f - oy], M = Mx.map(N).join(' ');
        var cat = function (v, op) { if (!v || v === 'none') return null; if (hitam) return '0 0 0 ' + op[0]; var u = /url\(["']?#([^"')]+)/.exec(v); if (u) return '/Pattern ' + op[1] + ' /' + X.gradien(root.querySelector('#' + u[1]), e, kali(Mx, B)) + ' ' + op[2]; v = warna(v); return v && v + ' ' + op[0]; };
        var f = cat(s.fill, ['rg', 'cs', 'scn']), k = cat(s.stroke, ['RG', 'CS', 'SCN']), sw = parseFloat(s.strokeWidth) || 0;
        if (e.tagName === 'text') {
          var fs = parseFloat(s.fontSize), ch = Array.from(e.textContent); if (k && sw) return berongga(e, ch, M, warna(s.stroke), sw); if (!f) return;
          var xs = [], ws = []; ch.forEach(function (c, i) { var q = e.getExtentOfChar(i), g = X.fon(kunciFon(s), c), w = g ? g.w * fs / 1000 : q.width; xs.push(q.x + (q.width - w) / 2); ws.push(w); });
          out.push('q ' + M + ' cm'); tulis(ch, xs, ws, e.getStartPositionOfChar(0).y, fs, kunciFon(s), rgba(s.fill)); out.push('Q'); return;
        }
        if (!f && !(k && sw)) return; var da = s.strokeDasharray && s.strokeDasharray !== 'none' ? '[' + s.strokeDasharray.replace(/px|,/g, ' ') + '] 0 d ' : '';
        out.push('q ' + M + ' cm ' + (f ? f + ' ' : '') + (k && sw ? k + ' ' + N(sw) + ' w ' + ({ round: 1, square: 2 }[s.strokeLinecap] || 0) + ' J ' + ({ round: 1, bevel: 2 }[s.strokeLinejoin] || 0) + ' j ' + da : '') + bentuk(e) + ' ' + (f && k && sw ? 'B' : f ? 'f' : 'S') + ' Q');
      });
    }
    (function jalan(e, terus) {
      var s = cs(e), tag = e.tagName.toLowerCase(); if (s.display === 'none' || s.visibility === 'hidden') return;
      if (tag === 'svg') return svg(e, e.getAttribute('data-hitam')); if (/^(img|canvas|video|input|textarea|select|iframe)$/.test(tag)) throw new Error('unsur ' + tag + ' tidak disokong');
      if (!terus && s.transform && s.transform !== 'none') { // tera air DRAF: ukur tanpa putaran, kemudian lukis dengan putaran
        var T = /matrix\(([^)]+)\)/.exec(s.transform); if (!T) throw new Error('transform'); T = T[1].split(',').map(Number); var po = s.transformOrigin.split(' ').map(parseFloat), lama = e.style.transform; e.style.transform = 'none'; var q = e.getBoundingClientRect(), cx = q.left - ox + po[0], cy = q.top - oy + po[1];
        out.push('q ' + kali(kali([1, 0, 0, 1, -cx, -cy], T), [1, 0, 0, 1, cx, cy]).map(function (x) { return String(Math.round(x * 1e6) / 1e6); }).join(' ') + ' cm'); jalan(e, true); out.push('Q'); e.style.transform = lama; return;
      }
      kotakEl(e, s);
      var kerat = s.overflowX === 'hidden' || s.overflowY === 'hidden'; if (kerat) { var kr = e.getBoundingClientRect(); out.push('q ' + kotak(kr.left - ox, kr.top - oy, kr.width, kr.height, 0) + ' W n'); }
      if (s.display === 'list-item' && s.listStyleType !== 'none') {
        var cak = s.listStyleType === 'decimal', no = cak ? Array.prototype.indexOf.call(e.parentNode.children, e) + (e.parentNode.start || 1) + '.' : '\u2022', fs = parseFloat(s.fontSize), g = doc.createRange(); if (!cak && s.listStyleType !== 'disc') throw new Error('senarai ' + s.listStyleType);
        g.selectNodeContents(e); var r = g.getClientRects()[0]; if (r) { var L = 0, xs = [], ws = [], ch = Array.from(no), kf = kunciFon(s); ch.forEach(function (c) { var w = X.fon(kf, c).w * fs / 1000; xs.push(L); ws.push(w); L += w; }); var x0 = e.getBoundingClientRect().left - ox - L - fs * (cak ? .3 : .5), by = r.top - oy + r.height / 2 + fs * .3638; if (!luar(by - fs, by)) tulis(ch, xs.map(function (z) { return x0 + z; }), ws, by, fs, kf, rgba(s.color)); }
      }
      for (var c = e.firstChild; c; c = c.nextSibling) { if (c.nodeType === 3) teks(c, s); else if (c.nodeType === 1) jalan(c); }
      if (kerat) out.push('Q');
    })(el);
    out.push('Q');
  }

  /* ---- Pemisahan halaman: baris jadual, blok "avoid" dan baris teks tidak dipotong; pengepala jadual diulang (seperti cetakan desktop). */
  function belah(win, el, H) {
    var R = el.getBoundingClientRect(), T = R.top, atom = [], mula = [], jad = [], B = R.bottom, doc = el.ownerDocument, g = doc.createRange();
    if (R.height <= H + 1) return [{ a: 0, b: R.height + 2 }];
    Array.prototype.forEach.call(el.querySelectorAll('*'), function (e) {
      if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') return; var s = win.getComputedStyle(e), r = e.getBoundingClientRect(); if (!r.height || s.position === 'absolute') return;
      mula.push(r.top - T); if (e.tagName === 'TABLE' && e.tHead) jad.push({ e: e, a: r.top - T, b: r.bottom - T, h: e.tHead.getBoundingClientRect().height });
      var elak = (e.tagName.toLowerCase() === 'svg' || /avoid/.test(s.breakInside) || (e.tagName === 'THEAD')) && r.height <= H, b = r.bottom - T;
      if (/avoid/.test(s.breakAfter) && e.nextElementSibling) b = Math.max(b, e.nextElementSibling.getBoundingClientRect().top - T + 20);
      if (elak || b > r.bottom - T) atom.push([r.top - T, b]);
      if (s.display !== 'inline' && Array.prototype.some.call(e.childNodes, function (n) { return n.nodeType === 3 && /\S/.test(n.nodeValue); })) { // baris teks; sekurang-kurangnya dua baris setiap sisi
        g.selectNodeContents(e); var br = []; Array.prototype.forEach.call(g.getClientRects(), function (q) { var k = br[br.length - 1]; if (k && q.top < k[1] - 2) { k[0] = Math.min(k[0], q.top); k[1] = Math.max(k[1], q.bottom); } else br.push([q.top, q.bottom]); });
        br = br.map(function (q) { return [q[0] - T, q[1] - T]; }); br.forEach(function (q) { atom.push(q); }); var n = br.length; if (n > 1) { atom.push([br[0][0], br[1][1]]); atom.push([br[n - 2][0], br[n - 1][1]]); }
      }
    });
    var out = [], a = 0, kep = null, akhir = B - T;
    while (out.length < 200) {
      var hk = kep ? kep.h : 0, c = a + H - hk; if (akhir <= c + 1) { out.push({ a: a, b: akhir + 2, kep: kep }); break; }
      for (var ubah = true; ubah;) { ubah = false; atom.forEach(function (q) { if (q[0] < c - .5 && q[1] > c + .5 && q[0] > a + .5) { c = q[0]; ubah = true; } }); }
      out.push({ a: a, b: c, kep: kep }); var n = Infinity; mula.forEach(function (y) { if (y >= c - .5 && y < n) n = y; }); atom.forEach(function (q) { if (q[0] >= c - .5 && q[0] < n) n = q[0]; }); if (n === Infinity) break;
      a = n; kep = null; jad.forEach(function (j) { if (j.a < a - 1 && j.b > a + 1) kep = j; });
    }
    return out;
  }

  async function mampat(s) { // Latin-1 → deflate (peranti lama: tanpa pemampatan)
    var b = bait(s); if (typeof CompressionStream === 'undefined') return [b, ''];
    return [new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()), '/Filter/FlateDecode'];
  }
  function bait(s) { var b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; }

  /* ---- iframe tersembunyi dengan CSS cetakan. about:blank asal sama; tiada skrip di dalamnya. */
  function bingkai(html, jenis) {
    var J = JENIS[jenis], f = document.createElement('iframe'), w = (J.w - 2 * J.l) * MM; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1; f.title = 'PDF';
    Object.assign(f.style, { position: 'fixed', left: '-20000px', top: '0', width: Math.ceil(w) + 'px', height: Math.round(J.h * MM) + 'px', border: '0', opacity: '0', pointerEvents: 'none' });
    document.body.appendChild(f);
    return new Promise(function (ok, gagal) {
      var d = f.contentDocument; d.open(); d.write('<!doctype html><html lang="ms"><head><meta charset="utf-8"><title>PDF</title></head><body></body></html>'); d.close(); // mod standard: susun atur sama dengan aplikasi
      var l = d.createElement('link'), had = setTimeout(function () { gagal(new Error('CSS lambat')); }, 15000); l.rel = 'stylesheet'; l.href = document.querySelector('link[rel=stylesheet]').href;
      l.onerror = function () { clearTimeout(had); gagal(new Error('CSS')); }; l.onload = function () { clearTimeout(had); ok(d); }; d.head.appendChild(l);
    }).then(function (d) {
      Array.prototype.forEach.call(d.styleSheets[0].cssRules, function (r) { if (!r.media) return; var m = r.media.mediaText; if (/print/.test(m)) r.media.mediaText = 'all'; else if (/screen/.test(m)) r.media.mediaText = 'not all'; });
      d.documentElement.style.webkitTextSizeAdjust = '100%'; Object.assign(d.body.style, { margin: '0', padding: '0', minHeight: '0' }); d.body.className = 'printing' + (jenis ? ' printing-' + jenis : '');
      var root = d.createElement('div'); root.id = 'print-root'; root.innerHTML = html; root.style.width = w + 'px'; d.body.appendChild(root);
      Array.prototype.forEach.call(root.querySelectorAll('img'), function (i) {
        if (!/karis-logo-utama\.svg$/.test(i.getAttribute('src'))) throw new Error('imej tidak disokong'); var s = d.defaultView.getComputedStyle(i), x = d.createElement('div'); x.innerHTML = window.KARIS_LOGO; x = x.firstChild; if (s.filter && s.filter !== 'none') x.setAttribute('data-hitam', '1');
        x.style.width = s.width; x.style.height = s.height; x.style.verticalAlign = s.verticalAlign; x.style.flex = 'none'; i.replaceWith(x);
      });
      var tw = d.createTreeWalker(root, 4), n, t = {}; while ((n = tw.nextNode())) { var v = n.nodeValue.normalize('NFC').replace(/[\u00ad\u200b\ufeff]/g, ''); if (v !== n.nodeValue) n.nodeValue = v; Array.from(v).forEach(function (c) { if (!ada(c)) t[c] = 1; }); }
      t = Object.keys(t); if (t.length) { var e = new Error('aksara di luar set'); e.tiada = t; throw e; }
      return Promise.all(['400 12px Inter', '600 12px Inter', '600 12px "Plus Jakarta Sans"', '700 12px "Plus Jakarta Sans"'].map(function (q) { return d.fonts.load(q); })).then(function (r) { if (!r[0].length || !r[2].length) throw new Error('fon'); return d.fonts.ready; }).then(function () { return d; });
    }).then(function (d) { return { d: d, tutup: function () { f.remove(); } }; }, function (e) { f.remove(); throw e; });
  }

  async function jana(html, jenis, nama) {
    var fr = await bingkai(html, jenis);
    try {
      var J = JENIS[jenis], doc = fr.d, G = GL(), F = {}, senF = [], P = [], shd = [], alfa = {}, lapik = function () { return new Promise(function (r) { setTimeout(r, 0); }); };
      var X = { doc: doc, tiada: {}, pg: null, alfa: function (a) { var k = 'A' + Math.round(a * 100); alfa[k] = a; return '/' + k; },
        fon: function (k, c) { var u = c.charCodeAt(0), g = G[k] && G[k][u]; if (!g || c.length > 1) return null; var id = 'F' + k; if (!F[id]) { F[id] = { k: k, map: {}, a: [] }; senF.push(id); } var f = F[id]; if (f.map[u] === undefined) { f.map[u] = f.a.length; f.a.push(u); } return { id: id, c: f.map[u], w: g[0] / 2.048 }; },
        gradien: function (g, e, M) { var a = function (k, d) { var v = g.getAttribute(k); return v === null ? d : parseFloat(v); }; if (g.getAttribute('gradientUnits') !== 'userSpaceOnUse') { var b = e.getBBox(); M = kali([b.width, 0, 0, b.height, b.x, b.y], M); }
          shd.push({ M: M, p: [a('x1', 0), a('y1', 0), a('x2', 1), a('y2', 0)], s: Array.prototype.map.call(g.querySelectorAll('stop'), function (q) { return [parseFloat(q.getAttribute('offset')), warna(doc.defaultView.getComputedStyle(q).stopColor)]; }) }); return 'P' + (shd.length - 1); } };
      var unit = doc.querySelectorAll(J.sel); if (!unit.length) throw new Error('kosong'); var H = (J.h - J.t - J.b) * MM;
      for (var i = 0; i < unit.length; i++) {
        var U = unit[i].getBoundingClientRect(), hl = belah(doc.defaultView, unit[i], H);
        hl.forEach(function (p) {
          X.pg = { o: [] }; P.push(X.pg); var hk = p.kep ? p.kep.h : 0, M = function (y) { return [K, 0, 0, -K, J.l * 72 / 25.4, (J.h - J.t) * 72 / 25.4 + y * K]; }; // y = kedudukan unit yang jatuh di tepi atas kawasan cetak
          if (hk) salin(X, p.kep.e.tHead, U, M(p.kep.a), p.kep.a, p.kep.a + hk + 1); salin(X, unit[i], U, M(p.a - hk), p.a - (p.a ? .5 : 2), p.b);
        }); if (i % 4 === 3) await lapik();
      }
      var td = Object.keys(X.tiada); if (td.length) { var er = new Error('aksara di luar set'); er.tiada = td; throw er; }
      // ---- fail PDF
      var parts = [], pos = 0, xref = [], next = 3, put = function (b) { if (typeof b === 'string') b = bait(b); parts.push(b); pos += b.length; }, obj = function (n, s) { xref[n] = pos; put(n + ' 0 obj\n' + s + '\nendobj\n'); };
      var str = async function (n, s) { var m = await mampat(s); xref[n] = pos; put(n + ' 0 obj\n<<' + m[1] + '/Length ' + m[0].length + '>>\nstream\n'); put(m[0]); put('\nendstream\nendobj\n'); };
      put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'); var rf = '', rp = '', ra = Object.keys(alfa).map(function (k) { return '/' + k + '<</ca ' + N(alfa[k]) + '/CA ' + N(alfa[k]) + '>>'; }).join('');
      for (var id of senF) {
        var f = F[id], cp = '', un = [], wd = [], df = ''; for (var q = 0; q < f.a.length; q++) { var u = f.a[q], no = next++; await str(no, G[f.k][u][1]); cp += '/g' + q + ' ' + no + ' 0 R'; df += '/g' + q; wd.push(G[f.k][u][0]); un.push('<' + ('0' + q.toString(16)).slice(-2) + '> <' + ('000' + u.toString(16)).slice(-4) + '>'); }
        var bl = []; for (var z = 0; z < un.length; z += 100) bl.push(Math.min(100, un.length - z) + ' beginbfchar\n' + un.slice(z, z + 100).join('\n') + '\nendbfchar');
        var tu = next++, fo = next++; await str(tu, '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /K def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n' + bl.join('\n') + '\nendcmap CMapName currentdict /CMap defineresource pop end end');
        obj(fo, '<</Type/Font/Subtype/Type3/FontBBox[-600 -2300 3400 700]/FontMatrix[.00048828125 0 0 -.00048828125 0 0]/FirstChar 0/LastChar ' + (f.a.length - 1) + '/Widths[' + wd.join(' ') + ']/Encoding<</Type/Encoding/Differences[0' + df + ']>>/CharProcs<<' + cp + '>>/ToUnicode ' + tu + ' 0 R/Resources<<>>>>'); rf += '/' + id + ' ' + fo + ' 0 R';
      }
      shd.forEach(function (g, n) {
        var fn = g.s.slice(1).map(function (s, m) { return '<</FunctionType 2/Domain[0 1]/C0[' + g.s[m][1] + ']/C1[' + s[1] + ']/N 1>>'; }), o = next++;
        obj(o, '<</Type/Pattern/PatternType 2/Matrix[' + g.M.map(N).join(' ') + ']/Shading<</ShadingType 2/ColorSpace/DeviceRGB/Coords[' + g.p.join(' ') + ']/Extend[true true]/Function<</FunctionType 3/Domain[0 1]/Functions[' + fn.join('') + ']/Bounds[' + g.s.slice(1, -1).map(function (s) { return s[0]; }).join(' ') + ']/Encode[' + fn.map(function () { return '0 1'; }).join(' ') + ']>>>>>>'); rp += '/P' + n + ' ' + o + ' 0 R';
      });
      var res = next++; obj(res, '<</Font<<' + rf + '>>/Pattern<<' + rp + '>>/ExtGState<<' + ra + '>>>>'); var kids = [];
      for (var p of P) { var c = next++, pg = next++; await str(c, p.o.join('\n')); obj(pg, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 ' + N(J.w * 72 / 25.4) + ' ' + N(J.h * 72 / 25.4) + ']/Resources ' + res + ' 0 R/Contents ' + c + ' 0 R>>'); kids.push(pg + ' 0 R'); }
      obj(1, '<</Type/Catalog/Pages 2 0 R/Lang(ms-MY)/ViewerPreferences<</PrintScaling/None/DisplayDocTitle true>>>>'); obj(2, '<</Type/Pages/Kids[' + kids.join(' ') + ']/Count ' + kids.length + '>>');
      var inf = next++; obj(inf, '<</Title(' + String(nama || 'KARIS').replace(/\.pdf$/, '').replace(/[^\w .-]/g, '-') + ')/Producer(KARIS)>>');
      var x = pos; put('xref\n0 ' + next + '\n0000000000 65535 f \n'); for (var i2 = 1; i2 < next; i2++) put(('000000000' + xref[i2]).slice(-10) + ' 00000 n \n'); put('trailer\n<</Size ' + next + '/Root 1 0 R/Info ' + inf + ' 0 R>>\nstartxref\n' + x + '\n%%EOF');
      return { blob: new Blob(parts, { type: 'application/pdf' }), halaman: P.length };
    } finally { fr.tutup(); }
  }
  window.KarisPdf = { jana: jana };
})();
