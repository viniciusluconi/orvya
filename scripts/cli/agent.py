#!/usr/bin/env python3
"""Agente da CLI do Superadmin (docs/modulos/cli.md): o lado que roda como root, aberto pelo su depois da senha certa.

Fala só com o serviço da CLI (gateway.py), pelo socket que recebe na entrada padrão, em quadros: o tamanho (4 bytes), o
tipo (J, um JSON; D, dados) e o conteúdo. Os dados levam na frente o canal (1, terminal; 2, arquivo) e o número (4 bytes).
Quem chega aqui já provou a senha do root: o agente faz o que o terminal pede, e as travas de acesso ficam no serviço.

Só a biblioteca padrão do Python 3.10 em diante: nada a instalar no servidor.
"""

import asyncio
import errno
import fcntl
import json
import os
import pwd
import re
import shutil
import signal
import socket
import stat
import struct
import sys
import termios
import time

VERSION = 1  # a mesma do serviço (gateway.py)
HERE = os.path.dirname(os.path.abspath(__file__))

TERMINAL, FILE = 1, 2  # canais dos dados
CHUNK = 32 * 1024
WINDOW = 512 * 1024  # o que pode ficar a caminho sem o navegador confirmar que desenhou (ou gravou)
RING = 4 * 1024 * 1024  # saída guardada de cada terminal, para reabrir a página de onde parou
INPUT_LIMIT = 8 * 1024 * 1024
MAX_FRAME = 2 * 1024 * 1024
MAX_TERMINALS = 32
MAX_TRANSFERS = 4
MAX_ENTRIES = 5000
MAX_HISTORY = 3000
MAX_COMMANDS = 500

SIGNALS = {'INT', 'QUIT', 'TERM', 'KILL', 'HUP', 'STOP', 'CONT', 'USR1', 'USR2', 'WINCH'}
# Modos do terminal que um programa liga e que a tela nova precisa conhecer, com o valor de quem acabou de abrir.
MODES = {1: False, 7: True, 25: True, 47: False, 1000: False, 1002: False, 1003: False, 1004: False, 1006: False, 1047: False, 1049: False, 2004: False}
ALTERNATE = (47, 1047, 1049)
MODE_CHANGE = re.compile(rb'\x1b(?:\[\?([\d;]{1,40})([hl])|(c)|(\[!p))')


class Refused(Exception):
    """O pedido não pode ser atendido: a mensagem vai para a tela. `code`, quando a tela decide o que fazer."""

    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


def reason(error):
    """A falha do sistema em português, sem o nome interno do erro."""
    known = {
        'ENOENT': 'Não existe mais.', 'EACCES': 'Sem permissão.', 'EPERM': 'Operação não permitida.', 'EEXIST': 'Já existe algo com esse nome.',
        'ENOTDIR': 'Não é uma pasta.', 'EISDIR': 'É uma pasta.', 'ENOSPC': 'O disco está cheio.', 'EROFS': 'O disco é só para leitura.',
        'EBUSY': 'Está em uso pelo sistema.', 'ENOTEMPTY': 'A pasta não está vazia.', 'ENAMETOOLONG': 'O nome é comprido demais.', 'ETXTBSY': 'O programa está em uso.',
    }
    if isinstance(error, Refused):
        return str(error)
    if isinstance(error, OSError):
        return known.get(errno.errorcode.get(error.errno, ''), error.strerror or 'A operação falhou.')
    return 'A operação falhou.'


# ---------------------------------------------------------------- canal com o serviço
class Channel:
    def __init__(self, reader, writer):
        self.reader, self.writer = reader, writer

    async def read(self):
        """O próximo quadro, (tipo, conteúdo), ou None quando o serviço fecha."""
        try:
            size = int.from_bytes(await self.reader.readexactly(4), 'big')
            if not 1 <= size <= MAX_FRAME:
                return None
            body = await self.reader.readexactly(size)
        except (asyncio.IncompleteReadError, ConnectionError):
            return None
        return body[:1], body[1:]

    def _write(self, kind, body):
        if not self.writer.is_closing():
            self.writer.write((len(body) + 1).to_bytes(4, 'big') + kind + body)

    def send(self, /, **message):
        self._write(b'J', json.dumps(message, separators=(',', ':')).encode())

    def data(self, channel, ident, chunk):
        self._write(b'D', struct.pack('>BI', channel, ident) + chunk)


