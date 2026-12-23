<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\Alert;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Models\Tenant;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Subscription\ReconcileService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use ReflectionMethod;
use Tests\TestCase;

require_once __DIR__.'/AsaasFixtures.php';

/** Como o provedor de verdade pode fazer: a cobrança removida some da lista e só aparece na consulta pelo código. */
class ProvedorSemRemovidas extends SimulatedAsaasGateway
{
    /** @var list<string> contas consultadas */
    public static array $consultadas = [];

    public function listPayments(array $filter): array
    {
        self::$consultadas[] = $this->scope;

        return array_values(array_filter(parent::listPayments($filter), static fn ($p) => empty($p['deleted'])));
    }
}

class AsaasSemRemovidas extends AsaasService
{
    public function simulatedForAccount(string $accountId): SimulatedAsaasGateway
    {
        return new ProvedorSemRemovidas(Redis::connection(), $this->ns().":acct:$accountId", config('orvya.app_url').'/app/financial');
    }
}

/** Conferência das cobranças que os escritórios emitem. */
class ReguaConferenciaEscritoriosTest extends TestCase
{
    use AsaasFixtures;

    /** @var list<string> */
    private array $contas = [];

    private function escritorio(): array
    {
        $t = $this->tenantWithCharge();
        $this->contas[] = $t['account']->id;
        $this->giveDocument($t);
        $this->connectSimulated($t);

        return $t;
    }

    private function emitir(array $t): string
    {
        return $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
    }

    private function provedor(array $t): SimulatedAsaasGateway
    {
        return app(AsaasService::class)->simulatedForAccount($t['account']->id);
    }

    private function conferir(): ReconciliationRun
    {
        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        app(SettingsService::class)->remove('billing.reconcile');
        // Contas que outros testes deixaram, sem credencial de verdade, não entram nesta conferência.
        FinancialAccount::admin()->whereNotIn('id', $this->contas)->where('chargeEnabled', true)->update(['chargeEnabled' => false]);

        return app(ReconcileService::class)->run('TENANTS');
    }

    /** @return list<string> */
    private function casos(array $t): array
    {
        return ReconciliationItem::admin()->where('tenantId', $t['tenant']->id)->orderBy('createdAt')->get()->map(static fn ($i) => "{$i->type} {$i->status}")->all();
    }

    public function test_boleto_cancelado_e_emitido_de_novo_nao_vira_divergencia(): void
    {
        $t = $this->escritorio();
        $antigo = $this->emitir($t);
        $t['client']->del("/financial/entries/{$t['entry']->id}/charge")->assertSuccessful();
        $novo = $this->emitir($t);
        $this->assertNotSame($antigo, $novo);
        // Divergência falsa gravada por uma conferência antiga: encerra sozinha.
        $run = ReconciliationRun::admin()->create(['scope' => 'TENANTS', 'status' => 'DONE', 'finishedAt' => Carbon::now(), 'totals' => ['open' => 1]]);
        ReconciliationItem::admin()->create(['runId' => $run->id, 'tenantId' => $t['tenant']->id, 'type' => 'STATUS_MISMATCH', 'asaasPaymentId' => $antigo, 'localRef' => $t['entry']->id, 'status' => 'OPEN']);
        $this->conferir();
        $this->conferir();
        $this->assertSame(['STATUS_MISMATCH AUTO_FIXED'], $this->casos($t));
        $this->assertSame(0, $run->fresh()->totals['open']);
        $this->assertSame([$novo, 'PENDING'], array_values(FinancialEntry::admin()->findOrFail($t['entry']->id)->only(['chargeExternalId', 'chargeStatus'])));
    }

    public function test_boleto_antigo_pago_avisa_o_escritorio_uma_vez(): void
    {
        $t = $this->escritorio();
        $antigo = $this->emitir($t);
        $t['client']->del("/financial/entries/{$t['entry']->id}/charge")->assertSuccessful();
        $this->emitir($t);
        // O cliente pagou o que já tinha recebido, e o aviso do provedor se perdeu.
        $gw = $this->provedor($t);
        $pago = ['deleted' => false, 'status' => 'RECEIVED', 'paymentDate' => self::todaySP()] + $gw->getPayment($antigo);
        (new ReflectionMethod(SimulatedAsaasGateway::class, 'write'))->invoke($gw, 'payment', $antigo, $pago);
        $this->conferir();
        $this->conferir();
        $this->assertSame([], $this->casos($t));
        $avisos = Alert::admin()->where('tenantId', $t['tenant']->id)->where('title', 'like', 'Boleto pago sem baixa%')->count();
        $this->assertSame(1, $avisos);
        $this->assertFalse(FinancialEntry::admin()->findOrFail($t['entry']->id)->settled);
    }

    public function test_cancelamento_no_provedor_com_o_aviso_perdido_e_aplicado(): void
    {
        foreach ([AsaasService::class, AsaasSemRemovidas::class] as $servico) {
            if ($servico !== AsaasService::class) {
                $this->app->instance(AsaasService::class, $this->app->make($servico));
            }
            $t = $this->escritorio();
            $id = $this->emitir($t);
            $this->provedor($t)->deletePayment($id);
            $this->conferir();
            $this->assertSame('CANCELED', FinancialEntry::admin()->findOrFail($t['entry']->id)->chargeStatus, $servico);
            $this->assertSame(['STATUS_MISMATCH AUTO_FIXED'], $this->casos($t), $servico);
            $this->conferir();
            $this->assertCount(1, $this->casos($t), $servico);
        }
    }

    public function test_conta_que_o_provedor_nao_respondeu_aparece_no_resultado_e_a_avulsa_e_contada(): void
    {
        $t = $this->escritorio();
        $fora = $this->escritorio();
        FinancialAccount::admin()->where('id', $fora['account']->id)->update(['chargeEnvironment' => 'SANDBOX', 'chargeCredentialsEnc' => null, 'name' => 'Conta sem resposta']);
        $id = $this->emitir($t);
        $this->provedor($t)->mutateSilently($id, ['status' => 'RECEIVED', 'paymentDate' => self::todaySP()]);
        $this->provedor($t)->createPayment(['customer' => $this->provedor($t)->getPayment($id)['customer'], 'billingType' => 'PIX', 'value' => 50, 'dueDate' => self::todaySP(), 'externalReference' => 'charge:avulsa-'.self::uid()]);
        $run = $this->conferir();
        $this->assertSame('DONE_WITH_ERRORS', $run->status);
        $this->assertSame('1 conta não foi conferida, porque a consulta ao provedor falhou: Conta sem resposta ('.$fora['tenant']->name.').', $run->error);
        $this->assertSame([1, 1], [$run->totals['checked'], $run->totals['skipped']]);
        // As outras contas são conferidas do mesmo jeito.
        $this->assertTrue(FinancialEntry::admin()->findOrFail($t['entry']->id)->settled);
    }

    public function test_escritorio_excluido_fica_fora(): void
    {
        $this->app->instance(AsaasService::class, $this->app->make(AsaasSemRemovidas::class));
        $t = $this->escritorio();
        $id = $this->emitir($t);
        $this->provedor($t)->deletePayment($id);
        Tenant::admin()->where('id', $t['tenant']->id)->update(['deletedAt' => Carbon::now()]);
        ProvedorSemRemovidas::$consultadas = [];
        $this->conferir();
        $this->assertSame([], array_filter(ProvedorSemRemovidas::$consultadas, static fn ($c) => str_contains($c, $t['account']->id)));
        $this->assertSame([], $this->casos($t));
    }
}
