#!/usr/bin/env python3
"""REV-004: compara WhatwgUrl::canParse (PHP) com o parser WHATWG do Node 22 num corpus combinatório de URLs.

A referência usa `new URL()` em try/catch: no Node 22.23.4, `URL.canParse` passa a recusar hosts com acento
(`https://é.com`) depois de alguns milhares de chamadas no mesmo processo (defeito do Node, não do padrão).
"""
import itertools, json, subprocess, sys

schemes = ['http', 'https', 'HTTPS', 'ftp', 'ws', 'file', 'mailto', 'javascript', 'foo', 'git+ssh', '1http', '']
seps = ['://', ':', ':/', ':///', ':\\\\', '://\\', '']
hosts = ['a.com', 'exemplo.com.br', 'localhost', 'A.COM', 'a.', 'a..com', '.com', '-a.com', 'a-.com', 'a_b.com', 'xn--.com', 'xn--nxasmq6b.com',
         'é.com', 'exámple.com', 'ex%41mple.com', 'ex%zzmple.com', '%E2%82%AC.com', 'exa mple.com', 'a\x00b.com', 'a<b.com', 'a^b.com', 'a|b.com',
         '999.1.1.1', '1.2.3.4', '1.2.3', '1.2', '52998224725', '4294967295', '4294967296', '0x7f.1', '0x7f.0.0.1', '0X10', '0x', '017.0.0.1', '08.1.1.1',
         '1e3', '1.2.3.4.5', '1.2.3.4.', '256.0.0.1', '1.256.0.0', '1.2.65536', '1.16777216', '[::1]', '[::1', '[1:2:3:4:5:6:7:8]', '[::ffff:1.2.3.4]',
         '[fe80::1%25eth0]', '[gggg::]', '', 'user@a.com', 'user:pass@a.com', 'user:pa ss@a.com', '@a.com', 'a@b@c.com', 'user@', 'a.com:',
         'a.com:80', 'a.com:065535', 'a.com:65536', 'a.com:-1', 'a.com:x', ':80', 'C:', 'c|', 'ab:', '[::1]:8080',
         '😀.com', '😀'*30, '😀'*64, '😀'*250 + '.com', '😀'*1000, 'a'*63 + '.com', 'a'*64 + '.com', 'a'*300, ('a'*60 + '.')*6 + 'com', 'é'*300, 'x\u3002y.com', '\u200d.com', 'a\u200db.com', '\u05d0a.com']
tails = ['', '/', '/a b', '?x=<>', '#frag ment', '/%zz', '\\b', '/\t', '?q', '#', '/a/../b']
cases = sorted({s + sep + h + t for s, sep, h, t in itertools.product(schemes, seps, hosts, tails)} | {
    '', 'exemplo', 'www.exemplo.com.br', 'exemplo.com/a?b=c', '52998224725', 'http://a b', ' https://a.com ', '\thttps://a.com', 'https://a.com\n',
    'https://ex\nample.com', 'https:// a.com', 'https://a.com/é', 'mailto:a@b.com', 'javascript:alert(1)', 'data:text/plain,oi'})

node = subprocess.run(['node', '-e', 'let s="";process.stdin.setEncoding("utf8");process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write(JSON.stringify(JSON.parse(s).map(u=>{try{new URL(u);return true}catch{return false}})))})'],
                      input=json.dumps(cases).encode(), capture_output=True, check=True)
expected = json.loads(node.stdout)
php_code = r'''require '/var/www/html/vendor/autoload.php';
$in = json_decode(stream_get_contents(STDIN), true);
echo json_encode(array_map(static fn ($u) => App\Core\Support\WhatwgUrl::canParse($u), $in));'''
php = subprocess.run(['docker', 'compose', '--project-directory', '/root/orvya-php', 'exec', '-T', 'app', 'php', '-r', php_code],
                     input=json.dumps(cases).encode(), capture_output=True, cwd='/root/orvya-php')
got = json.loads(php.stdout or b'null') or sys.exit(php.stderr.decode()[:2000])
bad = [(u, e, g) for u, e, g in zip(cases, expected, got) if e != g]
for u, e, g in bad[:80]:
    print(f'{"VALIDA" if e else "INVALIDA"} no Node, {"aceita" if g else "recusada"} no PHP: {json.dumps(u, ensure_ascii=False)}')
print(f'{len(cases)} URLs, {len(bad)} divergências')
