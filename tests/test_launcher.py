"""Prueba del lanzador (start_bridge_loop.pyw): control Iniciar/Apagar/Reiniciar, marca .paused, seguridad de Origin/Host, supervisor y actualizaciones (v1.8.1)."""
import http.client
import http.server
import importlib.machinery
import importlib.util
import io
import json
import os
import tempfile
import threading
import time
import zipfile
from pathlib import Path

os.environ["WMB_NO_KILL"] = "1"  # las pruebas NUNCA cierran puentes reales del equipo
ROOT = Path(__file__).resolve().parent.parent
LAUNCHER_PORT = 18798
DEAD_CONTROL = 18797  # nadie escucha aqui: el puente "no existe"

loader = importlib.machinery.SourceFileLoader("wmb_launcher", str(ROOT / "server/start_bridge_loop.pyw"))
spec = importlib.util.spec_from_loader("wmb_launcher", loader)
mod = importlib.util.module_from_spec(spec)
loader.exec_module(mod)

tmp = Path(tempfile.mkdtemp(prefix="wmb_launcher_"))
cfg = tmp / "servers.json"
cfg.write_text(json.dumps({"servers": [], "control_port": DEAD_CONTROL, "launcher_port": LAUNCHER_PORT}), encoding="utf-8")
paused_file = tmp / ".paused"
spawned = []


def fake_spawn(_launcher):
    spawned.append(time.time())
    return 0


launcher = mod.Launcher(config=str(cfg), paused_file=str(paused_file), spawn=fake_spawn)
assert launcher.launcher_port == LAUNCHER_PORT and launcher.control_port == DEAD_CONTROL
server = mod.make_server(launcher)
threading.Thread(target=server.serve_forever, daemon=True).start()


def call(method, path, origin=None, host=None):
    conn = http.client.HTTPConnection("127.0.0.1", LAUNCHER_PORT, timeout=5)
    headers = {}
    if origin:
        headers["Origin"] = origin
    if host:
        headers["Host"] = host
    conn.request(method, path, headers=headers, body=b"" if method == "POST" else None)
    res = conn.getresponse()
    raw = res.read()
    conn.close()
    return res.status, (json.loads(raw) if raw else None)


def wait_for(cond, timeout=8):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.05)
    return False


# --- estado y seguridad ---
st, body = call("GET", "/status")
assert st == 200 and body["launcher"] is True and body["paused"] is False and body["bridge"] is False, (st, body)
assert call("GET", "/status", origin="chrome-extension://abcdef")[0] == 200
assert call("GET", "/status", origin="https://chatgpt.com")[0] == 403          # una web NO puede controlar el lanzador
assert call("POST", "/stop", origin="https://evil.example")[0] == 403
assert call("GET", "/status", host="evil.example:8098")[0] == 403               # DNS rebinding
assert call("GET", "/nope")[0] == 404
assert not paused_file.exists()
print("OK seguridad y estado")

# --- apagar / iniciar / reiniciar ---
st, body = call("POST", "/stop", origin="chrome-extension://abcdef")
assert st == 200 and body["paused"] is True and paused_file.exists(), (st, body)
assert launcher.paused is True
st, body = call("POST", "/start")
assert st == 200 and body["paused"] is False and not paused_file.exists(), (st, body)
call("POST", "/stop")
st, body = call("POST", "/restart")                                             # reiniciar tambien "enciende"
assert st == 200 and body["paused"] is False and not paused_file.exists()
print("OK iniciar / apagar / reiniciar")

# --- supervisor: no arranca si esta apagado; arranca si el puente no responde ---
launcher.set_paused(True)
thread = threading.Thread(target=launcher.supervise, daemon=True)
thread.start()
time.sleep(1.5)
assert spawned == [], "estando apagado no debe arrancar el puente"
call("POST", "/start")
assert wait_for(lambda: len(spawned) >= 1), "al iniciar debe arrancar el puente"
print("OK supervisor")

# --- v1.7.0: puente AJENO (otra carpeta) y estado con carpeta ---
st, body = call("GET", "/status")
assert body["dir"] == mod.DIR and body["version"] == mod.VERSION, body

FAKE_PORT = 18796


