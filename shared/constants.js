/**
 * constants.js - Constantes compartidas entre el service worker y el popup.
 * (Los content scripts no son módulos; reciben estos valores vía mensajes.)
 */

/** Máximo de servidores MCP activos a la vez. */
export const MAX_ACTIVE_SERVERS = 5;

/** Número recomendado de servidores activos (más = más tokens de contexto). */
export const RECOMMENDED_ACTIVE_SERVERS = 1;

export const STORAGE_KEYS = {
  servers: 'wmb_servers',
  settings: 'wmb_settings',
  history: 'wmb_history',
  dismissed: 'wmb_dismissed',
  notices: 'wmb_notices',
  bridge: 'wmb_bridge',
  update: 'wmb_selfupdate',
};

/** Claves de versiones anteriores que se borran solas (v1.4 eliminó el primer sistema de actualizaciones; el de v1.8.1 usa otra clave: wmb_selfupdate). */
export const LEGACY_STORAGE_KEYS = ['wmb_update'];

/** Permisos por MCP: allow = nunca pregunta · ask = pregunta en cada llamada · deny = bloqueado. */
export const PERMISSIONS = ['allow', 'ask', 'deny'];
export const PERMISSION_LABELS = { allow: 'Permitir siempre', ask: 'Preguntar siempre', deny: 'No permitir' };

export const DEFAULT_SETTINGS = {
  /** v1.8: idioma de toda la extensión, del panel flotante y de lo que recibe la IA. Inglés por defecto. */
  language: 'en',
  /** v1.8: false hasta que el usuario elige idioma en la primera pantalla de la bienvenida. */
  languageChosen: false,
  /** v1.8: tema de la extensión y del panel flotante. Negro por defecto. */
  theme: 'dark',
  /** Interruptor general: si está en false no hay conexiones ni inyección. */
  bridgeEnabled: true,
  /** Añade las instrucciones de las herramientas automáticamente al enviar el primer mensaje. */
  autoInject: true,
  /** Permiso que reciben los MCP nuevos (y el que muestra el selector global). */
  defaultPermission: 'ask',
  /** Enviar automáticamente el resultado al chat. */
  autoSend: true,
  /** Máximo de caracteres de un resultado dentro del mensaje. Lo que lo supere se adjunta COMPLETO como archivo (nunca se recorta). */
  maxResultChars: 12000,
  /** Los textos que superen el máximo se adjuntan como .txt. Si es false van enteros en el mensaje. */
  longTextAsFile: true,
  /** Añade una línea corta a cada mensaje para que la IA no olvide que tiene herramientas locales. */
  reminder: true,
  /** Cada N mensajes del usuario se vuelven a enviar las instrucciones completas (0 = nunca). */
  reinjectEvery: 12,
  /** Si el chat no acepta el envío con la pestaña oculta, trae la pestaña al frente un instante y vuelve a la anterior. */
  focusFallback: true,
  /** Detecta solos los servidores de servers.json preguntando al puente (control port). */
  autoDiscover: true,
  /** Activa también los servidores detectados (hasta el máximo). Si es false solo se activa el primero cuando no hay ninguno activo. */
  autoEnableDiscovered: false,
  /** Puerto de control del puente (http://127.0.0.1:PUERTO/servers). */
  controlPort: 8099,
  /** Muestra los avisos del autor (novedades, versiones nuevas, incidencias). No instala nada: solo informa. */
  showNotices: true,
  /** v1.8.1: busca versiones nuevas en GitHub y las instala solas (necesita el lanzador encendido). Nunca toca servers.json. */
  autoUpdate: true,
  /** v1.7.0: pausa (ms) antes de entregar cada resultado al chat. Evita saturar a la IA («Too many requests») con preguntas cortas. 0 = al instante. Se cambia desde el panel flotante. */
  responseDelayMs: 1500,
  /** Longitud de las descripciones del prompt; 0 significa sin límite. */
  descriptionMode: 'compact',
  toolDescriptionLimit: 400,
  parameterDescriptionLimit: 200,
  /** v1.7.2: si hay MÁS herramientas activas que esto, el prompt no las lista todas: la IA las pide por páginas con wmb.list_tools (0 = siempre catálogo). */
  catalogThreshold: 40,
  /** v1.7.2: herramientas por página del catálogo (1 – 50). */
  catalogPageSize: 50,
};

/** Límites del tiempo de respuesta configurable (ms). */
export const RESPONSE_DELAY_MAX_MS = 60_000;

/** Comando de teclado (manifest.json › commands) que enciende o apaga todo el bridge. */
export const TOGGLE_BRIDGE_COMMAND = 'toggle-bridge';

/** Puerto del lanzador (start_bridge_loop.pyw): enciende, apaga y reinicia el puente. */
export const DEFAULT_LAUNCHER_PORT = 8098;

/** El servidor de prueba incluido en el repositorio (server/examples/demo_mcp_server.py). */
export const DEMO_SERVER = { name: 'demo', url: 'ws://localhost:8090' };

/**
 * Avisos del autor: un archivo JSON público (notices.json) en el repositorio. Gratis, sin servidor propio.
 * Se consulta cada pocas horas; nunca se descarga ni se ejecuta nada: solo se muestra texto y un enlace.
 */
export const NOTICES_URL = 'https://raw.githubusercontent.com/AstraxOf/web-mcp-bridge/main/notices.json';
export const NOTICES_EVERY_MS = 10 * 60 * 1000;
export const NOTICES_RETRY_MS = 5 * 60 * 1000;
export const NOTICES_MAX_BYTES = 64 * 1024;
export const NOTICES_MAX_ITEMS = 20;
/** Los enlaces de un aviso solo pueden apuntar a estos sitios (https). */
export const NOTICE_LINK_HOSTS = ['github.com', 'gist.github.com'];
export const NOTICE_LINK_SUFFIXES = ['.github.io'];

/**
 * v1.8.1 · Actualizaciones automáticas: la última release publicada en el repositorio oficial (api.github.com, solo lectura).
 * Chrome no actualiza solo las extensiones sin empaquetar: la instalación la hace el lanzador local (ver background/updater.js).
 */
export const UPDATE_REPO = 'AstraxOf/web-mcp-bridge';
export const UPDATE_API_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const UPDATE_EVERY_MS = 30 * 60 * 1000;
export const UPDATE_RETRY_MS = 5 * 60 * 1000;
export const UPDATE_MAX_BYTES = 256 * 1024;
export const UPDATE_APPLY_TIMEOUT_MS = 180_000;
/** Pausa entre «actualizado» y la recarga de la extensión (deja tiempo a que la respuesta llegue al popup). */
export const UPDATE_RELOAD_DELAY_MS = 1200;

export const PROTOCOL_VERSION = '2025-03-26';
export const CALL_TIMEOUT_MS = 120_000;
export const HISTORY_LIMIT = 50;

export const SUPPORTED_URL_PATTERNS = [
  'https://chatgpt.com/*',
  'https://gemini.google.com/*',
  'https://claude.ai/*',
  'https://chat.deepseek.com/*',
  'https://grok.com/*',
  'https://*.grok.com/*',
  'https://grok.x.ai/*',
  'https://chat.z.ai/*',
  'https://z.ai/*',
  'https://chat.qwen.ai/*',
  'https://www.kimi.ai/*',
  'https://kimi.ai/*',
  'https://www.kimi.com/*',
  'https://kimi.com/*',
];