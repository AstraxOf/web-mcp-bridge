// Pruebas de las actualizaciones automáticas (v1.8.1): validación de la release, decisiones y el flujo completo del service worker
// (detección → instalación por el lanzador → recarga → «recién actualizada») con chrome.*, fetch y el lanzador simulados.
// Nunca toca internet ni el lanzador real.
import assert from 'node:assert/strict';
import { parseRelease, shouldAutoApply, publicUpdate, isNewer, AUTO_RETRY_MS, RELEASE_TAG_RE } from '../background/updater.js';

// ───────── 1) Lógica pura ─────────
const good = {
  tag_name: 'v1.8.2', name: 'Web MCP Bridge 1.8.2', draft: false, prerelease: false, published_at: '2026-12-04T10:00:00Z',
  html_url: 'https://github.com/AstraxOf/web-mcp-bridge/releases/tag/v1.8.2',
  body: '## Novedades\n\n**Nuevo**: actualizaciones automáticas.\n\n\n\n- `fix` Gemini',
};
let parsed = parseRelease(good);
assert.equal(parsed.ok, true);
assert.equal(parsed.release.version, '1.8.2');
assert.equal(parsed.release.tag, 'v1.8.2');
assert.ok(!/[#*`]/.test(parsed.release.notes), 'las notas salen como texto sencillo');
assert.ok(!/\n{3,}/.test(parsed.release.notes));
assert.equal(parsed.release.url, good.html_url);

for (const bad of [null, [], 'x', {}, { ...good, tag_name: 'latest' }, { ...good, tag_name: 'v1.8' }, { ...good, tag_name: '1.8.2' },
  { ...good, tag_name: 'v1.8.2; rm -rf' }, { ...good, tag_name: 'v1.8.2-beta' }, { ...good, tag_name: 'v99999.1.1' },
  { ...good, draft: true }, { ...good, prerelease: true }]) {
  assert.equal(parseRelease(bad).ok, false, JSON.stringify(bad));
}
assert.ok(RELEASE_TAG_RE.test('v1.8.2') && !RELEASE_TAG_RE.test('v1.8.2\n'));
// un enlace fuera de GitHub se sustituye por el de la etiqueta; texto largo y caracteres de control se recortan
parsed = parseRelease({ ...good, html_url: 'https://evil.example/x', name: 'x'.repeat(500), body: 'a\u202eb'.repeat(900) });
assert.equal(parsed.release.url, 'https://github.com/AstraxOf/web-mcp-bridge/releases/tag/v1.8.2');
assert.ok(parsed.release.name.length <= 80 && parsed.release.notes.length <= 700 && !/\u202e/.test(parsed.release.notes));
assert.equal(parseRelease({ ...good, name: '' }).release.name, 'Web MCP Bridge 1.8.2');

assert.equal(isNewer('1.8.2', '1.8.1'), true);
assert.equal(isNewer('1.8.1', '1.8.1'), false);
assert.equal(isNewer('1.8.0', '1.8.1'), false);
assert.equal(isNewer('1.10.0', '1.9.9'), true, 'comparación numérica, no de texto');
assert.equal(isNewer('basura', '1.8.1'), false);

const rec = { latest: { tag: 'v1.8.2', version: '1.8.2' } };
const base = { record: rec, settings: { autoUpdate: true }, launcherOnline: true, busy: false, current: '1.8.1', now: 1_000_000 };
assert.equal(shouldAutoApply(base), true);
assert.equal(shouldAutoApply({ ...base, settings: { autoUpdate: false } }), false, 'ajuste apagado');
assert.equal(shouldAutoApply({ ...base, settings: {} }), true, 'por defecto está activado');
assert.equal(shouldAutoApply({ ...base, launcherOnline: false }), false, 'sin lanzador no se puede');
assert.equal(shouldAutoApply({ ...base, busy: true }), false, 'con una llamada MCP en curso espera');
assert.equal(shouldAutoApply({ ...base, current: '1.8.2' }), false, 'ya está instalada');
assert.equal(shouldAutoApply({ ...base, record: {} }), false);
const failed = { ...rec, autoTried: { tag: 'v1.8.2', at: 1_000_000 - 1000, ok: false } };
assert.equal(shouldAutoApply({ ...base, record: failed }), false, 'tras un fallo no insiste enseguida');
assert.equal(shouldAutoApply({ ...base, record: failed, now: 1_000_000 + AUTO_RETRY_MS }), true, 'pasado el plazo reintenta');
assert.equal(shouldAutoApply({ ...base, record: { ...rec, autoTried: { tag: 'v1.8.2', at: 1, ok: true } } }), false, 'aplicada pero sigue vieja (otra carpeta): no insiste');
assert.equal(shouldAutoApply({ ...base, record: { ...failed, latest: { tag: 'v1.8.3', version: '1.8.3' } } }), true, 'otra versión, otro intento');

let pub = publicUpdate({ ...rec, checkedAt: 5 }, '1.8.1');
assert.equal(pub.available, true); assert.equal(pub.latest.version, '1.8.2'); assert.equal(pub.applying, false); assert.equal(pub.checkedAt, 5);
assert.equal(publicUpdate(rec, '1.8.2').available, false);
assert.equal(publicUpdate({ ...rec, pending: { to: '1.8.2' } }, '1.8.1').applying, true);
assert.equal(publicUpdate({ ...rec, applyError: 'x' }, '1.8.2').applyError, null, 'sin versión pendiente no se enseñan errores viejos');
const done = { to: '1.8.2', notes: 'n', dismissed: false };
assert.deepEqual(publicUpdate({ done }, '1.8.2').done, done);
assert.equal(publicUpdate({ done: { ...done, dismissed: true } }, '1.8.2').done, null);
assert.equal(publicUpdate({ done }, '1.8.1').done, null, 'si la versión instalada es menor, no se felicita');
assert.equal(publicUpdate(null, '1.8.1').available, false);
console.log('OK lógica pura');

// ───────── 2) Service worker con todo simulado ─────────
const store = {};
let manifestVersion = '1.8.1';
let onMessage; let onAlarm; let onNotifClick;
const reloads = [];
const notified = [];
const tabsCreated = [];
const calls = [];
const net = { release: { ...good }, releaseStatus: 200, launcherUp: true, applyStatus: 200, applyBody: { ok: true, version: '1.8.2', launcher_changed: false } };
const applyCalls = () => calls.filter((c) => c.url.includes('/update/apply'));

globalThis.chrome = {
  storage: { local: {
    get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in store).map((k) => [k, structuredClone(store[k])])),
    set: async (obj) => { Object.assign(store, structuredClone(obj)); },
    remove: async (key) => { for (const k of [].concat(key)) delete store[k]; },
  } },
  runtime: {
    onMessage: { addListener: (fn) => { onMessage = fn; } },
    onInstalled: { addListener() {} },
    getManifest: () => ({ version: manifestVersion }),
    getURL: (path) => `chrome-extension://test/${path}`,
    reload: () => { reloads.push(Date.now()); },
  },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  alarms: { create() {}, onAlarm: { addListener: (fn) => { onAlarm = fn; } } },
  tabs: { query: async () => [], sendMessage: async () => {}, create: (opts) => { tabsCreated.push(opts.url); }, update: async () => {} },
  windows: { update: async () => {} },
  notifications: {
    create: (id, opts, cb) => { notified.push({ id, ...opts }); cb?.(); },
    clear() {},
    onClicked: { addListener: (fn) => { onNotifClick = fn; } },
  },
};
globalThis.fetch = async (input, opts = {}) => {
  const url = String(input);
  calls.push({ url, method: opts.method ?? 'GET' });
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, url, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.startsWith('https://api.github.com/repos/AstraxOf/web-mcp-bridge/releases/latest')) return reply(net.releaseStatus, net.release);
  if (url.startsWith('https://raw.githubusercontent.com/')) return reply(404, {});                // notices.json: sin avisos
  if (url.startsWith('http://127.0.0.1:8098/')) {
    if (!net.launcherUp) throw new TypeError('Failed to fetch');
    const path = new URL(url).pathname;
    if (path === '/status') return reply(200, { ok: true, launcher: true, version: '1.8.1', paused: false, update: true });
    if (path === '/update/apply') return reply(net.applyStatus, net.applyBody);
  }
  throw new TypeError('Failed to fetch');                                                          // puerto del puente (8099), etc.
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (msg) => new Promise((resolve) => onMessage(msg, {}, resolve));
const state = async () => (await call({ type: 'GET_STATE' })).update;
async function waitFor(cond, what, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await cond()) return; await sleep(25); }
  throw new Error(`tiempo agotado esperando: ${what}`);
}
function resetWorld(over = {}) {
  for (const k of Object.keys(store)) delete store[k];
  calls.length = 0; notified.length = 0; tabsCreated.length = 0;
  Object.assign(net, { release: { ...good }, releaseStatus: 200, launcherUp: true, applyStatus: 200, applyBody: { ok: true, version: '1.8.2', launcher_changed: false }, ...over });
  manifestVersion = '1.8.1';
}
let instance = 0;
const boot = async () => { instance += 1; await import(`../background/background.js?i=${instance}`); };   // «reiniciar el service worker»

