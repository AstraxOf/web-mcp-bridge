// Pruebas del service worker (permisos, MCP por defecto, migración) con la API de Chrome simulada.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// ───────── Mocks de chrome.* y WebSocket ─────────
const store = {};
const focusLog = [];
let onMessage;
let installed;
let onCommand;
globalThis.chrome = {
  storage: { local: {
    get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in store).map((k) => [k, structuredClone(store[k])])),
    set: async (obj) => { Object.assign(store, structuredClone(obj)); },
    remove: async (key) => { delete store[key]; },
  } },
  runtime: { onMessage: { addListener: (fn) => { onMessage = fn; } }, onInstalled: { addListener: (fn) => { installed = fn; } }, getManifest: () => ({ version: '99.0.0' }) },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  alarms: { create() {}, onAlarm: { addListener() {} } },
  commands: { onCommand: { addListener: (fn) => { onCommand = fn; } } },
  tabs: {
    query: async () => [{ id: 7, windowId: 70 }], sendMessage: async () => {},
    update: async (tabId, props) => { focusLog.push(['tab', tabId, props.active]); },
  },
  windows: { update: async (windowId, props) => { focusLog.push(['win', windowId, props.focused]); } },
};
class FakeWebSocket {
  static OPEN = 1; static CONNECTING = 0;
  constructor(url) { this.url = url; this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 5); }
  send(raw) {
    const msg = JSON.parse(raw);
    if (msg.id === undefined) return;
    const results = {
      initialize: { serverInfo: { name: 'fake' } },
      'tools/list': { tools: [{ name: 'astrax_ver_pantalla', description: 'ver', inputSchema: { type: 'object', properties: {} } }] },
      'tools/call': { content: [{ type: 'image', data: 'QUJD', mimeType: 'image/jpeg' }] },
      ping: {},
    };
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: results[msg.method] ?? {} }) }), 2);
  }
  close() { this.readyState = 3; this.onclose?.(); }
}
globalThis.WebSocket = FakeWebSocket;
globalThis.fetch = async () => { throw new TypeError('Failed to fetch (sin red en las pruebas)'); }; // v1.8.1: nada de red ni de actualizaciones reales

const call = (msg, sender) => new Promise((resolve) => onMessage(msg, sender, resolve));
await import('../background/background.js');

// 1) Instalación limpia: NINGÚN MCP (astrax_mcp es del usuario, no una integración nativa)
await installed();
let state = await call({ type: 'GET_STATE' });
assert.equal(state.servers.length, 0);
assert.equal((await call({ type: 'GET_ACTIVE_TOOLS' })).tools.length, 0);

// 1b) Un marcador sin dirección de la 1.1 se descarta al actualizar
await chrome.storage.local.set({ wmb_servers: [{ id: 'old', name: 'astrax_mcp', url: '', enabled: false, permission: 'ask' }] });
await installed();
assert.equal((await call({ type: 'GET_STATE' })).servers.length, 0);

// 2) El usuario añade el suyo y se conecta
assert.equal((await call({ type: 'ADD_SERVER', name: 'astrax_mcp', url: 'ws://localhost:8080' })).ok, true);
const id = (await call({ type: 'GET_STATE' })).servers[0].id;
await new Promise((r) => setTimeout(r, 300)); // margen para reconcile() + handshake del MCP falso
state = await call({ type: 'GET_STATE' });
assert.equal(state.servers[0].enabled, true);
assert.equal(state.servers[0].status, 'connected');
assert.equal(state.servers[0].permission, 'ask');
assert.equal(state.servers[0].slug, 'astrax_mcp');

// 3) Permiso «ask»: hay herramientas; la imagen llega íntegra desde el MCP
let tools = await call({ type: 'GET_ACTIVE_TOOLS' });
assert.equal(tools.tools.length, 1);
// 3b) v1.7.2: con la misma huella (`since`) no se reenvía la lista de herramientas
assert.ok(tools.sig);
const same = await call({ type: 'GET_ACTIVE_TOOLS', since: tools.sig });
assert.equal(same.unchanged, true);
assert.equal(same.tools, undefined);
assert.equal((await call({ type: 'GET_ACTIVE_TOOLS', since: 'otra' })).tools.length, 1);

// 3c) Atajo de teclado: apaga y enciende todo el bridge (mismo interruptor general del popup)
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
assert.ok(manifest.commands?.['toggle-bridge']?.suggested_key?.default, 'el atajo debe estar declarado en manifest.json');
assert.equal(typeof onCommand, 'function');
await onCommand('unknown-command');
assert.equal((await call({ type: 'GET_STATE' })).settings.bridgeEnabled, true, 'un comando desconocido no cambia nada');
await onCommand('toggle-bridge');
state = await call({ type: 'GET_STATE' });
assert.equal(state.settings.bridgeEnabled, false);
tools = await call({ type: 'GET_ACTIVE_TOOLS' });
assert.equal(tools.disabled, true);
assert.equal(tools.tools.length, 0);
const blocked = await call({ type: 'CALL_TOOL', server: 'astrax_mcp', name: 'astrax_ver_pantalla', arguments: {} });
assert.equal(blocked.ok, false);
assert.match(blocked.error, /turned off/);
await onCommand('toggle-bridge');
state = await call({ type: 'GET_STATE' });
assert.equal(state.settings.bridgeEnabled, true);
await new Promise((r) => setTimeout(r, 300));
assert.equal((await call({ type: 'GET_ACTIVE_TOOLS' })).tools.length, 1);

