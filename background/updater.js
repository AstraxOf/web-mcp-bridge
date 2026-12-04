/**
 * updater.js - Actualizaciones desde GitHub (v1.8.1): lógica PURA (validar la release, decidir y preparar el estado público).
 *
 * Chrome no actualiza solo las extensiones "sin empaquetar", así que el flujo es:
 *   1. La extensión consulta la última release del repositorio oficial (api.github.com, solo lectura).
 *   2. Si es mayor que la instalada, le pide al lanzador local (server/start_bridge_loop.pyw) que la descargue y sustituya los
 *      archivos de la carpeta (el lanzador valida el zip, hace copia y no toca servers.json).
 *   3. La extensión se recarga sola y enseña lo nuevo. Sin lanzador solo avisa y enlaza la release.
 * Todo texto que llega de GitHub se recorta y se muestra como texto plano; los enlaces solo pueden ir a GitHub.
 */
import { UPDATE_REPO } from '../shared/constants.js';
import { compareVersions, safeLink, cleanText } from './notices.js';

/** Solo etiquetas vX.Y.Z (nada de "latest", "beta", ramas ni textos raros: la etiqueta viaja luego al lanzador). */
export const RELEASE_TAG_RE = /^v\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Tras un intento automático fallido de una versión, no se repite hasta pasadas estas horas (el botón manual siempre funciona). */
export const AUTO_RETRY_MS = 6 * 60 * 60 * 1000;

export const isNewer = (latest, current) => compareVersions(latest, current) === 1;

/** Quita la jerga de Markdown de las notas de la release para mostrarlas como texto sencillo. */
const plainNotes = (text) => String(text ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/^#{1,6}\s*/gm, '')
  .replace(/\*\*|__|`/g, '')
  .replace(/\n{3,}/g, '\n\n');

/**
 * Valida la respuesta de `releases/latest`. Nunca lanza excepción.
 * @returns {{ok:true, release:{tag:string, version:string, name:string, notes:string, url:string, publishedAt:number|null}}|{ok:false}}
 */
export function parseRelease(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  const tag = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : '';
  if (!RELEASE_TAG_RE.test(tag) || raw.draft === true || raw.prerelease === true) return { ok: false };
  const version = tag.slice(1);
  const published = Date.parse(raw.published_at);
  return {
    ok: true,
    release: {
      tag,
      version,
      name: cleanText(raw.name, 80) || `Web MCP Bridge ${version}`,
      notes: cleanText(plainNotes(raw.body), 700, { keepNewlines: true }),
      url: safeLink(raw.html_url) ?? `https://github.com/${UPDATE_REPO}/releases/tag/${tag}`,
      publishedAt: Number.isFinite(published) ? published : null,
    },
  };
}

/** ¿Hay que instalarla ahora sin preguntar? Solo con el ajuste activo, el lanzador encendido y sin llamadas MCP en curso. */
export function shouldAutoApply({ record, settings, launcherOnline, busy = false, current, now = Date.now() }) {
  const latest = record?.latest;
  if (!latest || !isNewer(latest.version, current)) return false;
  if (settings?.autoUpdate === false || !launcherOnline || busy) return false;
  const tried = record.autoTried;
  if (tried?.tag === latest.tag) {
    if (tried.ok) return false;                            // se aplicó pero la extensión sigue vieja (otra carpeta): no insistir sola
    if (now - (tried.at ?? 0) < AUTO_RETRY_MS) return false; // falló hace poco
  }
  return true;
}

/** Estado que ve el popup. `done` (recién actualizada) se muestra hasta que el usuario lo descarta. */
export function publicUpdate(record, current, { applying = false } = {}) {
  const rec = record ?? {};
  const latest = rec.latest && isNewer(rec.latest.version, current) ? rec.latest : null;
  const done = rec.done && !rec.done.dismissed && (compareVersions(current, rec.done.to) ?? -1) >= 0 ? rec.done : null;
  return {
    current,
    latest,
    available: Boolean(latest),
    applying: Boolean(applying || (rec.pending && latest)),
    done,
    checkedAt: rec.checkedAt ?? 0,
    error: rec.error ?? null,
    applyError: latest ? (rec.applyError ?? null) : null,
  };
}
