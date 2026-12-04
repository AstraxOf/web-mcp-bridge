"""MCP bridge launcher.  v1.8.1

Mantiene vivo el puente (si cae, lo relanza) y escucha en 127.0.0.1:8098 para que la EXTENSION pueda
ENCENDERLO, REINICIARLO y APAGARLO desde su panel (una extension no puede lanzar procesos por si sola).

  pythonw start_bridge_loop.pyw                -> modo normal (bucle + servidor de control)
  python  start_bridge_loop.pyw --ctl ACCION   -> ACCION = start | stop | restart | status | killall | quit

"Apagar" deja el puente apagado hasta que se pulse "Iniciar" (la marca .paused sobrevive a los reinicios del PC).
Seguridad: solo atiende a la extension (Origin chrome-extension://) o a clientes sin Origin (CLI), y solo con Host local.

Novedades 1.8.1 (actualizaciones automaticas)
---------------------------------------------
* POST /update/apply?tag=vX.Y.Z: descarga esa version del repositorio oficial en GitHub, valida el zip entero y sustituye los
  archivos de la carpeta (copia de seguridad en .update_backup/, restauracion si algo falla). La extension se recarga despues.
* Nunca toca server/servers.json, los logs ni .git; una carpeta que es un clon de git (copia de desarrollo) se rechaza.

Novedades 1.7.0 (bug "se queda vivo el bridge anterior")
---------------------------------------------------------
* El lanzador comprueba DE QUIEN es el puente que responde: si su servers.json no es el de esta carpeta (otra copia
  del proyecto, un auto-inicio viejo...) lo cierra y levanta el suyo. Antes aceptaba cualquier puente "vivo".
* Si el puerto del lanzador (8098) lo tiene el lanzador de OTRA carpeta, lo reemplaza en lugar de salirse.
* Apagar / Reiniciar / Iniciar son GLOBALES: cierran los puentes (y lanzadores) de CUALQUIER carpeta.
* Estando apagado a proposito, si algo vuelve a levantar un puente se vuelve a cerrar.
"""
import io
import json
import os
import re
import socket
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "1.8.1"
DIR = os.path.dirname(os.path.abspath(__file__))
PY = os.path.join(os.path.dirname(sys.executable), "python.exe") if sys.executable.lower().endswith("pythonw.exe") else sys.executable
LOG = os.path.join(DIR, "bridge.log")
ALOG = os.path.join(DIR, "loop.log")
CONFIG = os.path.join(DIR, "servers.json")
EXAMPLE = os.path.join(DIR, "servers.example.json")
PAUSED_FILE = os.path.join(DIR, ".paused")
DEFAULT_CONTROL_PORT = 8099
DEFAULT_LAUNCHER_PORT = 8098
ALLOWED_ORIGIN_PREFIXES = ("chrome-extension://", "moz-extension://")
NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
SWEEP_EVERY = 6.0      # segundos minimos entre dos barridos de procesos (listar procesos es lento)
OWNER_EVERY = 5.0      # segundos minimos entre dos comprobaciones de "de quien es el puente que responde"