let res = await call({ type: 'CALL_TOOL', server: 'astrax_mcp', name: 'astrax_ver_pantalla', arguments: {} });
assert.equal(res.result.content[0].type, 'image');
assert.equal(res.result.content[0].data, 'QUJD');

// 4) Selector global y por MCP
assert.equal((await call({ type: 'SET_ALL_PERMISSIONS', permission: 'allow' })).ok, true);
state = await call({ type: 'GET_STATE' });
assert.equal(state.servers[0].permission, 'allow');
assert.equal(state.settings.defaultPermission, 'allow');
assert.match((await call({ type: 'SET_PERMISSION', id, permission: 'siempre' })).error, /Invalid permission/);

// 5) Un MCP añadido después hereda el permiso global
assert.equal((await call({ type: 'ADD_SERVER', name: 'otro', url: 'ws://localhost:9001' })).ok, true);
state = await call({ type: 'GET_STATE' });
assert.equal(state.servers.find((s) => s.name === 'otro').permission, 'allow');

// 6) «No permitir»: sin herramientas para la IA y llamada bloqueada también en el background
await call({ type: 'SET_PERMISSION', id, permission: 'deny' });
tools = await call({ type: 'GET_ACTIVE_TOOLS' });
assert.equal(tools.tools.length, 0);
res = await call({ type: 'CALL_TOOL', server: 'astrax_mcp', name: 'astrax_ver_pantalla', arguments: {} });
assert.equal(res.ok, false);
assert.match(res.error, /doesn't allow/);

// 7) Migración desde 1.0: autoExecute=true → permiso «allow»; sin él → «ask»
await chrome.storage.local.set({ wmb_settings: { autoExecute: true }, wmb_servers: [{ id: 'old', name: 'astrax-mcp', url: 'ws://localhost:8080', enabled: true }] });
state = await call({ type: 'GET_STATE' });
assert.equal(state.servers[0].permission, 'allow');
assert.equal(state.servers[0].slug, 'astrax_mcp');
await chrome.storage.local.set({ wmb_settings: {} });
state = await call({ type: 'GET_STATE' });
assert.equal(state.servers[0].permission, 'ask');

// 8) Temporizador del service worker (no se congela con la pestaña oculta) y «despertar» de pestaña con vuelta a la anterior
const t0 = Date.now();
assert.equal((await call({ type: 'SLEEP', ms: 80 })).ok, true);
assert.ok(Date.now() - t0 >= 70);
const focus = await call({ type: 'FOCUS_TAB' }, { tab: { id: 3, windowId: 30 } });
assert.deepEqual(focus.prev, { tabId: 7, windowId: 70 });
await call({ type: 'RESTORE_FOCUS', prev: focus.prev });
assert.deepEqual(focusLog, [['tab', 3, true], ['win', 30, true], ['tab', 7, true], ['win', 70, true]]);


// Compatibilidad, persistencia y validación de los límites de descripción.
await chrome.storage.local.set({ wmb_settings: { autoSend: false } });
let descriptions = (await call({ type: 'GET_STATE' })).settings;
assert.equal(descriptions.descriptionMode, 'compact');
assert.equal(descriptions.toolDescriptionLimit, 400);
assert.equal(descriptions.parameterDescriptionLimit, 200);
assert.equal((await call({ type: 'UPDATE_SETTINGS', settings: { descriptionMode: 'custom', toolDescriptionLimit: 0, parameterDescriptionLimit: 1 } })).ok, true);
descriptions = (await call({ type: 'GET_STATE' })).settings;
assert.equal(descriptions.descriptionMode, 'custom');
assert.equal(descriptions.toolDescriptionLimit, 0);
assert.equal(descriptions.parameterDescriptionLimit, 1);
for (const value of [-1, 1.5, '5', null, Number.MAX_SAFE_INTEGER + 1]) {
  assert.equal((await call({ type: 'UPDATE_SETTINGS', settings: { toolDescriptionLimit: value } })).ok, false);
}
assert.equal((await call({ type: 'UPDATE_SETTINGS', settings: { descriptionMode: 'invalid' } })).ok, false);
assert.equal((await call({ type: 'GET_STATE' })).settings.toolDescriptionLimit, 0);
assert.equal((await call({ type: 'UPDATE_SETTINGS', settings: { descriptionMode: 'full' } })).ok, true);
assert.equal((await call({ type: 'GET_STATE' })).settings.descriptionMode, 'full');
await chrome.storage.local.set({ wmb_settings: { descriptionMode: 'bad', toolDescriptionLimit: -1, parameterDescriptionLimit: 1.5 } });
descriptions = (await call({ type: 'GET_STATE' })).settings;
assert.equal(descriptions.descriptionMode, 'compact');
assert.equal(descriptions.toolDescriptionLimit, 400);
assert.equal(descriptions.parameterDescriptionLimit, 200);

// «Textos largos como .txt»: activado por defecto y persistente.
await chrome.storage.local.set({ wmb_settings: {} });
assert.equal((await call({ type: 'GET_STATE' })).settings.longTextAsFile, true);
assert.equal((await call({ type: 'UPDATE_SETTINGS', settings: { longTextAsFile: false } })).ok, true);
assert.equal((await call({ type: 'GET_STATE' })).settings.longTextAsFile, false);

console.log('✔ test_background: todo correcto');
process.exit(0); // el keepalive del service worker mantiene vivo el proceso
