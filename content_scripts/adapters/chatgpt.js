/**
 * chatgpt.js — Adaptador para ChatGPT (chatgpt.com).
 *
 * Este adaptador usa su PROPIO observador (no el del adaptador base): la UI de ChatGPT cambia el contenedor de
 * los mensajes (visor de código) y la llamada `mcp_call` puede estar en un bloque de código, fuera del mensaje,
 * o en texto normal. Por eso se localiza por su TEXTO, no por selectores de mensaje.
 *
 *  - Cuando ChatGPT responde con texto normal, su Markdown se come las barras invertidas
 *    (`C:\\Users` → `C:\Users`) y el JSON deja de ser válido: se repara antes de parsearlo.
 *  - Identifica las llamadas por mensaje y solo procesa la última respuesta del asistente.
 *  - El historial se memoriza sin ejecutarlo; los repintados no vuelven a disparar llamadas.
 *
 * Si OpenAI cambia su interfaz, normalmente solo hay que añadir un selector a la lista correspondiente.
 */
(() => {
  'use strict';
  const WMB = globalThis.WMB;

  const USER_SEL = '[data-message-author-role="user"], [data-turn="user"], [data-content-search-unit-key$=":user"]';
  const STABLE_MS = 1200;     // el bloque debe quedar sin cambios este tiempo
  const STUCK_MS = 2500;      // «generando» pegado: se da por terminado tras este tiempo estable
  const POLL_MS = 700;
  const ACTIVE_MS = 180_000;  // una llamada solo es «nueva» si hubo actividad hace menos de esto
  const SENT_DRAFT_KEY = 'wmb:chatgpt:sent-draft';
  const SENT_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
  const INSTRUCTIONS_MARKER = /^\[WMB:[^\]]+\]/;

  async function draftDigest(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'PRE', 'TR', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE']);
  const SKIP_TAGS = new Set(['BUTTON', 'SVG', 'STYLE', 'SCRIPT', 'NOSCRIPT']);

  /** Texto «visible» de un nodo con saltos de línea por bloque / línea de código. */
  function extractText(root) {
    let out = '';
    const newline = () => { if (out && !out.endsWith('\n')) out += '\n'; };
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { out += node.nodeValue; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toUpperCase();
      if (SKIP_TAGS.has(tag)) return;
      if (tag === 'BR') { out += '\n'; return; }
      const isBlock = BLOCK_TAGS.has(tag) || node.classList.contains('cm-line');
      if (isBlock) newline();
      for (const child of node.childNodes) walk(child);
      if (isBlock) newline();
    };
    walk(root);
    return out;
  }

  /** Objetos JSON completos y válidos dentro de un texto (ignora lo que rodea al JSON). */
  function findJsonObjects(text) {
    const found = [];
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] !== '{') continue;
      let depth = 0; let inString = false; let escaped = false;
      for (let j = i; j < text.length; j += 1) {
        const ch = text[j];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') inString = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            try { found.push(JSON.parse(text.slice(i, j + 1))); i = j; } catch { /* no era JSON válido */ }
            break;
          }
        }
      }
    }
    return found;
  }

  /** Arregla barras invertidas que el Markdown dejó sueltas dentro de strings JSON. */
  function fixString(raw) {
    // Ruta de Windows (C:\...): todas las barras son separadores literales.
    if (/^[A-Za-z]:\\/.test(raw)) return raw.replace(/\\+/g, '\\\\');
    // Resto: duplica solo las barras que no forman un escape JSON válido.
    return raw.replace(/\\(["\\/bfnrt]|u[0-9a-fA-F]{4})|\\/g, (m, valid) => (valid ? m : '\\\\'));
  }

  function repairBackslashes(text) {
    let out = ''; let i = 0;
    while (i < text.length) {
      if (text[i] !== '"') { out += text[i]; i += 1; continue; }
      let j = i + 1; let raw = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\' && j + 1 < text.length) { raw += text[j] + text[j + 1]; j += 2; }
        else { raw += text[j]; j += 1; }
      }
      out += '"' + fixString(raw) + '"';
      i = j + 1;
    }
    return out;
  }

  /** Llamadas MCP de un texto: parser de la extensión; si falla, se reparan comillas/barras y se reintenta. */
  function parseCalls(text) {
    try {
      const direct = WMB.extractMcpCalls(text);
      if (direct?.length) return direct;
    } catch { /* se prueban las variantes */ }

    const clean = text.replace(/[“”]/g, '"').replace(/\u00a0/g, ' ');
    for (const variant of [text, repairBackslashes(clean)]) {
      for (const obj of findJsonObjects(variant)) {
        if (!obj || typeof obj !== 'object' || !('mcp_call' in obj)) continue;
        try {
          const normalized = WMB.extractMcpCalls('```json\n' + JSON.stringify(obj) + '\n```');
          if (normalized?.length) return normalized;
        } catch { /* siguiente candidato */ }
      }
    }
    return [];
  }

  /**
   * Texto que verá el observador base: el del mensaje y, si su JSON estaba roto por el Markdown,
   * la llamada reparada añadida al final (determinista: el mismo mensaje da siempre el mismo texto).
   */
  function messageText(element) {
    const text = extractText(element);
    if (!text.includes('mcp_call')) return text;
    try { if (WMB.extractMcpCalls(text).length) return text; } catch { /* se intenta reparar */ }
    const calls = parseCalls(text);
    if (!calls.length) return text;
    return `${text}\n${calls.map((call) => '```json\n' + JSON.stringify({ mcp_call: call }) + '\n```').join('\n')}`;
  }

  /** Envuelve el elemento para que `textContent` devuelva el texto reconstruido (el resto se delega tal cual). */
  function wrap(element) {
    return new Proxy(element, {
      get(target, prop) {
        if (prop === 'textContent') return messageText(target);
        if (prop === '__raw') return target;
        const value = target[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  /** ¿Es un elemento del asistente (ni del usuario, ni del formulario) con una llamada MCP real (no la plantilla del prompt)? */
  function isCallElement(el) {
    const raw = el.textContent || '';
    return raw.includes('mcp_call') && !raw.includes('<servidor>')
      && !el.closest(USER_SEL) && !el.querySelector(USER_SEL) && !el.closest('form');
  }

  const inDocumentOrder = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

  // ChatGPT mantiene conversaciones anteriores montadas dentro de contenedores display:none.
  // No dependemos del tamaño: una pestaña en segundo plano también debe seguir funcionando.
  function inActiveThread(element) {
    for (let node = element; node; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return false;
    }
    return true;
  }

  class ChatGPTAdapter extends WMB.BaseAdapter {

    constructor() {
      super({
        id: 'chatgpt',
        name: 'ChatGPT',
        selectors: {
          composer: [
            '#prompt-textarea',
            'form div[data-composer-markdown][contenteditable="true"]',
            'form[data-chatgpt-composer] div[contenteditable="true"]',
            'textarea[name="prompt-textarea"]',
            'textarea[data-id="root"]',
          ],
          sendButton: [
            'button[data-testid="send-button"]',
            'button[aria-label*="Send" i]',
            'button[aria-label*="Enviar" i]',
            'form button[type="submit"]',
          ],
          // Se usan TODOS los que devuelvan elementos (no solo el primero).
          assistantMessages: [
            '[data-chatgpt-assistant-response]',
            '[data-message-author-role="assistant"]',
            'article[data-turn="assistant"]',
            '[data-turn="assistant"]',
            'div.agent-turn',
          ],
          // Solo el botón de «detener generación» (no el de dictado).
          stopButton: [
            'button[data-testid="stop-button"]',
            'button[aria-label*="Stop streaming" i]',
            'button[aria-label*="Stop generating" i]',
            'button[aria-label*="Detener la transm" i]',
            'button[aria-label*="Detener generaci" i]',
          ],
          fileInput: ['input[type="file"]'],
        },
      });
    }

    /** Botón «Nuevo chat» del aviso «Ventana de contexto llena» (no el de la barra lateral). */
    getContextFullButton() {
      const notice = /ventana de contexto llena|resumen autom[aá]tico de esta conversaci[oó]n|context window (is )?full|automatic summary of this conversation/i;
      for (const button of document.querySelectorAll('main button')) {
        if (!/^(nuevo chat|new chat)$/i.test((button.textContent || '').trim())) continue;
        let el = button.parentElement;
        // Solo unos pocos niveles: un mensaje que cite la frase no debe contar como aviso.
        for (let depth = 0; el && depth < 4 && el.tagName !== 'MAIN'; depth += 1, el = el.parentElement) {
          if (!notice.test(el.textContent || '')) continue;
          if (!button.disabled && !button.closest(USER_SEL) && inActiveThread(button)) return button;
          break;
        }
      }
      return null;
    }

    hasInstructions(signature) {
      const marker = `[WMB:${signature}]`;
      const composer = this.getComposer();
      return Boolean((composer && WMB.dom.getText(composer).includes(marker))
        || [...document.querySelectorAll(USER_SEL)].some((el) => inActiveThread(el) && el.textContent.includes(marker)));
    }

    matches(hostname) {
      return hostname === 'chatgpt.com' || hostname.endsWith('.chatgpt.com') || hostname === 'chat.openai.com';
    }

    markActivity() {
      // Sincronizar la navegación antes de registrar el envío evita borrar la actividad en el siguiente análisis.
      this.syncConversation?.();
      super.markActivity();
    }

    /** Solo se recuerda en memoria el texto completo inyectado al enviar desde un chat nuevo. */
    trackInjectedNewChat(text) {
      if (location.pathname !== '/' || !INSTRUCTIONS_MARKER.test(text)) return;
      this.sentDraft = { text, sentAt: Date.now(), confirmed: false };
    }

    /** No borrar un borrador editado, no confirmado, o de otra conversación. */
    async checkSentDraft(messages) {
      const draft = this.sentDraft;
      if (draft && Date.now() - draft.sentAt > 600_000) this.sentDraft = null;
      if (location.pathname !== '/') {
        if (!this.sentDraft || draft.confirmed) return;
        const compact = (s) => String(s || '').replace(/\s+/g, ' ').trim();
        const expected = compact(draft.text);
        const users = [...document.querySelectorAll(USER_SEL)].filter(inActiveThread);
        draft.confirmed = users.some((user) => compact(user.textContent).includes(expected)
          && messages.some((message) => (message.textContent || '').trim()
            && (user.compareDocumentPosition(message.__raw || message) & Node.DOCUMENT_POSITION_FOLLOWING)));
        if (draft.confirmed) {
          try {
            const digest = await draftDigest(draft.text);
            if (this.sentDraft === draft) {
              sessionStorage.setItem(SENT_DRAFT_KEY, JSON.stringify({
                digest,
                expiresAt: draft.sentAt + SENT_DRAFT_TTL_MS,
              }));
            }
          } catch { /* Se conserva la protección en memoria. */ }
        }
        return;
      }

      if (this.checkingStoredDraft) return;
      const composer = this.getComposer();
      if (!composer?.isConnected) return;
      const text = WMB.dom.getText(composer);
      if (!INSTRUCTIONS_MARKER.test(text)) return;
      let storedValue;
      let storedMatches = false;
      let matches = this.sentDraft?.confirmed && this.sentDraft.text === text;
      try {
        storedValue = sessionStorage.getItem(SENT_DRAFT_KEY);
        const stored = JSON.parse(storedValue);
        if (stored) {
          if (!Number.isFinite(stored.expiresAt) || stored.expiresAt <= Date.now()) {
            sessionStorage.removeItem(SENT_DRAFT_KEY);
            storedValue = null;
          } else if (/^[a-f0-9]{64}$/.test(stored.digest)) {
            this.checkingStoredDraft = true;
            storedMatches = await draftDigest(text) === stored.digest
              && stored.expiresAt > Date.now()
              && sessionStorage.getItem(SENT_DRAFT_KEY) === storedValue;
            matches = storedMatches || (this.sentDraft === draft && Date.now() - draft?.sentAt <= 600_000 && matches);
          }
        }
      } catch { /* Un registro inválido no autoriza el borrado. */ }
      finally { this.checkingStoredDraft = false; }

      // Durante el cálculo pueden cambiar la vista, el editor o el texto.
      if (!matches || location.pathname !== '/' || !composer.isConnected
          || this.getComposer() !== composer || WMB.dom.getText(composer) !== text) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== composer && !composer.contains(active)) return;
      // La comparación y el borrado son síncronos: no borrar cambios del usuario tras una espera.
      composer.focus();
      const range = document.createRange();
      range.selectNodeContents(composer);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (document.execCommand('delete') && !WMB.dom.getText(composer).trim()) {
        if (this.sentDraft === draft && draft?.text === text) this.sentDraft = null;
        try {
          if (storedMatches) sessionStorage.removeItem(SENT_DRAFT_KEY);
        } catch { /* El editor ya se ha limpiado. */ }
      }
    }

    getMessageKey(element, index) {
      return element.getAttribute('data-chatgpt-search-unit-key')
        || element.getAttribute('data-content-search-unit-key')
        || super.getMessageKey(element, index);
    }

    /**
     * Mensajes del asistente en orden de documento, sin anidados (se queda el contenedor más externo),
     * con el texto reconstruido y reparado. Incluye los bloques/textos con `mcp_call` que queden fuera de
     * los contenedores conocidos.
     */
    getAssistantMessages() {
      const containers = new Set();
      for (const selector of this.selectors.assistantMessages) {
        try { document.querySelectorAll(selector).forEach((el) => containers.add(el)); } catch { /* selector inválido */ }
      }
      const known = [...containers].filter((el) => !el.closest(USER_SEL) && !el.querySelector(USER_SEL));
      const extras = this.#callElements().filter((el) => !known.some((c) => c.contains(el)));

      const all = [...known, ...extras];
      const list = all
        .filter(inActiveThread)
        .filter((el) => !all.some((other) => other !== el && other.contains(el)))
        .sort(inDocumentOrder)
        .map(wrap);
      return list;
    }

    /**
     * Observa las respuestas. Misma interfaz que el adaptador base:
     * `callback({id, call, element})` por cada llamada MCP nueva; `onDone({text, element})` por respuesta sin llamada.
     * @returns {() => void} detiene la observación
     */
    observeResponses(callback, { onDone } = {}) {
      let alive = true;
      let scheduled = false;
      let lastDone = '';
      const done = new Map();       // IDs de llamadas ya tratadas en esta conversación
      const seen = new Map();      // message identity → {text, since}
      const say = (message) => { try { this.debug?.('ok', `ChatGPT · ${message}`); } catch { /* sin panel */ } };
      const convOf = () => (location.pathname.match(/\/c\/([^/?#]+)/) || [])[1] || null;
      let conv = convOf();

      // Cambio de conversación (a otra o a «chat nuevo»): se empieza de cero. Un chat nuevo que recibe su URL
      // (/ → /c/<id>) NO cuenta como cambio.
      const syncConversation = () => {
        const nowConv = convOf();
        if (nowConv !== conv) {
          if (conv !== null && !conv.startsWith('local-chatgpt')) { done.clear(); this.lastActivity = 0; lastDone = ''; }
          conv = nowConv;
        }
      };
      this.syncConversation = syncConversation;

      const scan = () => {
        const now = Date.now();
        syncConversation();

        const streaming = this.isStreaming();
        if (streaming) this.lastActivity = now;
        if (this.lastDeliveryAt && this.hasReacted()) this.genSinceDelivery = true;
        const baseline = now - this.lastActivity >= ACTIVE_MS;
        const force = this.forceActive(); // «Reescanear» del usuario

        const messages = this.getAssistantMessages();
        this.checkSentDraft(messages);
        let last = messages.length - 1;
        while (last >= 0 && !(messages[last].textContent || '').trim()) last -= 1;
        for (let i = 0; i < messages.length; i += 1) {
          const element = messages[i];
          const text = element.textContent || '';
          const key = this.getMessageKey(element, i);
          let probe = seen.get(key);
          if (!probe || probe.text !== text) {
            probe = { text, since: now };
            seen.set(key, probe);
          }
          const calls = parseCalls(text);
          const target = force && !streaming && i === last; // la última respuesta, a petición del usuario
          const ready = target || baseline || (now - probe.since >= STABLE_MS && (!streaming || now - probe.since >= STUCK_MS));
          if (!ready) continue;
          for (let n = 0; n < calls.length; n += 1) {
            const call = calls[n];
            const id = `${key}#${n}:${WMB.hash(JSON.stringify(call))}`;
            if (done.has(id) && !target) continue;
            // Old messages are only recorded; never run a block from an older response.
            if (!target && (baseline || i !== last)) { done.set(id, {}); continue; }
            if (!target && !this.isNewAssistantResponse(messages)) continue;
            done.set(id, {});
            if (n === 0) { say(WMB.t?.('ad.cg.detected') ?? 'call detected, running…'); callback({ id, call, element, responseIndex: i, responseText: text, extra: calls.length - 1 }); }
          }
          if (target) {
            this.forceUntil = 0;
            if (!calls.length) say(WMB.t?.('ad.rescanNone') ?? 'no MCP call found in the last reply');
          }
          if (!baseline && i === last && !streaming && !calls.length && onDone && this.isNewAssistantResponse(messages)) {
            const doneKey = `${key}:${WMB.hash(text)}`;
            if (doneKey !== lastDone) { lastDone = doneKey; onDone({ text, element }); }
          }
        }
      };
      this.rescan = () => { lastDone = ''; scan(); };

      const schedule = (delay = 400) => {
        if (scheduled) return;
        scheduled = true;
        WMB.sleep(delay).then(() => { scheduled = false; if (alive) scan(); });
      };
      const observer = new MutationObserver(() => schedule());
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });

      const wake = () => { if (!document.hidden) this.rescan(); };
      document.addEventListener('visibilitychange', wake);
      window.addEventListener('focus', wake);

      (async () => {
        while (alive) {
          await WMB.sleep(POLL_MS);
          if (!WMB.extensionAlive()) alive = false;
          if (!alive) break;
          scan();
        }
      })();

      return () => {
        alive = false;
        if (this.syncConversation === syncConversation) this.syncConversation = null;
        observer.disconnect();
        document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('focus', wake);
      };
    }

    /** Elementos con una llamada MCP localizados por su texto: bloques <pre> y, si no, el texto normal. */
    #callElements() {
      const found = Array.from(document.querySelectorAll('pre')).filter(isCallElement);

      // Texto normal: se busca el nodo de texto con «mcp_call» y se sube hasta el elemento cuyo texto contiene una llamada válida.
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!/mcp_call|"server"\s*:/.test(node.nodeValue) || node.nodeValue.includes('<servidor>')) continue;
        let el = node.parentElement;
        if (!el || el.closest(USER_SEL) || el.closest('form') || el.closest('[contenteditable="true"]')) continue;
        for (let depth = 0; el && depth < 10 && el !== document.body && el.tagName !== 'MAIN'; depth += 1, el = el.parentElement) {
          if (el.querySelector(USER_SEL)) break;
          if (!isCallElement(el)) continue;
          if (parseCalls(extractText(el)).length) {
            if (!found.some((f) => f === el || f.contains(el))) found.push(el);
            break;
          }
        }
      }
      return found.filter((el) => !found.some((other) => other !== el && el.contains(other) && !other.matches('pre')));
    }
  }

  WMB.registerAdapter(new ChatGPTAdapter());
})();
