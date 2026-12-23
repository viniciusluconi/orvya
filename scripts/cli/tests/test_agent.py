"""O agente da CLI com terminais de verdade: python3 -m unittest discover -s scripts/cli -t scripts/cli"""

import os
import re
import signal
import stat
import struct
import subprocess
import tarfile
import time
import unittest

from tests.peer import Peer


def clean(output):
    """A saída sem as sequências do terminal, como a pessoa lê."""
    return re.sub(rb'\x1b(\][^\x07]*\x07|\[[0-9;?]*[ -/]*[@-~]|[()][A-B0]|[=>])', b'', output).decode(errors='replace')


def read(path):
    with open(path, 'rb') as file:
        return file.read()


class AgentTest(unittest.TestCase):
    def setUp(self):
        self.peer = Peer()
        self.server = self.peer.attach()

    def tearDown(self):
        self.peer.close()

    # ---------------------------------------------------------------- terminal
    def test_a_login_shell_opens_in_the_root_folder(self):
        self.peer.open()
        self.peer.type(1, 'pwd; shopt login_shell; echo "termo=$TERM lang=$LANG lc=${LC_ALL-nada} marca=${ORVYA_CLI_MARK-nada}"; tty; ps -o tpgid=,pgid=,sid= -p $$\n')
        self.assertTrue(self.peer.shows(1, rb'/dev/pts/\d+\r\n.*133;D;0'))
        text = clean(self.peer.output[1])
        self.assertRegex(text, r'[\r\n]/\r')
        self.assertRegex(text, r'login_shell\s+on')
        self.assertIn('termo=xterm-256color lang=C.UTF-8 lc=nada marca=nada', text)

    def test_the_signals_of_the_agent_do_not_reach_the_shell(self):
        # O Python ignora o SIGPIPE: herdado, `yes | head` não terminaria sem erro.
        self.peer.open()
        self.peer.type(1, "yes | head -1; echo ${PIPESTATUS[0]}; trap; sed -nE '/Sig(Ign|Blk)/p' /proc/self/status\n")
        self.assertTrue(self.peer.shows(1, rb'\n141\r'), self.peer.output[1])
        self.assertTrue(self.peer.shows(1, rb'SigBlk:\s+0+\r'), self.peer.output[1])
        # Fora os dois internos da libc (32 e 33), que ela mesma põe no posix_spawn.
        ignored = int(self.peer.shows(1, rb'SigIgn:\s+([0-9a-f]+)\r').group(1), 16)
        self.assertEqual(0, ignored & ~(0b11 << 31))

    def test_ctrl_c_and_signals_reach_the_program_in_the_foreground(self):
        self.peer.open()
        self.peer.type(1, 'sleep 100\n')
        self.assertTrue(self.peer.wait('state', busy=True, process='sleep'))
        self.peer.type(1, '\x03')
        self.assertTrue(self.peer.shows(1, rb'133;D;130'))
        self.assertTrue(self.peer.wait('state', busy=False))
        self.assertIn('error', self.peer.ask('signal', id=1, signal='CHLD'))
        self.peer.type(1, 'sleep 100\n')
        self.assertTrue(self.peer.wait('state', busy=True))
        self.assertIsNone(self.peer.ask('signal', id=1, signal='TERM'))
        self.assertTrue(self.peer.shows(1, rb'133;D;143'))
        self.assertIn('error', self.peer.ask('signal', id=1, signal='CHLD'))

    def test_the_size_reaches_the_program(self):
        self.peer.open(cols=101, rows=33)
        self.peer.type(1, 'stty size\n')
        self.assertTrue(self.peer.shows(1, rb'[\r\n\x07]33 101\r'))
        self.peer.send(t='resize', id=1, cols=60, rows=20)
        self.peer.type(1, 'stty size\n')
        self.assertTrue(self.peer.shows(1, rb'[\r\n\x07]20 60\r'))
        for cols, rows in ((0, 0), (5000, 20), ('x', 1)):
            self.assertIn('error', self.peer.ask('resize', id=1, cols=cols, rows=rows))

    def test_state_says_the_program_the_folder_and_whether_something_runs(self):
        self.peer.open()
        self.assertTrue(self.peer.wait('state', process='bash', folder='/', busy=False))
        self.peer.type(1, 'cd /usr/lib && true | sleep 20\n')
        # O true, que dá o número ao grupo, já terminou: vale quem ficou.
        self.assertTrue(self.peer.wait('state', busy=True, folder='/usr/lib', process='sleep'))

    def test_a_split_opens_in_the_folder_it_was_asked_to(self):
        self.peer.open(folder='/usr/share')
        self.peer.type(1, 'pwd; shopt login_shell\n')
        self.assertTrue(self.peer.shows(1, rb'[\r\n\x07]/usr/share\r'))
        self.assertTrue(self.peer.shows(1, rb'login_shell\s+on'))
        self.peer.open(2, folder='/pasta/que/nao/existe')
        self.peer.type(2, 'pwd\n')
        self.assertTrue(self.peer.shows(2, rb'[\r\n\x07]/\r'))

    def test_the_exit_code_of_the_shell(self):
        self.peer.open()
        self.peer.type(1, 'exit 7\n')
        ended = self.peer.wait('exit', id=1)
        self.assertEqual(7, ended['code'])
        self.assertEqual(ended['end'], len(self.peer.output[1]))
        self.assertIn('error', self.peer.ask('resize', id=1, cols=80, rows=24))

    def test_closing_ends_the_programs_and_nohup_survives(self):
        pid = self.peer.open()
        self.peer.type(1, 'nohup sleep 4321 >/dev/null 2>&1 & sleep 1234\n')
        self.assertTrue(self.peer.wait('state', busy=True))
        self.peer.send(t='close', id=1)
        self.assertTrue(self.peer.until(lambda: not os.path.exists(f'/proc/{pid}')))
        running = lambda n: subprocess.run(['pgrep', '-f', f'^sleep {n}$'], capture_output=True).returncode == 0
        self.assertTrue(self.peer.until(lambda: not running(1234)))
        self.assertTrue(running(4321))
        subprocess.run(['pkill', '-f', '^sleep 4321$'])
        self.peer.open()  # o número volta a servir

    def test_everything_ends_when_the_service_leaves(self):
        first, second = self.peer.open(1), self.peer.open(2)
        self.peer.type(2, 'trap "" HUP; while :; do sleep 0.2; done\n')
        self.assertTrue(self.peer.shows(2, rb'633;E'))
        self.peer.socket.close()
        self.assertEqual(0, self.peer.process.wait(10))
        time.sleep(0.3)
        self.assertFalse(os.path.exists(f'/proc/{first}'))
        self.assertFalse(os.path.exists(f'/proc/{second}') and b'Z' not in read(f'/proc/{second}/stat').split(b')')[1])

    def test_a_limit_of_terminals(self):
        for i in range(1, 33):
            self.assertNotIn('error', self.peer.ask('new', id=i, cols=80, rows=24))
        self.assertIn('32 terminais', self.peer.ask('new', id=33, cols=80, rows=24)['error'])
        self.assertIn('error', self.peer.ask('new', id=1, cols=80, rows=24))

    def test_a_big_paste_arrives_whole(self):
        self.peer.open()
        self.peer.type(1, 'stty -echo; cat > "$HOME/colado-teste" 2>/dev/null || cat > /tmp/colado-teste\n')
        self.assertTrue(self.peer.wait('state', busy=True))
        text = ''.join(f'linha {i} com açúcar e ção\n' for i in range(20000))
        for start in range(0, len(text), 30000):
            self.peer.type(1, text[start:start + 30000])
        self.peer.type(1, '\x04')
        self.assertTrue(self.peer.wait('state', busy=False, seconds=30))
        self.peer.type(1, 'stty echo; sha256sum "$HOME/colado-teste" /tmp/colado-teste 2>/dev/null; rm -f "$HOME/colado-teste" /tmp/colado-teste\n')
        import hashlib
        self.assertTrue(self.peer.shows(1, hashlib.sha256(text.encode()).hexdigest().encode()))

    # ---------------------------------------------------------------- ritmo e retomada
    def test_the_program_waits_when_the_screen_does_not_keep_up(self):
        self.peer.open()
        self.peer.auto = False
        self.peer.type(1, 'yes 0123456789012345678901234567890123456789\n')
        self.peer.until(lambda: False, 1.5)
        held = len(self.peer.output[1])
        self.assertLessEqual(held, 640 * 1024)
        self.assertGreater(held, 400 * 1024)
        self.peer.send(t='ack', id=1, position=held)
        self.peer.until(lambda: len(self.peer.output[1]) > held + 100000)
        self.assertGreater(len(self.peer.output[1]), held)
        self.peer.type(1, '\x03')
        self.peer.auto = True
        self.peer.send(t='ack', id=1, position=len(self.peer.output[1]))
        self.assertTrue(self.peer.shows(1, rb'133;D;130'))

    def test_the_output_goes_on_from_where_the_screen_stopped(self):
        self.peer.open()
        self.peer.type(1, 'for i in 1 2 3; do echo parte-$i; sleep 0.4; done\n')
        self.assertTrue(self.peer.shows(1, rb'[\r\n\x07]parte-1\r'))
        seen = len(self.peer.output[1])
        self.peer.send(t='detach')
        time.sleep(1.5)
        attached = self.peer.attach({'1': seen})
        self.assertEqual([1], attached['terminals'])
        replay = self.peer.wait('replay', id=1)
        self.assertEqual((seen, False), (replay['start'], replay['fresh']))
        self.assertTrue(self.peer.shows(1, rb'[\r\n\x07]parte-3\r'))
        self.assertEqual(1, len(re.findall(rb'[\r\n\x07]parte-2\r', self.peer.output[1])))

    def test_a_new_page_receives_everything_with_the_sizes_and_the_modes(self):
        self.peer.open()
        self.peer.send(t='resize', id=1, cols=100, rows=30)
        self.peer.type(1, "printf '\\e[?2004h\\e[?1000h'; echo guardado; printf '\\e[?1049h\\e[?25l'; sleep 5\n")
        self.assertTrue(self.peer.wait('state', busy=True))
        self.assertIsNone(self.peer.ask('layout', layout={'tabs': [{'title': 'Aplicação'}]}))
        everything = self.peer.output.pop(1)
        self.peer.send(t='detach')
        attached = self.peer.attach()
        self.assertEqual({'tabs': [{'title': 'Aplicação'}]}, attached['layout'])
        replay = self.peer.wait('replay', id=1)
        self.assertTrue(replay['fresh'])
        self.assertEqual([0, 80, 24], replay['sizes'][0])
        self.assertEqual([100, 30], replay['sizes'][-1][1:])
        self.assertTrue(self.peer.until(lambda: len(self.peer.output.get(1, b'')) >= len(everything)))
        self.assertTrue(self.peer.output[1].startswith(everything))

    def test_a_long_output_is_cut_at_a_line_with_the_modes_of_the_part_that_left(self):
        self.peer.open()
        self.peer.type(1, "printf '\\e[?2004l\\e[?1002h\\e[?1006h'; seq 1 700000; printf fim-da-lista; sleep 5\n")
        self.peer.send(t='detach')
        time.sleep(3)
        self.peer.output.clear()
        self.peer.attach()
        replay = self.peer.wait('replay', id=1)
        self.assertGreater(replay['start'], 0)
        self.assertLessEqual(replay['end'] - replay['start'], 4 * 1024 * 1024 + 70000)
        self.assertEqual('\x1b[?1002h\x1b[?1006h', replay['modes'])
        Peer.at = {1: replay['start']}
        self.peer.send(t='ack', id=1, position=replay['start'] + len(self.peer.output.get(1, b'')))
        self.assertTrue(self.peer.shows(1, rb'fim-da-lista', 20))
        Peer.at = {}
        self.assertRegex(self.peer.output[1][:20], rb'^\d+\r\n')

    # ---------------------------------------------------------------- integração com o bash
    def test_the_marks_of_each_command(self):
        self.peer.open()
        mark = self.server['mark'].encode()
        self.peer.type(1, "false; (exit 3)\n")
        self.assertTrue(self.peer.shows(1, rb'\x1b\]633;E;false\\x3b \(exit 3\);' + mark + rb'\x07\x1b\]133;C\x07.*\x1b\]133;D;3\x07'), self.peer.output[1])
        self.peer.type(1, "echo 'a\\b'\n")
        self.assertTrue(self.peer.shows(1, rb"633;E;echo 'a\\\\b';" + mark), self.peer.output[1])
        # Enter numa linha vazia não é um comando.
        before = self.peer.output[1].count(b'133;D')
        self.peer.type(1, '\n\n')
        self.peer.until(lambda: self.peer.output[1].count(b'133;A') > 4)
        self.assertEqual(before, self.peer.output[1].count(b'133;D'))
        # O que o histórico não guarda vai sem texto, e nunca com o do comando anterior: a tela lê o que foi digitado.
        self.peer.type(1, 'HISTCONTROL=ignoreboth\n echo segredo\n')
        self.assertTrue(self.peer.shows(1, rb'633;E;;' + mark + rb'\x07\x1b\]133;C\x07segredo\r\n.*133;D;0\x07'), self.peer.output[1])
        self.assertNotIn(b'633;E;echo segredo', self.peer.output[1])

    def test_the_folder_goes_encoded(self):
        self.peer.open()
        self.peer.type(1, 'mkdir -p "/tmp/cli teste/ação;1" && cd "/tmp/cli teste/ação;1"; (exit 5); echo codigo=$?; rm -r "/tmp/cli teste"\n')
        self.assertTrue(self.peer.shows(1, rb'\x1b\]7;file://[^/\x07]*/tmp/cli%20teste/a%C3%A7%C3%A3o%3B1\x07'), self.peer.output[1])
        self.assertTrue(self.peer.shows(1, rb'[\r\n\x07]codigo=5\r'))

    def test_the_prompt_and_the_prompt_command_of_the_root_stay(self):
        self.peer.open()
        self.peer.type(1, "exec bash --rcfile <(printf 'PS1=\"meu-prompt> \"\\nPROMPT_COMMAND=\"echo do-root; $PROMPT_COMMAND\"\\n')\n")
        self.assertTrue(self.peer.shows(1, rb'meu-prompt> '))
        # O que sobra do ambiente não carrega a integração duas vezes.
        self.assertNotIn(b'shell.bash', self.peer.output[1])

    # ---------------------------------------------------------------- arquivos
    def folder(self):
        return self.peer.home

    def write(self, name, data):
        path = os.path.join(self.folder(), name)
        with open(path, 'wb') as file:
            file.write(data)
        return path

    def test_lists_a_folder(self):
        self.write('ação.txt', b'12345')
        self.write(b'ruim-\xff'.decode('utf-8', 'surrogateescape'), b'')
        os.mkdir(self.folder() + '/pasta')
        os.symlink('pasta', self.folder() + '/atalho')
        os.symlink('nada', self.folder() + '/quebrado')
        listed = self.peer.ask('list', path=self.folder() + '/./')
        by = {e['name']: e for e in listed['entries']}
        self.assertEqual((self.folder(), 5), (listed['path'], listed['total']))
        self.assertEqual(('f', 5), (by['ação.txt']['kind'], by['ação.txt']['size']))
        self.assertEqual('d', by['pasta']['kind'])
        self.assertEqual(('l', 'pasta', 'd'), (by['atalho']['kind'], by['atalho']['to'], by['atalho']['leads']))
        self.assertEqual('', by['quebrado']['leads'])
        self.assertIn('ruim-\udcff', by)
        self.assertIn('error', self.peer.ask('list', path='relativo'))
        self.assertEqual('Esta pasta não existe.', self.peer.ask('list', path='/nao/existe')['error'])

    def test_creates_renames_and_deletes(self):
        base = self.folder()
        self.assertEqual({'path': base + '/nova'}, self.peer.ask('mkdir', path=base, name='nova'))
        again = self.peer.ask('mkdir', path=base, name='nova')
        self.assertEqual(('Já existe uma pasta com esse nome.', 'exists'), (again['error'], again['code']))
        self.write('arquivo', b'')
        self.assertEqual('Já existe algo com esse nome.', self.peer.ask('mkdir', path=base, name='arquivo')['error'])
        os.unlink(base + '/arquivo')
        for name in ('', '..', 'a/b', 'x' * 256):
            self.assertIn('error', self.peer.ask('mkdir', path=base, name=name))
        self.write('nova/a.txt', b'a')
        self.assertEqual({'path': base + '/outra'}, self.peer.ask('rename', path=base + '/nova', name='outra'))
        self.write('fica.txt', b'')
        self.assertIn('error', self.peer.ask('rename', path=base + '/outra', name='fica.txt'))
        os.symlink(base + '/fica.txt', base + '/atalho')
        self.assertIsNone(self.peer.ask('delete', paths=[base + '/outra', base + '/atalho']))
        self.assertEqual(['fica.txt'], os.listdir(base))

    def test_system_folders_are_not_deleted_nor_renamed_in_a_click(self):
        for path in ('/', '/etc', '/usr', '/proc', '/etc/..', '/dev/pts'):
            self.assertIn('error', self.peer.ask('delete', paths=[path]), path)
        self.assertIn('error', self.peer.ask('rename', path='/etc', name='etc2'))
        # Um da lista não pode: nenhum sai.
        path = self.write('fica.txt', b'')
        self.assertIn('error', self.peer.ask('delete', paths=[path, '/etc']))
        self.assertTrue(os.path.exists(path))

    def test_downloads_a_file_and_a_folder(self):
        data = os.urandom(3 * 1024 * 1024 + 17)
        path = self.write('grande.bin', data)
        self.assertEqual({'name': 'grande.bin', 'size': len(data)}, self.peer.ask('download', id=9, path=path))
        self.assertEqual({'t': 'end', 'id': 9, 'bytes': len(data), 'error': None}, self.peer.wait('end', id=9))
        self.assertEqual(data, self.peer.files[9])
        os.mkdir(self.folder() + '/pasta')
        os.rename(path, self.folder() + '/pasta/-x.bin')
        self.assertEqual({'name': 'pasta.tar.gz', 'size': None}, self.peer.ask('download', id=10, path=self.folder() + '/pasta'))
        self.assertIsNone(self.peer.wait('end', id=10)['error'])
        target = self.write('pacote.tar.gz', self.peer.files[10])
        with tarfile.open(target) as tar:
            self.assertEqual(data, tar.extractfile('pasta/-x.bin').read())
        self.assertIn('error', self.peer.ask('download', id=11, path='/dev/zero'))
        self.assertIn('error', self.peer.ask('download', id=11, path='/'))

    def test_a_download_waits_for_the_browser_and_can_be_canceled(self):
        path = self.write('grande.bin', os.urandom(2 * 1024 * 1024))
        self.peer.auto = False
        self.peer.ask('download', id=5, path=path)
        self.peer.until(lambda: False, 0.7)
        self.assertLessEqual(len(self.peer.files[5]), 544 * 1024)
        self.peer.send(t='cancel', id=5)
        self.peer.auto = True
        self.assertEqual({'name': 'grande.bin', 'size': 2 * 1024 * 1024}, self.peer.ask('download', id=5, path=path))

    def upload(self, name, data, ident=3, **more):
        answer = self.peer.ask('upload', id=ident, path=self.folder(), name=name, size=len(data), **more)
        if 'error' in answer:
            return answer
        for start in range(0, len(data), 60000):
            self.peer.frame(b'D', struct.pack('>BI', 2, ident) + data[start:start + 60000])
        return self.peer.ask('done', id=ident)

    def test_uploads_a_file_only_when_it_is_whole(self):
        data = os.urandom(700000)
        self.assertEqual({'path': self.folder() + '/envio.bin'}, self.upload('envio.bin', data))
        path = self.folder() + '/envio.bin'
        self.assertEqual(data, read(path))
        self.assertEqual(0o644, stat.S_IMODE(os.stat(path).st_mode))
        # Já existe: só com a confirmação, e a permissão continua a que era.
        os.chmod(path, 0o755)
        self.assertEqual('exists', self.upload('envio.bin', b'novo')['code'])
        self.assertEqual(data, read(path))
        self.assertNotIn('error', self.upload('envio.bin', b'novo', replace=True))
        self.assertEqual((b'novo', 0o755), (read(path), stat.S_IMODE(os.stat(path).st_mode)))
        # Vazio, incompleto e cancelado: nada fica pela metade.
        self.assertNotIn('error', self.upload('vazio', b''))
        self.peer.ask('upload', id=4, path=self.folder(), name='meio', size=10)
        self.assertIn('incompleto', self.peer.ask('done', id=4)['error'])
        self.peer.ask('upload', id=4, path=self.folder(), name='meio', size=10)
        self.peer.send(t='cancel', id=4)
        self.peer.ask('upload', id=4, path=self.folder(), name='meio', size=10)
        self.peer.send(t='detach')
        self.peer.attach()
        self.assertEqual(['envio.bin', 'vazio'], sorted(os.listdir(self.folder())))

    # ---------------------------------------------------------------- comandos, histórico e medidas
    def test_keeps_the_saved_commands(self):
        self.assertEqual([], self.peer.ask('commands'))
        items = [{'name': 'Espaço', 'command': 'df -h /'}, {'name': 'Várias linhas', 'command': 'a\nb'}]
        self.assertEqual(items, self.peer.ask('commands', items=[{**items[0], 'outro': 1}, items[1]]))
        self.assertEqual(items, self.peer.ask('commands'))
        path = self.folder() + '/.config/orvya-cli/comandos.json'
        self.assertEqual(0o600, stat.S_IMODE(os.stat(path).st_mode))
        for bad in ('x', [{'name': '', 'command': 'x'}], [{'name': 'x', 'command': ''}], [1], [{'name': 'x', 'command': 'y'}] * 501):
            self.assertIn('error', self.peer.ask('commands', items=bad))
        self.assertEqual(items, self.peer.ask('commands'))

    def test_the_history_has_what_was_just_typed(self):
        self.peer.open()
        self.peer.type(1, 'echo do-historico-1\necho do-historico-2\necho do-historico-1\n')
        self.assertTrue(self.peer.shows(1, rb'(133;D;0.*){3}'))
        time.sleep(0.2)
        found = [i['command'] for i in self.peer.ask('history') if 'do-historico' in i['command']]
        self.assertEqual(['echo do-historico-1', 'echo do-historico-2'], found)

    def test_measures_the_server(self):
        self.peer.send(t='stats', every=1)
        self.assertTrue(self.peer.wait('stats'))
        stats = self.peer.wait('stats')
        self.assertTrue(0 <= stats['cpu'] <= 100)
        for name in ('memory', 'disk'):
            used, total = stats[name]
            self.assertTrue(0 < used < total, name)
        self.peer.send(t='stats', every=0)
        self.peer.until(lambda: False, 0.3)
        self.peer.messages.clear()
        self.assertIsNone(self.peer.wait('stats', seconds=1.6))

    def test_nonsense_is_ignored(self):
        for message in ({'t': 'run'}, {'t': '__init__'}, {'t': 5}, {}, {'t': 'close'}, {'t': 'ack', 'id': 99, 'position': 1}, {'t': 'got', 'id': 9, 'position': 1}):
            self.peer.send(**message)
        self.peer.frame(b'J', b'[1]')
        self.peer.frame(b'J', b'{nada')
        self.peer.frame(b'D', b'x')
        self.peer.frame(b'?', b'x')
        self.peer.type(77, 'x')
        self.assertIn('error', self.peer.ask('new', id=0, cols=80, rows=24))
        self.assertIn('error', self.peer.ask('new', cols=80, rows=24))
        self.peer.open()


if __name__ == '__main__':
    unittest.main()
