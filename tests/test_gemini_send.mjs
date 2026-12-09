import assert from 'node:assert/strict';

globalThis.location = { pathname: '/app/test' };
globalThis.sessionStorage = { getItem: () => null, setItem() {} };
globalThis.getComputedStyle = (el) => ({ visibility: 'visible', display: 'block', opacity: '1', ...el.style });
globalThis.KeyboardEvent = class { constructor(type, data) { Object.assign(this, { type }, data); } };

let composer, documentQueries, clicks, keys;
const controls = new Map();
const querySelectorAll = (selector) => {
  assert.ok(!selector.includes('aria-label'), 'Los botones de envío y parada no deben depender del idioma de la interfaz');
  return controls.get(selector) ?? [];
};
globalThis.document = { querySelectorAll(selector) { documentQueries++; return querySelectorAll(selector); } };
globalThis.WMB = {
  firstVisible: () => composer,
  allMatches: () => [],
  isVisible: (el) => el.visible !== false,
  waitFor: async (fn) => fn() || null,
  dom: {
    purgeStale: async () => false,
    setText: async (el, value) => { el.value = value; return true; },
    getText: (el) => el.value,
  },
};

await import('../content_scripts/adapters/base_adapter.js');
await import('../content_scripts/adapters/gemini.js');
const adapter = WMB.adapters[0];
const [sendSelector, hostSelector] = adapter.selectors.sendButton;
const [stopSelector] = adapter.selectors.stopButton;
const text = '[MCP_RESULT server=test tool=demo status=ok]\nsome output\n[/MCP_RESULT]';
const scope = { querySelectorAll };
const form = { querySelectorAll };
function init({ nativeForm = false } = {}) {
  controls.clear();
  documentQueries = clicks = keys = 0;
  composer = {
    value: '',
    closest: (selector) => selector === 'form' ? (nativeForm ? form : null) : scope,
    dispatchEvent: (ev) => { if (ev.type === 'keydown') keys++; },
  };
}

function button(props = {}) {
  const b = {
    tagName: 'BUTTON',
    disabled: false,
    style: {},
    getAttribute: (name) => name === 'aria-label' ? props.label : null,
    click() { clicks++; if (!props.pending) composer.value = ''; },
    closest(sel) {
      return (props.timeline && sel.includes('.timeline-dot')) ||
        (props.hidden && sel.includes('[aria-hidden=')) ||
        (props.stop && sel.includes('.stop')) ? b : null;
    },
    ...props,
  };
  return b;
}

for (const label of ['Wyślij wiadomość', 'Send message', '送信', 'إرسال', undefined]) {
  init();
  controls.set(sendSelector, [button({ timeline: true }), button({ hidden: true }), button({ disabled: true }), button({ stop: true }), button({ label })]);
  controls.set(stopSelector, [button({ timeline: true }), button({ hidden: true }), button({ style: { opacity: '0' } })]);
  assert.equal(adapter.isStreaming(), false);
  assert.equal((await adapter.sendToolResult(text)).ok, true);
  assert.equal(clicks, 1);
  assert.equal(keys, 0);
  assert.equal(documentQueries, 0, 'No debe seleccionar controles fuera del editor');
}
init();
const inner = button();
controls.set(hostSelector, [{ tagName: 'GEM-ICON-BUTTON', closest: () => null, querySelector: () => inner }]);
assert.equal(adapter.getSendButton(), inner);
assert.equal((await adapter.sendToolResult(text)).ok, true);
assert.equal(clicks, 1);

init({ nativeForm: true });
controls.set('button[type="submit"]', [button()]);
assert.equal((await adapter.sendToolResult(text)).ok, true);
assert.equal(clicks, 1);

init();
controls.set(sendSelector, [button()]);
controls.set(stopSelector, [button()]);
assert.equal((await adapter.sendToolResult(text)).ok, false);
assert.equal(clicks, 0);

init();
controls.set(sendSelector, [button({ pending: true })]);
assert.equal((await adapter.sendToolResult(text)).ok, false);
assert.equal(clicks, 1, 'No debe volver a pulsar si el envío no se ha confirmado');
assert.equal(keys, 0);

init();
controls.set(sendSelector, [button()]);
assert.equal((await adapter.sendToolResult(text, { autoSend: false })).ok, true);
assert.equal(composer.value, text);
assert.equal(clicks, 0, 'Debe respetar el envío manual');

console.log('✔ Gemini: etiquetas localizadas, controles del editor, parada oculta, envío único y modo manual');