def _log(msg):
    try:
        with open(ALOG, "a", encoding="utf-8") as f:
            f.write("[%s] %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), msg))
    except Exception:
        pass


def _canon(path):
    """Ruta comparable: minusculas y con '/' (Windows no distingue mayusculas ni barras)."""
    return str(path or "").lower().replace("\\", "/").rstrip("/")


def read_config(path=CONFIG):
    try:
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def ensure_config(path=CONFIG):
    """Si no hay servers.json se crea a partir del ejemplo (no pisa nunca uno existente)."""
    try:
        if not os.path.exists(path) and os.path.exists(EXAMPLE) and _canon(path) == _canon(CONFIG):
            shutil.copyfile(EXAMPLE, path)
            _log("servers.json created from servers.example.json")
    except Exception as err:
        _log("could not create servers.json: %r" % (err,))


def alive(port):
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/health" % port, timeout=2) as r:
            return r.status == 200
    except Exception:
        return False


def port_open(port, timeout=0.4):
    """Hay algo escuchando en el puerto? En Windows un puerto cerrado tarda ~2 s en rechazar la conexion; aqui se corta antes."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=timeout):
            return True
    except OSError:
        return False


def http_json(method, port, path, timeout=4):
    """Peticion sin cabecera Origin (la aceptan el puente y este lanzador). Devuelve el JSON o None."""
    try:
        req = urllib.request.Request("http://127.0.0.1:%d%s" % (port, path), method=method, data=b"" if method == "POST" else None)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8") or "{}")
    except Exception:
        return None


# ---------------------------------------------------------------- actualizaciones (v1.8.1)
# Chrome no actualiza solo las extensiones "sin empaquetar". Por eso la extension le pide a ESTE lanzador que descargue una
# version publicada en GitHub (releases del repositorio oficial) y sustituya los archivos de la carpeta; despues se recarga sola.
# Salvaguardas: solo el repositorio oficial por https, etiqueta vX.Y.Z estricta, version ESTRICTAMENTE mayor, el zip se valida
# entero ANTES de tocar nada (rutas, enlaces simbolicos, manifest), se guarda copia de lo que se pisa y, si algo falla, se restaura.
# Nunca se tocan servers.json, los logs, .git ni node_modules; y una carpeta con .git (copia de desarrollo) se rechaza.

ROOT = os.path.dirname(DIR)                          # carpeta del proyecto (la que carga el navegador)
UPDATE_REPO = "AstraxOf/web-mcp-bridge"
UPDATE_HOSTS = ("github.com", "codeload.github.com")
UPDATE_MAX_ZIP = 60 * 1024 * 1024
UPDATE_MAX_UNPACKED = 250 * 1024 * 1024
UPDATE_MAX_FILES = 5000
UPDATE_KEEP_BACKUPS = 3
UPDATE_TAG_RE = re.compile(r"^v\d{1,4}\.\d{1,4}\.\d{1,4}$")
UPDATE_TEXT_EXT = (".js", ".mjs", ".json", ".html", ".css", ".py", ".pyw", ".md", ".txt", ".cmd", ".yml", ".yaml", ".svg")


class UpdateError(Exception):
    """Fallo controlado de la actualizacion. `code` lo traduce la extension a un mensaje para el usuario."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def _vtuple(text):
    m = re.match(r"^v?(\d+)\.(\d+)\.(\d+)", str(text or "").strip())
    return tuple(int(x) for x in m.groups()) if m else None


def _protected(rel):
    """Archivos que una actualizacion NUNCA toca (datos del usuario, logs, git...)."""
    parts = rel.lower().split("/")
    if parts[0] in (".git", ".update_backup", "node_modules", "dist") or "__pycache__" in parts:
        return True
    if rel.lower() in ("server/servers.json", "server/.paused", ".paused"):
        return True
    return parts[-1].endswith((".log", ".bak", ".pyc", ".pid"))


def check_update_root(root):
    """Comprueba que `root` es la carpeta de la extension y que se puede actualizar. Devuelve la version instalada."""
    if os.path.isdir(os.path.join(root, ".git")) and os.environ.get("WMB_UPDATE_ALLOW_GIT") != "1":
        raise UpdateError("git", "this folder is a git clone (developer copy): update it with git pull")
    try:
        with open(os.path.join(root, "manifest.json"), encoding="utf-8-sig") as f:
            current = json.load(f)
        if not isinstance(current, dict) or not _vtuple(current.get("version")):
            raise ValueError("no version")
    except Exception:
        raise UpdateError("root", "manifest.json was not found next to the server folder: this is not the extension folder")
    return current


def download_release(tag):
    """Descarga el zip de la etiqueta del repositorio oficial. Devuelve los bytes."""
    if not UPDATE_TAG_RE.match(tag or ""):
        raise UpdateError("tag", "invalid version tag")
    url = "https://github.com/%s/archive/refs/tags/%s.zip" % (UPDATE_REPO, tag)
    req = urllib.request.Request(url, headers={"User-Agent": "web-mcp-bridge-launcher/" + VERSION})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            final = urllib.parse.urlsplit(res.geturl())
            if final.scheme != "https" or (final.hostname or "") not in UPDATE_HOSTS:
                raise UpdateError("host", "the download was redirected to an unexpected site")
            chunks, total = [], 0
            while True:
                chunk = res.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > UPDATE_MAX_ZIP:
                    raise UpdateError("size", "the download is too big")
                chunks.append(chunk)
    except UpdateError:
        raise
    except urllib.error.HTTPError as err:
        raise UpdateError("download", "GitHub answered HTTP %s for %s" % (err.code, tag))
    except Exception as err:
        raise UpdateError("download", "could not download the release: %s" % (err,))
    return b"".join(chunks)


def _zip_rel(name, prefix):
    """Ruta relativa y segura de una entrada del zip (sin '..', rutas absolutas ni unidades)."""
    if "\\" in name or name.startswith("/") or not name.startswith(prefix):
        raise UpdateError("zip", "unexpected path in the archive: %r" % name)
    rel = name[len(prefix):]
    parts = rel.split("/")
    if any(p in ("", ".", "..") or ":" in p for p in parts):
        raise UpdateError("zip", "unsafe path in the archive: %r" % name)
    return rel


def apply_update(data, tag, root=None):
    """Valida el zip descargado y sustituye los archivos de `root`. Devuelve un resumen (dict) o lanza UpdateError."""
    root = os.path.abspath(root or ROOT)
    if not UPDATE_TAG_RE.match(tag or ""):
        raise UpdateError("tag", "invalid version tag")
    new_version = tag[1:]
    current = check_update_root(root)
    cur_version = str(current["version"])
    if not _vtuple(new_version) > _vtuple(cur_version):
        raise UpdateError("not_newer", "v%s is not newer than the installed v%s" % (new_version, cur_version))
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise UpdateError("zip", "the download is not a valid zip file")
    entries = [i for i in zf.infolist() if not i.filename.endswith("/")]
    if not entries or len(entries) > UPDATE_MAX_FILES or sum(i.file_size for i in entries) > UPDATE_MAX_UNPACKED:
        raise UpdateError("zip", "the archive has an unexpected size")
    prefix = entries[0].filename.split("/")[0] + "/"
    payload = {}
    for info in entries:
        if (info.external_attr >> 16) & 0o170000 == 0o120000:
            raise UpdateError("zip", "symbolic links are not allowed in an update")
        rel = _zip_rel(info.filename, prefix)
        if _protected(rel):
            continue
        with zf.open(info) as f:
            blob = f.read(info.file_size + 1)
        if len(blob) != info.file_size:
            raise UpdateError("zip", "corrupt entry in the archive: %s" % rel)
        payload[rel] = blob
    if "manifest.json" not in payload or "background/background.js" not in payload:
        raise UpdateError("zip", "the archive does not look like Web MCP Bridge")
    try:
        manifest = json.loads(payload["manifest.json"].decode("utf-8-sig"))
    except Exception:
        raise UpdateError("zip", "the archive has an unreadable manifest.json")
    if manifest.get("name") != current.get("name") or str(manifest.get("version")) != new_version:
        raise UpdateError("mismatch", "the archive is not Web MCP Bridge v%s" % new_version)

    # Plan: solo se escribe lo que cambia (los saltos de linea CRLF/LF no cuentan). manifest.json va el ultimo.
    plan = []
    for rel, blob in payload.items():
        dest = os.path.abspath(os.path.join(root, *rel.split("/")))
        if os.path.commonpath([dest, root]) != root:
            raise UpdateError("zip", "unsafe path in the archive: %r" % rel)
        existed = os.path.isfile(dest)
        if existed:
            with open(dest, "rb") as f:
                old = f.read()
            if old == blob or (rel.lower().endswith(UPDATE_TEXT_EXT) and old.replace(b"\r\n", b"\n") == blob.replace(b"\r\n", b"\n")):
                continue
        elif os.path.exists(dest):
            raise UpdateError("write", "%s exists and is not a file" % rel)
        plan.append((rel, dest, blob, existed))
    plan.sort(key=lambda row: (row[0] == "manifest.json", row[0]))

    backup_dir = os.path.join(root, ".update_backup", "v%s-%s" % (cur_version, time.strftime("%Y%m%d-%H%M%S")))
    written, tmp = [], None
    try:
        for rel, dest, blob, existed in plan:
            saved = None
            if existed:
                saved = os.path.join(backup_dir, *rel.split("/"))
                os.makedirs(os.path.dirname(saved), exist_ok=True)
                shutil.copy2(dest, saved)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            tmp = dest + ".wmb-new"
            with open(tmp, "wb") as f:
                f.write(blob)
            os.replace(tmp, dest)
            tmp = None
            written.append((dest, saved))
    except Exception as err:
        for dest, saved in reversed(written):
            try:
                if saved:
                    shutil.copy2(saved, dest)
                else:
                    os.remove(dest)
            except OSError:
                pass
        if tmp:
            try:
                os.remove(tmp)
            except OSError:
                pass
        raise UpdateError("write", "could not write the files (%s): the previous version was restored" % (err,))

    try:  # solo se conservan las ultimas copias
        base = os.path.join(root, ".update_backup")
        olds = sorted((os.path.join(base, d) for d in os.listdir(base)), key=os.path.getmtime, reverse=True)
        for stale in olds[UPDATE_KEEP_BACKUPS:]:
            shutil.rmtree(stale, ignore_errors=True)
    except OSError:
        pass

    changed = [row[0] for row in plan]
    return {
        "version": new_version, "from": cur_version, "changed": len(changed), "added": sum(1 for row in plan if not row[3]),
        "backup": backup_dir if any(row[3] for row in plan) else None,
        "bridge_changed": any(r.startswith("server/") and r.endswith(".py") for r in changed),
        "launcher_changed": "server/start_bridge_loop.pyw" in changed,
    }


# ---------------------------------------------------------------- procesos (puentes y lanzadores de cualquier carpeta)

def list_bridge_procs():
    """[(pid, linea_de_comando, 'bridge'|'launcher')] de TODOS los puentes y lanzadores en marcha, de cualquier carpeta (menos este proceso)."""
    rows = []
    try:
        if sys.platform == "win32":
            ps = ("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and "
                  "($_.CommandLine -like '*mcp_ws_bridge.py*' -or $_.CommandLine -like '*start_bridge_loop.pyw*') -and "
                  "$_.CommandLine -notlike '*Get-CimInstance*' } | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress")
            res = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
                                 capture_output=True, text=True, timeout=25, creationflags=NO_WINDOW)
            data = json.loads((res.stdout or "").strip() or "[]")
            data = [data] if isinstance(data, dict) else data
            rows = [(int(d["ProcessId"]), d.get("CommandLine") or "") for d in data]
        else:
            res = subprocess.run(["ps", "-eo", "pid=,args="], capture_output=True, text=True, timeout=10)
            for line in (res.stdout or "").splitlines():
                pid, _, cmd = line.strip().partition(" ")
                if pid.isdigit():
                    rows.append((int(pid), cmd.strip()))
    except Exception as err:
        _log("could not list processes: %r" % (err,))
    found = []
    me = os.getpid()
    for pid, cmd in rows:
        low = cmd.lower()
        if pid == me:
            continue
        if "start_bridge_loop" in low:
            found.append((pid, cmd, "launcher"))
        elif "mcp_ws_bridge.py" in low:
            found.append((pid, cmd, "bridge"))
    return found


