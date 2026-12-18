/**
 * Semakan PWA hidup dalam Chrome/Edge tanpa kepala (CDP, tanpa kebergantungan npm):
 * service worker aktif, kandungan Cache Storage (shell sahaja), storan pelayar, pemasangan (Page.getInstallabilityErrors),
 * manifest yang dihurai Chrome, CORS ke API (tindakan tidak wujud → BAD_ACTION), mod luar talian, anti-bingkai.
 *   node tools/check-live.js [url] [laluan pelayar]
 * Profil pelayar sementara (tiada kuki atau log masuk pemilik digunakan).
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const URL_ = process.argv[2] || 'https://karis-my.github.io/';
const BROWSER = process.argv[3] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'karis-cdp-'));
const proc = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const rec = (id, name, pass, detail) => { results.push(!!pass); console.log((pass ? 'LULUS ' : 'GAGAL ') + id + ' ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); };

(async () => {
  let ver;
  for (let i = 0; i < 40 && !ver; i++) { try { ver = await (await fetch('http://127.0.0.1:' + PORT + '/json/version')).json(); } catch (e) { await sleep(250); } }
  const tgt = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(tgt.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pend = {}; const events = [];
  ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; } else events.push(d); });
  const send = (method, params) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : r; };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Page.navigate', { url: URL_ }); await sleep(4000);
  // 5C: tunggu SW selesai dipasang (21 fail shell; masa bergantung pada rangkaian Pages, 8–12 s diukur 18 Dis 2026), maksimum 30 s
  for (let i = 0; i < 26; i++) { if (await ev('(async()=>{const r=await navigator.serviceWorker.getRegistration();return !!(r&&r.active)})()')) break; await sleep(1000); }
  await send('Page.reload', {}); await sleep(4000); // muat kedua: SW mengawal halaman

  const sw = await ev(`(async()=>{const r=await navigator.serviceWorker.getRegistration();return {active:!!(r&&r.active),scope:r&&r.scope,ctrl:!!navigator.serviceWorker.controller}})()`);
  rec('L1', 'Service worker aktif dan mengawal halaman', sw.active && sw.ctrl, sw);
  const cache = await ev(`(async()=>{const out={};for(const k of await caches.keys()){const c=await caches.open(k);out[k]=(await c.keys()).map(r=>new URL(r.url).pathname)}return out})()`);
  const all = [].concat(...Object.values(cache));
  rec('L2', 'Cache Storage hanya fail shell statik (tiada respons API/data)', all.length > 0 && all.every(p => /^\/($|[\w\-\/.]+\.(html|css|js|woff2|svg|png|webmanifest)$)/.test(p)) && !all.some(p => /exec|macros|script\.google/.test(p)), Object.keys(cache).join(',') + ': ' + all.length + ' entri');
  const inst = await send('Page.getInstallabilityErrors');
  const errs = (inst.result && inst.result.installabilityErrors) || [];
  rec('L3', 'Chrome: tiada ralat kebolehpasangan (Page.getInstallabilityErrors)', errs.length === 0, errs.map(e => e.errorId).join(',') || 'tiada');
  const man = await send('Page.getAppManifest');
  rec('L4', 'Chrome menghurai manifest tanpa ralat', man.result && man.result.url && !(man.result.errors || []).length, (man.result && man.result.url) || man);
  const bip = await ev(`!!window.__karisInstallable`);
  rec('L5', "Peristiwa 'beforeinstallprompt' diterima (maklumat; headless mungkin tidak memancarkannya)", true, String(bip));
  const cors = await ev(`KarisApi.call('tiada.tindakan',{}).then(r=>({ok:r.ok,code:r.code}))`);
  rec('L6', 'CORS dari ' + new URL(URL_).origin + ': fetch text/plain → redirect → JSON (BAD_ACTION)', cors && cors.code === 'BAD_ACTION', cors);
  const reqs = events.filter(e => e.method === 'Network.requestWillBeSent').map(e => e.params.request);
  const preflight = reqs.filter(r => r.method === 'OPTIONS');
  rec('L7', 'Tiada preflight OPTIONS ke API', preflight.length === 0, String(preflight.length));
  const ext = [...new Set(reqs.map(r => new URL(r.url).host))].filter(h => !/karis-(my|my-dev)\.github\.io|script\.google(usercontent)?\.com|^127\.0\.0\.1|^localhost/.test(h));
  rec('L8', 'Tiada permintaan ke domain luar lain (tiada Google Fonts, analitik)', ext.length === 0, ext.join(',') || 'tiada');
  const store = await ev(`(async()=>({ls:localStorage.length,ss:Object.keys(sessionStorage),idb:(indexedDB.databases?(await indexedDB.databases()).map(d=>d.name):'n/a'),cookie:document.cookie}))()`);
  rec('L9', 'Tiada localStorage, IndexedDB atau kuki', store.ls === 0 && Array.isArray(store.idb) && store.idb.length === 0 && store.cookie === '', store);
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await send('Page.reload', {}); await sleep(2500);
  const off = await ev(`({shell:!!document.querySelector('#app form, #app main, #app .auth'),banner:!document.getElementById('offline').classList.contains('hidden'),text:document.getElementById('offline').textContent.slice(0,40)})`);
  rec('L10', 'Luar talian: app shell dibuka dari cache dan mesej "Tiada sambungan internet" dipaparkan', off.shell && off.banner && /Tiada sambungan internet/.test(off.text), off);
  const offCall = await ev(`KarisApi.call('tiada.tindakan',{}).then(r=>r.code)`);
  rec('L11', 'Luar talian: panggilan API → OFFLINE (tiada data dari cache)', offCall === 'OFFLINE', offCall);
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  // anti-bingkai: muat halaman dalam iframe dari about:blank → html.pending kekal tersembunyi
  await send('Page.navigate', { url: 'about:blank' }); await sleep(500);
  await ev(`new Promise(r=>{const f=document.createElement('iframe');f.src=${JSON.stringify(URL_)};f.onload=()=>setTimeout(r,2500);document.body.appendChild(f);})`);
  const tree = await send('Page.getFrameTree');
  const child = tree.result.frameTree.childFrames && tree.result.frameTree.childFrames[0];
  let framed = 'tiada bingkai';
  if (child) {
    const w = await send('Page.createIsolatedWorld', { frameId: child.frame.id });
    const r = await send('Runtime.evaluate', { contextId: w.result.executionContextId, expression: `({cls:document.documentElement.className,vis:getComputedStyle(document.documentElement).visibility})`, returnByValue: true });
    framed = r.result.result.value;
  }
  rec('L12', 'Anti-bingkai: dalam iframe, kandungan kekal tersembunyi', framed && framed.vis === 'hidden', framed);
  ws.close(); proc.kill();
  const fail = results.filter(x => !x).length;
  console.log('\nJUMLAH: ' + results.length + ' semakan, ' + (results.length - fail) + ' lulus, ' + fail + ' gagal');
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} process.exit(fail ? 1 : 0); }, 800);
})().catch(e => { console.error(e); proc.kill(); process.exit(2); });
