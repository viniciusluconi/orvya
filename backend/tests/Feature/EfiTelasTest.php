<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Services\SettingsService;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\GlobalSetting;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiPixClient;
use App\Modules\Subscription\ReconcileService;
use App\Modules\Tenants\TenantProvisioningService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Casos de efi.api.test.ts que passam por telas de outros módulos, com o gateway real da Efí contra o EfiFake:
 * cancelamento e simulação pelo lançamento, conciliação noturna dos escritórios, painel do carnê e a lista de contas
 * de cobrança no Super Admin. Nenhuma chamada sai para a Efí.
 */
class EfiTelasTest extends TestCase
{
    private EfiFake $efi;

    private mixed $reconcileSetting = null;

    protected function setUp(): void
    {
        parent::setUp();
        EfiClient::resetTokens();
        EfiPixClient::reset();
        EfiClient::$retryDelaysMs = [0, 0, 0];
        Http::preventStrayRequests();
        $this->efi = new EfiFake('https://cobrancas-h.api.efipay.com.br');
        $this->efi->install(['https://cobrancas.api.efipay.com.br']);
        $this->reconcileSetting = GlobalSetting::admin()->where('key', 'billing.reconcile')->value('value');
    }

    protected function tearDown(): void
    {
        $this->reconcileSetting === null
            ? GlobalSetting::admin()->where('key', 'billing.reconcile')->delete()
            : app(SettingsService::class)->set('billing.reconcile', $this->reconcileSetting);
        // A conciliação dos escritórios percorre todas as contas credenciadas: as deste teste saem dela no fim.
        FinancialAccount::admin()->whereIn('id', $this->accounts)->update(['chargeEnabled' => false]);
        parent::tearDown();
    }

    /** @var list<string> */
    private array $accounts = [];

    private static function addDays(int $n): string
    {
        return Carbon::now('America/Sao_Paulo')->addDays($n)->format('Y-m-d');
    }

