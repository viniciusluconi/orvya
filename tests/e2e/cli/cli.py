"""O servidor da CLI do Super Admin nos testes de navegador (server.mjs): o serviço e o agente de verdade (scripts/cli), com um su
de mentira, cuja senha é "açúcar com senha". Uso: cli.py <endereço da página> <endereço do app> <chave>; escreve a pasta do socket."""

import pathlib
import signal
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[3] / 'scripts/cli'))
from tests import browser  # noqa: E402

origin, app, browser.KEY = sys.argv[1:]
service = browser.Service(origin=origin, app=app)
print(service.folder, flush=True)
signal.signal(signal.SIGTERM, lambda *_: sys.exit())
try:
    signal.pause()
finally:
    service.close()
