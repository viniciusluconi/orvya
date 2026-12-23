#!/usr/bin/env python3
"""Serviço da CLI do Superadmin (docs/modulos/cli.md): a porta entre o navegador e o agente que roda como root.

Roda no servidor como o usuário orvya-cli, sem privilégio nenhum. O nginx entrega aqui o WebSocket da página, aceito só
com o ingresso que o app assina para quem está no Superadmin com o módulo CLI. A senha do root vai para o su do próprio
servidor (login.sh), e é ele que diz se ela vale: aqui ela não é guardada, comparada nem escrita em lugar nenhum. Depois
dela, este serviço leva as mensagens de um lado ao outro, bloqueia por inatividade, pergunta ao app a cada minuto se a
pessoa ainda pode estar aqui e avisa quem entrou, quem errou a senha e quem saiu. Nada do que se digita é registrado.

Só a biblioteca padrão do Python 3.10 em diante: nada a instalar no servidor.
"""

import asyncio
import base64
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import secrets
import signal
import socket
import sys
import time
import urllib.parse

VERSION = 1  # a mesma do agente e do app (App\Modules\Superadmin\System\CliGateway)
PATH = '/superadmin/cli/servidor'
PROTOCOL = 'orvya-cli.1'
API = '/api/v1/superadmin/cli/event'

MAX_FRAME = 2 * 1024 * 1024  # entre este serviço e o agente
MAX_MESSAGE = 1024 * 1024  # do navegador, depois da senha
FIRST_MESSAGE = 16 * 1024  # a única antes dela: a senha ou a chave da retomada
FIRST_SECONDS = 10
MAX_CONNECTIONS = 32

RESUME = 10 * 60  # a chave da retomada depois de uma queda da conexão
CHECK = 60  # de quanto em quanto o app diz se a pessoa ainda pode estar aqui
WITHOUT_APP = 2 * 3600  # sem resposta do app (na troca de versão ele sai do ar), a tela aberta segue por este tempo
PING, SILENCE = 25, 75
IDLE, IDLE_DEFAULT = (5, 15, 30, 60, 120), 30  # minutos sem uso até pedir a senha de novo
KEEP, KEEP_DEFAULT = (10, 60, 480, 1440), 480  # minutos dos terminais sem nenhuma tela aberta
TRIES, TRIES_OF_ALL, PAUSE = 5, 10, 15 * 60  # senhas erradas até a pausa, de uma pessoa e de todas

# O que a tela pode pedir ao agente. O attach e o detach são só deste serviço.
ALLOWED = {'new', 'resize', 'ack', 'signal', 'close', 'layout', 'stats', 'list', 'mkdir', 'rename', 'delete', 'download', 'upload', 'got', 'done', 'cancel', 'commands', 'history'}
PASSIVE = {'resize', 'ack', 'layout', 'stats'}  # a tela manda sozinha: não contam como uso

now = time.monotonic


def log(text):
    print(text, flush=True)


