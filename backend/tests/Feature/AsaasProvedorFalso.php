<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;

/**
 * Asaas em memória pelo Http::fake, com o que o gateway simulado não reproduz: um cadastro por chave de API (cliente,
 * cobrança e webhook de uma conta não existem na outra) e emissão que não deduplica a externalReference.
 */
trait AsaasProvedorFalso
{
    /** @var array<string, array{customers: array<string, array<string, mixed>>, payments: array<string, array<string, mixed>>, webhooks: array<string, array<string, mixed>>}> por chave */
    protected array $asaas = [];

    /** @var list<string> método e caminho, na ordem */
    protected array $asaasCalls = [];

    /** @var (callable(string, string, array<string, mixed>, string): mixed)|null resposta especial (nula: a normal) */
    protected $asaasHook = null;

    private bool $asaasInstalled = false;

    /** Pode ser chamado de novo no mesmo teste: o Laravel executa todos os fakes registrados, então só o primeiro vale. */
    protected function fakeAsaas(): void
    {
        if ($this->asaasInstalled) {
            return;
        }
        $this->asaasInstalled = true;
        Http::fake(function (HttpRequest $q) {
            $path = (string) preg_replace('#^/v3#', '', (string) parse_url($q->url(), PHP_URL_PATH));
            $method = $q->method();
            $key = $q->header('access_token')[0] ?? '';
            $this->asaasCalls[] = "$method $path";
            $db = &$this->asaas[$key];
            $db ??= ['customers' => [], 'payments' => [], 'webhooks' => []];
            $body = $method === 'GET' ? [] : (array) $q->data();
            if ($this->asaasHook) {
                $special = ($this->asaasHook)($method, $path, $body, $key);
                if ($special !== null) {
                    return $special;
                }
            }
            if ($path === '/finance/balance') {
                return Http::response(['balance' => 10]);
            }
            if ($path === '/wallets/') {
                return Http::response(['data' => [['id' => 'wal_'.md5($key)]]]);
            }
            if (! preg_match('#^/(customers|payments|webhooks)(?:/([^/]+))?(?:/(\w+))?$#', $path, $m)) {
                return Http::response('{}', 404);
            }
            [, $kind, $id, $sub] = $m + [2 => '', 3 => ''];
            if ($id === '') {
                if ($method === 'POST') {
                    $new = ['customers' => 'cus_', 'payments' => 'pay_', 'webhooks' => 'wh_'][$kind].self::uid();
                    $row = $body + ['deleted' => false] + ($kind === 'payments' ? ['status' => 'PENDING', 'invoiceUrl' => "https://www.asaas.com/i/$new", 'bankSlipUrl' => "https://www.asaas.com/b/$new"] : []);
                    if ($kind === 'payments' && ! isset($db['customers'][$row['customer'] ?? ''])) {
                        return Http::response(['errors' => [['code' => 'invalid_customer', 'description' => 'Customer inválido ou não informado.']]], 400);
                    }

                    return Http::response($db[$kind][$new] = ['id' => $new] + $row);
                }
                parse_str((string) parse_url($q->url(), PHP_URL_QUERY), $query);
                $rows = array_values(array_filter($db[$kind], static fn ($r) => empty($r['deleted']) && (! isset($query['externalReference']) || ($r['externalReference'] ?? null) === $query['externalReference'])));

                return Http::response(['data' => $rows, 'hasMore' => false]);
            }
            if ($sub === 'identificationField') {
                return Http::response(['identificationField' => str_repeat('1', 47)]);
            }
            if (! isset($db[$kind][$id]) || $sub !== '') {
                return Http::response('{}', 404);
            }
            if ($method === 'DELETE') {
                $db[$kind][$id]['deleted'] = true;
            } elseif ($method === 'PUT') {
                $db[$kind][$id] = $body + $db[$kind][$id];
            }

            return Http::response($db[$kind][$id]);
        });
    }

    /** Conta credenciada direto no banco, sem passar pela rota. */
    protected function credentialAsaas(array $t, string $key = '$aact_hmlg_a', string $env = 'SANDBOX', array $settings = ['registerFees' => false]): void
    {
        FinancialAccount::admin()->where('id', $t['account']->id)->update([
            'chargeEnabled' => true, 'chargeProvider' => 'ASAAS', 'chargeStatus' => 'ACTIVE', 'chargeEnvironment' => $env, 'chargeSettings' => json_encode($settings),
            'chargeCredentialsEnc' => app(AsaasService::class)->encryptAccountKey($t['account']->id, $t['tenant']->id, $key),
        ]);
    }

    /** Evento do provedor pelo pipeline; devolve a situação em que ele terminou. */
    protected function asaasEvent(array $t, string $event, array $payment, ?string $dateCreated = null, ?string $accountId = null): string
    {
        $payload = TenantAsaasService::simulatedPayload($event, $payment);
        if ($dateCreated !== null) {
            $payload['dateCreated'] = $dateCreated;
        }
        $id = app(WebhooksService::class)->ingest(['scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => $accountId ?? $t['account']->id, 'payload' => $payload], ['inline' => 'await'])['id'];

        return WebhookEvent::admin()->findOrFail($id)->status;
    }
}
