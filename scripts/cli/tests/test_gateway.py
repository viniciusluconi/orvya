"""O serviço da CLI de ponta a ponta, com o agente de verdade e o app e o su de mentira."""

import json
import os
import time
import unittest

from tests.browser import Browser, Service, sign, ticket


class GatewayTest(unittest.TestCase):
    def setUp(self):
        self.service = Service(**getattr(self, 'changes', {}))

    def tearDown(self):
        self.service.close()

    def enter(self, **more):
        browser = Browser(self.service, ticket(**more))
        self.ready = browser.login()
        self.assertEqual('ready', self.ready['t'], self.ready)
        self.attached = browser.wait('attached')
        return browser

    def events(self, name, count=1, seconds=5):
        end = time.time() + seconds
        while time.time() < end and len(self.service.app.named(name)) < count:
            time.sleep(0.05)
        self.assertEqual(count, len(self.service.app.named(name)), self.service.app.events)
        return self.service.app.named(name)[-1]


class DoorTest(GatewayTest):
    def test_only_the_page_of_the_app_gets_in(self):
        self.assertEqual(101, Browser(self.service).status)
        self.assertEqual(403, Browser(self.service, Origin='https://outro.test').status)
        self.assertEqual(403, Browser(self.service, Origin=None).status)
        self.assertEqual(404, Browser(self.service, Host='verificar.exemplo.test').status)
        self.assertEqual(403, Browser(self.service, Sec_WebSocket_Version='8').status)
        self.assertEqual(403, Browser(self.service, Sec_WebSocket_Protocol='orvya-cli.1').status)
        self.assertEqual(403, Browser(self.service, Sec_WebSocket_Protocol=ticket()).status)

    def test_the_ticket_is_signed_short_and_used_once(self):
        code = ticket()
        self.assertEqual(101, Browser(self.service, code).status)
        self.assertEqual(403, Browser(self.service, code).status)
        self.assertEqual(403, Browser(self.service, ticket(until=-1)).status)
        self.assertEqual(403, Browser(self.service, ticket(key='outra')).status)
        payload = ticket().split('.')[1]
        self.assertEqual(403, Browser(self.service, f'ticket.{payload}.').status)
        # A assinatura de um aviso não serve de ingresso.
        self.assertEqual(403, Browser(self.service, f'ticket.{payload}.{sign("event", payload)}').status)

    def test_the_page_checks_the_route_before_asking_the_password(self):
        code = ticket()
        self.assertEqual(200, self.service.request(X_Orvya_CLI=code))
        self.assertEqual(200, self.service.request(X_Orvya_CLI=code))  # conferir não gasta o ingresso
        self.assertEqual(101, Browser(self.service, code).status)
        self.assertEqual(403, self.service.request())
        self.assertEqual(404, self.service.request('POST'))
        self.assertEqual(404, self.service.request(path='/'))
        self.assertEqual(404, self.service.request(path='/superadmin/cli/servidor?x=1'))

    def test_the_right_password_opens_the_root_and_nothing_else_does(self):
        browser = Browser(self.service)
        answer = browser.login('errada')
        self.assertEqual({'t': 'denied', 'reason': 'password', 'left': 4, 'seconds': 0}, answer)
        self.assertEqual(1000, browser.over())  # uma tentativa por conexão
        self.assertEqual(('pessoa7', '203.0.113.9', {'left': 4}), tuple(self.events('denied')[k] for k in ('user', 'ip', 'data')))
        browser = self.enter()
        browser.open()
        browser.type(1, 'echo oi-$((40+2))\n')
        self.assertTrue(browser.until(lambda: b'oi-42' in browser.output))
        self.assertEqual({'again': False}, self.events('opened')['data'])
        # A senha não fica em lugar nenhum que o serviço escreva.
        everything = self.service.text() + json.dumps(self.service.app.events)
        for secret in ('açúcar', 'errada'):
            self.assertNotIn(secret, everything)

    def test_without_the_password_nothing_reaches_the_agent(self):
        for first in ({'t': 'new', 'id': 1, 'cols': 80, 'rows': 24}, {'t': 'attach'}, {'t': 'resume'}, {'t': 'resume', 'key': ''}, {'t': 'resume', 'key': None}, {'t': 'login'}, {'t': 'login', 'password': ''},
                      {'t': 'login', 'password': 'a\nb'}, {'t': 'login', 'password': 'x' * 1025}, {'t': 'login', 'password': ['x']}, {}):
            browser = Browser(self.service)
            browser.send(**first)
            browser.over()
            self.assertFalse([m for m in browser.messages if m['t'] != 'denied'], first)
        browser = Browser(self.service)
        browser.frame(2, b'\x01\x00\x00\x00\x01ls\n')
        browser.over()
        self.assertEqual([], self.service.root.seen)

    def test_wrong_passwords_ask_for_a_pause_that_survives_a_restart(self):
        for left in (4, 3, 2, 1, 0):
            self.assertEqual(left, Browser(self.service).login('errada')['left'])
        self.events('denied', 4)
        self.events('blocked')
        answer = Browser(self.service).login()
        self.assertEqual('blocked', answer['reason'])
        self.assertTrue(890 < answer['seconds'] <= 901)
        self.assertEqual(5, len(self.service.root.seen))  # nem a certa chega ao su durante a pausa
        self.service.stop()
        self.service.start()
        time.sleep(0.5)
        self.assertEqual('blocked', Browser(self.service).login()['reason'])
        # Outra pessoa ainda pode, até o limite de todas.
        for left in (4, 3, 2, 1, 0):
            self.assertEqual(left, Browser(self.service, ticket(user='pessoa8')).login('errada')['left'])
        self.assertEqual('blocked', Browser(self.service, ticket(user='pessoa9')).login()['reason'])

    def test_the_right_password_forgets_the_wrong_ones(self):
        for _ in range(4):
            Browser(self.service).login('errada')
        self.enter()
        self.assertEqual(4, Browser(self.service).login('errada')['left'])

    def test_a_broken_agent_is_not_a_wrong_password(self):
        self.assertEqual({'t': 'denied', 'reason': 'failed'}, Browser(self.service).login('quebra'))
        self.service.root.shutdown()
        self.service.root.server_close()
        self.assertEqual({'t': 'denied', 'reason': 'failed'}, Browser(self.service).login())
        self.assertEqual([], self.service.app.named('denied'))

    def test_broken_frames_close_the_connection(self):
        def closes(code, send):
            browser = Browser(self.service)
            send(browser)
            self.assertEqual(code, browser.over())
        closes(1002, lambda b: b.frame(1, b'{}', mask=False))
        closes(1002, lambda b: b.frame(3, b'{}'))
        closes(1002, lambda b: b.frame(0, b'{}'))
        closes(1002, lambda b: (b.frame(1, b'{', final=False), b.frame(1, b'}')))
        closes(1002, lambda b: b.frame(9, b'x' * 126))
        closes(1002, lambda b: b.frame(9, b'x', final=False))
        closes(1009, lambda b: b.frame(1, b'x' * 20000))
        # Em pedaços, com um ping no meio, a mensagem vale.
        browser = Browser(self.service)
        text = json.dumps({'t': 'login', 'password': 'açúcar com senha'}).encode()
        browser.frame(1, text[:9], final=False)
        browser.frame(9, b'oi')
        browser.frame(0, text[9:], final=True)
        self.assertTrue(browser.wait('ready'))