# ---------------------------------------------------------------- terminal
class Modes:
    """Os modos ligados por um trecho da saída (tela alternativa, mouse, colar entre marcas)."""

    def __init__(self):
        self.on = dict(MODES)
        self.tail = b''

    def feed(self, chunk):
        text = self.tail + chunk
        end = 0
        for found in MODE_CHANGE.finditer(text):
            end = found.end()
            if found.group(1) is None:
                self.on = dict(MODES)
                continue
            for number in found.group(1).split(b';'):
                if number.isdigit() and int(number) in MODES:
                    self.on[int(number)] = found.group(2) == b'h'
        # Uma sequência pode vir cortada entre duas leituras.
        self.tail = text[max(end, len(text) - 48):]

    @property
    def alternate(self):
        return any(self.on[n] for n in ALTERNATE)

    def sequence(self):
        """O que leva uma tela nova a estes modos (a tela alternativa primeiro)."""
        changed = [n for n in MODES if self.on[n] != MODES[n]]
        return ''.join(f'\x1b[?{n}{"h" if self.on[n] else "l"}' for n in sorted(changed, key=lambda n: (n not in ALTERNATE, n)))


class Terminal:
    def __init__(self, agent, ident, cols, rows, folder=None):
        self.agent, self.ident = agent, ident
        self.cols, self.rows = cols, rows
        self.ring = bytearray()
        self.base = 0  # posição do primeiro byte guardado, contada desde que o terminal abriu
        self.modes, self.base_modes = Modes(), Modes()
        self.sizes = [(0, cols, rows)]
        self.sent = self.acked = 0
        self.attached = self.reading = False
        self.pending = bytearray()
        self.flushing = None
        self.last_flush = 0.0
        self.started = time.time()
        self.state = None
        self.leader = (0, 0)
        self.code = None
        self.closed = False
        self.master, slave = os.openpty()
        try:
            self._resize(cols, rows)
            os.set_blocking(self.master, False)
            name = os.ttyname(slave)
            shell, args, env = agent.shell()
            program = shell
            if folder and folder != '/' and os.path.isdir(folder):
                # A pasta vai para o programa novo, sem mudar a do agente.
                program, args = '/usr/bin/env', ['env', '-C', folder, shell, *args[1:]]
            # Sessão própria e o terminal como o de controle: aberto por quem lidera a sessão, ele passa a ser o dela.
            self.pid = os.posix_spawn(program, args, env, setsid=True, setsigmask=[],
                                      setsigdef=[s for s in signal.valid_signals() if s not in (signal.SIGKILL, signal.SIGSTOP)],
                                      file_actions=[(os.POSIX_SPAWN_OPEN, 0, name, os.O_RDWR, 0), (os.POSIX_SPAWN_DUP2, 0, 1), (os.POSIX_SPAWN_DUP2, 0, 2)])
        except BaseException:
            os.close(self.master)
            raise
        finally:
            os.close(slave)
        self._read(True)

    @property
    def total(self):
        return self.base + len(self.ring)

    def _resize(self, cols, rows):
        fcntl.ioctl(self.master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))

    def resize(self, cols, rows):
        if (cols, rows) == (self.cols, self.rows) or self.master < 0:
            return
        self.cols, self.rows = cols, rows
        self._resize(cols, rows)
        if self.sizes[-1][0] == self.total:
            self.sizes.pop()
        self.sizes.append((self.total, cols, rows))

    # ---- saída
    def _read(self, on):
        if on == self.reading or self.master < 0:
            return
        self.reading = on
        if on:
            self.agent.loop.add_reader(self.master, self._readable)
        else:
            self.agent.loop.remove_reader(self.master)

    def _readable(self):
        try:
            chunk = os.read(self.master, 65536)
        except BlockingIOError:
            return
        except OSError:
            chunk = b''  # EIO: ninguém mais tem o terminal aberto
        if not chunk:
            self._read(False)
            self.agent.reap()
            return
        self._keep(chunk)
        if self.attached:
            if self.total - self.acked > WINDOW:
                self._read(False)  # o navegador não dá conta: o programa espera, como num terminal de verdade
            self._schedule()

    def _keep(self, chunk):
        self.ring += chunk
        self.modes.feed(chunk)
        extra = len(self.ring) - RING
        if extra > 0:
            # Corta no fim de uma linha: um corte no meio de uma sequência sujaria a tela de quem reabre.
            cut = self.ring.find(b'\n', extra, extra + 4096)
            cut = cut + 1 if cut >= 0 else extra
            self.base_modes.feed(bytes(self.ring[:cut]))
            del self.ring[:cut]
            self.base += cut
            while len(self.sizes) > 1 and self.sizes[1][0] <= self.base:
                self.sizes.pop(0)

    def _schedule(self):
        """Junta em um quadro só o que chega em poucos milissegundos, sem atrasar a resposta de uma tecla."""
        if self.flushing:
            return
        wait = 0.004 if self.agent.loop.time() - self.last_flush < 0.008 else 0
        if wait:
            self.flushing = self.agent.loop.call_later(wait, self._flush)
        else:
            self._flush()

    def _flush(self):
        self.flushing = None
        if not self.attached:
            return
        self.last_flush = self.agent.loop.time()
        self.sent = max(self.sent, self.base)
        while self.sent < self.total and self.sent - self.acked < WINDOW:
            start = self.sent - self.base
            chunk = bytes(self.ring[start:start + CHUNK])
            self.agent.channel.data(TERMINAL, self.ident, chunk)
            self.sent += len(chunk)

    def ack(self, position):
        self.acked = max(self.acked, min(position, self.sent))
        if self.sent < self.total:
            self._schedule()
        if self.code is None and self.total - self.acked <= WINDOW // 2:
            self._read(True)

    # ---- entrada
    def write(self, data):
        if self.master < 0:
            return
        if len(self.pending) + len(data) > INPUT_LIMIT:
            raise Refused('O programa não está lendo o que chega: parte do texto colado foi descartada.')
        waiting = bool(self.pending)
        self.pending += data
        if not waiting:
            self._writable()

    def _writable(self):
        try:
            while self.pending:
                done = os.write(self.master, self.pending[:4096])
                del self.pending[:done]
        except BlockingIOError:
            self.agent.loop.add_writer(self.master, self._writable)
            return
        except OSError:
            self.pending.clear()
        self.agent.loop.remove_writer(self.master)

    # ---- quem está em primeiro plano
    def foreground(self):
        try:
            return os.tcgetpgrp(self.master)
        except OSError:
            return 0

    def signal(self, name):
        group = self.foreground()
        if name not in SIGNALS or group <= 1:
            raise Refused('Não há programa em execução neste terminal.')
        os.killpg(group, getattr(signal, 'SIG' + name))

    def look(self):
        """Programa em primeiro plano, pasta e se há algo rodando além do shell; avisa a tela só quando muda."""
        if self.master < 0:
            return
        group = self.foreground()
        busy = bool(group) and group != self.pid
        if busy and group != self.leader[0]:
            self.leader = (group, group)
        if busy and not os.path.exists(f'/proc/{self.leader[1]}'):
            self.leader = (group, member_of(group))  # em `cat arquivo | less`, quem dá o número ao grupo já terminou
        state = (process_name(self.leader[1] if busy else self.pid), folder_of(self.pid), busy)
        if state != self.state:
            self.state = state
            self.agent.channel.send(t='state', id=self.ident, process=state[0], folder=state[1], busy=busy)

    # ---- abrir e fechar a tela
    def attach(self, seen):
        self.attached = True
        self.state = None
        start = seen if isinstance(seen, int) and self.base <= seen <= self.total else None
        fresh = start is None
        start = self.base if fresh else start
        self.sent = self.acked = start
        self.agent.channel.send(t='replay', id=self.ident, start=start, end=self.total, fresh=fresh, modes=self.base_modes.sequence() if fresh else '',
                                sizes=[[max(start, at), cols, rows] for at, cols, rows in self.sizes] if fresh else [])
        self._flush()
        if self.code is not None:
            self.agent.channel.send(t='exit', id=self.ident, code=self.code, end=self.total)
        elif fresh and self.modes.alternate:
            # Um programa de tela cheia (vim, htop) redesenha tudo quando o tamanho muda.
            self._resize(self.cols, max(2, self.rows - 1))
            self.agent.loop.call_later(0.15, lambda: self.master >= 0 and self._resize(self.cols, self.rows))

    def detach(self):
        self.attached = False
        if self.flushing:
            self.flushing.cancel()
            self.flushing = None
        if self.code is None:
            self._read(True)  # sem ninguém olhando, o programa segue e a saída fica guardada

    def ended(self, code):
        """O shell terminou: o que ainda está no terminal é lido antes do aviso."""
        for _ in range(64):  # com um teto: um programa em segundo plano pode escrever sem parar
            try:
                chunk = os.read(self.master, 65536) if self.master >= 0 else b''
            except OSError:
                break
            if not chunk:
                break
            self._keep(chunk)
        self.code = code
        self.shut()
        if self.attached:
            self._flush()
            self.agent.channel.send(t='exit', id=self.ident, code=code, end=self.total)

    def shut(self):
        if self.master < 0:
            return
        self._read(False)
        self.agent.loop.remove_writer(self.master)
        os.close(self.master)  # o sistema avisa (SIGHUP) quem ainda estiver no terminal
        self.master = -1

    def kill(self):
        if self.code is not None:
            return
        for group in {self.foreground(), self.pid}:
            if group > 1:
                try:
                    os.killpg(group, signal.SIGHUP)
                except OSError:
                    pass
        self.shut()
        pid = self.pid

        def force():
            if self.code is None:
                try:
                    os.kill(pid, signal.SIGKILL)
                except OSError:
                    pass
        self.agent.loop.call_later(3, force)


