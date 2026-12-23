<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Modules\Asaas\AsaasService;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Tests\TestCase;

/** Emissão da cobrança avulsa: a mesma solicitação repetida não gera outra cobrança, e a descrição leva as instruções da conta. */
class CobrancaAvulsaEmissaoTest extends TestCase
{
    use AsaasFixtures;

    /** @var array<string, array<string, mixed>> cobranças do provedor falso */
    private array $payments = [];

    /** @var array<string, int> respostas de erro por "MÉTODO caminho" */
    private array $failures = [];

    private int $posts = 0;

    /** Escritório com cliente e a conta credenciada no provedor de verdade, respondido por um Asaas falso em memória. */
    private function setupOffice(array $settings = []): array
    {
        $t = $this->office();
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Maria '.self::uid(), 'documents' => ['cpf' => self::cpf()], 'emails' => [['type' => 'PERSONAL', 'address' => 'maria-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS', 'chargeStatus' => 'ACTIVE', 'chargeEnvironment' => 'SANDBOX', 'chargeCredentialsEnc' => app(AsaasService::class)->encryptAccountKey($t['account']->id, $t['tenant']->id, '$aact_hmlg_teste'), 'chargeSettings' => json_encode($settings)]);
        Http::fake(function (HttpRequest $q) {
            $path = (string) preg_replace('#^/v3#', '', (string) parse_url($q->url(), PHP_URL_PATH));
            $isNew = $path === '/payments' && $q->method() === 'POST';
            if ($isNew) {
                $this->posts++;
            }
            $failure = $this->failures["{$q->method()} $path"] ?? null;
            // Recusa definitiva não grava nada; indisponibilidade depois de aceitar, sim.
            if ($failure === 400) {
                return Http::response(['errors' => [['code' => 'invalid_action', 'description' => 'Recusada.']]], 400);
            }
            if ($isNew) {
                $id = 'pay_'.$this->posts;
                $this->payments[$id] = array_merge($q->data(), ['id' => $id, 'status' => 'PENDING', 'deleted' => false]);

                return $failure ? Http::response([], $failure) : Http::response($this->payments[$id]);
            }
            if ($failure) {
                return Http::response([], $failure);
            }
            if ($path === '/customers') {
                return Http::response(['id' => 'cus_1']);
            }
            if ($path === '/payments') {
                $ref = $q->data()['externalReference'] ?? null;

                return Http::response(['data' => array_values(array_filter($this->payments, static fn ($p) => ! $p['deleted'] && ($ref === null || $p['externalReference'] === $ref))), 'hasMore' => false]);
            }
            if (preg_match('#^/payments/(pay_\d+)$#', $path, $m) && isset($this->payments[$m[1]])) {
                return Http::response($this->payments[$m[1]]);
            }

            return Http::response(['id' => 'cus_1']);
        });

        return $t;
    }

    private static function body(array $t, array $extra = []): array
    {
        return $extra + ['accountId' => $t['account']->id, 'contactId' => $t['contact']->id, 'billingType' => 'BOLETO', 'value' => '150.00', 'dueDate' => self::addDays(self::todaySP(), 5), 'description' => 'Honorários de consulta'];
    }

    public function test_mesma_solicitacao_repetida_devolve_a_mesma_cobranca(): void
    {
        $t = $this->setupOffice();
        $key = ['Idempotency-Key' => (string) Str::uuid()];
        $a = $t['client']->post('/financial/charges', self::body($t), $key)->assertStatus(201);
        $b = $t['client']->post('/financial/charges', self::body($t), $key)->assertStatus(201);
        $this->assertSame($a->json('id'), $b->json('id'));
        $this->assertSame($t['contact']->name, $b->json('customerName'));
        $this->assertSame(1, $this->posts);
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('action', 'financial.charge.create')->count());

