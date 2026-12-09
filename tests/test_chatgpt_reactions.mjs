import assert from 'node:assert/strict';

let now = 1_000_000;
Date.now = () => now;
globalThis.location = { pathname: '/c/test', href: 'https://chatgpt.com/c/test', hostname: 'chatgpt.com' };
globalThis.sessionStorage = { getItem: () => null, setItem() {} };
globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 };
globalThis.NodeFilter = { SHOW_TEXT: 4 };
globalThis.getComputedStyle = (el) => ({ display: el.display || 'block' });
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };
let messages = [];
const message = (id, text) => ({
  nodeType: 1, tagName: 'DIV', classList: { contains: () => false },
  childNodes: [{ nodeType: 3, nodeValue: text }], textContent: text,
  closest(selector) { return selector.includes('data-message-id') ? this : null; },
  getAttribute(name) { return name === 'data-chatgpt-search-unit-key' ? id : null; },
  querySelector() { return null; }, contains(other) { return other === this; },
  compareDocumentPosition(other) { return messages.indexOf(this) < messages.indexOf(other) ? 4 : 2; },
});
globalThis.document = {
  body: {}, hidden: false, addEventListener() {}, removeEventListener() {},
  querySelectorAll(selector) { return selector === '[data-chatgpt-assistant-response]' ? messages : []; },
  createTreeWalker() { return { nextNode: () => null }; },
};
const hash = (s) => String(s);
globalThis.WMB = {
  hash, sleep: () => new Promise(() => {}), extensionAlive: () => true,
  exists: () => false, allMatches: () => messages,
  extractMcpCalls(text) { const m = /mcp_call:(\w+)/.exec(text); return m ? [{ name: m[1] }] : []; },
};
await import('../content_scripts/adapters/base_adapter.js');
await import('../content_scripts/adapters/chatgpt.js');
const adapter = WMB.findAdapter('chatgpt.com');
const fired = [], completed = [];
messages = [message('old', 'mcp_call:old'), message('final', 'Plain text final response')];
const stop = adapter.observeResponses((d) => fired.push(d.call.name), { onDone: ({ text }) => completed.push(text.trim()) });
adapter.rescan();
adapter.markActivity();
adapter.rescan();
now += 1500; adapter.rescan();
assert.deepEqual(fired, [], 'historical call is never executed after a newer response');
messages = messages.map((m) => message(m.getAttribute('data-chatgpt-search-unit-key'), m.textContent));
adapter.rescan(); now += 1500; adapter.rescan();
assert.deepEqual(fired, [], 'rerender does not revive historical calls');
messages.push(message('new', 'A fast plain text answer'));
adapter.rescan(); now += 1500; adapter.rescan();
assert.deepEqual(completed, ['A fast plain text answer']);
assert.equal(adapter.isNewAssistantResponse(), true);
adapter.markActivity();
messages.push(message('call', 'mcp_call:new'));
adapter.rescan(); now += 1500; adapter.rescan();
assert.deepEqual(fired, ['new']);
const detected = { element: adapter.getAssistantMessages().at(-1), responseIndex: 3, responseText: adapter.getAssistantMessages().at(-1).textContent };
assert.equal(adapter.isCurrentResponse(detected), true);
messages.push(message('later', 'A later plain text response'));
assert.equal(adapter.isCurrentResponse(detected), false, 'queued historical calls become obsolete');
messages.pop();
messages = messages.map((m) => message(m.getAttribute('data-chatgpt-search-unit-key'), m.textContent));
now += 9000; adapter.rescan(); now += 1500; adapter.rescan();
assert.deepEqual(fired, ['new'], 'rerender never re-executes a completed call');
adapter.markActivity();
messages.push(message('repeat', 'mcp_call:new'));
adapter.rescan(); now += 1500; adapter.rescan();
assert.deepEqual(fired, ['new', 'new'], 'a new message can request an identical call');
stop();
// ChatGPT may assign a temporary local conversation URL before its permanent ID.
location.pathname = '/';
location.href = 'https://chatgpt.com/';
messages = [];
const fresh = WMB.findAdapter('chatgpt.com');
const transitionCalls = [];
const stopTransition = fresh.observeResponses((d) => transitionCalls.push(d.call.name));
fresh.markActivity();
location.pathname = '/c/local-chatgpt%3Atemporary';
fresh.rescan();
location.pathname = '/c/permanent';
messages = [message('transition-call', 'mcp_call:transition')];
fresh.rescan(); now += 1500; fresh.rescan();
assert.deepEqual(transitionCalls, ['transition'], 'temporary-to-permanent URL must not mark a new response as history');
stopTransition();
// Issue #8: la conversación se abre con un mcp_call pendiente (la pestaña estaba cerrada o lenta) y el usuario
// pulsa «Reescanear». Al abrir, el bloque solo se memoriza; el botón debe ejecutarlo.
location.pathname = '/c/pending';
location.href = 'https://chatgpt.com/c/pending';
now += 600_000;
messages = [message('h1', 'mcp_call:older'), message('h2', 'ok'), message('h3', 'mcp_call:pending')];
const pending = WMB.findAdapter('chatgpt.com');
const pendingFired = [];
const stopPending = pending.observeResponses((d) => pendingFired.push(d.call.name));
pending.rescan(); now += 1500; pending.rescan();
assert.deepEqual(pendingFired, [], 'al abrir la conversación el bloque pendiente solo se memoriza');
pending.forceRescan();
assert.deepEqual(pendingFired, ['pending'], 'Reescanear ejecuta el ÚLTIMO mcp_call, aunque ya estuviera memorizado');
now += 1500; pending.rescan(); now += 1500; pending.rescan();
assert.deepEqual(pendingFired, ['pending'], 'pasado el Reescanear, el latido normal no lo repite');
pending.forceRescan();
assert.deepEqual(pendingFired, ['pending', 'pending'], 'cada pulsación del usuario vuelve a leer la última respuesta');
// Si la última respuesta no trae llamada, no se ejecuta nada (ni una antigua)
messages.push(message('h4', 'Plain final answer'));
pending.forceRescan();
assert.deepEqual(pendingFired, ['pending', 'pending'], 'sin llamada en el último mensaje no se ejecuta nada');
stopPending();