def is_ours(cmd):
    """La linea de comando apunta a un archivo de ESTA carpeta."""
    return (_canon(DIR) + "/") in _canon(cmd)


def kill_tree(pid):
    try:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/PID", str(pid), "/F", "/T"], capture_output=True, timeout=15, creationflags=NO_WINDOW)
        else:
            os.kill(pid, 15)
    except Exception as err:
        _log("could not close %s: %r" % (pid, err))


def kill_bridges(ours=True, foreign=True, launchers=False):
    """Cierra puentes en marcha. ours: los de esta carpeta; foreign: los de OTRAS carpetas;
    launchers: tambien los lanzadores AJENOS (nunca el propio). Devuelve los pids cerrados."""
    if os.environ.get("WMB_NO_KILL") == "1":  # pruebas automaticas
        return []
    killed = []
    for pid, cmd, kind in list_bridge_procs():
        mine = is_ours(cmd)
        if kind == "launcher":
            if mine or not (launchers and foreign):
                continue
        elif (mine and not ours) or (not mine and not foreign):
            continue
        _log("closing %s (foreign/old) pid %s: %s" % (kind, pid, cmd[:160]) if not mine else "closing %s pid %s" % (kind, pid))
        kill_tree(pid)
        killed.append(pid)
    return killed


def spawn_bridge(launcher):
    """Arranca el puente y espera a que termine. Devuelve su codigo de salida."""
    # WMB_SUPERVISED=1: si el puente se reinicia desde la extension, solo se cierra y este bucle lo vuelve a levantar.
    done = subprocess.run([PY, "mcp_ws_bridge.py", "--config", launcher.config, "--log-file", LOG], cwd=DIR,
                          env={**os.environ, "WMB_SUPERVISED": "1"}, creationflags=NO_WINDOW)
    return done.returncode