        // Outra solicitação, ou um cliente antigo sem a chave, continua emitindo a sua.
        $t['client']->post('/financial/charges', self::body($t), ['Idempotency-Key' => (string) Str::uuid()])->assertStatus(201);
        $t['client']->post('/financial/charges', self::body($t))->assertStatus(201);
        $this->assertSame(3, $this->posts);
    }

    public function test_aceita_no_provedor_com_a_resposta_perdida_e_encontrada_ao_tentar_de_novo(): void
    {
        $t = $this->setupOffice();
        $key = ['Idempotency-Key' => (string) Str::uuid()];
        $this->failures = ['POST /payments' => 503, 'GET /payments' => 503];
        $this->assertGreaterThanOrEqual(400, $t['client']->post('/financial/charges', self::body($t), $key)->status());
        // Sem conseguir consultar o provedor, não dá para saber se a primeira valeu: nada de emitir outra.
        $this->failures = ['GET /payments' => 503];
        $this->assertGreaterThanOrEqual(400, $t['client']->post('/financial/charges', self::body($t), $key)->status());
        $this->assertSame(1, $this->posts);

        $this->failures = [];
        $r = $t['client']->post('/financial/charges', self::body($t), $key)->assertStatus(201);
        $this->assertSame('pay_1', $r->json('id'));
        $this->assertSame(1, $this->posts);
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('action', 'financial.charge.create')->count());
    }

    public function test_carne_repetido_nao_gera_outro_carne(): void
    {
        $t = $this->setupOffice();
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => false]);
        $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/connect", ['provider' => 'EFI', 'environment' => 'SIMULATED'])->assertStatus(200);
        $key = ['Idempotency-Key' => (string) Str::uuid()];
        $body = self::body($t, ['billingType' => 'CARNET', 'value' => '90.00', 'installmentCount' => 3]);
        $a = $t['client']->post('/financial/charges', $body, $key)->assertStatus(201);
        $this->assertSame($a->json('installment'), $t['client']->post('/financial/charges', $body, $key)->assertStatus(201)->json('installment'));
        $this->assertSame(1, $t['client']->get("/financial/charges?accountId={$t['account']->id}")->json('total'));
    }

    public function test_recusada_pelo_provedor_pode_ser_tentada_de_novo(): void
    {
        $t = $this->setupOffice();
        $key = ['Idempotency-Key' => (string) Str::uuid()];
        $this->failures = ['POST /payments' => 400];
        $t['client']->post('/financial/charges', self::body($t), $key)->assertStatus(422);
        $this->failures = [];
        $t['client']->post('/financial/charges', self::body($t), $key)->assertStatus(201);
        $this->assertCount(1, $this->payments);
    }

    public function test_mesma_chave_com_outros_dados_e_recusada(): void
    {
        $t = $this->setupOffice();
        $key = ['Idempotency-Key' => (string) Str::uuid()];
        $t['client']->post('/financial/charges', self::body($t), $key)->assertStatus(201);
        $r = $t['client']->post('/financial/charges', self::body($t, ['value' => '200.00']), $key)->assertStatus(409);
        $this->assertSame('REQUEST_INTENT_CONFLICT', $r->json('error.code'));
        $t['client']->post('/financial/charges', self::body($t), ['Idempotency-Key' => 'nao-e-uuid'])->assertStatus(422);
        $this->assertSame(1, $this->posts);
    }

    public function test_repetida_enquanto_a_primeira_ainda_emite_espera(): void
    {
        $t = $this->setupOffice();
        $key = (string) Str::uuid();
        $second = null;
        $body = self::body($t);
        // A segunda chega no meio da primeira, durante a chamada ao provedor.
        $this->beforePost(function () use ($t, $body, $key, &$second) {
            $second = $t['client']->post('/financial/charges', $body, ['Idempotency-Key' => $key]);
        });
        $t['client']->post('/financial/charges', $body, ['Idempotency-Key' => $key])->assertStatus(201);
        $this->assertSame(['CHARGE_IN_PROGRESS', 409], [$second?->json('error.code'), $second?->status()]);
        $this->assertSame(1, $this->posts);
        $this->assertSame([], Redis::connection()->keys("*lock:charge:{$t['tenant']->id}:*"));
    }

    public function test_instrucoes_da_conta_entram_na_descricao_da_avulsa_e_do_carne(): void
    {
        $t = $this->setupOffice(['instructions' => 'Não receber após 30 dias.']);
        $t['client']->post('/financial/charges', self::body($t))->assertStatus(201)->assertJsonPath('description', 'Honorários de consulta — Não receber após 30 dias.');
        $t['client']->post('/financial/charges', self::body($t, ['description' => null]))->assertStatus(201)->assertJsonPath('description', 'Não receber após 30 dias.');
        // Replicada de outra cobrança, a descrição já traz as instruções.
        $t['client']->post('/financial/charges', self::body($t, ['description' => 'Acordo — Não receber após 30 dias.']))->assertStatus(201)->assertJsonPath('description', 'Acordo — Não receber após 30 dias.');

        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => false]);
        $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/connect", ['provider' => 'EFI', 'environment' => 'SIMULATED'])->assertStatus(200);
        $t['client']->post('/financial/charges', self::body($t, ['billingType' => 'CARNET', 'installmentCount' => 2, 'description' => 'Acordo']))->assertStatus(201)->assertJsonPath('description', 'Parcela 1 de 2. Acordo — Não receber após 30 dias.');
    }

    private function beforePost(callable $fn): void
    {
        $done = false;
        Http::globalRequestMiddleware(function ($request) use ($fn, &$done) {
            if (! $done && $request->getMethod() === 'POST' && str_ends_with($request->getUri()->getPath(), '/payments')) {
                $done = true;
                $fn();
            }

            return $request;
        });
    }
}