// A) Sin lanzador: detecta, avisa UNA vez y no instala nada
net.launcherUp = false;
await boot();
await waitFor(async () => (await state()).available, 'detectar la versión nueva');
let up = await state();
assert.equal(up.latest.version, '1.8.2'); assert.equal(up.applying, false); assert.equal(up.current, '1.8.1');
await waitFor(() => notified.some((n) => n.id === 'wmb-update:v1.8.2'), 'aviso de versión nueva');
let res = await call({ type: 'APPLY_UPDATE' });
assert.equal(res.ok, false); assert.match(res.error, /launcher/i);
assert.equal(applyCalls().length, 0, 'sin lanzador no se pide nada');
await call({ type: 'CHECK_UPDATE' });
await sleep(150);
assert.equal(notified.filter((n) => n.id === 'wmb-update:v1.8.2').length, 1, 'el aviso sale una sola vez');
console.log('OK A: sin lanzador avisa y no instala');

// B) Con lanzador y ajuste activo (por defecto): se instala sola y la extensión se recarga
net.launcherUp = true;
await call({ type: 'PROBE_BRIDGE' });
await call({ type: 'CHECK_UPDATE' });
await waitFor(() => applyCalls().length === 1, 'instalación automática');
assert.equal(applyCalls()[0].method, 'POST');
assert.ok(applyCalls()[0].url.endsWith('/update/apply?tag=v1.8.2'), applyCalls()[0].url);
up = await state();
assert.equal(up.applying, true, 'mientras se recarga el panel ve «actualizando»');
await waitFor(() => store.wmb_selfupdate?.pending, 'guardar la actualización pendiente');
assert.equal(store.wmb_selfupdate.pending.to, '1.8.2'); assert.equal(store.wmb_selfupdate.autoTried.ok, true);
await call({ type: 'CHECK_UPDATE' });
await sleep(150);
assert.equal(applyCalls().length, 1, 'no se instala dos veces');
assert.equal(reloads.length, 0, 'la recarga espera un momento para que la respuesta llegue al panel');
await waitFor(() => reloads.length === 1, 'recarga de la extensión', 3000);
console.log('OK B: instala sola y recarga');