def process_name(pid):
    """O programa como a pessoa o conhece: `vim`, `docker`, e não o interpretador que roda um script."""
    try:
        with open(f'/proc/{pid}/cmdline', 'rb') as file:
            args = [a.decode(errors='replace') for a in file.read(4096).split(b'\0') if a]
        with open(f'/proc/{pid}/comm', encoding='utf-8', errors='replace') as file:
            name = file.read().strip()
    except OSError:
        return ''
    if len(args) > 1 and re.fullmatch(r'-?(ba|da|z)?sh|python[\d.]*|perl|node|php[\d.]*', os.path.basename(args[0])) and not args[1].startswith('-'):
        return os.path.basename(args[1])
    return name.lstrip('-')


def member_of(group):
    """Um processo do grupo (o último a entrar), quando o primeiro já terminou."""
    found = 0
    for name in os.listdir('/proc'):
        if name.isdigit():
            try:
                with open(f'/proc/{name}/stat', encoding='utf-8', errors='replace') as file:
                    if int(file.read().rsplit(')', 1)[1].split()[2]) == group:
                        found = max(found, int(name))
            except (OSError, IndexError, ValueError):
                pass
    return found


def folder_of(pid):
    try:
        return os.readlink(f'/proc/{pid}/cwd')
    except OSError:
        return ''