// Al abrir un chat nuevo y enviar antes del primer análisis, la navegación no debe borrar la actividad recién marcada.
location.pathname = '/c/previous';
location.href = 'https://chatgpt.com/c/previous';
messages = [message('history', 'mcp_call:history')];
const transitionRace = WMB.findAdapter('chatgpt.com');
const raceCalls = [];
const stopRace = transitionRace.observeResponses((d) => raceCalls.push(d.call.name));
transitionRace.rescan();
assert.deepEqual(raceCalls, [], 'la llamada histórica no se ejecuta al abrir la conversación');
location.pathname = '/';
location.href = 'https://chatgpt.com/';
messages = [];
transitionRace.markActivity();
location.pathname = '/c/new';
location.href = 'https://chatgpt.com/c/new';
messages = [message('first', 'mcp_call:first')];
transitionRace.rescan(); now += 1500; transitionRace.rescan();
assert.deepEqual(raceCalls, ['first'], 'la primera llamada del nuevo chat se detecta');
transitionRace.rescan(); now += 1500; transitionRace.rescan();
assert.deepEqual(raceCalls, ['first'], 'la primera llamada no se ejecuta dos veces');
location.pathname = '/c/other';
location.href = 'https://chatgpt.com/c/other';
messages = [message('other-history', 'mcp_call:old_other')];
transitionRace.rescan(); now += 1500; transitionRace.rescan();
assert.deepEqual(raceCalls, ['first'], 'la navegación sin envío no ejecuta llamadas antiguas');
stopRace();
// ChatGPT mantiene otras conversaciones montadas dentro de contenedores display:none.
location.pathname = '/'; location.href = 'https://chatgpt.com/';
const hidden = message('hidden-history', 'mcp_call:hidden');
hidden.parentElement = { display: 'none', parentElement: null };
messages = [hidden];
const hiddenCalls = [];
const hiddenAdapter = WMB.findAdapter('chatgpt.com');
const stopHidden = hiddenAdapter.observeResponses((d) => hiddenCalls.push(d.call.name));
assert.equal(hiddenAdapter.getAssistantMessages().length, 0, 'las respuestas de conversaciones ocultas no cuentan');
hiddenAdapter.markActivity();
location.pathname = '/c/new-visible'; location.href = 'https://chatgpt.com/c/new-visible';
messages = [hidden, message('visible-first', 'mcp_call:visible')];
hiddenAdapter.rescan(); now += 1500; hiddenAdapter.rescan();
assert.deepEqual(hiddenCalls, ['visible'], 'la primera respuesta visible se detecta pese a conversaciones ocultas');
stopHidden();
console.log('✔ test_chatgpt_reactions: all passed');