# ---------------------------------------------------------------- WebSocket (RFC 6455)
class Broken(Exception):
    """A conexão não segue o protocolo ou passou do limite: fecha com este código."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


class Request:
    def __init__(self, method, target, headers):
        self.method, self.target, self.headers = method, target, headers

    @classmethod
    async def read(cls, reader):
        head = (await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), FIRST_SECONDS)).decode('latin-1')
        first, *lines = head[:-4].split('\r\n')
        method, target, version = first.split(' ')
        if not version.startswith('HTTP/1.'):
            raise ValueError
        headers = {}
        for line in lines:
            name, value = line.split(':', 1)
            name = name.strip().lower()
            # Um cabeçalho repetido nunca escolhe qual vale.
            headers[name] = value.strip() if name not in headers else headers[name] + ', ' + value.strip()
        return cls(method, target, headers)

    def header(self, name):
        return self.headers.get(name, '')

    def words(self, name):
        return [w.strip() for w in self.header(name).split(',') if w.strip()]


class Web:
    """O WebSocket com o navegador, sem extensões: textos (JSON) e dados (canal, número e conteúdo)."""

    def __init__(self, reader, writer):
        self.reader, self.writer = reader, writer
        self.limit = FIRST_MESSAGE
        self.heard = now()
        self.closed = False

    @staticmethod
    def accept(key):
        return base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()

    async def read(self):
        """A próxima mensagem inteira, (é texto?, conteúdo), ou None quando o navegador fecha."""
        parts, kind, size = [], 0, 0
        while True:
            first, second = await self.reader.readexactly(2)
            final, opcode, length = first & 0x80, first & 0x0F, second & 0x7F
            if first & 0x70 or not second & 0x80 or opcode not in (0, 1, 2, 8, 9, 10):
                raise Broken(1002)
            if length == 126:
                length = int.from_bytes(await self.reader.readexactly(2), 'big')
            elif length == 127:
                length = int.from_bytes(await self.reader.readexactly(8), 'big')
            if opcode >= 8 and (length > 125 or not final):
                raise Broken(1002)
            if opcode < 8:
                size += length
            if size > self.limit:
                raise Broken(1009)
            mask = await self.reader.readexactly(4)
            data = unmask(await self.reader.readexactly(length), mask)
            self.heard = now()
            if opcode == 8:
                return None
            if opcode == 9:
                self._frame(10, data)
            if opcode >= 8:
                continue
            if bool(opcode) == bool(kind):
                raise Broken(1002)  # continuação sem começo, ou começo no meio de outra
            kind = opcode or kind
            parts.append(data)
            if final:
                return kind == 1, b''.join(parts)

    def _frame(self, opcode, data):
        if self.closed or self.writer.is_closing():
            return
        size = len(data)
        head = bytes([0x80 | opcode, size]) if size < 126 else bytes([0x80 | opcode, 126]) + size.to_bytes(2, 'big') if size < 65536 else bytes([0x80 | opcode, 127]) + size.to_bytes(8, 'big')
        self.writer.write(head + data)

    def send(self, text, data):
        self._frame(1 if text else 2, data)

    def ping(self):
        self._frame(9, b'')

    def close(self, code=1000):
        if not self.closed:
            self._frame(8, code.to_bytes(2, 'big'))
            self.closed = True
            self.writer.close()


def address(text):
    """O IP de quem está no navegador, posto pelo nginx; qualquer outra coisa não segue para o app."""
    try:
        return str(ipaddress.ip_address(text))
    except ValueError:
        return None


def unmask(data, mask):
    size = len(data)
    return (int.from_bytes(data, 'little') ^ int.from_bytes((mask * (size // 4 + 1))[:size], 'little')).to_bytes(size, 'little')


# ---------------------------------------------------------------- app
class Unanswered(ValueError):
    """O app respondeu com um erro."""

    def __init__(self, status):
        super().__init__(f'o app respondeu {status}')
        self.refused = 400 <= status < 500 and status not in (408, 429)


class App:
    """A conversa com o app, sempre assinada: o ingresso que ele dá à página, os avisos daqui e a conferência de quem está ligado."""

    def __init__(self, settings):
        self.key = settings['key'].encode()
        self.origin = settings['origin'].rstrip('/')
        self.host = urllib.parse.urlsplit(self.origin).netloc
        self.address = urllib.parse.urlsplit(settings['app'])
        self.used = {}
        self.pending = []
        self.sending = asyncio.Lock()

    def _sign(self, kind, text):
        return hmac.new(self.key, f'{kind}.{text}'.encode(), hashlib.sha256).hexdigest()

    def ticket(self, text, use=True):
        """Quem o app deixou entrar, ou None. O ingresso vale por um minuto e uma vez só."""
        payload, _, signature = text.removeprefix('ticket.').partition('.')
        if not text.startswith('ticket.') or not hmac.compare_digest(self._sign('ticket', payload).encode(), signature.encode()):
            return None
        try:
            ticket = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4)))
            user, session, code, until = str(ticket['user']), str(ticket['session']), str(ticket['id']), float(ticket['until'])
        except (ValueError, KeyError, TypeError):
            return None
        moment = time.time()
        self.used = {c: u for c, u in self.used.items() if u > moment}
        if until <= moment or code in self.used:
            return None
        if use:
            self.used[code] = until
        return {'user': user, 'session': session}

    def _post(self, body, code=None, ip=None):
        text = json.dumps(body)
        stamp = f'{int(time.time())}.{code or secrets.token_hex(16)}'
        connection = http.client.HTTPConnection(self.address.hostname, self.address.port or 80, timeout=10)
        try:
            connection.request('POST', self.address.path.rstrip('/') + API, text.encode(), {
                'Host': self.host, 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': 'Orvya-CLI', 'X-Forwarded-For': ip or '127.0.0.1', 'X-Forwarded-Proto': 'https',
                'X-Orvya-CLI': f'{stamp}.{self._sign("event", stamp + "." + text)}'})
            answer = connection.getresponse()
            content = answer.read(65536)
            if answer.status != 200:
                raise Unanswered(answer.status)
            return json.loads(content)
        finally:
            connection.close()

    async def allows(self, client):
        """Se a pessoa ainda pode estar aqui; None quando o app não respondeu."""
        try:
            answer = await asyncio.to_thread(self._post, {'event': 'check', 'user': client.user, 'session': client.session}, None, client.ip)
            return answer.get('ok') is True
        except (OSError, ValueError, http.client.HTTPException, AttributeError):
            return None

    def report(self, event, who, **data):
        """Aviso para as Atividades e o e-mail da equipe: sai na ordem e, com o app fora do ar, espera por ele."""
        log(f'{event}: usuário {who.user} {json.dumps(data)}')
        # O código é do aviso, e não da tentativa: o app não registra duas vezes o que já recebeu.
        self.pending.append(({'event': event, 'user': who.user, 'data': data}, secrets.token_hex(16), getattr(who, 'ip', None)))
        del self.pending[:-200]

    async def deliver(self):
        async with self.sending:
            while self.pending:
                try:
                    await asyncio.to_thread(self._post, *self.pending[0])
                except (OSError, ValueError, http.client.HTTPException) as error:
                    if not getattr(error, 'refused', False):
                        return log(f'aviso ao app adiado: {error}')
                    log(f'aviso recusado: {error}')  # não adianta insistir, e os seguintes não podem ficar presos nele
                self.pending.pop(0)


class Attempts:
    """Senhas erradas: cinco de uma pessoa (ou dez de todas) em quinze minutos pedem uma pausa de quinze, que resiste a reiniciar o serviço."""

    def __init__(self, path):
        self.path = path
        try:
            with open(path, encoding='utf-8') as file:
                self.known = {str(k): {'at': [float(t) for t in v['at']], 'until': float(v['until'])} for k, v in json.load(file).items()}
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            self.known = {}

    def wait(self, user):
        """Segundos até poder tentar de novo."""
        return max(0, round(max((self.known.get(k, {}).get('until', 0) for k in (str(user), '*')), default=0) - time.time() + 0.5))

    def fail(self, user):
        """Conta o erro e devolve quantas tentativas sobram (0: começou a pausa)."""
        moment, left = time.time(), []
        for key, limit in ((str(user), TRIES), ('*', TRIES_OF_ALL)):
            entry = self.known.setdefault(key, {'at': [], 'until': 0})
            entry['at'] = [t for t in entry['at'] if moment - t < PAUSE] + [moment]
            left.append(limit - len(entry['at']))
            if left[-1] <= 0:
                entry.update(at=[], until=moment + PAUSE)
        self._save()
        return max(0, min(left))

    def clear(self, user):
        if self.known.pop(str(user), None):
            self._save()

    def _save(self):
        try:
            with open(self.path + '.novo', 'w', encoding='utf-8') as file:
                json.dump(self.known, file)
            os.replace(self.path + '.novo', self.path)
        except OSError as error:
            log(f'as tentativas não puderam ser gravadas: {error}')


# ---------------------------------------------------------------- terminais e telas
class Link:
    """O canal com o agente, que roda como root: quadros com o tamanho, o tipo (J ou D) e o conteúdo."""

    def __init__(self, reader, writer):
        self.reader, self.writer = reader, writer

    async def read(self):
        try:
            size = int.from_bytes(await self.reader.readexactly(4), 'big')
            if not 1 <= size <= MAX_FRAME:
                return None
            body = await self.reader.readexactly(size)
        except (asyncio.IncompleteReadError, OSError):
            return None
        return body[:1], body[1:]

    def write(self, kind, body):
        if not self.writer.is_closing():
            self.writer.write((len(body) + 1).to_bytes(4, 'big') + kind + body)

    def send(self, /, **message):
        self.write(b'J', json.dumps(message, separators=(',', ':')).encode())

    async def drain(self):
        try:
            await self.writer.drain()
        except OSError:
            pass

    def close(self):
        self.writer.close()


class Space:
    """Os terminais de uma pessoa: seguem no servidor quando a tela fecha e voltam com a senha ou, depois de uma queda, com a chave da retomada."""

    def __init__(self, gateway, user, link):
        self.gateway, self.user, self.link = gateway, user, link
        self.client = None
        self.number, self.ready = 0, False
        self.key = None
        self.idle, self.keep = IDLE_DEFAULT, KEEP_DEFAULT
        self.opened = self.used = self.left = now()

    async def run(self):
        """Leva à tela o que o agente manda. Sem tela, ou antes da resposta do attach desta, o que chega era da anterior."""
        while frame := await self.link.read():
            kind, body = frame
            if not self.client:
                continue
            if not self.ready:
                message = json.loads(body) if kind == b'J' else {}
                if message.get('t') != 'attached' or message.get('n') != self.number:
                    continue
                self.ready = True
            self.client.web.send(kind == b'J', body)
        self.gateway.end(self, 'lost')

    def attach(self, client, seen=None):
        self.lock('elsewhere')
        self.client, client.space = client, self
        self.number, self.ready = self.number + 1, False
        self.key = secrets.token_urlsafe(32)
        self.used = now()
        client.send(t='ready', version=VERSION, key=self.key, idle=self.idle, keep=self.keep, resumed=seen is not None)
        self.link.send(t='attach', n=self.number, seen=seen or {})

    def fits(self, key):
        """A chave é da última tela, vale uma vez e, depois da queda, por dez minutos."""
        return isinstance(key, str) and self.key is not None and hmac.compare_digest(key.encode(), self.key.encode()) and (self.client is not None or now() - self.left < RESUME)

    def release(self):
        self.client, self.left = None, now()
        self.link.send(t='detach')

    def lock(self, reason):
        """Solta a tela: daqui em diante, só com a senha."""
        self.key = None
        if client := self.client:
            self.release()
            client.space = None
            client.send(t='locked', reason=reason)
            client.web.close()


class Client:
    """Uma conexão do navegador: uma tentativa de entrar e, se ela der certo, a tela ligada aos terminais da pessoa."""

    def __init__(self, gateway, web, ticket, ip):
        self.gateway, self.web, self.ip = gateway, web, ip
        self.user, self.session = ticket['user'], ticket['session']
        self.space = None
        self.checked = now()  # o app acabou de assinar o ingresso
        self.next_check = self.checked + CHECK

    def send(self, /, **message):
        self.web.send(True, json.dumps(message, separators=(',', ':')).encode())

    async def run(self):
        code = 1000
        try:
            await self._enter(self._parse(await asyncio.wait_for(self.web.read(), FIRST_SECONDS)))
            self.web.limit = MAX_MESSAGE
            while self.space and (message := await self.web.read()) and self.space:
                await self._message(message)
        except Broken as error:
            code = error.code
        except (asyncio.IncompleteReadError, asyncio.TimeoutError, OSError):
            pass
        finally:
            if self.space:
                self.space.release()
            self.web.close(code)

    @staticmethod
    def _parse(message):
        try:
            message = json.loads(message[1]) if message and message[0] else None
        except (ValueError, RecursionError):
            message = None
        return message if isinstance(message, dict) else {}

    async def _enter(self, message):
        if message.get('t') == 'resume':
            space = self.gateway.spaces.get(self.user)
            if not space or not space.fits(message.get('key')):
                return self.send(t='denied', reason='expired')
            seen = message.get('seen')
            return space.attach(self, {str(k): v for k, v in seen.items() if isinstance(v, int)} if isinstance(seen, dict) else {})
        if message.get('t') == 'login':
            await self.gateway.login(self, message.get('password'))

    async def _message(self, message):
        text, body = message
        if not text:
            if len(body) >= 5:
                self.space.used = now()
                self.space.link.write(b'D', body)
                await self.space.link.drain()
            return
        message = self._parse(message)
        name = message.get('t')
        if name == 'ping':
            if message.get('used') is True:
                self.space.used = now()
            self.send(t='pong', at=message.get('at'))
        elif name == 'lock':
            self.space.lock('asked')
        elif name == 'end':
            self.gateway.end(self.space, 'asked')
        elif name == 'options':
            self.space.idle = message['idle'] if message.get('idle') in IDLE else self.space.idle
            self.space.keep = message['keep'] if message.get('keep') in KEEP else self.space.keep
        elif isinstance(name, str) and name in ALLOWED:
            if name not in PASSIVE:
                self.space.used = now()
            self.space.link.send(**message)
            await self.space.link.drain()


class Gateway:
    def __init__(self, settings, root, state):
        self.app = App(settings)
        self.root = root
        self.attempts = Attempts(os.path.join(state, 'tentativas.json'))
        self.spaces = {}
        self.clients = set()
        self.door = asyncio.Lock()  # uma senha por vez
        self.tasks = set()

    def task(self, coroutine):
        task = asyncio.create_task(coroutine)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    # ---- a conexão do navegador
    async def serve(self, reader, writer):
        try:
            request = await Request.read(reader)
        except (ValueError, OSError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError):
            return writer.close()
        try:
            await self._answer(request, reader, writer)
        except OSError:
            pass
        finally:
            writer.close()

    async def _answer(self, request, reader, writer):
        def refuse(status):
            # O cabeçalho diz à página e ao instalador que quem respondeu foi este serviço, e não o app nem o WAF.
            writer.write(f'HTTP/1.1 {status}\r\nX-Orvya-CLI: {VERSION}\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n'.encode())

        if request.method != 'GET' or request.target != PATH or request.header('host') != self.app.host:
            return refuse('404 Not Found')
        if 'websocket' not in request.header('upgrade').lower():
            # A página confere se a rota do nginx e este serviço estão de pé antes de pedir a senha.
            return refuse('200 OK' if self.app.ticket(request.header('x-orvya-cli'), use=False) else '403 Forbidden')
        offered = request.words('sec-websocket-protocol')
        key = request.header('sec-websocket-key')
        # A origem barra a página de outro site que abrisse a conexão com o navegador de quem está no Superadmin.
        if request.header('origin') != self.app.origin or request.header('sec-websocket-version') != '13' or PROTOCOL not in offered or len(key) != 24:
            return refuse('403 Forbidden')
        if len(self.clients) >= MAX_CONNECTIONS:
            return refuse('503 Service Unavailable')
        ticket = next((t for t in (self.app.ticket(o) for o in offered if o.startswith('ticket.')) if t), None)
        if not ticket:
            return refuse('403 Forbidden')
        writer.write(f'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {Web.accept(key)}\r\nSec-WebSocket-Protocol: {PROTOCOL}\r\n\r\n'.encode())
        client = Client(self, Web(reader, writer), ticket, address(request.header('x-real-ip')))
        self.clients.add(client)
        try:
            await client.run()
        finally:
            self.clients.discard(client)

    # ---- a senha
    async def login(self, client, password):
        if not isinstance(password, str) or not 0 < len(password) <= 1024 or any(c in password for c in '\r\n\0'):
            return client.send(t='denied', reason='password', left=None)
        async with self.door:
            if wait := self.attempts.wait(client.user):
                return client.send(t='denied', reason='blocked', seconds=wait)
            link, wrong = await self.knock(password)
            if not link:
                if not wrong:
                    return client.send(t='denied', reason='failed')
                left = self.attempts.fail(client.user)
                self.app.report('blocked' if not left else 'denied', client, left=left)
                self.task(self.app.deliver())
                return client.send(t='denied', reason='password', left=left, seconds=self.attempts.wait(client.user))
            self.attempts.clear(client.user)
            space = self.spaces.get(client.user)
            if client.web.closed or client.web.writer.is_closing():
                return link.close()
            if space:
                link.close()  # a senha vale: os terminais que já estavam abertos voltam
            else:
                space = self.spaces[client.user] = Space(self, client.user, link)
                self.task(space.run())
            self.app.report('opened', client, again=space.number > 0)
            self.task(self.app.deliver())
            space.attach(client)

    async def knock(self, password):
        """Entrega a senha ao su do servidor. Devolve o canal com o agente aberto como root, ou (None, se a senha é que estava errada)."""
        try:
            reader, writer = await asyncio.open_unix_connection(self.root, limit=MAX_FRAME)
        except OSError as error:
            log(f'a sessão do root não abriu: {error}')
            return None, False
        try:
            # Só a senha: o que viesse atrás dela ficaria sem ler se ela estivesse errada, e a resposta se perderia.
            writer.write(password.encode() + b'\n')
            head = await asyncio.wait_for(reader.readexactly(4), 30)
            if head == b'FIM ':
                code = (await asyncio.wait_for(reader.read(16), 5)).strip()
                writer.close()
                if code != b'1':
                    log(f'o agente não abriu: código {code.decode(errors="replace")}')
                return None, code == b'1'
            size = int.from_bytes(head, 'big')
            if size <= 4096 and json.loads((await asyncio.wait_for(reader.readexactly(size), 10))[1:]).get('t') == 'hello':
                return Link(reader, writer), False
            log('o agente respondeu fora do esperado')
        except (OSError, ValueError, AttributeError, asyncio.IncompleteReadError, asyncio.TimeoutError) as error:
            log(f'a sessão do root não abriu: {type(error).__name__}')
        writer.close()
        return None, False

    def end(self, space, reason):
        """Encerra os terminais da pessoa: o agente avisa os programas e sai. `lost`: foi ele que terminou, sem ninguém pedir daqui."""
        if self.spaces.get(space.user) is not space:
            return
        del self.spaces[space.user]
        who = space.client or space
        space.lock('ended' if reason == 'asked' else reason)
        space.link.close()
        self.app.report('closed', who, reason=reason, seconds=round(now() - space.opened))
        self.task(self.app.deliver())

    # ---- o que acontece com o tempo
    async def watch(self):
        beat = 0
        while True:
            await asyncio.sleep(1)
            beat += 1
            try:
                self._look(beat, now())
            except Exception as error:  # noqa: BLE001 — sem esta volta, ninguém mais seria bloqueado por inatividade
                log(f'falha na conferência: {type(error).__name__}: {error}')

    def _look(self, beat, moment):
        for client in list(self.clients):
            if moment - client.web.heard > SILENCE:
                client.web.writer.transport.abort()  # o outro lado sumiu sem fechar: a leitura termina e a tela é solta
            elif beat % PING == 0:
                client.web.ping()
        for space in list(self.spaces.values()):
            if not space.client:
                if moment - space.left > space.keep * 60:
                    self.end(space, 'expired')
            elif moment - space.used > space.idle * 60:
                space.lock('idle')
            elif moment > space.client.next_check:
                space.client.next_check = moment + CHECK
                self.task(self._check(space.client))
        if self.app.pending and beat % 30 == 0:
            self.task(self.app.deliver())

    async def _check(self, client):
        allowed = await self.app.allows(client)
        if allowed:
            client.checked = now()
        elif client.space and (allowed is False or now() - client.checked > WITHOUT_APP):
            client.space.lock('access')


async def main():
    if os.environ.get('LISTEN_FDS') != '1':
        raise SystemExit('Este serviço é aberto pelo systemd (orvya-cli.socket): veja docs/modulos/cli.md.')
    listener = socket.socket(fileno=3)
    folder = os.environ.get('CREDENTIALS_DIRECTORY', '')
    with open(os.path.join(folder, 'cli.json'), encoding='utf-8') as file:
        settings = json.load(file)
    gateway = Gateway(settings, os.environ.get('ORVYA_CLI_ROOT', '/run/orvya-cli/root.sock'), os.environ.get('STATE_DIRECTORY', '/var/lib/orvya-cli'))
    opening, options = (asyncio.start_unix_server, {}) if listener.family == socket.AF_UNIX else (asyncio.start_server, {})
    if listener.family == socket.AF_UNIX and sys.version_info >= (3, 13):
        options['cleanup_socket'] = False  # o arquivo do socket é do systemd: sem ele, o serviço não abriria de novo
    server = await opening(gateway.serve, sock=listener, limit=32 * 1024, **options)
    stop = asyncio.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(name, stop.set)
    gateway.task(gateway.watch())
    log('pronto')
    await stop.wait()
    server.close()
    for space in list(gateway.spaces.values()):
        gateway.end(space, 'restart')
    await gateway.app.deliver()


if __name__ == '__main__':
    asyncio.run(main())
    sys.exit(0)