// C) Tras la recarga (ya con la versión nueva): «recién actualizada», aviso y enlace a las novedades
manifestVersion = '1.8.2';
await boot();
await waitFor(async () => (await state()).done, 'estado «recién actualizada»');
up = await state();
assert.equal(up.done.to, '1.8.2'); assert.equal(up.done.from, '1.8.1'); assert.equal(up.available, false); assert.equal(up.applying, false);
assert.match(up.done.notes, /Novedades/);
assert.ok(notified.some((n) => n.id === 'wmb-update:done-1.8.2' && /1\.8\.2/.test(n.title)));
assert.equal(store.wmb_selfupdate.pending, null);
await onNotifClick('wmb-update:done-1.8.2');
assert.deepEqual(tabsCreated, ['https://github.com/AstraxOf/web-mcp-bridge/releases/tag/v1.8.2']);
await onNotifClick('wmb-notice:otro');                                   // los avisos del autor no se confunden con éstos
assert.equal(tabsCreated.length, 1);
res = await call({ type: 'DISMISS_UPDATE' });
assert.equal(res.update.done, null);
assert.equal(applyCalls().length, 1, 'ya está al día: no se vuelve a instalar');
console.log('OK C: recién actualizada');

// C2) Archivos cambiados pero el navegador sigue con la versión vieja (extensión cargada desde otra carpeta)
resetWorld();
store.wmb_selfupdate = { latest: { tag: 'v1.8.2', version: '1.8.2', notes: '', url: null }, checkedAt: Date.now(), pending: { from: '1.8.1', to: '1.8.2', tag: 'v1.8.2', at: Date.now() - 6 * 60_000 }, autoTried: { tag: 'v1.8.2', at: 1, ok: true } };
net.launcherUp = false;
await boot();
await waitFor(() => store.wmb_selfupdate.pending === null, 'abandonar la actualización pendiente');
assert.match(store.wmb_selfupdate.applyError, /old version/i);
assert.equal(reloads.length, 1, 'no se recarga en bucle');
console.log('OK C2: pendiente que no cambió la versión');

