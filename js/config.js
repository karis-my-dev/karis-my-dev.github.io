/**
 * KARIS — konfigurasi persekitaran frontend (PWA). Fail ini AWAM.
 * URL Web App Apps Script bukan rahsia (keputusan pemilik 16 Dis 2026). JANGAN letak kunci, token, e-mel,
 * ID folder Drive atau ID Sheet di sini.
 */
window.KARIS_CONFIG = Object.freeze({
  ENV: 'DEV',
  API: Object.freeze({
    DEV: 'https://script.google.com/macros/s/AKfycbxot98JgvMvHygclE9SGrmBFVJ-kj4WZwIkjno-vr2Bfe3G7H-WkjfpsWMNxFw2RCXZ/exec',
    PROD: '' // belum ada; ditetapkan semasa persediaan produksi (senarai semak deploy No. 10)
  }),
  APP_VERSION: '1b.1',
  REQUEST_TIMEOUT_MS: 60000
});
