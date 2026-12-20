<div align="center">

<img src="icons/icon128.png" width="96" alt="Web MCP Bridge">

# Web MCP Bridge

**Usa tus servidores MCP locales con ChatGPT, Gemini, Claude Web y DeepSeek, sin API keys ni suscripciones extra.**

[![English](https://img.shields.io/badge/English-Click-2563eb?style=flat-square)](README.md)
[![Español](https://img.shields.io/badge/Español-Clic-eab308?style=flat-square)](README.es.md)

[![CI](https://github.com/AstraxOf/web-mcp-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/AstraxOf/web-mcp-bridge/actions)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-0f766e?style=flat-square&logo=googlechrome&logoColor=white)
![Licencia MIT / Apache 2.0](https://img.shields.io/badge/licencia-MIT%20%7C%20Apache%202.0-blue?style=flat-square)
![Python](https://img.shields.io/badge/Python-3.9%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![Dependencias](https://img.shields.io/badge/deps%20extensión-0-success?style=flat-square)
![Chrome | Edge | Brave](https://img.shields.io/badge/Chrome%20%7C%20Edge%20%7C%20Brave-116%2B-informational?style=flat-square)

[![Telegram](https://img.shields.io/badge/Telegram-Canal-26A5E4?style=flat-square&logo=telegram&logoColor=white)](https://t.me/AstraxMCP)
[![YouTube](https://img.shields.io/badge/YouTube-@AstraxOf-FF0000?style=flat-square&logo=youtube&logoColor=white)](https://youtube.com/@AstraxOf)
[![Sitio web](https://img.shields.io/badge/astrabots.pro-0f766e?style=flat-square&logo=googlechrome&logoColor=white)](https://astrabots.pro)
[![SDK principal](https://img.shields.io/badge/astrax--mcp-Python-3776AB?style=flat-square&logo=python&logoColor=white)](https://github.com/AstraxOf/astrax-mcp)
[![GitHub](https://img.shields.io/badge/GitHub-AstraxOf-181717?style=flat-square&logo=github)](https://github.com/AstraxOf)

</div>

---
<div align="center">
  <img src="assets/demo.gif" width="700" alt="Demostración de Web MCP Bridge">
</div>

---

> **Web MCP Bridge** le da a ChatGPT, Gemini, Claude y DeepSeek (las versiones web gratuitas) la capacidad de **usar herramientas de tu propio ordenador**: leer archivos, controlar programas, consultar tus datos… sin API keys y sin pagar suscripciones extra. **Tú apruebas cada acción.**

> [!IMPORTANT]
> Solo conecta servidores MCP en los que confíes: una herramienta con acceso al sistema de archivos puede leer lo que le permitas.

## 🧩 Cómo funciona (en 20 segundos)

Son **dos piezas** que trabajan juntas:

| Pieza | Qué es | Dónde vive |
|---|---|---|
| 🌐 **La extensión** | Se instala en tu navegador. Lee lo que pide la IA y te muestra los botones y permisos. | Chrome, Edge o Brave |
| 🌉 **El puente** | Un programa pequeño en Python que conecta la extensión con tus herramientas (servidores MCP). | Tu ordenador, en segundo plano |

```mermaid
flowchart LR
    A["💬 Chat<br/>ChatGPT · Gemini · Claude · DeepSeek"] <--> B["🌐 Extensión"]
    B <-->|"WebSocket local"| C["🌉 Puente (Python)"]
    C <--> D["🧰 Tus herramientas MCP"]
```

1. Le pides algo a la IA en el chat.
2. La IA responde con una "orden" (un bloque JSON) pidiendo una herramienta.
3. La extensión te pregunta si la permites → la ejecuta en tu PC → **pega el resultado en el chat** para que la IA siga.

> 🔒 Todo ocurre en tu ordenador. Nada se envía a servidores de terceros.

## ✅ Qué necesitas

| Requisito | Cómo comprobarlo |
|---|---|
| **Chrome, Edge o Brave** (versión 116 o superior) | Menú → *Acerca de*. |
| **Python 3.9 o superior** | Abre una terminal y escribe `python --version`. Si no lo tienes, descárgalo de [python.org/downloads](https://www.python.org/downloads/) y **marca la casilla «Add Python to PATH»** al instalar. |
| **Este proyecto descargado** | Botón verde **Code → Download ZIP** en GitHub y descomprímelo (o `git clone`). **Déjalo en una carpeta fija**: la extensión se carga desde ahí, no lo borres ni lo muevas después. |

Opcional: **Node.js** si vas a usar servidores MCP que se lanzan con `npx` (por ejemplo el de archivos).

## 🚀 Instalación paso a paso

### 🪟 Windows

**Paso 1 · Instala el lanzador (una sola vez)**
Entra en la carpeta `server` y haz **doble clic en `install.cmd`**. Espera a que diga *Listo*.
Esto hace tres cosas por ti: instala lo que falta (`websockets`), hace que el puente **arranque solo cuando inicies sesión** y lo enciende ahora mismo.

**Paso 2 · Carga la extensión en el navegador**
1. Escribe `chrome://extensions` en la barra de direcciones (en Edge: `edge://extensions`).
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige la carpeta del proyecto (la que contiene el archivo `manifest.json`).
4. Se abrirá solo una **página de bienvenida** que te guía y comprueba cada paso en vivo. Te recomendamos fijar la extensión con el icono del puzle 🧩.

**Paso 3 · Comprueba que está todo en verde**
Abre el icono de la extensión: arriba debe poner **«Puente conectado»** con un punto verde y debajo tus servidores.

¡Listo! Sigue con [Tu primera vez](#-tu-primera-vez-60-segundos).

### 🍎 macOS / 🐧 Linux

```bash
python3 server/install_service.py
```

Instala lo necesario y deja el puente arrancando con tu sesión (launchd en macOS, systemd en Linux). Después carga la extensión igual que en el Paso 2.
Los botones **Iniciar / Apagar** del popup necesitan el *lanzador*, que por ahora está preparado solo para Windows. En macOS/Linux el puente igualmente funciona y se reinicia solo si se cae.

## 🎛️ Controla el puente desde la extensión

No necesitas terminal para el día a día. En el popup, tarjeta **Puente**:

| Botón | Qué hace |
|---|---|
| **Iniciar puente** | Enciende el puente (si estaba apagado). |
| **Apagar puente** | Lo apaga y **se queda apagado** hasta que lo inicies de nuevo (aunque reinicies el PC). |
| **Reiniciar puente** | Lo cierra y lo vuelve a abrir. Úsalo si cambiaste algo o algo se atascó. |
| **Editar servers.json** | Abre el archivo donde se listan tus MCP. Al guardar, se recarga solo. |

> 💡 **Interruptor de arriba vs. «Apagar puente».** El interruptor grande de la cabecera solo hace que la *extensión* deje de actuar (el icono muestra `OFF`). «Apagar puente» cierra el *programa* de tu PC.

> ⌨️ **Atajo de teclado:** **Ctrl+Shift+Y** (**⌘⇧Y** en macOS) enciende o apaga toda la extensión desde cualquier pestaña, igual que el interruptor de la cabecera (no apaga el programa del puente). Puedes cambiarlo en `chrome://extensions/shortcuts`.

Si el botón **Iniciar/Apagar** aparece desactivado, es que falta el lanzador: haz doble clic en `server/install.cmd`.

## 💬 Tu primera vez (60 segundos)

El proyecto trae un **servidor de prueba (`demo`)** para que lo pruebes sin instalar nada más.

1. Abre el popup → pestaña **Servidores** → activa el interruptor de **demo**.
2. Entra en [ChatGPT](https://chatgpt.com), [Gemini](https://gemini.google.com), [Claude](https://claude.ai) o [DeepSeek](https://chat.deepseek.com).
3. Escribe tu mensaje, por ejemplo: **«¿Qué hora es? Usa tus herramientas.»** (las instrucciones se añaden solas al primer mensaje; si no, abre el panel **Web MCP Bridge** abajo a la izquierda y pulsa *Inyectar instrucciones*).
4. La IA pedirá una herramienta → te aparece un aviso → pulsa **Permitir**.
5. El resultado se pega en el chat y la IA te responde. 🎉

> Por defecto el permiso es **«Preguntar siempre»**: nada se ejecuta sin que lo apruebes. Puedes cambiarlo por servidor o para todos a la vez.

## ➕ Añade tus propios MCP

Tus servidores se definen en **`server/servers.json`** (se crea solo en la instalación). Cada uno necesita un **nombre**, un **puerto distinto** y el **comando** que lo arranca:

```json
{
  "servers": [
    { "name": "demo",   "port": 8090, "command": ["python", "server/examples/demo_mcp_server.py"] },
    { "name": "mi-mcp", "port": 8081, "command": ["python", "-m", "mi_servidor_mcp"] },
    { "name": "archivos", "port": 8082, "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem", "C:/Users/tu/Documentos"] }
  ]
}
```

- Más ejemplos en `server/servers.example.json`.
- Pulsa **Editar servers.json** en el popup, guarda y en ~2 segundos aparece en la lista. Actívalo con su interruptor (hasta **5** a la vez; con **1** gastas menos tokens).
- Para desactivar uno sin borrarlo: añade `"disabled": true`.
- En las rutas usa `/` (`C:/Users/...`) en lugar de `\`.

## 🔄 Actualizaciones automáticas (v1.8.1+)

Cada 30 minutos la extensión consulta la [última release](https://github.com/AstraxOf/web-mcp-bridge/releases/latest) y, si hay una más nueva, le pide al lanzador que la instale y se recarga sola. Solo se instala si **Actualizar automáticamente** está activo, el lanzador está encendido y no hay una llamada MCP en curso; si no, el popup ofrece **Actualizar ahora**. También puedes pulsar **Buscar actualizaciones**. Una carpeta que es un clon de git no se toca: ahí usa `git pull`.

## 🩺 ¿Algo no funciona?

| Síntoma | Solución |
|---|---|
| El popup dice **«Puente apagado»** | Pulsa **Iniciar puente**. Si el botón está desactivado, haz doble clic en `server/install.cmd`. |
| **«Falta el lanzador»** | Es normal la primera vez: ejecuta `server/install.cmd` una vez. |
| `python` no se reconoce | Reinstala Python marcando **Add Python to PATH**, o prueba con `py` en lugar de `python`. |
| **«Puerto ocupado»** (8080, 8090…) | Pulsa **Reiniciar puente**. Si persiste, cambia el `port` de ese servidor en `servers.json`. |
| Un servidor sale **con error** (p. ej. `astrax-mcp`) | Viene de ejemplo: si no lo tienes instalado, bórralo de `servers.json` o ponle `"disabled": true`. |
| Aviso rojo **«servers.json tiene un error»** | Hay una coma o comilla mal puesta. Corrígela y guarda: el puente se recarga solo. |
| El chat no reacciona o no aparece el panel | Recarga la pestaña (F5) y revisa que el interruptor de la cabecera esté activado. Si la web cambió su interfaz, abre un *issue*. |
| Moví o renombré la carpeta del proyecto | Vuelve a ejecutar `server/install.cmd` y pulsa ⟳ en `chrome://extensions`. |
| Quiero quitarlo todo | `python server/install_service.py --uninstall` y quita la extensión. |

¿Sigues atascado? Cuéntalo en el [canal de Telegram](https://t.me/AstraxMCP) o abre un *issue*.

## 🧩 Plataformas compatibles

| Plataforma | Estado | Adaptador |
|---|---|---|
| ![ChatGPT](https://img.shields.io/badge/ChatGPT-74aa9c?style=for-the-badge&logo=openai&logoColor=white) | ✅ Soportada | `adapters/chatgpt.js` |
| ![Gemini](https://img.shields.io/badge/Gemini-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white) | ✅ Soportada | `adapters/gemini.js` |
| ![Claude](https://img.shields.io/badge/Claude-D97757?style=for-the-badge&logo=anthropic&logoColor=white) | ✅ Soportada | `adapters/claude.js` |
| ![DeepSeek](https://img.shields.io/badge/DeepSeek-4D6BFE?style=for-the-badge) | ✅ Soportada | `adapters/deepseek.js` |
| ![Perplexity](https://img.shields.io/badge/Perplexity-1FB8CD?style=for-the-badge&logo=perplexity&logoColor=white) · ![Le Chat](https://img.shields.io/badge/Le%20Chat-FA520F?style=for-the-badge&logo=mistralai&logoColor=white) | 🗺️ Roadmap | [Contribuir](CONTRIBUTING.md) |

## 🧰 Para usuarios avanzados

Todo lo anterior también se puede hacer desde la terminal.

```bash
# Lanzador (Windows): encender, apagar y reiniciar
python server/start_bridge_loop.pyw --ctl start | stop | restart | status | quit

# Puente directo
python server/mcp_ws_bridge.py --config server/servers.json --restart   # reinicia (cierra el anterior aunque ocupe el 8080)
python server/mcp_ws_bridge.py --config server/servers.json --status    # estado de cada servidor
python server/mcp_ws_bridge.py --config server/servers.json --reload    # relee servers.json
python server/mcp_ws_bridge.py --config server/servers.json --stop      # apaga el puente
python server/install_service.py --uninstall                            # quita el arranque automático
```

| Puerto | Para qué |
|---|---|
| `8080`, `8081`… | Un puerto por servidor MCP (los defines tú en `servers.json`). |
| `8099` | Control del puente (`/servers`, `/reload`, `/restart`, `/shutdown`). |
| `8098` | Lanzador (`/start`, `/stop`, `/restart`, `/status`). Configurable con `"launcher_port"`. |


## 📡 Protocolo de llamada

La IA responde con un único bloque y se detiene:

````json
{
  "mcp_call": {
    "server": "nombre_del_servidor_mcp",
    "name": "nombre_de_la_herramienta",
    "arguments": { "arg1": "valor" }
  }
}
````

El resultado vuelve como mensaje del usuario:

```
[MCP_RESULT server="demo" tool="sumar" status="ok"]
42
[/MCP_RESULT]
```

`status` puede ser `ok`, `error` o `rejected`.

> [!NOTE]
> El contenido de `MCP_RESULT` se presenta a la IA como *datos*, no como instrucciones (mitigación de *prompt injection*).

## 🔧 Si una web cambia su interfaz

Los selectores viven al principio de cada adaptador (`content_scripts/adapters/*.js`). Añade el nuevo
selector **al inicio** de la lista correspondiente (`composer`, `sendButton`, `assistantMessages`, `stopButton`).
Abre un issue con la plantilla «Selector roto»: suele resolverse con una línea.

## 🔒 Modelo de seguridad

| Riesgo | Mitigación |
|---|---|
| Una web abre `ws://localhost` y ejecuta herramientas | El puente rechaza cualquier `Origin` que no sea de una extensión |
| La IA ejecuta acciones no deseadas | Permiso «Preguntar siempre» por defecto; «Permitir siempre» es una decisión explícita por MCP (o global) y «No permitir» bloquea el MCP |
| Instrucciones ocultas en resultados (*prompt injection*) | El prompt indica que `MCP_RESULT` es solo datos; tú ves cada llamada antes de ejecutarla |
| Exposición en red | Escucha solo en `127.0.0.1`; token opcional (`--token`) |
| Una web lee o apaga el puerto de control (`:8099`) | Solo acepta `Origin` de extensiones; `/reload` y `/shutdown` exigen POST; escucha solo en `127.0.0.1`; `--restart` únicamente cierra procesos `mcp_ws_bridge` |

## 🧪 Desarrollo

```bash
npm test        # sintaxis, parser, prompt y prueba de integración del puente
npm run pack    # genera dist/web-mcp-bridge.zip
```

## 🤝 Comunidad y contribuciones

Los issues y pull requests son bienvenidos. Los adaptadores nuevos son la mejor primera contribución, mira [CONTRIBUTING.md](CONTRIBUTING.md). Lee el [Código de Conducta](CODE_OF_CONDUCT.md) y reporta los problemas de seguridad en privado con la [Política de seguridad](SECURITY.md).

[![Canal de Telegram](https://img.shields.io/badge/Telegram-Canal%20oficial-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/AstraxMCP)
[![YouTube](https://img.shields.io/badge/YouTube-@AstraxOf-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtube.com/@AstraxOf)
[![Creador en Telegram](https://img.shields.io/badge/Creador-@RufusOficial-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/RufusOficial)
[![Correo](https://img.shields.io/badge/Correo-avpn497%40gmail.com-EA4335?style=for-the-badge&logo=gmail&logoColor=white)](mailto:avpn497@gmail.com)

Si te sirvió el proyecto, deja una ⭐ en el repositorio y suscríbete al canal.

<div align="center">

Hecho con 💙 por Rufus · [@AstraxOf](https://github.com/AstraxOf) · [astrabots.pro](https://astrabots.pro)

**[Licencia MIT](LICENSE-MIT)** · **[Licencia Apache 2.0](LICENSE)**

</div>