# ---------------------------------------------------------------- medidas do servidor
class Stats:
    def __init__(self):
        self.cpu = self.net = None

    def read(self):
        now = time.monotonic()
        with open('/proc/stat', encoding='ascii') as file:
            ticks = [int(v) for v in file.readline().split()[1:9]]
        idle, total = ticks[3] + ticks[4], sum(ticks)
        used = None
        if self.cpu and total > self.cpu[1]:
            used = round(100 * (1 - (idle - self.cpu[0]) / (total - self.cpu[1])), 1)
        self.cpu = (idle, total)
        memory = {}
        with open('/proc/meminfo', encoding='ascii') as file:
            for line in file:
                key, value = line.split(':')
                memory[key] = int(value.split()[0]) * 1024
        received = sent = 0
        with open('/proc/net/dev', encoding='ascii') as file:
            for line in file.readlines()[2:]:
                name, values = line.split(':')
                # Só as placas da máquina: as pontes e os pares dos contêineres repetiriam o mesmo tráfego.
                if os.path.exists(f'/sys/class/net/{name.strip()}/device'):
                    values = values.split()
                    received, sent = received + int(values[0]), sent + int(values[8])
        rates = None
        if self.net:
            seconds = max(0.001, now - self.net[0])
            rates = [max(0, round((received - self.net[1]) / seconds)), max(0, round((sent - self.net[2]) / seconds))]
        self.net = (now, received, sent)
        disk = os.statvfs('/')
        with open('/proc/uptime', encoding='ascii') as file:
            uptime = int(float(file.read().split()[0]))
        return {
            'cpu': used, 'cores': os.cpu_count(), 'load': [round(v, 2) for v in os.getloadavg()], 'uptime': uptime, 'net': rates,
            'memory': [memory['MemTotal'] - memory.get('MemAvailable', memory['MemFree']), memory['MemTotal']],
            'swap': [memory.get('SwapTotal', 0) - memory.get('SwapFree', 0), memory.get('SwapTotal', 0)],
            'disk': [(disk.f_blocks - disk.f_bfree) * disk.f_frsize, (disk.f_blocks - disk.f_bfree + disk.f_bavail) * disk.f_frsize],
        }


# ---------------------------------------------------------------- arquivos
def absolute(path):
    if not isinstance(path, str) or not path.startswith('/') or '\0' in path:
        raise Refused('Informe o caminho completo, começando por /.')
    return os.path.normpath(path)


def plain_name(name):
    if not isinstance(name, str) or name in ('', '.', '..') or '/' in name or '\0' in name or len(os.fsencode(name)) > 255:
        raise Refused('O nome não pode ficar vazio, ter barra nem passar de 255 caracteres.')
    return name


def kind_of(mode):
    return 'd' if stat.S_ISDIR(mode) else 'f' if stat.S_ISREG(mode) else 'l' if stat.S_ISLNK(mode) else 'o'


def list_folder(path, users):
    path = absolute(path)
    if not os.path.isdir(path):
        raise Refused('Esta pasta não existe.' if not os.path.lexists(path) else 'Não é uma pasta.')
    entries, total = [], 0
    with os.scandir(path) as folder:
        for item in folder:
            total += 1
            if len(entries) >= MAX_ENTRIES:
                continue
            try:
                info = item.stat(follow_symlinks=False)
            except OSError:
                continue
            entry = {'name': item.name, 'kind': kind_of(info.st_mode), 'size': info.st_size, 'at': int(info.st_mtime), 'mode': stat.filemode(info.st_mode), 'owner': users(info.st_uid)}
            if entry['kind'] == 'l':
                try:
                    entry['to'] = os.readlink(item.path)
                    entry['leads'] = kind_of(os.stat(item.path).st_mode)
                except OSError:
                    entry['leads'] = ''  # o atalho aponta para algo que não existe
            entries.append(entry)
    return {'path': path, 'entries': entries, 'total': total}


def user_names():
    known = {}

    def name(uid):
        if uid not in known:
            try:
                known[uid] = pwd.getpwuid(uid).pw_name
            except KeyError:
                known[uid] = str(uid)
        return known[uid]
    return name