class FakeBridge(http.server.BaseHTTPRequestHandler):
    config = "C:/otra/carpeta/servers.json"

    def log_message(self, *_a):
        pass

    def do_GET(self):
        body = json.dumps({"ok": True, "config": FakeBridge.config}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


fake = http.server.ThreadingHTTPServer(("127.0.0.1", FAKE_PORT), FakeBridge)
threading.Thread(target=fake.serve_forever, daemon=True).start()
cfg2 = tmp / "servers2.json"
cfg2.write_text(json.dumps({"servers": [], "control_port": FAKE_PORT, "launcher_port": 18795}), encoding="utf-8")
other = mod.Launcher(config=str(cfg2), paused_file=str(tmp / ".paused2"), spawn=fake_spawn)
assert other.foreign_bridge() is True, "un puente con OTRO servers.json debe detectarse como ajeno"
FakeBridge.config = str(cfg2)
assert other.foreign_bridge() is False, "un puente con MI servers.json no es ajeno"
fake.shutdown()
fake.server_close()
assert mod.kill_bridges() == [], "con WMB_NO_KILL no se cierra nada"
st, body = call("POST", "/killall")
assert st == 200 and body["killed"] == []
print("OK puente ajeno / killall")

# --- v1.8.1: actualizaciones automaticas (descarga simulada: la prueba NUNCA toca internet ni la carpeta real) ---
NAME = "Web MCP Bridge"


def make_zip(version, files=None, prefix=None, extra=None):
    """Zip como los de GitHub: una carpeta raiz web-mcp-bridge-X.Y.Z/ con todo dentro."""
    prefix = prefix if prefix is not None else "web-mcp-bridge-%s/" % version
    content = {
        "manifest.json": json.dumps({"name": NAME, "version": version}),
        "background/background.js": "// new %s" % version,
        "server/mcp_ws_bridge.py": "# bridge %s" % version,
        "server/servers.json": '{"servers": ["DE GITHUB: no debe pisar el del usuario"]}',
        ".git/config": "no debe copiarse",
        "server/bridge.log": "no debe copiarse",
    }
    content.update(files or {})
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, text in content.items():
            zf.writestr(prefix + name, text)
        for name, info in (extra or {}).items():
            zf.writestr(info, name)
    return buf.getvalue()


def make_project(version="1.8.1"):
    root = Path(tempfile.mkdtemp(prefix="wmb_proj_"))
    (root / "server").mkdir()
    (root / "background").mkdir()
    (root / "manifest.json").write_text(json.dumps({"name": NAME, "version": version}), encoding="utf-8")
    (root / "background/background.js").write_text("// old", encoding="utf-8")
    (root / "server/mcp_ws_bridge.py").write_bytes(b"# old bridge\r\n")  # CRLF como en un clon de Windows
    (root / "server/servers.json").write_text('{"servers": ["MIO"]}', encoding="utf-8")
    return root


def refused(code, fn, *args):
    try:
        fn(*args)
    except mod.UpdateError as err:
        assert err.code == code, (code, err.code, str(err))
        return
    raise AssertionError("debia rechazarse con codigo %r" % code)


proj = make_project()
res = mod.apply_update(make_zip("1.8.2"), "v1.8.2", root=str(proj))
assert res["version"] == "1.8.2" and res["from"] == "1.8.1" and res["bridge_changed"] is True and res["launcher_changed"] is False, res
assert json.loads((proj / "manifest.json").read_text())["version"] == "1.8.2"
assert (proj / "background/background.js").read_text() == "// new 1.8.2"
assert (proj / "server/servers.json").read_text() == '{"servers": ["MIO"]}', "servers.json del usuario intacto"
assert not (proj / ".git").exists() and not (proj / "server/bridge.log").exists(), "lo protegido no se copia"
backup = Path(res["backup"])
assert (backup / "background/background.js").read_text() == "// old" and json.loads((backup / "manifest.json").read_text())["version"] == "1.8.1"
print("OK actualizar: aplica, conserva servers.json y deja copia")

# misma version / anterior / etiqueta rara / zip roto / carpeta equivocada
refused("not_newer", mod.apply_update, make_zip("1.8.2"), "v1.8.2", str(proj))
refused("not_newer", mod.apply_update, make_zip("1.8.0"), "v1.8.0", str(proj))
for bad in ("main", "v1.8", "1.8.3", "v1.8.3; rm -rf", "", None, "../v1.8.3"):
    refused("tag", mod.apply_update, make_zip("1.8.3"), bad, str(proj))
refused("zip", mod.apply_update, b"esto no es un zip", "v1.8.3", str(proj))
refused("mismatch", mod.apply_update, make_zip("1.8.9", prefix="web-mcp-bridge-1.8.3/"), "v1.8.3", str(proj))
empty_root = Path(tempfile.mkdtemp(prefix="wmb_empty_"))
refused("root", mod.apply_update, make_zip("1.8.3"), "v1.8.3", str(empty_root))
print("OK actualizar: rechaza lo que no es una version nueva y valida")

# zip malicioso: rutas con .., enlaces simbolicos, otro proyecto
evil = make_zip("1.8.3", files={"../evil.txt": "pwned"})
refused("zip", mod.apply_update, evil, "v1.8.3", str(proj))
assert not (proj.parent / "evil.txt").exists() and not (proj / "evil.txt").exists()
link = zipfile.ZipInfo("web-mcp-bridge-1.8.3/popup/link.js")
link.external_attr = (0o120777 << 16)
refused("zip", mod.apply_update, make_zip("1.8.3", extra={"/etc/passwd": link}), "v1.8.3", str(proj))
other = make_zip("1.8.3", files={"manifest.json": json.dumps({"name": "Otra cosa", "version": "1.8.3"})})
refused("mismatch", mod.apply_update, other, "v1.8.3", str(proj))
nomanifest = io.BytesIO()
with zipfile.ZipFile(nomanifest, "w") as zf:
    zf.writestr("repo-1.8.3/README.md", "solo un readme")
refused("zip", mod.apply_update, nomanifest.getvalue(), "v1.8.3", str(proj))
assert json.loads((proj / "manifest.json").read_text())["version"] == "1.8.2", "tras los rechazos nada cambio"
print("OK actualizar: zips maliciosos rechazados antes de tocar nada")

# copia de desarrollo: una carpeta con .git no se actualiza (se perderian cambios sin subir)
dev = make_project()
(dev / ".git").mkdir()
refused("git", mod.apply_update, make_zip("1.8.2"), "v1.8.2", str(dev))
assert (dev / "background/background.js").read_text() == "// old"
os.environ["WMB_UPDATE_ALLOW_GIT"] = "1"
try:
    assert mod.apply_update(make_zip("1.8.2"), "v1.8.2", root=str(dev))["version"] == "1.8.2"
finally:
    del os.environ["WMB_UPDATE_ALLOW_GIT"]
print("OK actualizar: clon de git protegido")

# si falla a mitad se restaura TODO
roll = make_project()
real_replace = mod.os.replace
calls = {"n": 0}


def flaky_replace(src, dst):
    calls["n"] += 1
    if calls["n"] == 2:
        raise OSError("disco lleno (simulado)")
    return real_replace(src, dst)


mod.os.replace = flaky_replace
try:
    refused("write", mod.apply_update, make_zip("1.8.2", files={"popup/nuevo.js": "x"}), "v1.8.2", str(roll))
finally:
    mod.os.replace = real_replace
assert (roll / "background/background.js").read_text() == "// old" and (roll / "server/mcp_ws_bridge.py").read_bytes() == b"# old bridge\r\n"
assert json.loads((roll / "manifest.json").read_text())["version"] == "1.8.1"
assert not list(roll.rglob("*.wmb-new")), "no quedan temporales"
print("OK actualizar: restaura si falla a mitad")

# solo se guardan las ultimas copias y los saltos de linea CRLF/LF no cuentan como cambio
chain = make_project()
for v in ("1.8.2", "1.8.3", "1.8.4", "1.8.5"):
    mod.apply_update(make_zip(v, files={"server/mcp_ws_bridge.py": "# old bridge\n"}), "v" + v, root=str(chain))
assert len(list((chain / ".update_backup").iterdir())) == mod.UPDATE_KEEP_BACKUPS
same = mod.apply_update(make_zip("1.8.6", files={"server/mcp_ws_bridge.py": "# old bridge\n", "background/background.js": "// new 1.8.5"}), "v1.8.6", root=str(chain))
assert same["bridge_changed"] is False and same["changed"] == 1, same  # solo manifest.json
print("OK actualizar: copias limitadas y sin falsos cambios")

# --- por HTTP: seguridad y flujo completo con el lanzador real ---
served = {"n": 0}
http_proj = make_project()
launcher.root = str(http_proj)
launcher.downloader = lambda tag: (served.__setitem__("n", served["n"] + 1), make_zip(tag[1:]))[1]
ext = "chrome-extension://abcdef"
assert call("POST", "/update/apply?tag=v1.8.2", origin="https://chatgpt.com")[0] == 403    # una web NO puede pedir actualizaciones
assert call("POST", "/update/apply?tag=v1.8.2", host="evil.example:8098")[0] == 403
assert call("GET", "/update/apply?tag=v1.8.2", origin=ext)[0] == 404
assert served["n"] == 0
for bad in ("", "?tag=main", "?tag=v1.8.2%20x"):
    st, body = call("POST", "/update/apply" + bad, origin=ext)
    assert st == 422 and body["code"] == "tag", (bad, st, body)
assert served["n"] == 0, "con una etiqueta invalida no se descarga nada"
launcher._update_lock.acquire()
st, body = call("POST", "/update/apply?tag=v1.8.2", origin=ext)
launcher._update_lock.release()
assert st == 409 and body["code"] == "busy", (st, body)
st, body = call("POST", "/update/apply?tag=v1.8.2", origin=ext)
assert st == 200 and body["ok"] is True and body["version"] == "1.8.2" and body["bridge_restarted"] is True, (st, body)
assert json.loads((http_proj / "manifest.json").read_text())["version"] == "1.8.2" and served["n"] == 1
st, body = call("POST", "/update/apply?tag=v1.8.2", origin=ext)                               # ya esta instalada
assert st == 422 and body["code"] == "not_newer", (st, body)
assert call("GET", "/status")[1]["update"] is True
(http_proj / ".git").mkdir()
st, body = call("POST", "/update/apply?tag=v1.8.3", origin=ext)
assert st == 422 and body["code"] == "git" and served["n"] == 1, "una copia de desarrollo se rechaza antes de descargar"
print("OK actualizar por HTTP")

# --- salir ---
st, body = call("POST", "/quit")
assert st == 200 and body["bye"] is True
assert wait_for(launcher.quit.is_set)
thread.join(timeout=5)
assert not thread.is_alive(), "el supervisor debe terminar con /quit"
server.server_close()
print("OK test_launcher")