class Launcher:
    def __init__(self, config=CONFIG, paused_file=PAUSED_FILE, spawn=spawn_bridge, killer=None, root=None, downloader=None):
        self.config = config
        self.paused_file = paused_file
        self.spawn = spawn
        self.killer = killer or kill_bridges
        self.root = root or ROOT
        self.downloader = downloader or download_release
        self._update_lock = threading.Lock()
        self.wake = threading.Event()
        self.quit = threading.Event()
        self._last_sweep = 0.0
        self._last_owner = 0.0

    @property
    def control_port(self):
        try:
            return int(read_config(self.config).get("control_port", DEFAULT_CONTROL_PORT))
        except (TypeError, ValueError):
            return DEFAULT_CONTROL_PORT

    @property
    def launcher_port(self):
        try:
            return int(read_config(self.config).get("launcher_port", DEFAULT_LAUNCHER_PORT))
        except (TypeError, ValueError):
            return DEFAULT_LAUNCHER_PORT

    @property
    def paused(self):
        return os.path.exists(self.paused_file)

    def set_paused(self, flag):
        try:
            if flag:
                with open(self.paused_file, "w", encoding="utf-8") as f:
                    f.write("stopped from the extension\n")
            elif os.path.exists(self.paused_file):
                os.remove(self.paused_file)
        except OSError as err:
            _log("could not change .paused: %r" % (err,))

    def status(self):
        # port_open (no alive): con el puente apagado, alive() esperaba 2 s y la extension (1,5 s) daba el lanzador por muerto.
        return {"ok": True, "launcher": True, "version": VERSION, "dir": DIR, "pid": os.getpid(),
                "paused": self.paused, "bridge": port_open(self.control_port), "update": True}

    def foreign_bridge(self):
        """True si el puente que responde en el puerto de control NO usa el servers.json de esta carpeta."""
        info = http_json("GET", self.control_port, "/servers", timeout=3)
        if info is None:
            return alive(self.control_port)  # responde a /health pero no a /servers: puente antiguo -> se reemplaza
        theirs = _canon(os.path.abspath(info.get("config"))) if info.get("config") else ""
        return theirs != _canon(os.path.abspath(self.config))

    def _shutdown_current(self, wait=3.0):
        """Pide al puente actual que se cierre con elegancia y espera un poco."""
        if not alive(self.control_port):
            return
        http_json("POST", self.control_port, "/shutdown")
        end = time.time() + wait
        while time.time() < end and alive(self.control_port):
            time.sleep(0.2)

    # ---- acciones (las usa el servidor HTTP). GLOBALES: afectan a los puentes de cualquier carpeta ----
    def do_start(self):
        self.set_paused(False)
        self.killer(ours=False, foreign=True, launchers=True)   # fuera lo ajeno: este lanzador manda
        self.wake.set()

    def do_stop(self):
        self.set_paused(True)
        self._shutdown_current(2.5)
        self.killer(ours=True, foreign=True, launchers=True)    # y lo que siga vivo, de cualquier carpeta
        self.wake.set()

    def do_restart(self):
        self.set_paused(False)
        self._shutdown_current(3.0)
        self.killer(ours=True, foreign=True, launchers=True)
        self.wake.set()

    def do_killall(self):
        """Cierra todos los puentes/lanzadores ajenos y los puentes propios SIN cambiar el estado encendido/apagado."""
        return self.killer(ours=True, foreign=True, launchers=True)

    def do_update(self, tag):
        """v1.8.1: descarga y aplica la version `tag`; si cambia el codigo del puente, lo reinicia. Lanza UpdateError."""
        if not UPDATE_TAG_RE.match(tag or ""):
            raise UpdateError("tag", "invalid version tag")
        if not self._update_lock.acquire(False):
            raise UpdateError("busy", "an update is already running")
        try:
            current = check_update_root(self.root)       # antes de descargar nada: git clone / carpeta equivocada
            if not _vtuple(tag[1:]) > _vtuple(current["version"]):
                raise UpdateError("not_newer", "%s is not newer than the installed v%s" % (tag, current["version"]))
            _log("update to %s requested" % tag)
            result = apply_update(self.downloader(tag), tag, root=self.root)
            _log("update applied: %s" % json.dumps(result))
            result["bridge_restarted"] = False
            if result["bridge_changed"] and not self.paused:
                self.do_restart()                        # el puente arranca de nuevo con el codigo nuevo
                result["bridge_restarted"] = True
            return result
        finally:
            self._update_lock.release()

    # ---- bucle principal ----
    def supervise(self):
        _log("launcher START v%s dir=%s" % (VERSION, DIR))
        while not self.quit.is_set():
            try:
                now = time.time()
                if self.paused:
                    # Apagado a proposito: si otra copia (auto-inicio viejo) levanta un puente, se vuelve a cerrar.
                    if now - self._last_sweep > SWEEP_EVERY and alive(self.control_port):
                        self._last_sweep = now
                        _log("a bridge is alive while stopped: closing it")
                        self.killer(ours=True, foreign=True, launchers=True)
                    self.wake.wait(1.0)
                    self.wake.clear()
                    continue
                if alive(self.control_port):
                    if now - self._last_owner > OWNER_EVERY:
                        self._last_owner = now
                        if self.foreign_bridge():
                            _log("the bridge that answers is NOT from this folder: closing it and starting my own")
                            self.killer(ours=False, foreign=True, launchers=True)
                            self.wake.wait(1.0)
                            self.wake.clear()
                            continue
                    self.wake.wait(3.0)
                    self.wake.clear()
                    continue
                _log("bridge down -> starting")
                delay = 5
                try:
                    if self.spawn(self) == 0:
                        delay = 1  # cierre limpio (reinicio o apagado pedido): volver a mirar enseguida
                except Exception as err:
                    _log("bridge error: %r" % (err,))
                _log("bridge exited, retrying in %ds" % delay)
                self.wake.wait(delay)
                self.wake.clear()
            except Exception as err:
                _log("loop error: %r" % (err,))
                self.wake.wait(5)
        _log("launcher STOP")


