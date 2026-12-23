"""O lado do navegador, o do app e o do su nos testes do serviço (gateway.py), que roda de verdade."""

import base64
import hashlib
import hmac
import http.server
import json
import os
import secrets
import select
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time

from tests.peer import CLI

KEY = 'chave-de-teste'
ORIGIN = 'https://app.exemplo.test'
PATH = '/superadmin/cli/servidor'


def sign(kind, text, key=KEY):
    return hmac.new(key.encode(), f'{kind}.{text}'.encode(), hashlib.sha256).hexdigest()


def ticket(user='pessoa7', session='sessao', until=60, key=KEY):
    payload = base64.urlsafe_b64encode(json.dumps({'user': user, 'session': session, 'id': secrets.token_hex(16), 'until': time.time() + until}).encode()).decode().rstrip('=')
    return f'ticket.{payload}.{sign("ticket", payload, key)}'


class App(http.server.ThreadingHTTPServer):
    """O app: confere a assinatura do que chega, guarda os avisos e diz quem ainda pode."""

    def __init__(self):
        super().__init__(('127.0.0.1', 0), Handler)
        self.events, self.allowed, self.status = [], True, 200
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def named(self, name):
        return [e for e in self.events if e['event'] == name]


class Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length'])).decode()
        stamp, _, signature = self.headers['X-Orvya-CLI'].rpartition('.')
        assert signature == sign('event', f'{stamp}.{body}') and self.path == '/api/v1/superadmin/cli/event' and self.headers['Host'] == 'app.exemplo.test', self.headers
        if self.server.status == 200:
            self.server.events.append({**json.loads(body), 'ip': self.headers['X-Forwarded-For'], 'code': stamp.split('.')[1]})
        self.send_response(self.server.status)
        self.end_headers()
        self.wfile.write(json.dumps({'ok': self.server.allowed}).encode())

    def log_message(self, *_):
        pass


class Root(socketserver.ThreadingUnixStreamServer):
    """O lugar do orvya-cli-root.socket e do su: a senha certa abre o agente na conexão, a errada recebe o código."""

    daemon_threads = True

    def __init__(self, path, home):
        super().__init__(path, Entry)
        self.home, self.seen = home, []
        threading.Thread(target=self.serve_forever, daemon=True).start()


class Entry(socketserver.BaseRequestHandler):
    def handle(self):
        line = b''
        while not line.endswith(b'\n'):
            piece = self.request.recv(1)
            if not piece:
                return
            line += piece
        self.server.seen.append(line)
        if line == 'açúcar com senha\n'.encode():
            subprocess.run([sys.executable, '-I', os.path.join(CLI, 'agent.py')], stdin=self.request, stdout=self.request, cwd='/', env={**os.environ, 'ORVYA_CLI_HOME': self.server.home})
        elif line == b'quebra\n':
            self.request.sendall(b'FIM 127\n')
        else:
            time.sleep(0.05)
            self.request.sendall(b'FIM 1\n')


class Service:
    def __init__(self, origin=ORIGIN, app=None, **changes):
        self.folder = tempfile.mkdtemp(prefix='cli-servico-')
        self.app = App()
        self.root = Root(self.folder + '/root.sock', self.folder)
        with open(self.folder + '/cli.json', 'w', encoding='utf-8') as file:
            json.dump({'key': KEY, 'origin': origin, 'app': app or f'http://127.0.0.1:{self.app.server_port}'}, file)
        self.changes = changes
        self.browsers = []
        self.log = open(self.folder + '/log', 'w+', encoding='utf-8')
        self.start()

    def start(self):
        if os.path.exists(self.folder + '/gateway.sock'):
            os.unlink(self.folder + '/gateway.sock')
        listener = socket.socket(socket.AF_UNIX)
        listener.bind(self.folder + '/gateway.sock')
        listener.listen()
        # Os prazos em segundos, e não em minutos, para o teste não esperar.
        code = f'''import asyncio, os, runpy
os.dup2({listener.fileno()}, 3)
main = runpy.run_path({CLI + "/gateway.py"!r})["main"]
main.__globals__.update({self.changes!r})
asyncio.run(main())'''
        self.process = subprocess.Popen([sys.executable, '-c', code], pass_fds=[listener.fileno()], stdout=self.log, stderr=subprocess.STDOUT,
                                        env={**os.environ, 'LISTEN_FDS': '1', 'CREDENTIALS_DIRECTORY': self.folder, 'STATE_DIRECTORY': self.folder, 'ORVYA_CLI_ROOT': self.folder + '/root.sock'})
        listener.close()

    def stop(self):
        self.process.terminate()
        self.process.wait(15)

    def close(self):
        self.stop()
        for browser in self.browsers:
            browser.drop()
        self.app.shutdown()
        self.app.server_close()
        self.root.shutdown()
        self.root.server_close()
        self.log.close()

    def text(self):
        with open(self.folder + '/log', encoding='utf-8') as file:
            return file.read()

    def request(self, method='GET', path=PATH, **headers):
        """Um pedido comum: devolve o código da resposta."""
        with socket.socket(socket.AF_UNIX) as connection:
            connection.connect(self.folder + '/gateway.sock')
            connection.sendall(f'{method} {path} HTTP/1.1\r\n'.encode() + b''.join(f'{k.replace("_", "-")}: {v}\r\n'.encode() for k, v in {'Host': 'app.exemplo.test', **headers}.items()) + b'\r\n')
            connection.settimeout(5)
            return int(connection.makefile('rb').readline().split()[1])