// D) El lanzador rechaza (carpeta con git): error visible, un aviso, sin reintentos automáticos; el botón manual sí reintenta
resetWorld({ applyStatus: 422, applyBody: { ok: false, code: 'git', error: 'git clone' } });
await boot();
await waitFor(() => applyCalls().length === 1, 'primer intento automático');
await waitFor(async () => (await state()).applyError, 'mostrar el error');
up = await state();
assert.match(up.applyError, /git clone/); assert.equal(up.available, true); assert.equal(up.applying, false);
await waitFor(() => notified.some((n) => /Couldn't update/.test(n.title)), 'aviso de fallo');
assert.equal(notified.filter((n) => /Couldn't update/.test(n.title)).length, 1);
await call({ type: 'CHECK_UPDATE' });
await sleep(200);
assert.equal(applyCalls().length, 1, 'tras un fallo no insiste sola');
res = await call({ type: 'APPLY_UPDATE' });
assert.equal(res.ok, false); assert.match(res.error, /git clone/); assert.equal(applyCalls().length, 2);
assert.equal(reloads.length, 1, 'un fallo nunca recarga');
console.log('OK D: rechazo del lanzador');

// D2) Lanzador antiguo (sin /update/apply) y otros códigos
resetWorld({ applyStatus: 404, applyBody: null });
store.wmb_settings = { autoUpdate: false };
await boot();
await waitFor(async () => (await state()).available, 'detectar');
await call({ type: 'PROBE_BRIDGE' });
res = await call({ type: 'APPLY_UPDATE' });
assert.equal(res.ok, false); assert.match(res.error, /older version/i);
net.applyStatus = 422; net.applyBody = { ok: false, code: 'not_newer', error: 'x' };
res = await call({ type: 'APPLY_UPDATE' });
assert.match(res.error, /different folder/i);
net.applyStatus = 409; net.applyBody = { ok: false, code: 'busy', error: 'an update is already running' };
res = await call({ type: 'APPLY_UPDATE' });
assert.match(res.error, /already running/i);
console.log('OK D2: lanzador antiguo y otros rechazos');

// E) Ajuste apagado: avisa pero NO instala solo; el botón «Actualizar ahora» sí funciona
resetWorld();
store.wmb_settings = { autoUpdate: false };
const before = reloads.length;
await boot();
await waitFor(async () => (await state()).available, 'detectar con el ajuste apagado');
await call({ type: 'PROBE_BRIDGE' });
await call({ type: 'CHECK_UPDATE' });
await sleep(250);
assert.equal(applyCalls().length, 0, 'con el ajuste apagado no se instala sola');
assert.ok(notified.some((n) => n.id === 'wmb-update:v1.8.2'), 'pero avisa');
res = await call({ type: 'APPLY_UPDATE' });
assert.equal(res.ok, true); assert.equal(res.version, '1.8.2'); assert.equal(applyCalls().length, 1);
await waitFor(() => reloads.length === before + 1, 'recarga tras la instalación manual', 3000);
console.log('OK E: manual con el ajuste apagado');

// F) Respuestas raras de GitHub: se ignoran y se informa; nunca se instala algo que no sea vX.Y.Z
resetWorld({ release: { tag_name: 'nightly', draft: false, prerelease: false }, launcherUp: false });
await boot();
await waitFor(async () => (await state()).error, 'error por respuesta rara');
assert.match((await state()).error, /release/i);
assert.equal(applyCalls().length, 0);
net.release = { ...good, draft: true };
res = await call({ type: 'CHECK_UPDATE' });
assert.equal(res.ok, false);
net.release = { ...good }; net.releaseStatus = 500;
res = await call({ type: 'CHECK_UPDATE' });
assert.equal(res.ok, false); assert.match(res.error, /HTTP 500/);
net.releaseStatus = 200;
res = await call({ type: 'CHECK_UPDATE' });
assert.equal(res.ok, true); assert.equal(res.update.error, null, 'al recuperarse se limpia el error');
assert.equal((await call({ type: 'CHECK_UPDATE' })).update.latest.tag, 'v1.8.2');
console.log('OK F: respuestas raras');

// G) Ya al día: nada que hacer
resetWorld({ release: { ...good, tag_name: 'v1.8.1' } });
await boot();
await waitFor(async () => (await state()).checkedAt > 0, 'primera comprobación');
up = await state();
assert.equal(up.available, false); assert.equal(up.latest, null);
assert.equal(applyCalls().length, 0); assert.equal(notified.length, 0);
console.log('OK G: al día');

console.log('✔ test_update: todo correcto');
process.exit(0); // el keepalive del service worker mantiene vivo el proceso
