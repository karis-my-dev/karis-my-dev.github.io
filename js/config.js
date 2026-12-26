/**
 * KARIS — konfigurasi persekitaran frontend (PWA). Fail ini AWAM.
 * URL Web App Apps Script bukan rahsia (keputusan pemilik 16 Dis 2026). JANGAN letak kunci, token, e-mel,
 * ID folder Drive atau ID Sheet di sini.
 */
window.KARIS_CONFIG = Object.freeze({
  ENV: 'DEV',
  API: Object.freeze({
    DEV: 'https://script.google.com/macros/s/AKfycbxot98JgvMvHygclE9SGrmBFVJ-kj4WZwIkjno-vr2Bfe3G7H-WkjfpsWMNxFw2RCXZ/exec',
    PROD: 'https://script.google.com/macros/s/AKfycbx3V6_zoz27OVhpqP0-jgkZO-Nzsneddyyrg_yGUOwQvmu7h0bxssOuIdDzAeTKVGtW/exec' // KARIS (PROD), Iterasi 5 (17 Dis 2026)
  }),
  HELP: false, // Iterasi 10B: Bantuan diterbitkan (true) selepas penasihat mengesahkan Lampiran B
  APP_VERSION: '10.1', // mesti sama dengan VERSION dalam sw.js dan ?v= dalam index.html (diuji)
  REQUEST_TIMEOUT_MS: 60000
});
