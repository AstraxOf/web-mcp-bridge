/**
 * gemini.js — Adaptador para Google Gemini (gemini.google.com).
 * Interfaz nueva (dic. 2026): editor Lexical y atributos `data-test-id` (prompt-input, send-button, stop-button,
 * model-response). Los selectores antiguos (Quill / <rich-textarea>) se conservan como respaldo.
 *
 * Correcciones (Gemini):
 *  - El botón real se encuentra por la estructura del formulario, sin depender del idioma de Gemini.
 *  - El botón de «detener» también existe en el DOM aunque esté oculto: contarlo como «generando» bloqueaba el envío
 *    (la extensión esperaba 4 s y se rendía). Ahora solo cuenta si está visible.
 *  - Con adjunto (.txt) se espera a que termine de subirse antes de enviar.
 *  - El detalle técnico va a la consola del navegador (F12), no al panel.
 */
(() => {
  'use strict';
  const WMB = globalThis.WMB;
  const log = (...args) => console.debug('[WMB · Gemini]', ...args);

  // Vista previa del adjunto y señales de «subiendo» dentro de ella.
  const PREVIEW = [
    'form ul[aria-label] > li', // interfaz nueva: lista de archivos adjuntos (independiente del idioma)
    '.attachment-preview-wrapper',
    'uploader-file-preview-container',
    'uploader-file-preview',
    'file-preview',
    '[data-test-id*="file-preview" i]',
  ].join(',');
  const BUSY = [
    'mat-progress-spinner', 'mat-spinner', 'mat-progress-bar', '[role="progressbar"]',
    '[class*="uploading" i]', '[class*="spinner" i]', '[class*="progress" i]',
  ].join(',');
  const UPLOAD_MAX_MS = 45_000;   // tope de espera por la subida del adjunto
  const UPLOAD_STABLE_MS = 1200;  // la vista previa debe quedar sin cambios este tiempo

  class GeminiAdapter extends WMB.BaseAdapter {
    constructor() {
      super({
        id: 'gemini',
        name: 'Gemini',
        selectors: {
          composer: [
            '[data-test-id="prompt-input"][contenteditable="true"]',
            'rich-textarea .ql-editor[contenteditable="true"]',
            'div.ql-editor[contenteditable="true"]',
            'div[role="textbox"][contenteditable="true"]',
            'textarea',
          ],
          sendButton: [
            'button[data-test-id="send-button"], [data-test-id="send-button"] button',
            'gem-icon-button.send-button.submit, button.send-button.submit',
            'gem-icon-button.send-button:not(.stop), button.send-button:not(.stop)',
          ],
          assistantMessages: [
            'section[data-test-id="model-response"]',
            'model-response message-content',
            'model-response',
            'message-content',
            '.model-response-text',
          ],
          stopButton: [
            'button[data-test-id="stop-button"], [data-test-id="stop-button"] button',
            'gem-icon-button.send-button.stop, button.send-button.stop',
          ],
        },
      });
    }

    matches(hostname) {
      return hostname === 'gemini.google.com';
    }

    /** La interfaz nueva expone el ID del turno en un descendiente del mensaje. */
    getMessageKey(element, index) {
      const turn = element.querySelector?.('[data-model-response-turn-id]');
      return turn?.getAttribute('data-model-response-turn-id') || super.getMessageKey(element, index);
    }

    /**
     * Visor de JSON/YAML de Gemini (dic. 2026). Tiene dos vistas: «Tree» (`data-mode="view"`, texto de árbol con
     * «content_copyCopy path…» imposible de interpretar) y «Código» (`data-mode="code"`, el JSON real).
     * Estructura: `[data-testid="json-yaml-tree-view"] [data-testid="code-block-header-mode-toggle"] [role="tab"]`;
     * la 1.ª pestaña es el árbol y la 2.ª el código (independiente del idioma). Si el último mensaje está en árbol,
     * se pulsa «Código» solo; el cambio del DOM dispara el reescaneo.
     */
    #switchToCodeView(element) {
      if (!element?.querySelectorAll) return;
      const toggles = element.querySelectorAll('[data-testid="code-block-header-mode-toggle"]');
      if (!toggles.length) return;
      const messages = this.getAssistantMessages();
      if (messages[messages.length - 1] !== element) return; // solo la respuesta en curso, nunca el historial
      for (const toggle of toggles) {
        const tabs = toggle.querySelectorAll('[role="tab"]');
        if (tabs.length < 2) continue;
        const inTree = tabs[0].getAttribute('aria-selected') === 'true' && tabs[1].getAttribute('aria-selected') !== 'true';
        if (!inTree) continue;
        const state = this.#toggleTries.get(toggle) || { count: 0, at: 0 };
        const now = Date.now();
        if (state.count >= 4 || now - state.at < 700) continue;
        state.count += 1; state.at = now;
        this.#toggleTries.set(toggle, state);
        log('el JSON está en vista «Tree»: se cambia a «Código»');
        try { tabs[1].click(); } catch (error) { log('no se pudo cambiar a «Código»', error); }
      }
    }

    #toggleTries = new WeakMap();

    /** Texto del mensaje: antes de leerlo, pasa el visor JSON de árbol a código. */
    messageText(element) {
      this.#switchToCodeView(element);
      return element?.textContent || '';
    }
    #composerScopes() {
      const composer = this.getComposer();
      if (!composer) return [];
      // Primero el área de entrada más cercana; la barra puede estar en un contenedor exterior.
      const scopes = [];
      const selector = 'input-area-v2, .input-area-container, .text-input-field, form';
      for (let root = composer.closest(selector); root; root = root.parentElement?.closest(selector)) {
        scopes.push(root);
      }
      return scopes;
    }

    #usableControl(element) {
      if (!WMB.isVisible(element) ||
          element.closest('.timeline-dot, [hidden], [aria-hidden="true"], [inert]')) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.visibility !== 'collapse' &&
        style.display !== 'none' && style.opacity !== '0';
    }

    #findControl(scopes, selectors, { send = false } = {}) {
      for (const root of scopes) {
        for (const selector of selectors) {
          for (const match of root.querySelectorAll(selector)) {
            if (!this.#usableControl(match)) continue;
            const button = match.tagName === 'BUTTON' ? match : match.querySelector('button');
            if (!button || !this.#usableControl(button)) continue;
            if (send && (button.disabled ||
                button.closest('[disabled], [aria-disabled="true"], .stop, [data-test-id="stop-button"]'))) continue;
            return button;
          }
        }
      }
      return null;
    }

    #visibleStop() {
      const scopes = this.#composerScopes();
      return this.#findControl(scopes.length ? scopes : [document], this.selectors.stopButton);
    }

    isStreaming() {
      return Boolean(this.#visibleStop());
    }

    getSendButton() {
      const composer = this.getComposer();
      if (!composer) return null;
      const scopes = this.#composerScopes();
      const send = { send: true };
      const direct = this.#findControl(scopes.length ? scopes : [document], this.selectors.sendButton, send);
      if (direct) return direct;
      // El botón de tipo submit solo sirve como respaldo en el formulario del editor.
      const form = composer.closest('form');
      return form ? this.#findControl([form], ['button[type="submit"]'], send) : null;
    }

    #inputRoot() {
      const composer = this.getComposer();
      return composer?.closest('input-area-v2, .input-area-container, .text-input-field, form') ?? document;
    }

    /**
     * Espera a que el adjunto termine de subirse: hay vista previa, ninguna con indicador de progreso y su contenido
     * lleva `UPLOAD_STABLE_MS` sin cambiar. Si no aparece nada en el tiempo máximo, sigue (no bloquea el envío).
     */
    async #waitUploadsDone(timeout = UPLOAD_MAX_MS) {
      let sig = '';
      let since = 0;
      const ready = await WMB.waitFor(() => {
        const previews = Array.from(this.#inputRoot().querySelectorAll(PREVIEW));
        if (!previews.length) { sig = ''; return false; }
        if (previews.some((p) => p.querySelector(BUSY))) { sig = ''; return false; }
        const now = Date.now();
        const current = previews.map((p) => `${p.getElementsByTagName('*').length}:${(p.textContent || '').length}`).join('|');
        if (current !== sig) { sig = current; since = now; return false; }
        return now - since >= UPLOAD_STABLE_MS;
      }, { timeout, interval: 200 });
      if (!ready) log('no se pudo confirmar que el adjunto terminó de subirse; se envía igualmente');
      return Boolean(ready);
    }

    /**
     * `settleMs > 0` significa que se adjuntó un archivo justo antes. Primero se espera a que termine de subirse y
     * después se escribe y se envía el resultado (así el envío nunca sale sin el adjunto).
     */
    async sendToolResult(text, options = {}) {
      if (options.settleMs && options.autoSend !== false) await this.#waitUploadsDone();
      const result = await super.sendToolResult(text, options);
      if (!result.ok) {
        const stop = this.#visibleStop();
        log('el envío falló.', stop ? `Gemini figuraba «generando»: <${stop.tagName.toLowerCase()} class="${String(stop.className).slice(0, 80)}">` : 'No había indicador de «generando».');
      }
      return result;
    }
  }

  WMB.registerAdapter(new GeminiAdapter());
})();
