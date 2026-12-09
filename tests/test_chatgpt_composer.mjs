import assert from 'node:assert/strict';

globalThis.sessionStorage = { getItem: () => null, setItem() {} };
globalThis.getComputedStyle = (el) => ({ display: el.display || 'block' });
const response = { textContent: 'Response [WMB:test]', offsetWidth: 100 };
const composer = { textContent: 'Draft', offsetWidth: 100 };
let formPresent = true;
let users = [];
globalThis.document = {
  body: { textContent: response.textContent },
  querySelectorAll(selector) {
    if (selector.includes('data-message-author-role="user"')) return users;
    if (selector === 'div.ProseMirror[contenteditable="true"]') return formPresent ? [response, composer] : [response];
    if (formPresent && (selector === 'form div[data-composer-markdown][contenteditable="true"]'
      || selector === 'form[data-chatgpt-composer] div[contenteditable="true"]')) return [composer];
    return [];
  },
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
};
await import('../content_scripts/utils.js');
await import('../content_scripts/adapters/base_adapter.js');
await import('../content_scripts/adapters/chatgpt.js');
WMB.waitFor = async (fn) => fn();
WMB.buildSystemPrompt = () => '[WMB:test] instructions';
WMB.dom.getText = (el) => el.textContent;
WMB.dom.setText = async (el, text) => { el.textContent += text; return true; };
const adapter = WMB.findAdapter('chatgpt.com');
assert.equal(adapter.getComposer(), composer);
assert.equal(adapter.hasInstructions('test'), false);
assert.equal((await adapter.injectSystemPrompt([])).ok, true);
assert.match(composer.textContent, /Draft\[WMB:test\]/);
assert.equal(response.textContent, 'Response [WMB:test]');
assert.equal(adapter.hasInstructions('test'), true);
composer.textContent = '';
users = [{ textContent: '[WMB:test] instructions', parentElement: { display: 'none' } }];
assert.equal(adapter.hasInstructions('test'), false, 'hidden conversations do not supply instructions');
users = [{ textContent: '[WMB:test] instructions' }];
assert.equal(adapter.hasInstructions('test'), true);
users = [];
formPresent = false;
assert.equal(adapter.getComposer(), null);
assert.equal((await adapter.injectSystemPrompt([])).ok, false);
assert.equal(response.textContent, 'Response [WMB:test]');
console.log('✔ test_chatgpt_composer: composer selection and instruction detection');