class Handler(BaseHTTPRequestHandler):
    server_version = "WMBLauncher/2"

    def log_message(self, *args):
        pass

    def _origin(self):
        return self.headers.get("Origin")

    def _allowed(self):
        origin = self._origin()
        host = (self.headers.get("Host") or "").split(":")[0].lower()
        return host in ("127.0.0.1", "localhost") and (origin is None or origin.startswith(ALLOWED_ORIGIN_PREFIXES))

    def _reply(self, status, payload=None):
        body = b"" if payload is None else json.dumps(payload).encode("utf-8")
        self.send_response(status)
        origin = self._origin()
        if origin and origin.startswith(ALLOWED_ORIGIN_PREFIXES):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Vary", "Origin")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_OPTIONS(self):
        self._reply(204 if self._allowed() else 403)

    def do_GET(self):
        if not self._allowed():
            return self._reply(403, {"ok": False, "error": "origin not allowed"})
        if self.path == "/status":
            return self._reply(200, self.server.launcher.status())
        self._reply(404, {"ok": False, "error": "unknown route"})

    def do_POST(self):
        if not self._allowed():
            return self._reply(403, {"ok": False, "error": "origin not allowed"})
        launcher = self.server.launcher
        parts = urllib.parse.urlsplit(self.path)
        if parts.path == "/update/apply":
            tag = (urllib.parse.parse_qs(parts.query).get("tag") or [""])[0]
            try:
                result = launcher.do_update(tag)
            except UpdateError as err:
                _log("update refused (%s): %s" % (err.code, err))
                return self._reply(409 if err.code == "busy" else 422, {"ok": False, "code": err.code, "error": str(err)})
            except Exception as err:
                _log("update failed: %r" % (err,))
                return self._reply(500, {"ok": False, "code": "download", "error": "the update failed: %s" % (err,)})
            return self._reply(200, {"ok": True, **result})
        actions = {"/start": launcher.do_start, "/stop": launcher.do_stop, "/restart": launcher.do_restart}
        if self.path in actions:
            actions[self.path]()
            return self._reply(200, launcher.status())
        if self.path == "/killall":
            killed = launcher.do_killall()
            return self._reply(200, {**launcher.status(), "killed": killed})
        if self.path == "/quit":
            self._reply(200, {"ok": True, "bye": True})
            launcher.quit.set()
            launcher.wake.set()
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return None
        self._reply(404, {"ok": False, "error": "unknown route"})


