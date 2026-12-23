"""O outro lado do agente nos testes: abre o agent.py de verdade, com o usuário de quem roda o teste, e fala os quadros."""

import json
import os
import re
import select
import socket
import struct
import subprocess
import sys
import tempfile
import time

CLI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Peer:
    def __init__(self, home=None):
        self.home = home or tempfile.mkdtemp(prefix='cli-teste-')
        mine, theirs = socket.socketpair()
        self.process = subprocess.Popen([sys.executable, '-I', os.path.join(CLI, 'agent.py')], stdin=theirs, stdout=theirs, cwd='/',
                                        env={'PATH': os.environ['PATH'], 'LANG': 'C.UTF-8', 'ORVYA_CLI_HOME': self.home, 'LC_ALL': 'C'})
        theirs.close()
        self.socket = mine
        self.buffer = b''
        self.messages = []
        self.output = {}
        self.files = {}
        self.auto = True  # confirma sozinho o que chega, como a tela que acompanha a saída
        self.r = 0
        assert self.wait('hello')

    def close(self):
        self.socket.close()
        self.process.wait(10)

    def send(self, **message):
        self.frame(b'J', json.dumps(message).encode())

    def frame(self, kind, body):
        self.socket.sendall((len(body) + 1).to_bytes(4, 'big') + kind + body)

    def type(self, ident, text):
        self.frame(b'D', struct.pack('>BI', 1, ident) + (text if isinstance(text, bytes) else text.encode()))

    def pump(self, seconds=0.05):
        """Lê o que chegar em até `seconds`; devolve se chegou algo."""
        ready, _, _ = select.select([self.socket], [], [], seconds)
        if not ready:
            return False
        data = self.socket.recv(1 << 20)
        if not data:
            raise EOFError('o agente fechou')
        self.buffer += data
        while len(self.buffer) >= 4:
            size = int.from_bytes(self.buffer[:4], 'big')
            if len(self.buffer) < 4 + size:
                break
            kind, body = self.buffer[4:5], self.buffer[5:4 + size]
            self.buffer = self.buffer[4 + size:]
            if kind == b'J':
                self.messages.append(json.loads(body))
                continue
            channel, ident = struct.unpack('>BI', body[:5])
            store = self.output if channel == 1 else self.files
            store[ident] = store.get(ident, b'') + body[5:]
            if self.auto:
                self.send(t='ack' if channel == 1 else 'got', id=ident, position=self.at.get(ident, 0) + len(store[ident]) if channel == 1 else len(store[ident]))
        return True

    at = {}  # posição em que a saída de cada terminal começou a ser contada (depois de reabrir)

    def until(self, check, seconds=10):
        end = time.time() + seconds
        while time.time() < end:
            found = check()
            if found:
                return found
            self.pump()
        return None

    def wait(self, name, /, seconds=10, **like):
        def check():
            for i, m in enumerate(self.messages):
                if m.get('t') == name and all(m.get(k) == v for k, v in like.items()):
                    return self.messages.pop(i)
            return None
        return self.until(check, seconds)

    def ask(self, name, /, **message):
        """Pedido com resposta: devolve o resultado, ou {'error', 'code'}."""
        self.r += 1
        self.send(t=name, r=self.r, **message)
        answer = self.wait('result', r=self.r)
        assert answer, f'sem resposta para {name}'
        return answer.get('data') if 'error' not in answer else answer

    def shows(self, ident, pattern, seconds=10):
        """Espera a saída do terminal casar com o padrão."""
        return self.until(lambda: re.search(pattern, self.output.get(ident, b''), re.S), seconds)

    def open(self, ident=1, cols=80, rows=24, **more):
        answer = self.ask('new', id=ident, cols=cols, rows=rows, **more)
        assert 'error' not in answer, answer
        assert self.shows(ident, rb'\x1b\]133;B\x07'), self.output.get(ident)
        return answer['pid']

    def attach(self, seen=None):
        self.send(t='attach', seen=seen or {})
        return self.wait('attached')
