/**
 * Salin aset Identiti Visual KARIS v1.0 TANPA DIUBAH ke dalam frontend (assets/, icons/).
 * Aset sementara (Daftar v1.5: K31; K32 wajib sebelum pelancaran awam).
 * Dijalankan oleh penyelenggara pada mesin pemilik projek (folder sumber tidak berada dalam repo ini):
 *   node tools/sync-assets.js "<laluan ke folder IDENTITI VISUAL KARIS>"
 */
const fs = require('fs');
const path = require('path');
const IV = process.argv[2] || path.join(__dirname, '..', '..', '..', 'IDENTITI VISUAL KARIS');
const ROOT = path.join(__dirname, '..');
const copies = [
  ['03-ikon-navigasi/karis-ikon-navigasi-sprite.svg', 'assets/karis-ikon-navigasi-sprite.svg'],
  ['01-logo/svg/karis-lockup-mendatar.svg', 'assets/karis-lockup-mendatar.svg'],
  ['01-logo/svg/karis-logo-utama.svg', 'assets/karis-logo-utama.svg'],
  ['02-ikon-aplikasi/svg/karis-ikon-aplikasi.svg', 'assets/karis-ikon-aplikasi.svg'],
  ['02-ikon-aplikasi/svg/favicon.svg', 'icons/favicon.svg'],
  ['02-ikon-aplikasi/favicon.ico', 'icons/favicon.ico'],
  ['02-ikon-aplikasi/png/favicon-32px.png', 'icons/favicon-32px.png'],
  ['02-ikon-aplikasi/png/karis-ikon-aplikasi-180px.png', 'icons/apple-touch-icon-180.png'],
  ['02-ikon-aplikasi/png/karis-ikon-aplikasi-192px.png', 'icons/icon-192.png'],
  ['02-ikon-aplikasi/png/karis-ikon-aplikasi-512px.png', 'icons/icon-512.png'],
  ['02-ikon-aplikasi/png/karis-ikon-aplikasi-maskable-192px.png', 'icons/maskable-192.png'],
  ['02-ikon-aplikasi/png/karis-ikon-aplikasi-maskable-512px.png', 'icons/maskable-512.png']
];
for (const [src, dst] of copies) {
  fs.mkdirSync(path.dirname(path.join(ROOT, dst)), { recursive: true });
  fs.copyFileSync(path.join(IV, src), path.join(ROOT, dst));
  console.log('disalin', dst);
}
