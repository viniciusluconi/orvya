<?php

namespace Tests\Feature\Revisao;

use App\Core\Services\RateLimitService;
use App\Models\Session;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Item 4a da revisão: IP do cliente atrás do nginx do projeto, de outro proxy ou de uma CDN.
 *
 * No FastCGI o `REMOTE_ADDR` que o PHP recebe é quem conectou ao nginx (`fastcgi_param REMOTE_ADDR $remote_addr`
 * do `fastcgi_params`), e o `X-Forwarded-For` chega como o cliente o mandou. O Symfony acrescenta o `REMOTE_ADDR`
 * à cadeia, o que dá o mesmo resultado do original (Node atrás de `proxy_pass` com `$proxy_add_x_forwarded_for` e
 * `trust proxy 'loopback, linklocal, uniquelocal'`): o cabeçalho só vale quando quem conectou ao nginx é confiável.
 * Os limites herdados ficam nas faixas confiáveis (`TRUSTED_PROXIES`, padrão igual ao anterior).
 */
class ProxyIpTest extends TestCase
{
    /** Gateway da rede do Docker: é por ele que o proxy reverso do host chega ao nginx. */
    private const HOST_PROXY = '172.18.0.1';

    private function login(string $email, string $remote, ?string $forwarded, string $password = self::PASSWORD)
    {
        $server = ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'csrf-proxy', 'REMOTE_ADDR' => $remote];
        if ($forwarded !== null) {
            $server['HTTP_X_FORWARDED_FOR'] = $forwarded;
        }