    /** Escritório com cliente, lançamento de entrada e a conta padrão credenciada na Efí (homologação) pela tela. */
    private function office(string $environment = 'SANDBOX'): array
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));
        $t['account'] = FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail();
        $this->accounts[] = $t['account']->id;
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => ['cpf' => '52998224725'], 'emails' => [['type' => 'PERSONAL', 'address' => 'cli-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        $t['category'] = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/connect", ['provider' => 'EFI', 'environment' => $environment, 'clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET])->assertStatus(200);

        return $t;
    }

    private function entry(array $t, string $value = '1500.00'): FinancialEntry
    {
        return FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse(self::addDays(5).'T00:00:00Z')->utc(), 'description' => 'Honorários Efí '.self::uid(), 'value' => $value, 'categoryId' => $t['category']->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id]);
    }

    /** @return list<string> */
    private function calls(string $method, string $pattern): array
    {
        return array_values(array_filter(array_map(static fn ($r) => $r['method'].' '.$r['path'], $this->efi->requests), static fn ($r) => str_starts_with($r, "$method ") && preg_match($pattern, substr($r, strlen($method) + 1))));
    }

    public function test_cancela_e_simula_pelo_lancamento(): void
    {
        $t = $this->office();
        $entry = $this->entry($t);
        $charge = $t['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO']);
        $charge->assertStatus(201);
        $chargeId = $charge->json('chargeExternalId');

        // Cancelamento pelo lançamento: vai à Efí e marca o lançamento, sem apagar a referência.
        $t['client']->del("/financial/entries/{$entry->id}/charge")->assertStatus(204);
        $this->assertSame(["PUT /v1/charge/$chargeId/cancel"], $this->calls('PUT', '#/cancel$#'));
        $canceled = FinancialEntry::admin()->findOrFail($entry->id);
        $this->assertSame([$chargeId, 'CANCELED', false], [$canceled->chargeExternalId, $canceled->chargeStatus, $canceled->settled]);
        $this->assertSame(1, AuditLog::admin()->where('action', 'financial.charge.cancel')->where('entityId', $entry->id)->count());
        $t['client']->del("/financial/entries/{$entry->id}/charge")->assertStatus(404);

        // Simulação em homologação: a baixa manual na Efí e o estado aplicado na hora, sem esperar a notificação.
        $other = $this->entry($t, '200.00');
        $second = $t['client']->post("/financial/entries/{$other->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $t['client']->post("/financial/entries/{$other->id}/charge/simulate-payment", ['event' => 'PAYMENT_OVERDUE'])->assertStatus(422)->assertJsonPath('error.code', 'CHARGE_UNSUPPORTED');
        $paid = $t['client']->post("/financial/entries/{$other->id}/charge/simulate-payment", ['event' => 'PAYMENT_RECEIVED']);
        $paid->assertOk();
        $this->assertSame(["PUT /v1/charge/$second/settle"], $this->calls('PUT', '#/settle$#'));
        $settled = FinancialEntry::admin()->findOrFail($other->id);
        $this->assertTrue($settled->settled);
        // A baixa manual da Efí (`settle`) é o recebimento fora do boleto, como o RECEIVED_IN_CASH do Asaas.
        $this->assertSame('RECEIVED_IN_CASH', $settled->chargeStatus);
        $this->assertSame(1, AuditLog::admin()->where('action', 'financial.charge.simulate')->where('entityId', $other->id)->count());
        $t['client']->del("/financial/entries/{$other->id}/charge")->assertStatus(409)->assertJsonPath('error.code', 'CHARGE_ALREADY_PAID');

        // Em produção não há simulação.
        $prod = $this->office('PRODUCTION');
        $prodEntry = $this->entry($prod);
        $prod['client']->post("/financial/entries/{$prodEntry->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $prod['client']->post("/financial/entries/{$prodEntry->id}/charge/simulate-payment", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(409)->assertJsonPath('error.code', 'NOT_SANDBOX');
    }

    public function test_conciliacao_noturna_aplica_o_estado_da_efi_e_abre_divergencia_sem_correcao_automatica(): void
    {
        $t = $this->office();
        $entry = $this->entry($t);
        $chargeId = (int) $t['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        // Pago na Efí sem que a notificação chegasse.
        $this->efi->transition($chargeId, 'paid', ['received_by_bank_at' => self::addDays(0), 'value' => 150000]);
        $items = fn (string $runId) => ReconciliationItem::admin()->where('runId', $runId)->where('tenantId', $t['tenant']->id)->get();
        // Uma rodada interrompida (verificação cancelada) não muda este teste: a conciliação que ela deixou em andamento
        // é encerrada, como nos demais testes que iniciam uma conciliação, e a correção automática volta ao padrão.
        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        app(SettingsService::class)->remove('billing.reconcile');

        // Contas que outros testes deixaram, sem credencial de verdade, não entram nesta conferência.
        FinancialAccount::admin()->whereNotIn('id', $this->accounts)->where('chargeEnabled', true)->update(['chargeEnabled' => false]);

        $run = app(ReconcileService::class)->run('TENANTS');
        $this->assertSame('DONE', $run->fresh()->status, (string) $run->fresh()->error);
        $fixed = $items($run->id);
        $this->assertCount(1, $fixed);
        $this->assertSame(['STATUS_MISMATCH', 'AUTO_FIXED', (string) $chargeId, $entry->id], [$fixed[0]->type, $fixed[0]->status, $fixed[0]->asaasPaymentId, $fixed[0]->localRef]);
        $this->assertSame($t['account']->id, $fixed[0]->remoteSnapshot['accountId']);
        $after = FinancialEntry::admin()->findOrFail($entry->id);
        $this->assertTrue($after->settled);
        $this->assertSame('RECEIVED', $after->chargeStatus);
        // Rodar de novo não encontra divergência.
        $this->assertCount(0, $items(app(ReconcileService::class)->run('TENANTS')->id));

        // Sem correção automática a divergência fica aberta, e o Super Admin aplica o estado do provedor pelo painel.
        app(SettingsService::class)->set('billing.reconcile', ['autoFix' => false]);
        $late = $this->entry($t, '300.00');
        $lateId = (int) $t['client']->post("/financial/entries/{$late->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $this->efi->transition($lateId, 'paid', ['received_by_bank_at' => self::addDays(0), 'value' => 30000]);
        $sa = $this->createSuperAdmin();
        $started = $sa['client']->post('/superadmin/billing/reconciliation/runs', ['scope' => 'TENANTS']);
        $started->assertSuccessful();
        $runId = $started->json('id');
        // A execução sai da requisição pela fila; o worker a conclui.
        app(ReconcileService::class)->execute($runId, 'TENANTS');
        $this->assertSame('DONE', ReconciliationRun::admin()->findOrFail($runId)->status);
        $open = $items($runId)->firstWhere('localRef', $late->id);
        $this->assertSame('OPEN', $open->status);
        $this->assertFalse(FinancialEntry::admin()->findOrFail($late->id)->settled);
        $listed = $sa['client']->get('/superadmin/billing/reconciliation/items?'.http_build_query(['runId' => $runId]))->assertOk();
        $this->assertContains($open->id, array_column($listed->json('data'), 'id'));
        $sa['client']->post("/superadmin/billing/reconciliation/items/{$open->id}/resolve", ['action' => 'APPLY_REMOTE', 'note' => 'Pago na Efí'])->assertOk()->assertJsonPath('status', 'APPLIED');
        $this->assertTrue(FinancialEntry::admin()->findOrFail($late->id)->settled);
        $sa['client']->post("/superadmin/billing/reconciliation/items/{$open->id}/resolve", ['action' => 'IGNORE'])->assertStatus(409)->assertJsonPath('error.code', 'ALREADY_RESOLVED');
    }

    public function test_painel_do_carne_com_o_gateway_real(): void
    {
        $t = $this->office();
        $a = $t['account']->id;
        $t['client']->post('/financial/charges', ['accountId' => $a, 'contactId' => $t['contact']->id, 'billingType' => 'CARNET', 'value' => '90.00', 'installmentCount' => 3, 'dueDate' => self::addDays(5), 'interestPct' => 2, 'fine' => ['type' => 'PERCENTAGE', 'value' => 2], 'discount' => ['type' => 'PERCENTAGE', 'value' => 0, 'dueDateLimitDays' => 0], 'description' => 'Acordo em 3 parcelas'])->assertStatus(201);
        $this->assertCount(1, $this->calls('POST', '#^/v1/carnet$#'));
        $carnetId = array_key_first($this->efi->carnets);

        $panel = $t['client']->get("/financial/charges/carnets/$carnetId?accountId=$a");
        $panel->assertOk();
        $this->assertSame(['EFI', 3, 'UP_TO_DATE', 0], [$panel->json('provider'), $panel->json('parcelsCount'), $panel->json('status'), $panel->json('paid')]);
        $this->assertSame(self::addDays(5), $panel->json('nextDueDate'));
        $t['client']->post("/financial/charges/carnets/$carnetId/notes", ['accountId' => $a, 'description' => 'Cliente pediu boleto por e-mail'])->assertOk();
        $this->assertCount(1, $this->calls('POST', "#^/v1/carnet/$carnetId/history$#"));
        $this->assertTrue($t['client']->post("/financial/charges/carnets/$carnetId/resend", ['accountId' => $a, 'email' => 'cliente@teste.local'])->assertOk()->json('sent'));
        $this->assertSame([['carnet' => $carnetId, 'email' => 'cliente@teste.local']], $this->efi->resends);

        $canceled = $t['client']->post("/financial/charges/carnets/$carnetId/cancel", ['accountId' => $a]);
        $canceled->assertOk()->assertJsonPath('status', 'CANCELED');
        $this->assertCount(1, $this->calls('PUT', "#^/v1/carnet/$carnetId/cancel$#"));
        $t['client']->post("/financial/charges/carnets/$carnetId/cancel", ['accountId' => $a])->assertStatus(409)->assertJsonPath('error.code', 'CHARGE_NOT_REMOVABLE');
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('action', 'financial.charge.carnet.cancel')->where('entityId', "carnet:$carnetId")->count());
        // Outro escritório não abre o carnê pela própria conta.
        $other = $this->createTenantWithOwner();
        $other['client']->get("/financial/charges/carnets/$carnetId?accountId=$a")->assertStatus(404);
    }

    public function test_super_admin_lista_as_contas_efi_sem_expor_credenciais(): void
    {
        $t = $this->office();
        $sa = $this->createSuperAdmin();
        // O banco de testes acumula contas de outros testes: percorre as páginas em vez de supor a primeira.
        $row = null;
        $efi = null;
        for ($page = 1; $row === null; $page++) {
            $efi = $sa['client']->get("/superadmin/integrations/charges/tenants?provider=EFI&pageSize=100&page=$page");
            $efi->assertOk();
            $this->assertSame(['EFI'], array_values(array_unique(array_column($efi->json('data'), 'provider'))) ?: ['EFI'], 'só contas da Efí');
            $row = collect($efi->json('data'))->firstWhere('accountId', $t['account']->id);
            if ($row !== null || $page * 100 >= (int) $efi->json('total')) {
                break;
            }
        }
        $this->assertNotNull($row, 'A conta Efí do escritório aparece no painel.');
        $this->assertSame(['id' => $t['tenant']->id, 'name' => $t['tenant']->name], $row['tenant']);
        $this->assertSame(['EFI', 'SANDBOX'], [$row['provider'], $row['environment']]);
        $this->assertSame('••••'.substr(EfiFake::CLIENT_ID, -4), $row['keyMasked']);
        $this->assertStringNotContainsString(EfiFake::CLIENT_SECRET, $efi->getContent());
        $asaas = $sa['client']->get('/superadmin/integrations/charges/tenants?provider=ASAAS&pageSize=100')->assertOk();
        $this->assertNotContains('EFI', array_column($asaas->json('data'), 'provider'));
        $this->assertNotContains($t['account']->id, array_column($asaas->json('data'), 'accountId'));
        // Sem a área de integrações, o painel é recusado.
        $clients = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $clients['client']->get('/superadmin/integrations/charges/tenants?provider=EFI')->assertStatus(403);
    }
}
