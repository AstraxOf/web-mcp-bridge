import assert from 'node:assert/strict';

globalThis.location = { pathname: '/' };
const storage = new Map();
const key = 'wmb:chatgpt:sent-draft';
globalThis.sessionStorage = {
  getItem: (name) => storage.get(name) ?? null,
  setItem: (name, value) => storage.set(name, value),
  removeItem: (name) => storage.delete(name),
};
globalThis.Node = { DOCUMENT_POSITION_FOLLOWING: 4 };
globalThis.getComputedStyle = (el) => ({ display: el.display || 'block' });
let users = [];
let clears = 0;
const composer = { isConnected: true, textContent: '', parentElement: null, focus() {}, contains: () => false };
globalThis.document = {
  body: {}, activeElement: null,
  querySelectorAll: () => users,
  createRange: () => ({ selectNodeContents() {} }),
  execCommand(command) { assert.equal(command, 'delete'); clears++; composer.textContent = ''; return true; },
};
globalThis.getSelection = () => ({ removeAllRanges() {}, addRange() {} });
globalThis.WMB = { firstVisible: () => composer, dom: { getText: (el) => el.textContent } };
await import('../content_scripts/adapters/base_adapter.js');
await import('../content_scripts/adapters/chatgpt.js');
const adapter = WMB.findAdapter('chatgpt.com');
const text = '[WMB:test]\nInstructions\n\n---\n## User request\nHello';
const response = { textContent: 'Answer' };
const user = { textContent: text, compareDocumentPosition: () => 4 };

composer.textContent = text;
adapter.trackInjectedNewChat(text);
await adapter.checkSentDraft([]);
assert.equal(clears, 0, 'unconfirmed draft must stay');
location.pathname = '/c/new';
users = [user];
await adapter.checkSentDraft([]);
assert.equal(adapter.sentDraft.confirmed, false, 'user message alone does not confirm response');
assert.equal(storage.has(key), false, 'unconfirmed draft must not be persisted');
await adapter.checkSentDraft([response]);
assert.equal(adapter.sentDraft.confirmed, true);
const saved = storage.get(key);
assert.match(JSON.parse(saved).digest, /^[0-9a-f]{64}$/);
assert.deepEqual(Object.keys(JSON.parse(saved)).sort(), ['digest', 'expiresAt']);
location.pathname = '/';
composer.textContent = text + ' edit';
await adapter.checkSentDraft([]);
assert.equal(clears, 0, 'edited draft must stay');
composer.textContent = text;
document.activeElement = {};
await adapter.checkSentDraft([]);
assert.equal(clears, 0, 'do not steal focus');
document.activeElement = composer;
await adapter.checkSentDraft([]);
assert.equal(clears, 1, 'exact confirmed restored draft is cleared');
assert.equal(adapter.sentDraft, null);

adapter.trackInjectedNewChat(text);
location.pathname = '/c/new';
users = [{ ...user, parentElement: { display: 'none' } }];
await adapter.checkSentDraft([response]);
assert.equal(adapter.sentDraft.confirmed, false, 'hidden conversation does not confirm');
// Recrear el adaptador simula una recarga, conservando el sessionStorage de la pestaña.
const reloaded = new adapter.constructor();
location.pathname = '/';
storage.set(key, saved);
const realNow = Date.now;
try {
  Date.now = () => realNow() + 60 * 60 * 1000;
  composer.textContent = text;
  const checking = reloaded.checkSentDraft([]);
  composer.textContent += ' editado mientras se calcula el hash';
  await checking;
  assert.equal(clears, 1, 'draft changed during hashing must stay');
  assert.equal(storage.get(key), saved);

  composer.textContent = text;
  await reloaded.checkSentDraft([]);
  assert.equal(clears, 2, 'identical restored draft clears after a reload and an hour');
  assert.equal(storage.has(key), false, 'successful cleanup consumes the stored digest');

  storage.set(key, saved);
  Date.now = () => JSON.parse(saved).expiresAt;
  composer.textContent = text;
  await reloaded.checkSentDraft([]);
  assert.equal(clears, 2, 'expired digest must not clear the draft');
  assert.equal(storage.has(key), false);
} finally {
  Date.now = realNow;
}
console.log('✔ test_chatgpt_draft: exact matching, reload, time limit and edits');
