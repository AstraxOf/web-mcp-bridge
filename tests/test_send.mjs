// Prueba del envío único de BaseAdapter.sendToolResult con un «chat» simulado (sin navegador).
import assert from 'node:assert/strict';

// ---- entorno mínimo ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class Ev { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } }
globalThis.KeyboardEvent = Ev;
globalThis.InputEvent = Ev;
globalThis.location = { pathname: '/c/test' };
globalThis.sessionStorage = { getItem: () => null, setItem() {} };
globalThis.document = { body: {}, hidden: false, addEventListener() {}, hasFocus: () => true };
globalThis.window = { addEventListener() {} };

let composer;
let button;
const behavior = { click: 'clear', enter: 'none', ctrl: 'none', form: 'none' };
const log = [];

const WMB = {
  sleep,
  // timeouts reducidos para que la prueba sea rápida
  waitFor: async (fn, { timeout = 3000, interval = 100 } = {}) => {
    const end = Date.now() + Math.min(timeout, 120);
    while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(Math.min(interval, 15)); }
    return fn() || null;
  },
  isBackground: () => false,
  bg: async () => ({}),
  hash: (s) => String(s).length,
  firstVisible: (sel) => (sel[0] === 'composer' ? composer : button),
  allMatches: () => [],
  exists: () => false,
  extractMcpCalls: () => [],
  extensionAlive: () => true,
  dom: {
    getText: (el) => el.value,
    setText: async (el, text, { append = true } = {}) => { el.value = append ? el.value + text : text; return true; },
    purgeStale: async () => false,
  },
};
globalThis.WMB = WMB;
await import('../shared/i18n.js'); // añade WMB.t / WMB.i18n al objeto simulado (inglés por defecto)
await import('../content_scripts/adapters/base_adapter.js');

function reset(opts) {
  Object.assign(behavior, { click: 'none', enter: 'none', ctrl: 'none', form: 'none' }, opts);
  log.length = 0;
  const apply = (how) => {
    if (how === 'clear') composer.value = '';
    else if (how === 'late') setTimeout(() => { composer.value = ''; }, 220); // se vacía DESPUÉS de que el primer intento diera por fallida la confirmación
  };
  composer = {
    value: '',
    focus() {},
    closest: () => ({ requestSubmit: () => { log.push('form'); apply(behavior.form); } }),
    dispatchEvent(ev) {
      if (ev.type === 'keydown' && ev.key === 'Enter') {
        if (ev.ctrlKey) { log.push('ctrl'); apply(behavior.ctrl); } else { log.push('enter'); apply(behavior.enter); }
      }
    },
  };
  button = { disabled: false, getAttribute: () => null, click: () => { log.push('click'); apply(behavior.click); } };
}

const adapter = new WMB.BaseAdapter({ id: 't', name: 'T', selectors: { composer: ['composer'], sendButton: ['send'], assistantMessages: ['a'], stopButton: ['stop'] } });
const TEXT = '[MCP_RESULT server=x tool=y status=ok]\nhola mundo\n[/MCP_RESULT]';

// 1) el botón funciona a la primera
reset({ click: 'clear' });
let r = await adapter.sendToolResult(TEXT);
assert.equal(r.ok, true); assert.deepEqual(log, ['click']);

// A submission whose acceptance is uncertain must not be submitted a second time.
reset({ enter: 'clear' });
r = await adapter.sendToolResult(TEXT);
assert.equal(r.ok, false);
assert.deepEqual(log, ['click']);
assert.ok(composer.value.includes('hola mundo'));

// A delayed acceptance still produces only one submission.
reset({ click: 'late' });
r = await adapter.sendToolResult(TEXT);
await sleep(250);
assert.deepEqual(log, ['click']);
assert.equal(composer.value, '');

// Streaming and rerenders do not constitute a reaction; content and identity do.
let messages = [];
let streaming = false;
adapter.getAssistantMessages = () => messages;
adapter.isStreaming = () => streaming;
const msg = (id, text) => ({ textContent: text, closest() { return this; }, getAttribute(name) { return name === 'data-message-id' ? id : null; } });
messages = [msg('one', 'CALL:a')];
reset({ click: 'clear' });
await adapter.sendToolResult(TEXT);
streaming = true;
assert.equal(adapter.hasReacted(), false, 'a streaming indicator alone is not a response');
streaming = false;
assert.equal(adapter.hasReacted(), false, 'delayed generation remains pending');
messages = [msg('one', 'CALL:a')];
assert.equal(adapter.hasReacted(), false);
messages = [msg('one', 'CALL:b')];
assert.equal(adapter.hasReacted(), true, 'same identity with changed content');
messages = [msg('two', 'plain text response')];
assert.equal(adapter.hasReacted(), true, 'new identity with the same message count');
messages = [msg('one', 'CALL:a'), msg('two', 'CALL:a')];
assert.equal(adapter.hasReacted(), true, 'new message with identical content');

console.log('✔ test_send: todo correcto');
