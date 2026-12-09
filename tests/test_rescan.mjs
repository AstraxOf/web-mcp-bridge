// «Reescanear» (botón del panel) debe ejecutar el ÚLTIMO mcp_call de la IA aunque se hubiera memorizado
// como antiguo (conversación abierta con la llamada ya pendiente). Issue #8.
import assert from 'node:assert/strict';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.location = { pathname: '/c/t', href: 'http://x/c/t' };
globalThis.sessionStorage = { getItem: () => null, setItem() {} };
globalThis.document = { body: {}, hidden: false, addEventListener() {}, removeEventListener() {}, hasFocus: () => true };
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };

let messages = [];
const mk = (t) => ({ textContent: t, closest: () => null, getAttribute: () => null });
const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return String(h); };
globalThis.WMB = {
  sleep: (ms) => sleep(Math.min(ms, 5)),
  waitFor: async (fn) => fn() || null,
  isBackground: () => false,
  bg: async () => ({}),
  hash,
  firstVisible: () => null,
  allMatches: () => messages,
  exists: () => false,
  extractMcpCalls: (t) => [...String(t).matchAll(/CALL:(\w+)/g)].map((m) => ({ name: m[1] })),
  extensionAlive: () => true,
  dom: { getText: () => '', setText: async () => true, purgeStale: async () => false },
};
await import('../content_scripts/adapters/base_adapter.js');

const adapter = new WMB.BaseAdapter({ id: 't', name: 'T', selectors: { composer: ['c'], sendButton: ['s'], assistantMessages: ['a'], stopButton: ['x'] } });
const fired = [];
const logs = [];
adapter.debug = (level, msg) => logs.push(msg);
messages = [mk('CALL:older'), mk('listo'), mk('voy a leer. CALL:pending')];
const stop = adapter.observeResponses((d) => fired.push(d.call.name));
adapter.rescan();
assert.deepEqual(fired, [], 'al abrir (ventana baseline) las llamadas solo se memorizan');

adapter.forceRescan();
assert.deepEqual(fired, ['pending'], 'Reescanear ejecuta la última llamada pendiente, y solo esa');

adapter.rescan(); await sleep(30); adapter.rescan();
assert.deepEqual(fired, ['pending'], 'el análisis normal posterior no la repite');

adapter.forceRescan();
assert.deepEqual(fired, ['pending', 'pending'], 'cada pulsación del usuario vuelve a leer la última respuesta');

messages.push(mk('respuesta final sin llamada'));
logs.length = 0;
adapter.forceRescan();
assert.deepEqual(fired, ['pending', 'pending'], 'sin llamada en el último mensaje no se ejecuta nada');
assert.ok(logs.length > 0, 'el usuario recibe un aviso si no hay nada que ejecutar');
stop();
console.log('✔ test_rescan: todo correcto');
