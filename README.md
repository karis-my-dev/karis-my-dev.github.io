# KARIS — frontend PWA

Frontend statik KARIS (HTML, CSS, JavaScript, `manifest.webmanifest` dan service worker) yang dihos di GitHub Pages: **https://karis-my-dev.github.io/** (DEV). Produksi: https://karis-my.github.io/.

> **Persekitaran DEV, data rekaan sahaja.** KARIS bukan produk rasmi Kementerian Pendidikan Malaysia (KPM).

## Seni bina

| Lapisan | Butiran |
|---|---|
| Frontend (repo ini, AWAM) | Laman statik di GitHub Pages. Tiada rahsia, kunci, e-mel sebenar atau data dalam repo ini |
| API | Google Apps Script Web App (`doPost`), repositori peribadi `karis-api`. URL Web App dalam `js/config.js` bukan rahsia |
| Data | Google Sheets dan Drive milik pemilik projek, tidak dikongsi; hanya dicapai oleh Apps Script |

**Permintaan API:**
- Kaedah: `POST` dengan `Content-Type: text/plain`. Ia permintaan "simple", jadi tiada preflight CORS.
- Badan permintaan: JSON `{action, token, payload, opId}`.
- Token sesi dihantar dalam badan permintaan dan disimpan dalam `sessionStorage` sahaja. Tiada kuki digunakan.
- Menutup tab, atau menutup aplikasi yang dipasang, menamatkan sesi pada peranti itu.
- Sesi juga tamat selepas 60 minit tidak aktif.

**Service worker (`sw.js`):**
- Ia cache *app shell* sahaja: HTML, CSS, JS, fon, ikon dan aset identiti.
- Data tidak pernah dicache. Panggilan API ialah POST rentas asal yang tidak dipintas.
- Tanpa sambungan, aplikasi memaparkan "Tiada sambungan internet".

**Keselamatan:**
- **CSP** melalui meta tag:
  - tiada skrip sebaris;
  - tiada domain luar selain API Apps Script;
  - fon dihos sendiri.
- **Semakan anti-bingkai** dalam JavaScript. GitHub Pages tidak boleh menghantar `X-Frame-Options`.
- **Semua kebenaran disemak di pelayan.** UI bukan lapisan keselamatan.

## Struktur

| Laluan | Kandungan |
|---|---|
| `index.html` | Kerangka, CSP, pautan manifest, meta iOS |
| `js/config.js` | Persekitaran (`ENV`) dan URL API DEV/PROD |
| `js/api.js` | Klien API: cuba semula `LOCK_TIMEOUT`, ralat seragam, luar talian |
| `js/app.js` | Skrin guru dan Super Admin, sidebar A–H, pemasangan, pendaftaran service worker |
| `css/app.css` | Reka bentuk Premium Colorful Glass dan `@font-face` setempat |
| `fonts/` | Inter dan Plus Jakarta Sans (subset latin, woff2) + lesen SIL OFL 1.1 |
| `assets/`, `icons/` | Aset Identiti Visual KARIS v1.0, disalin tanpa ubah oleh `tools/sync-assets.js` |
| `tools/check-pwa.js` | Semakan kriteria pemasangan Chrome dan semakan keselamatan statik |

## Fon dan aset

- **Inter** © The Inter Project Authors dan **Plus Jakarta Sans** © The Plus Jakarta Sans Project Authors. Kedua-duanya di bawah **SIL Open Font License 1.1** (`fonts/OFL-*.txt`).
- Fail woff2 ialah subset latin daripada binaan rasmi Google Fonts.
- Fon dihos dalam repo ini. Google Fonts tidak dipanggil semasa aplikasi berjalan.
- Logo, ikon dan nama KARIS ialah aset sementara. Semakan cap dagangan (K32) wajib sebelum pelancaran awam.

## Semakan

```powershell
node tools/check-pwa.js https://karis-my-dev.github.io/
```

## Memasang aplikasi

- **Android (Chrome):** buka https://karis-my-dev.github.io/, kemudian pilih menu ⋮ → **Pasang aplikasi** (atau **Tambah ke skrin utama**). Anda juga boleh tekan butang **Pasang aplikasi KARIS** pada skrin log masuk.
- **iPhone/iPad (Safari):** pilih Kongsi → **Tambah ke Skrin Utama**, kemudian buka KARIS daripada ikon itu dan log masuk. **Pengguna iPhone patut memasang KARIS supaya kekal log masuk:** Safari memadam sesi laman yang tidak dibuka selama 7 hari, tetapi tidak memadam sesi aplikasi pada skrin utama.
- **Desktop (Chrome/Edge):** tekan ikon pasang ⊕ pada bar alamat.