        return $this->call('POST', '/api/v1/auth/login', [], ['orvya_csrf' => 'csrf-proxy'], [], $server, json_encode(['email' => $email, 'password' => $password]));
    }

    private function sessionIp(string $userId): ?string
    {
        return Session::admin()->where('userId', $userId)->orderByDesc('createdAt')->value('ip');
    }

    /** @return array<string, array{string, ?string, string}> [quem conectou ao nginx, X-Forwarded-For recebido, IP esperado] */
    public static function chains(): array
    {
        return [
            'cliente público direto no nginx' => ['198.51.100.7', null, '198.51.100.7'],
            'cliente público direto forjando o cabeçalho' => ['198.51.100.7', '127.0.0.1, 203.0.113.9', '198.51.100.7'],
            'proxy do host que acrescenta ao cabeçalho' => [self::HOST_PROXY, '127.0.0.1, 198.51.100.7', '198.51.100.7'],
            // Herdado: o proxy confiável que repassa o cabeçalho do cliente sem acrescentar deixa o cliente escolher.
            'proxy do host que repassa sem acrescentar' => [self::HOST_PROXY, '127.0.0.1', '127.0.0.1'],
            // Herdado: cliente de rede privada direto no nginx também escolhe.
            'cliente de rede privada forjando' => ['192.168.1.20', '203.0.113.50', '203.0.113.50'],
            // Herdado: CDN de IP público na frente do proxy do host; todos aparecem com o IP da CDN.
            'CDN pública na frente do proxy do host' => [self::HOST_PROXY, '198.51.100.7, 104.16.0.1', '104.16.0.1'],
        ];
    }

    #[DataProvider('chains')]
    public function test_ip_gravado_na_sessao_segue_a_cadeia_de_proxies(string $remote, ?string $forwarded, string $expected): void
    {
        ['user' => $user, 'email' => $email] = $this->createTenantWithOwner();
        $this->login($email, $remote, $forwarded)->assertOk();
        $this->assertSame($expected, $this->sessionIp($user->id));
    }

    public function test_limite_de_login_por_ip_e_isencao_de_127_seguem_a_cadeia(): void
    {
        config(['orvya.node_env' => 'development']); // na suíte os limites por IP ficam desligados
        $public = '198.51.100.'.random_int(10, 250);
        $private = '192.168.77.'.random_int(10, 250);
        $rate = app(RateLimitService::class);
        $attempts = function (string $remote): array {
            $out = [];
            for ($i = 1; $i <= 11; $i++) {
                $out[] = $this->login('ninguem-'.self::uid().'@teste.local', $remote, '127.0.0.1', 'senha-errada')->status();
            }

            return $out;
        };
        $rate->reset("login:ip:$public");
        $rate->reset("login:ip:$private");
        try {
            // Cliente público forjando 127.0.0.1 (isento): o cabeçalho é ignorado e a 11ª tentativa esbarra no limite.
            $this->assertSame([...array_fill(0, 10, 401), 429], $attempts($public));
            // Herdado: o mesmo vindo de rede privada é aceito, vira 127.0.0.1 e fica isento.
            $this->assertSame(array_fill(0, 11, 401), $attempts($private));
            // Com TRUSTED_PROXIES restrito ao proxy do host, a rede privada deixa de ser confiável.
            config(['trustedproxy.proxies' => self::HOST_PROXY.'/32']);
            $rate->reset("login:ip:$private");
            $this->assertSame([...array_fill(0, 10, 401), 429], $attempts($private));
        } finally {
            $rate->reset("login:ip:$public");
            $rate->reset("login:ip:$private");
        }
    }

    /** Escritório atrás de um IP só: quem acerta a senha não gasta as tentativas dos colegas nem apaga os erros já contados. */
    public function test_login_certo_nao_gasta_o_limite_por_ip(): void
    {
        config(['orvya.node_env' => 'development']); // na suíte os limites por IP ficam desligados
        $public = '198.51.100.'.random_int(10, 250);
        $rate = app(RateLimitService::class);
        $email = $this->createTenantWithOwner()['email'];
        $enter = fn (string $email, string $password = self::PASSWORD): int => $this->login($email, $public, null, $password)->status();
        $miss = fn (): int => $enter('ninguem-'.self::uid().'@teste.local', 'senha-errada');
        $rate->reset("login:ip:$public");
        try {
            $this->assertSame(array_fill(0, 12, 200), array_map(fn () => $enter($email), range(1, 12)));
            // Os erros continuam somando, com ou sem acertos no meio.
            $this->assertSame(array_fill(0, 9, 401), array_map(fn () => $miss(), range(1, 9)));
            $this->assertSame([200, 200], [$enter($email), $enter($email)]);
            $this->assertSame([401, 429, 429], [$miss(), $miss(), $enter($email)]);
        } finally {
            $rate->reset("login:ip:$public");
        }
    }

    public function test_trusted_proxies_troca_as_faixas_confiaveis_e_o_padrao_e_o_anterior(): void
    {
        $this->assertSame(
            '127.0.0.0/8,169.254.0.0/16,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1/128,fc00::/7,fe80::/10',
            config('trustedproxy.proxies'),
            'sem TRUSTED_PROXIES, as mesmas faixas privadas de antes',
        );
        $ip = function (string $remote, string $forwarded): ?string {
            ['user' => $user, 'email' => $email] = $this->createTenantWithOwner();
            $this->login($email, $remote, $forwarded)->assertOk();

            return $this->sessionIp($user->id);
        };

        config(['trustedproxy.proxies' => self::HOST_PROXY.'/32']);
        $this->assertSame('192.168.1.20', $ip('192.168.1.20', '203.0.113.50'), 'rede privada fora da lista: o cabeçalho é ignorado');
        $this->assertSame('198.51.100.7', $ip(self::HOST_PROXY, '127.0.0.1, 198.51.100.7'), 'o proxy do host segue confiável');

        // Faixas da CDN confiáveis, junto com o proxy do host: o IP do cliente volta a aparecer.
        config(['trustedproxy.proxies' => '104.16.0.0/13, '.self::HOST_PROXY]);
        $this->assertSame('198.51.100.7', $ip(self::HOST_PROXY, '198.51.100.7, 104.16.0.1'));

        // `*` no Laravel confia em qualquer origem (0.0.0.0/0): vale a primeira entrada, que o cliente escolhe.
        config(['trustedproxy.proxies' => '*']);
        $this->assertSame('10.0.0.9', $ip('198.51.100.8', '10.0.0.9'));
    }
}
