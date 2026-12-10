import assert from 'node:assert/strict';

globalThis.location = { pathname: '/' };
globalThis.sessionStorage = { getItem: () => null, setItem() {} };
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
adapter.checkSentDraft([]);
assert.equal(clears, 0, 'unconfirmed draft must stay');
location.pathname = '/c/new';
users = [user];
adapter.checkSentDraft([]);
assert.equal(adapter.sentDraft.confirmed, false, 'user message alone does not confirm response');
adapter.checkSentDraft([response]);
assert.equal(adapter.sentDraft.confirmed, true);
location.pathname = '/';
composer.textContent = text + ' edit';
adapter.checkSentDraft([]);
assert.equal(clears, 0, 'edited draft must stay');
composer.textContent = text;
document.activeElement = {};
adapter.checkSentDraft([]);
assert.equal(clears, 0, 'do not steal focus');
document.activeElement = composer;
adapter.checkSentDraft([]);
assert.equal(clears, 1, 'exact confirmed restored draft is cleared');
assert.equal(adapter.sentDraft, null);

adapter.trackInjectedNewChat(text);
location.pathname = '/c/new';
users = [{ ...user, parentElement: { display: 'none' } }];
adapter.checkSentDraft([response]);
assert.equal(adapter.sentDraft.confirmed, false, 'hidden conversation does not confirm');
console.log('✔ test_chatgpt_draft: only the exact confirmed restored draft is cleared');