def mounts():
    with open('/proc/self/mountinfo', encoding='utf-8', errors='surrogateescape') as file:
        return [re.sub(r'\\(\d{3})', lambda m: chr(int(m.group(1), 8)), line.split()[4]) for line in file]


def delete(paths):
    if not isinstance(paths, list) or not 1 <= len(paths) <= 1000:
        raise Refused('Escolha o que excluir.')
    paths = [absolute(p) for p in paths]
    for path in paths:
        # As pastas da raiz (/etc, /var) e os discos montados só pelo terminal: num clique, o estrago seria do servidor todo.
        if path.count('/') < 2 or os.path.ismount(path):
            raise Refused(f'{path} é uma pasta do sistema: para excluir, use o terminal.')
        if any(point.startswith(path + '/') for point in mounts()):
            raise Refused(f'Há um disco montado dentro de {path}: para excluir, use o terminal.')
    for path in paths:
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
        else:
            os.unlink(path)


def rename(path, name):
    path, name = absolute(path), plain_name(name)
    if path.count('/') < 2 and os.path.isdir(path):
        raise Refused(f'{path} é uma pasta do sistema: para renomear, use o terminal.')
    target = os.path.join(os.path.dirname(path), name)
    if os.path.lexists(target):
        raise Refused('Já existe algo com esse nome.')
    os.rename(path, target)
    return target