def make_server(launcher):
    server = ThreadingHTTPServer(("127.0.0.1", launcher.launcher_port), Handler)
    server.daemon_threads = True
    server.launcher = launcher
    return server


def run_forever(launcher):
    ensure_config(launcher.config)
    server = None
    for _attempt in range(6):
        try:
            server = make_server(launcher)
            break
        except OSError:
            port = launcher.launcher_port
            st = http_json("GET", port, "/status", timeout=2)
            if st and _canon(st.get("dir")) == _canon(DIR):
                _log("port %d is already held by this folder's launcher: exiting" % port)
                return 0
            # Lanzador de OTRA carpeta (o version vieja sin 'dir'): se reemplaza. Este lanzador manda.
            _log("port %d is held by a launcher from another folder (%s): replacing it" % (port, (st or {}).get("dir", "old version")))
            if st:
                http_json("POST", port, "/quit", timeout=3)
                pid = st.get("pid")
                if isinstance(pid, int) and pid != os.getpid() and os.environ.get("WMB_NO_KILL") != "1":
                    kill_tree(pid)
            time.sleep(1.2)
    if server is None:
        _log("could not open the launcher port: another program is using it")
        return 1
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        launcher.supervise()
    finally:
        server.shutdown()
        server.server_close()
    return 0


def ctl(action):
    """Modo terminal: --ctl start|stop|restart|status|killall|quit."""
    launcher = Launcher()
    port = launcher.launcher_port
    method = "GET" if action == "status" else "POST"
    data = http_json(method, port, "/" + action, timeout=25)
    if data is None:
        print("The launcher is not running (port %d)." % port)
        return 3
    if action == "status":
        print("Launcher running (pid %s, folder %s) - bridge: %s%s" % (
            data.get("pid"), data.get("dir"), "on" if data.get("bridge") else "off",
            " (stopped on purpose)" if data.get("paused") else ""))
    else:
        print("Done: %s." % action)
    return 0


if __name__ == "__main__":
    os.chdir(DIR)
    if len(sys.argv) >= 3 and sys.argv[1] == "--ctl":
        sys.exit(ctl(sys.argv[2]))
    sys.exit(run_forever(Launcher()))