class SpaceTest(GatewayTest):
    def test_the_screen_cannot_speak_as_the_service(self):
        browser = self.enter()
        browser.open()
        browser.send(t='detach')
        browser.send(t='attach', seen={})
        browser.send(t='hello')
        browser.send(t='new', self=1)
        browser.type(1, 'echo segue-$((1+1))\n')
        self.assertTrue(browser.until(lambda: b'segue-2' in browser.output))
        self.assertFalse([m for m in browser.messages if m['t'] == 'attached'])

    def test_after_a_drop_the_key_brings_the_screen_back_where_it_was(self):
        browser = self.enter()
        browser.open()
        browser.type(1, 'sleep 1; echo depois-da-$((1+1))\n')
        self.assertTrue(browser.until(lambda: b'\x1b]133;C' in browser.output))
        seen, key = len(browser.output), self.ready['key']
        browser.drop()
        time.sleep(1.2)
        again = Browser(self.service)
        again.output = b'x' * seen
        again.send(t='resume', key=key, seen={'1': seen})
        ready = again.wait('ready')
        self.assertTrue(ready['resumed'])
        self.assertNotEqual(key, ready['key'])
        self.assertEqual([1], again.wait('attached')['terminals'])
        self.assertFalse(again.wait('replay')['fresh'])
        self.assertTrue(again.until(lambda: b'depois-da-2' in again.output), again.output)
        # A chave vale uma vez.
        third = Browser(self.service)
        third.send(t='resume', key=key)
        self.assertEqual('expired', third.wait('denied')['reason'])
        # E só para a própria pessoa.
        other = Browser(self.service, ticket(user='pessoa8'))
        other.send(t='resume', key=ready['key'])
        self.assertEqual('expired', other.wait('denied')['reason'])
        self.assertEqual(1, len(self.service.app.named('opened')))

    def test_a_locked_screen_only_comes_back_with_the_password(self):
        browser = self.enter()
        browser.open()
        browser.type(1, 'MARCA=guardada\n')
        browser.send(t='lock')
        self.assertEqual('asked', browser.wait('locked')['reason'])
        browser.over()
        again = Browser(self.service)
        again.send(t='resume', key=self.ready['key'])
        self.assertEqual('expired', again.wait('denied')['reason'])
        again = self.enter()
        self.assertEqual([1], self.attached['terminals'])
        self.assertTrue(again.wait('replay')['fresh'])
        again.type(1, 'echo $MARCA-$((1+1))\n')
        self.assertTrue(again.until(lambda: b'guardada-2' in again.output))
        self.assertTrue(self.events('opened', 2)['data']['again'])

    def test_another_window_takes_the_screen(self):
        first = self.enter()
        first.open()
        second = self.enter()
        self.assertEqual('elsewhere', first.wait('locked')['reason'])
        first.over()
        self.assertEqual([1], self.attached['terminals'])
        second.type(1, 'echo aqui-$((1+1))\n')
        self.assertTrue(second.until(lambda: b'aqui-2' in second.output))
        # Duas pessoas não dividem os terminais.
        self.enter(user='pessoa8')
        self.assertEqual([], self.attached['terminals'])

    def test_ending_closes_the_programs(self):
        browser = self.enter()
        browser.open()
        browser.type(1, 'echo pid-$$-\n')
        self.assertTrue(browser.until(lambda: b'\x07pid-' in browser.output))
        pid = browser.output.split(b'\x07pid-')[1].split(b'-')[0].decode()
        browser.send(t='end')
        self.assertEqual('ended', browser.wait('locked')['reason'])
        self.assertEqual('asked', self.events('closed')['data']['reason'])
        end = time.time() + 5
        while os.path.exists(f'/proc/{pid}') and time.time() < end:
            time.sleep(0.05)
        self.assertFalse(os.path.exists(f'/proc/{pid}'))
        self.enter()
        self.assertEqual([], self.attached['terminals'])

    def test_an_agent_that_dies_is_not_taken_for_a_goodbye(self):
        browser = self.enter()
        browser.open()
        browser.type(1, 'kill -KILL $PPID\n')
        self.assertEqual('lost', browser.wait('locked')['reason'])
        self.assertEqual('lost', self.events('closed')['data']['reason'])
        self.enter()
        self.assertEqual([], self.attached['terminals'])

    def test_a_restart_of_the_service_says_goodbye(self):
        browser = self.enter()
        browser.open()
        self.service.stop()
        self.assertEqual('restart', browser.wait('locked')['reason'])
        self.assertEqual('restart', self.events('closed')['data']['reason'])

    def test_an_event_waits_for_the_app_and_a_refused_one_does_not_hold_the_others(self):
        self.service.app.status = 503
        browser = self.enter()
        time.sleep(0.3)
        self.assertEqual([], self.service.app.events)
        self.service.app.status = 200
        browser.send(t='end')
        self.events('opened')
        self.assertEqual('203.0.113.9', self.events('closed')['ip'])
        self.assertEqual(2, len({e['code'] for e in self.service.app.events}))
        self.service.app.status = 422
        self.enter()
        time.sleep(0.3)
        self.service.app.status = 200
        self.enter(user='pessoa8')
        self.assertEqual('pessoa8', self.events('opened', 2)['user'])