class Download:
    """Arquivo, ou pasta em .tar.gz, até o navegador, no ritmo em que ele confirma o que recebeu."""

    def __init__(self, agent, ident):
        self.agent, self.ident = agent, ident
        self.sent = self.acked = 0
        self.room = asyncio.Event()
        self.task = None

    def ack(self, position):
        self.acked = max(self.acked, min(position, self.sent))
        if self.sent - self.acked < WINDOW:
            self.room.set()

    async def _send(self, chunk):
        while self.sent - self.acked >= WINDOW:
            self.room.clear()
            await self.room.wait()
        self.agent.channel.data(FILE, self.ident, chunk)
        self.sent += len(chunk)

    async def file(self, handle):
        try:
            with handle:
                while chunk := await asyncio.to_thread(handle.read, CHUNK):
                    await self._send(chunk)
        except OSError as error:
            return self.end(reason(error))
        self.end()

    async def folder(self, path):
        tar = await asyncio.create_subprocess_exec('tar', '--create', '--gzip', '--file=-', '--directory=' + os.path.dirname(path), '--', os.path.basename(path),
                                                   stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        try:
            while chunk := await tar.stdout.read(CHUNK):
                await self._send(chunk)
            code = await tar.wait()
        finally:
            if tar.returncode is None:
                tar.kill()
        # 1: algum arquivo mudou enquanto era lido (um log, por exemplo); o pacote está completo.
        self.end(None if code in (0, 1) else 'O pacote da pasta não pôde ser montado.')

    def end(self, error=None):
        self.agent.transfers.pop(self.ident, None)
        self.agent.channel.send(t='end', id=self.ident, bytes=self.sent, error=error)

    def cancel(self):
        self.agent.transfers.pop(self.ident, None)
        if self.task:
            self.task.cancel()


class Upload:
    """Arquivo do navegador: escrito ao lado do destino e trocado de nome só quando chega inteiro."""

    def __init__(self, agent, ident, folder, name, size, replace):
        self.agent, self.ident, self.size = agent, ident, size
        folder = absolute(folder)
        if not os.path.isdir(folder):
            raise Refused('A pasta de destino não existe.')
        self.target = os.path.join(folder, plain_name(name))
        self.replace = replace
        self.previous = None
        if os.path.lexists(self.target):
            if os.path.isdir(self.target):
                raise Refused('Já existe uma pasta com esse nome.')
            if not replace:
                raise Refused('Já existe um arquivo com esse nome.', 'exists')
            self.target = os.path.realpath(self.target)  # um atalho continua atalho: muda o arquivo para onde ele aponta
            self.previous = os.stat(self.target) if os.path.exists(self.target) else None
        disk = os.statvfs(os.path.dirname(self.target))
        if disk.f_bavail * disk.f_frsize < size:
            raise Refused('O arquivo não cabe no disco.')
        self.temporary = os.path.join(os.path.dirname(self.target), f'.orvya-{os.urandom(6).hex()}.parte')
        self.handle = os.fdopen(os.open(self.temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600), 'wb', buffering=0)
        self.received = 0

    def write(self, chunk):
        self.received += len(chunk)
        if self.received > self.size:
            raise Refused('Chegou mais do que o tamanho do arquivo.')
        self.handle.write(chunk)
        self.agent.channel.send(t='got', id=self.ident, position=self.received)

    def finish(self):
        """Roda fora do laço dos terminais: gravar de verdade um arquivo grande leva segundos."""
        try:
            if self.received != self.size:
                raise Refused('O arquivo chegou incompleto.')
            os.fsync(self.handle.fileno())
            self.handle.close()
            if self.previous:
                os.chown(self.temporary, self.previous.st_uid, self.previous.st_gid)
            os.chmod(self.temporary, stat.S_IMODE(self.previous.st_mode) if self.previous else 0o644)
            if not self.replace and os.path.lexists(self.target):
                raise Refused('Já existe um arquivo com esse nome.', 'exists')
            os.replace(self.temporary, self.target)
        except BaseException:
            self._discard()
            raise

    def _discard(self):
        self.handle.close()
        try:
            os.unlink(self.temporary)
        except OSError:
            pass

    def cancel(self):
        self.agent.transfers.pop(self.ident, None)
        self._discard()


# ---------------------------------------------------------------- comandos guardados e histórico
def commands_file():
    return os.path.join(os.environ.get('ORVYA_CLI_HOME') or pwd.getpwuid(os.getuid()).pw_dir, '.config', 'orvya-cli', 'comandos.json')


def read_commands():
    try:
        with open(commands_file(), encoding='utf-8') as file:
            return clean_commands(json.load(file))
    except (OSError, ValueError, Refused):
        return []


def clean_commands(items):
    if not isinstance(items, list) or len(items) > MAX_COMMANDS:
        raise Refused(f'São até {MAX_COMMANDS} comandos guardados.')
    clean = []
    for item in items:
        name, command = (str(item.get(k, '')).strip() for k in ('name', 'command')) if isinstance(item, dict) else ('', '')
        if not name or not command or len(name) > 120 or len(command) > 8000 or '\0' in command:
            raise Refused('Cada comando precisa de um nome (até 120 caracteres) e do texto (até 8.000).')
        clean.append({'name': name, 'command': command})
    return clean


def write_commands(items):
    items = clean_commands(items)
    path = commands_file()
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    temporary = path + '.novo'
    with os.fdopen(os.open(temporary, os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_NOFOLLOW, 0o600), 'w', encoding='utf-8') as file:
        json.dump(items, file, ensure_ascii=False, indent=1)
    os.replace(temporary, path)
    return items


def read_history():
    """O histórico do bash, do mais novo para o mais antigo, sem repetir; a data só existe com HISTTIMEFORMAT."""
    path = os.path.join(pwd.getpwuid(os.getuid()).pw_dir, '.bash_history')
    try:
        with open(path, 'rb') as file:
            file.seek(max(0, os.path.getsize(path) - 2 * 1024 * 1024))
            lines = file.read().decode(errors='replace').splitlines()
    except OSError:
        return []
    items, at = {}, None
    for line in lines:
        if re.fullmatch(r'#\d{9,11}', line):
            at = int(line[1:])
            continue
        if line.strip():
            items.pop(line, None)
            items[line] = at
        at = None
    return [{'command': c, 'at': t} for c, t in list(items.items())[:-MAX_HISTORY - 1:-1]]


# ---------------------------------------------------------------- agente
class Agent:
    def __init__(self, channel):
        self.channel = channel
        self.loop = asyncio.get_running_loop()
        self.terminals, self.transfers = {}, {}
        self.layout = None
        self.attached = False
        self.every = 0
        self.stats = Stats()
        self.users = user_names()
        self.tasks = set()

    def shell(self):
        """O shell do root, de login, com o ambiente de quem acabou de entrar no servidor."""
        user = pwd.getpwuid(os.getuid())
        shell = user.pw_shell if os.access(user.pw_shell or '', os.X_OK) else '/bin/sh'
        env = {
            'HOME': user.pw_dir, 'USER': user.pw_name, 'LOGNAME': user.pw_name, 'SHELL': shell, 'TERM': 'xterm-256color', 'COLORTERM': 'truecolor', 'TERM_PROGRAM': 'Orvya-CLI',
            'PATH': os.environ.get('PATH') or '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        }
        for name, value in os.environ.items():
            if name in ('LANG', 'LANGUAGE', 'TZ', 'XDG_RUNTIME_DIR', 'XDG_SESSION_ID', 'DBUS_SESSION_BUS_ADDRESS') or (name.startswith('LC_') and name != 'LC_ALL'):
                env[name] = value
        if 'UTF-8' not in env.get('LANG', '').upper().replace('UTF8', 'UTF-8'):
            env['LANG'] = 'C.UTF-8'
        if os.path.basename(shell) == 'bash':
            # A integração entra no primeiro prompt, depois dos arquivos de entrada do root, e some do ambiente (shell.bash).
            env['PROMPT_COMMAND'] = f'. "{HERE}/shell.bash"'
            env['ORVYA_CLI_MARK'] = self.mark
        return shell, [shell, '-l'], env

    async def run(self):
        self.mark = os.urandom(12).hex()
        self.loop.add_signal_handler(signal.SIGCHLD, self.reap)
        ticker = asyncio.create_task(self._tick())
        self.channel.send(t='hello', version=VERSION)
        try:
            while frame := await self.channel.read():
                kind, body = frame
                if kind == b'D' and len(body) >= 5:
                    self._data(body)
                elif kind == b'J':
                    try:
                        message = json.loads(body)
                    except (ValueError, RecursionError):
                        continue
                    if isinstance(message, dict):
                        self._message(message)
        finally:
            ticker.cancel()
            for transfer in list(self.transfers.values()):
                transfer.cancel()
            for terminal in self.terminals.values():
                terminal.kill()
            # Tempo para os programas saírem pelo aviso antes da força.
            for _ in range(35):
                if all(t.code is not None for t in self.terminals.values()):
                    break
                await asyncio.sleep(0.1)

    def _data(self, body):
        channel, ident = struct.unpack('>BI', body[:5])
        chunk = body[5:]
        try:
            if channel == TERMINAL and ident in self.terminals:
                self.terminals[ident].write(chunk)
            elif channel == FILE and isinstance(self.transfers.get(ident), Upload):
                self.transfers[ident].write(chunk)
        except (Refused, OSError) as error:
            if channel == FILE:
                self.transfers[ident].cancel()
                self.channel.send(t='end', id=ident, bytes=0, error=reason(error))
            else:
                self.channel.send(t='problem', id=ident, message=reason(error))

    def _message(self, message):
        """Um pedido da tela. Os que têm `r` recebem sempre uma resposta: o resultado ou o motivo da falha."""
        name, r = message.get('t'), message.get('r')
        handler = getattr(self, 'on_' + name, None) if isinstance(name, str) and re.fullmatch(r'[a-z]+', name) else None
        if not handler:
            return

        def answer(result=None, error=None):
            if r is not None:
                self.channel.send(t='result', r=r, **({'error': reason(error), 'code': getattr(error, 'code', None)} if error else {'data': result}))
            elif error:
                self.channel.send(t='problem', id=message.get('id'), message=reason(error))

        try:
            result = handler(message)
        except (Refused, OSError, KeyError, TypeError, ValueError) as error:
            return answer(error=error)
        if not asyncio.iscoroutine(result):
            return answer(result)

        async def later():
            try:
                answer(await result)
            except (Refused, OSError, KeyError, TypeError, ValueError) as error:
                answer(error=error)
        self._task(later())

    def _task(self, coroutine):
        task = asyncio.create_task(coroutine)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return task

    async def _tick(self):
        seconds = 0
        while True:
            await asyncio.sleep(1)
            seconds += 1
            if self.attached:
                for terminal in list(self.terminals.values()):
                    terminal.look()
                if seconds % (self.every or 60) == 0:
                    self._send_stats()

    def _send_stats(self):
        if not self.every:
            return
        try:
            self.channel.send(t='stats', **self.stats.read())
        except (OSError, ValueError, KeyError, IndexError):
            pass

    def reap(self):
        """Recolhe os shells que terminaram (só os nossos: o tar dos downloads é do asyncio)."""
        for terminal in list(self.terminals.values()):
            if terminal.code is not None:
                continue
            try:
                pid, status = os.waitpid(terminal.pid, os.WNOHANG)
            except ChildProcessError:
                pid, status = terminal.pid, 0
            if pid:
                terminal.ended(os.waitstatus_to_exitcode(status))
                if terminal.closed:
                    del self.terminals[terminal.ident]

    # ---- ligação com a tela (pedidos do serviço, nunca do navegador)
    def on_attach(self, message):
        self.attached = True
        host = os.uname()
        release = {}
        try:
            with open('/etc/os-release', encoding='utf-8') as file:
                release = dict(line.rstrip().split('=', 1) for line in file if '=' in line)
        except OSError:
            pass
        self.channel.send(t='attached', n=message.get('n'), version=VERSION, mark=self.mark, layout=self.layout, terminals=sorted(self.terminals), server={
            'host': host.nodename, 'system': release.get('PRETTY_NAME', host.sysname).strip('"'), 'kernel': host.release, 'arch': host.machine,
            'user': pwd.getpwuid(os.getuid()).pw_name, 'home': pwd.getpwuid(os.getuid()).pw_dir})
        seen = message.get('seen') or {}
        for ident, terminal in sorted(self.terminals.items()):
            terminal.attach(seen.get(str(ident)))

    def on_detach(self, _):
        self.attached = False
        self.every = 0
        for transfer in list(self.transfers.values()):
            transfer.cancel()
        for terminal in self.terminals.values():
            terminal.detach()

    # ---- terminais
    def on_new(self, message):
        ident = int(message['id'])
        if not 0 < ident < 2 ** 32 or ident in self.terminals:
            raise Refused('Este terminal já existe.')
        if len(self.terminals) >= MAX_TERMINALS:
            raise Refused(f'São até {MAX_TERMINALS} terminais ao mesmo tempo: feche um para abrir outro.')
        cols, rows = size(message)
        terminal = Terminal(self, ident, cols, rows, message.get('folder') if isinstance(message.get('folder'), str) else None)
        terminal.attached = self.attached
        self.terminals[ident] = terminal
        return {'pid': terminal.pid}

    def on_resize(self, message):
        self._terminal(message).resize(*size(message))

    def on_ack(self, message):
        if message.get('id') in self.terminals:
            self.terminals[message['id']].ack(int(message['position']))

    def on_signal(self, message):
        self._terminal(message).signal(message.get('signal'))

    def on_close(self, message):
        terminal = self.terminals.get(message.get('id'))
        if not terminal:
            return
        terminal.closed = True
        terminal.detach()
        if terminal.code is None:
            terminal.kill()  # sai da lista quando o shell termina (reap)
        else:
            del self.terminals[terminal.ident]

    def _terminal(self, message):
        terminal = self.terminals.get(message.get('id'))
        if not terminal or terminal.master < 0:
            raise Refused('Este terminal já terminou.')
        return terminal

    def on_layout(self, message):
        layout = message.get('layout')
        if len(json.dumps(layout)) <= 64 * 1024:
            self.layout = layout

    def on_stats(self, message):
        self.every = max(0, min(60, int(message.get('every') or 0)))
        self._send_stats()
        self.loop.call_later(1, self._send_stats)  # o uso do processador é a diferença entre duas leituras

    # ---- arquivos
    async def on_list(self, message):
        return await asyncio.to_thread(list_folder, message.get('path'), self.users)

    def on_mkdir(self, message):
        path = os.path.join(absolute(message.get('path')), plain_name(message.get('name')))
        if os.path.isdir(path):
            raise Refused('Já existe uma pasta com esse nome.', 'exists')
        os.mkdir(path, 0o755)
        return {'path': path}

    def on_rename(self, message):
        return {'path': rename(message.get('path'), message.get('name'))}

    async def on_delete(self, message):
        await asyncio.to_thread(delete, message.get('paths'))

    def _transfer(self, message):
        ident = int(message['id'])
        if ident in self.transfers:
            raise Refused('Esta transferência já começou.')
        if len(self.transfers) >= MAX_TRANSFERS:
            raise Refused('Espere uma transferência terminar.', 'busy')
        return ident

    def on_download(self, message):
        ident, path = self._transfer(message), absolute(message.get('path'))
        info = os.stat(path)
        name = os.path.basename(path) or 'raiz'
        download = Download(self, ident)
        if stat.S_ISDIR(info.st_mode):
            if path == '/':
                raise Refused('O servidor inteiro não cabe num arquivo: escolha uma pasta.')
            download.task = self._task(download.folder(path))
            self.transfers[ident] = download
            return {'name': name + '.tar.gz', 'size': None}
        if not stat.S_ISREG(info.st_mode):
            raise Refused('Só arquivos e pastas podem ser baixados.')
        download.task = self._task(download.file(open(path, 'rb')))
        self.transfers[ident] = download
        return {'name': name, 'size': info.st_size or None}

    def on_upload(self, message):
        ident, length = self._transfer(message), int(message.get('size') or 0)
        if length < 0:
            raise Refused('O tamanho do arquivo não confere.')
        self.transfers[ident] = Upload(self, ident, message.get('path'), message.get('name'), length, message.get('replace') is True)
        return {'path': self.transfers[ident].target}

    def on_got(self, message):
        if isinstance(self.transfers.get(message.get('id')), Download):
            self.transfers[message['id']].ack(int(message['position']))

    async def on_done(self, message):
        upload = self.transfers.get(message.get('id'))
        if not isinstance(upload, Upload):
            raise Refused('Esta transferência já terminou.')
        del self.transfers[upload.ident]
        await asyncio.to_thread(upload.finish)
        return {'path': upload.target}

    def on_cancel(self, message):
        if message.get('id') in self.transfers:
            self.transfers[message['id']].cancel()

    # ---- comandos guardados e histórico
    def on_commands(self, message):
        return write_commands(message['items']) if 'items' in message else read_commands()

    async def on_history(self, _):
        return await asyncio.to_thread(read_history)


def size(message):
    cols, rows = int(message['cols']), int(message['rows'])
    if not (2 <= cols <= 1000 and 1 <= rows <= 500):
        raise Refused('O tamanho do terminal não confere.')
    return cols, rows


async def main():
    connection = socket.socket(fileno=os.dup(0))
    # Nenhum programa aberto daqui herda o canal com o serviço.
    null = os.open('/dev/null', os.O_RDWR)
    os.dup2(null, 0)
    os.dup2(null, 1)
    os.close(null)
    os.chdir('/')
    os.umask(0o022)
    reader, writer = await asyncio.open_connection(sock=connection, limit=MAX_FRAME)
    await Agent(Channel(reader, writer)).run()


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except (KeyboardInterrupt, BrokenPipeError):
        sys.exit(0)
