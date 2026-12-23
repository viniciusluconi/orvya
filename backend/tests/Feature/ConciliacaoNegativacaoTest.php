<?php

namespace Tests\Feature;

use App\Models\FinancialEntry;
use App\Models\ReconciliationItem;
use App\Modules\Subscription\ReconcileService;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Conciliação das cobranças em negativação e recuperadas por ela (02-T1-23), nas contas credenciadas antes de o evento ser assinado. */
class ConciliacaoNegativacaoTest extends TestCase
{
    use AsaasFixtures;
    use AsaasProvedorFalso;

    private const CHAVE = '$aact_hmlg_a';

    /** Lançamento com a cobrança em uma situação aqui e em outra no provedor. */
    private function charged(string $local, string $remote): array
    {
        $t = $this->tenantWithCharge();
        $this->credentialAsaas($t);
        $this->fakeAsaas();
        $id = 'pay_'.self::uid();
        $due = self::addDays(self::todaySP(), -90);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeProvider' => 'ASAAS', 'chargeExternalId' => $id, 'chargeStatus' => $local, 'dueDate' => $due]);
        $this->asaas[self::CHAVE] = ['customers' => [], 'webhooks' => [], 'payments' => [$id => ['id' => $id, 'status' => $remote, 'value' => 1500, 'netValue' => 1400, 'billingType' => 'BOLETO', 'dueDate' => $due, 'paymentDate' => '2026-12-15', 'externalReference' => "entry:{$t['entry']->id}", 'deleted' => false]]];

        return [$t, $id];
    }

    private function entry(array $t): FinancialEntry
    {
        return FinancialEntry::admin()->findOrFail($t['entry']->id);
    }

    /** Situações das divergências do escritório nesta execução. @return list<string> */
    private function reconcile(array $t): array
    {
        $run = app(ReconcileService::class)->run('TENANTS');

        return ReconciliationItem::admin()->where('runId', $run->id)->where('tenantId', $t['tenant']->id)->pluck('status')->all();
    }

    public function test_recuperada_da_baixa_inclusive_a_que_ja_estava_marcada_sem_baixa(): void
    {
        foreach (['OVERDUE', 'DUNNING_REQUESTED', 'DUNNING_RECEIVED'] as $local) {
            [$t] = $this->charged($local, 'DUNNING_RECEIVED');
            $this->assertSame(['AUTO_FIXED'], $this->reconcile($t), $local);
            $e = $this->entry($t);
            $this->assertSame([true, 'DUNNING_RECEIVED', '2026-12-15'], [$e->settled, $e->chargeStatus, $e->settledAt?->format('Y-m-d')], $local);
            // Na noite seguinte não há mais o que corrigir.
            $this->assertSame([], $this->reconcile($t), $local);
        }
    }

    public function test_em_negativacao_continua_acompanhada_fora_da_janela_da_listagem(): void
    {
        [$t, $id] = $this->charged('OVERDUE', 'DUNNING_REQUESTED');
        $this->assertSame(['AUTO_FIXED'], $this->reconcile($t));
        $this->assertSame([false, 'DUNNING_REQUESTED'], [$this->entry($t)->settled, $this->entry($t)->chargeStatus]);

        // Meses depois ela não vem mais na listagem.
        $this->asaasHook = static fn (string $method, string $path) => $method === 'GET' && $path === '/payments' ? Http::response(['data' => [], 'hasMore' => false]) : null;
        $this->assertSame([], $this->reconcile($t));
        $this->asaas[self::CHAVE]['payments'][$id]['status'] = 'DUNNING_RECEIVED';
        $this->assertSame(['AUTO_FIXED'], $this->reconcile($t));
        $this->assertTrue($this->entry($t)->settled);
    }

    public function test_lancamento_excluido_ou_com_outra_cobranca_nao_e_reaberto_pela_recuperada(): void
    {
        [$t] = $this->charged('DUNNING_RECEIVED', 'DUNNING_RECEIVED');
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['deletedAt' => now()]);
        $this->assertSame([], $this->reconcile($t));
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['deletedAt' => null, 'chargeExternalId' => 'pay_outra']);
        $this->assertSame([], $this->reconcile($t));
        $this->assertFalse($this->entry($t)->settled);
    }
}