class ClockTest(GatewayTest):
    """Os prazos, com o relógio encurtado."""

    changes = {'CHECK': 0.5, 'WITHOUT_APP': 2, 'IDLE_DEFAULT': 0.05, 'KEEP_DEFAULT': 0.05, 'RESUME': 1, 'IDLE': (5, 0.05), 'KEEP': (10, 0.05), 'PING': 1, 'SILENCE': 3}

    def test_without_use_the_screen_locks_and_the_programs_go_on(self):
        browser = self.enter()
        browser.open()
        started = time.time()
        while time.time() - started < 4:  # a saída, as medidas e os acks não contam como uso, mas digitar conta
            browser.type(1, 'x')
            browser.until(lambda: False, 0.5)
        browser.send(t='stats', every=1)
        started = time.time()
        self.assertEqual('idle', browser.wait('locked')['reason'])
        self.assertTrue(2 < time.time() - started < 6)

    def test_without_a_screen_the_terminals_end(self):
        browser = self.enter()
        browser.open()
        browser.drop()
        self.assertEqual('expired', self.events('closed', seconds=8)['data']['reason'])

    def test_the_options_change_the_clocks(self):
        browser = self.enter()
        browser.send(t='options', idle=5, keep=10)
        browser.send(t='options', idle=99999, keep='x')
        self.assertIsNone(browser.wait('locked', seconds=5))
        browser.drop()
        time.sleep(5)
        self.assertEqual([], self.service.app.named('closed'))

    def test_the_key_of_a_drop_has_an_end(self):
        browser = self.enter()
        browser.drop()
        time.sleep(1.5)
        again = Browser(self.service)
        again.send(t='resume', key=self.ready['key'])
        self.assertEqual('expired', again.wait('denied')['reason'])

    def test_who_lost_the_access_is_sent_out(self):
        browser = self.enter()
        browser.send(t='options', idle=5)
        self.assertIsNone(browser.wait('locked', seconds=2))
        self.assertGreater(len(self.service.app.named('check')), 1)
        self.assertEqual(('pessoa7', 'sessao'), tuple(self.service.app.named('check')[0][k] for k in ('user', 'session')))
        self.service.app.allowed = False
        self.assertEqual('access', browser.wait('locked')['reason'])

    def test_without_the_app_the_screen_stays_for_a_while(self):
        browser = self.enter()
        browser.send(t='options', idle=5)
        self.service.app.status = 503
        started = time.time()
        self.assertEqual('access', browser.wait('locked')['reason'])
        self.assertGreater(time.time() - started, 1.8)

    def test_a_silent_connection_is_dropped(self):
        browser = self.enter()
        browser.send(t='options', idle=5)
        browser.frame = lambda *a, **k: None  # nem o pong volta
        browser.over(8)


if __name__ == '__main__':
    unittest.main()
