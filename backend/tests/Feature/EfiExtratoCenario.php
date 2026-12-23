<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Support\Crypto;
use App\Models\FinancialAccount;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Efi\EfiPixClient;
use App\Modules\Efi\EfiService;
use App\Modules\Tenants\TenantProvisioningService;
use GuzzleHttp\Promise\PromiseInterface;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\ApiClient;

/** Conta Efí com certificado e API Pix respondida por Http::fake, para os testes do extrato. */
trait EfiExtratoCenario
{
    /** @var array{recebidos: list<array<string, mixed>>, enviados: list<array<string, mixed>>, denied: list<string>, fora: bool} */
    private array $pix = ['recebidos' => [], 'enviados' => [], 'denied' => [], 'fora' => false];

    /** @var list<array{path: string, inicio: ?string, fim: ?string}> */
    private array $pixCalls = [];

    /** Itens que a Efí devolve por página, qualquer que seja o número pedido. */
    private int $porPagina = 1000;

    /** Roda no meio de cada consulta, para simular concorrência. */
    private ?\Closure $aoConsultar = null;

    /** Resposta de erro da Efí para as janelas que começam antes de `antes` (instante em segundos). */
    private ?array $falhaAntiga = null;

    private function fakePix(): void
    {
        EfiPixClient::reset();
        Http::preventStrayRequests();
        Http::fake(['pix-h.api.efipay.com.br/*' => fn (Request $r) => $this->answerPix($r)]);
    }

    private function answerPix(Request $r): PromiseInterface
    {
        $path = (string) parse_url($r->url(), PHP_URL_PATH);
        if ($path === '/oauth/token') {
            return Http::response(['access_token' => 'pix-token', 'expires_in' => 3600], 200);
        }
        $q = EfiFake::queryOf($r->url());
        $this->pixCalls[] = ['path' => $path, 'inicio' => $q['inicio'] ?? null, 'fim' => $q['fim'] ?? null];
        if ($this->aoConsultar !== null) {
            ($this->aoConsultar)();
        }
        if ($this->pix['fora']) {
            throw new ConnectionException('cURL error 28: Operation timed out');
        }
        if (in_array($path, $this->pix['denied'], true)) {
            return Http::response(['title' => 'Acesso negado', 'detail' => 'Escopo não autorizado'], 403);
        }
        if ($this->falhaAntiga !== null && isset($q['inicio']) && strtotime($q['inicio']) < $this->falhaAntiga['antes']) {
            return Http::response(['title' => 'Falha', 'detail' => 'Período não aceito'], $this->falhaAntiga['status']);
        }
        if ($path === '/v2/gn/saldo/') {
            return Http::response(['saldo' => '0.00'], 200);
        }
        // Como na API Pix, o período filtra pela data do Pix, nunca pela da devolução.
        $items = array_values(array_filter($this->pix[$path === '/v2/pix' ? 'recebidos' : 'enviados'], static function ($p) use ($q) {
            $at = strtotime((string) (is_array($p['horario']) ? $p['horario']['liquidacao'] : $p['horario']));

            return $at >= strtotime($q['inicio']) && $at <= strtotime($q['fim']);
        }));

        $pages = max(1, (int) ceil(count($items) / $this->porPagina));

        return Http::response(['pix' => array_slice($items, (int) ($q['paginacao.paginaAtual'] ?? 0) * $this->porPagina, $this->porPagina), 'parametros' => ['paginacao' => ['quantidadeDePaginas' => $pages]]], 200);
    }

    private static function p12(): string
    {
        static $p12 = null;
        if ($p12 === null) {
            $config = ['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA];
            $key = openssl_pkey_new($config);
            $x509 = openssl_csr_sign(openssl_csr_new(['commonName' => 'orvya-teste-efi'], $key, $config), null, $key, 900, $config);
            openssl_pkcs12_export($x509, $p12, $key, '');
        }

        return $p12;
    }

    /** @return array{client: ApiClient, user: User, tenant: Tenant, account: FinancialAccount, base: string, token: string} */
    private function office(string $environment = 'SANDBOX'): array
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));
        $account = FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail();
        $token = Crypto::token(24);
        $data = ['chargeEnabled' => true, 'chargeProvider' => 'EFI', 'chargeEnvironment' => $environment, 'chargeWebhookTokenHash' => Crypto::sha256($token)];
        if ($environment !== 'SIMULATED') {
            $data['chargeCredentialsEnc'] = app(EfiService::class)->seal($account->id, $t['tenant']->id, ['clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET, 'notificationToken' => $token]);
        }
        FinancialAccount::admin()->where('id', $account->id)->update($data);

        return $t + ['account' => self::account($account->id), 'base' => "/financial/efi/{$account->id}", 'token' => $token];
    }

    private static function account(string $id): FinancialAccount
    {
        return FinancialAccount::admin()->where('id', $id)->firstOrFail();
    }

    /** Escritório com o certificado já enviado. */
    private function officeWithCertificate(): array
    {
        $t = $this->office();
        $t['client']->upload("{$t['base']}/certificate", 'file', self::p12(), 'cert.p12')->assertStatus(200);
        $this->pixCalls = [];
        $t['account'] = self::account($t['account']->id);

        return $t;
    }

    private static function received(string $id, string $value, int $secondsAgo): array
    {
        return ['endToEndId' => $id, 'valor' => $value, 'horario' => gmdate('Y-m-d\TH:i:s.000\Z', time() - $secondsAgo)];
    }
}