class Closed(Exception):
    pass


class Browser:
    """Um WebSocket do navegador, do jeito que ele fala com o serviço."""

    def __init__(self, service, code=None, **headers):
        service.browsers.append(self)
        self.socket = socket.socket(socket.AF_UNIX)
        self.socket.connect(service.folder + '/gateway.sock')
        key = base64.b64encode(os.urandom(16)).decode()
        everything = {'Host': 'app.exemplo.test', 'Origin': ORIGIN, 'Upgrade': 'websocket', 'Connection': 'Upgrade', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
                      'Sec-WebSocket-Protocol': f'orvya-cli.1, {code or ticket()}', 'X-Real-IP': '203.0.113.9', **{k.replace('_', '-'): v for k, v in headers.items()}}
        self.socket.sendall(f'GET {PATH} HTTP/1.1\r\n'.encode() + b''.join(f'{k}: {v}\r\n'.encode() for k, v in everything.items() if v is not None) + b'\r\n')
        self.buffer = b''
        while b'\r\n\r\n' not in self.buffer:
            data = self.socket.recv(4096)
            if not data:
                break
            self.buffer += data
        head, _, self.buffer = self.buffer.partition(b'\r\n\r\n')
        self.status = int(head.split()[1]) if head else 0
        if self.status == 101:
            assert base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()) in head
            assert b'\r\nSec-WebSocket-Protocol: orvya-cli.1' in head
        self.messages, self.output, self.code, self.r = [], b'', None, 0

    def frame(self, opcode, data, final=True, mask=True):
        size = len(data)
        head = bytes([(0x80 if final else 0) | opcode]) + (bytes([0x80 | size]) if size < 126 else bytes([0xFE]) + size.to_bytes(2, 'big') if size < 65536 else bytes([0xFF]) + size.to_bytes(8, 'big'))
        if not mask:
            return self.socket.sendall(bytes([head[0], head[1] & 0x7F]) + head[2:] + data)
        code = os.urandom(4)
        try:
            self.socket.sendall(head + code + bytes(b ^ code[i % 4] for i, b in enumerate(data)))
        except (BrokenPipeError, ConnectionResetError):
            pass  # o servidor já fechou: o que ele mandou antes ainda está para ler

    def send(self, /, **message):
        self.frame(1, json.dumps(message).encode())

    def type(self, ident, text):
        self.frame(2, struct.pack('>BI', 1, ident) + text.encode())

    def pump(self, seconds=0.05):
        if not self.buffer or not self._parse():
            if not select.select([self.socket], [], [], seconds)[0]:
                return
            try:
                data = self.socket.recv(1 << 20)
            except ConnectionResetError:
                data = b''
            if not data:
                raise Closed(self.code)
            self.buffer += data
            while self._parse():
                pass

    def _parse(self):
        if len(self.buffer) < 2:
            return False
        opcode, size, at = self.buffer[0] & 0x0F, self.buffer[1], 2
        assert size < 128, 'o servidor não mascara'
        if size == 126:
            size, at = int.from_bytes(self.buffer[2:4], 'big'), 4
        elif size == 127:
            size, at = int.from_bytes(self.buffer[2:10], 'big'), 10
        if len(self.buffer) < at + size:
            return False
        data, self.buffer = self.buffer[at:at + size], self.buffer[at + size:]
        if opcode == 1:
            self.messages.append(json.loads(data))
        elif opcode == 2 and data[0] == 1:
            self.output += data[5:]
            self.send(t='ack', id=int.from_bytes(data[1:5], 'big'), position=len(self.output))
        elif opcode == 8:
            self.code = int.from_bytes(data[:2], 'big')
        elif opcode == 9:
            self.frame(10, data)
        return True

    def until(self, check, seconds=8):
        end = time.time() + seconds
        while time.time() < end:
            found = check()
            if found:
                return found
            try:
                self.pump()
            except Closed:
                return check()
        return None

    def wait(self, name, /, seconds=8, **like):
        def check():
            for i, m in enumerate(self.messages):
                if m.get('t') == name and all(m.get(k) == v for k, v in like.items()):
                    return self.messages.pop(i)
            return None
        return self.until(check, seconds)

    def over(self, seconds=8):
        """Espera o servidor fechar e devolve o código."""
        end = time.time() + seconds
        try:
            while time.time() < end:
                self.pump()
        except Closed:
            return self.code
        raise AssertionError('a conexão continua aberta')

    def login(self, password='açúcar com senha'):
        self.send(t='login', password=password)
        return self.until(lambda: next((self.messages.pop(i) for i, m in enumerate(self.messages) if m['t'] in ('ready', 'denied')), None))

    def open(self, ident=1):
        self.r += 1
        self.send(t='new', id=ident, cols=80, rows=24, r=self.r)
        assert 'error' not in self.wait('result', r=self.r)
        assert self.until(lambda: b'\x1b]133;B\x07' in self.output)

    def drop(self):
        self.socket.close()
