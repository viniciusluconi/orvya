<?php

namespace Tests\Feature;

use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Modules\Subscription\DunningService;
use App\Modules\Subscription\MetricsService;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/**
 * Reativação pelo Super Admin: devolve o acesso que a suspensão tirou, e nunca mais do que isso. Não há acesso a plano
 * pago sem fatura, sem prazo e sem régua, nem cancelamento agendado que some sem aviso.
 */
class ReguaReativacaoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    private const POLITICA = ['enabled' => true, 'overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60];

    private function suspender(array $t, string $motivo = 'OTHER'): void
    {
        $t['sa']['client']->post("/superadmin/tenants/{$t['tenant']->id}/suspend", ['reason' => $motivo, 'notify' => false])->assertOk();
    }

    private function reativar(array $t, array $campos = ['graceDays' => 0]): TestResponse
    {
        return $t['sa']['client']->post("/superadmin/tenants/{$t['tenant']->id}/reactivate", $campos);
    }

    private function emTeste(): array
    {
        return $this->trial('PROFISSIONAL') + ['sa' => $this->createSuperAdmin()];
    }

    public function test_quem_a_regua_suspendeu_volta_a_ser_suspenso_se_nao_pagar_depois_da_carencia(): void
    {
        $regua = app(DunningService::class);
        $regua->savePolicy(self::POLITICA);
        $t = $this->ativo();
        $this->vencer($this->renovacao($t)->id, 16);
        $regua->run();
        $this->assertSame(['SUSPENDED', 'SUSPENDED', 4], $this->situacao($t));
        OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->update(['status' => 'SENT']);

        $this->reativar($t, ['graceDays' => 7])->assertOk();
        $regua->run();
        $this->assertSame(['ACTIVE', 'ACTIVE'], array_slice($this->situacao($t), 0, 2));

        $this->tenantRow($t)->update(['dunningPausedUntil' => Carbon::now()->subMinute()]);
        $regua->run();
        $this->assertSame(['SUSPENDED', 'SUSPENDED', 4], $this->situacao($t));
        $this->assertSame(['dunning-suspended', 'dunning-suspended'], $this->emails($t, 'dunning%'));
    }

    public function test_reativado_por_versao_anterior_volta_a_regua_no_prazo(): void
    {
        $regua = app(DunningService::class);
        $regua->savePolicy(self::POLITICA);
        // Como a versão anterior deixava: escritório e assinatura ativos, com a etapa da suspensão e a fatura vencida.
        $reativado = function (int $dias): array {
            $t = $this->ativo();
            $this->vencer($this->renovacao($t)->id, $dias);
            $this->sub($t)->update(['status' => 'ACTIVE', 'dunningStage' => 4]);
            $this->tenantRow($t)->update(['status' => 'ACTIVE']);

            return $t;
        };
        $linha = fn (array $t) => collect($regua->list(['pageSize' => '100'])['data'])->firstWhere('tenant.id', $t['tenant']->id);
        $t = $reativado(20);
        $recente = $reativado(12);
        $pausado = $reativado(20);
        $this->tenantRow($pausado)->update(['dunningPausedUntil' => Carbon::now()->addDays(3)]);
        $this->assertSame(['Aviso de suspensão', 'Suspensão na próxima verificação'], [$linha($t)['stageLabel'], $linha($t)['nextAction']]);
        $this->assertSame('Suspensão em 3 dias', $linha($recente)['nextAction']);

        $regua->run();
        $this->assertSame(['SUSPENDED', 'SUSPENDED', 4], $this->situacao($t));
        $this->assertSame(['dunning-suspended'], $this->emails($t, 'dunning%'));
        $this->assertSame(['Suspenso', 'Cancelamento em 40 dias'], [$linha($t)['stageLabel'], $linha($t)['nextAction']]);
        $this->assertSame(['ACTIVE', 'ACTIVE'], array_slice($this->situacao($recente), 0, 2));
        $this->assertSame(['ACTIVE', 'ACTIVE'], array_slice($this->situacao($pausado), 0, 2));
        $regua->run();
        $this->assertSame(['dunning-suspended'], $this->emails($t, 'dunning%'));
    }

    public function test_reativar_quem_ja_nao_deve_nada_encerra_o_atraso(): void
    {
        app(DunningService::class)->savePolicy(self::POLITICA);
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 6);
        app(DunningService::class)->run();
        $this->suspender($t, 'ABUSE');
        $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/cancel", ['reason' => 'Dívida perdoada'])->assertOk();

        $this->reativar($t)->assertOk();
        $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
        $this->assertNull($this->sub($t)->pastDueSince);
    }

    public function test_escritorio_suspenso_no_teste_volta_ao_teste_com_o_mesmo_prazo(): void
    {
        $t = $this->emTeste();
        $fim = $this->tenantRow($t)->trialEndsAt;
        $this->suspender($t, 'ABUSE');
        $this->reativar($t)->assertOk();
        $this->assertSame(['TRIAL', 'TRIAL', 0], $this->situacao($t));
        $this->assertEquals($fim, $this->tenantRow($t)->trialEndsAt);

        // Com o teste vencido durante a suspensão, volta somente leitura, e o Super Admin pode renovar o teste.
        $this->suspender($t);
        $this->tenantRow($t)->update(['trialEndsAt' => Carbon::now()->subDay()]);
        $this->reativar($t)->assertOk();
        $this->assertSame('TRIAL', $this->tenantRow($t)->status);
        $t['client'] = $this->clientFor($t['user']->id, $t['tenant']->id);
        $this->assertSame('TENANT_READ_ONLY', $t['client']->post('/contacts', ['name' => 'Fulano', 'type' => 'PERSON'])->json('error.code'));
        $t['sa']['client']->post("/superadmin/tenants/{$t['tenant']->id}/trial-extension", ['days' => 7])->assertOk();
        $this->assertTrue($this->tenantRow($t)->trialEndsAt->isFuture());
    }

    public function test_cancelado_sem_dados_de_cobranca_nao_ganha_plano_pago_de_graca(): void
    {
        foreach (['tenants', 'subscriptions'] as $rota) {
            $t = $this->emTeste();
            $sa = $t['sa']['client'];
            $id = $rota === 'tenants' ? $t['tenant']->id : $this->sub($t)->id;
            $sa->post("/superadmin/subscriptions/{$this->sub($t)->id}/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertOk();

            $r = $sa->post("/superadmin/$rota/$id/reactivate", ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY'])->assertStatus(409);
            $this->assertSame('BILLING_CUSTOMER_REQUIRED', $r->json('error.code'), $rota);
            $this->assertStringContainsString('Enviar contratação', $r->json('error.message'));
            $this->assertSame(['CANCELED', 'CANCELED', 0], $this->situacao($t), $rota);
            $this->assertNotContains($t['tenant']->id, array_column(app(MetricsService::class)->paying(), 'tenantId'));

            // O caminho que a mensagem indica funciona: a contratação sai, e o acesso volta com o pagamento.
            $co = $sa->post("/superadmin/subscriptions/{$this->sub($t)->id}/checkout", $this->corpo())->assertOk();
            $this->pagar($this->fatura($co->json('invoice.id')));
            $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t), $rota);
        }
    }

    public function test_cancelado_volta_sem_cobranca_so_na_cortesia_e_no_plano_gratuito(): void
    {
        $gratis = $this->planoFixture('GRATIS', '0.00');
        foreach (['cortesia' => 'PROFISSIONAL', 'gratuito' => $gratis->code] as $caso => $plano) {
            $t = $this->emTeste();
            $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertOk();
            $this->sub($t)->update(['isComplimentary' => $caso === 'cortesia']);
            $this->reativar($t, ['planCode' => $plano, 'cycle' => 'MONTHLY'])->assertOk();
            $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t), $caso);
        }
    }

    public function test_contratacao_aguardando_pagamento_nao_libera_o_acesso(): void
    {
        $c = $this->escritorio() + ['sa' => $this->createSuperAdmin()];
        $c['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $this->assertSame('PAYMENT_REQUIRED', $this->tenantRow($c)->suspendedReason);
        $this->assertSame('CHECKOUT_PENDING', $this->reativar($c)->assertStatus(409)->json('error.code'));
        $this->assertSame(['PENDING_PAYMENT', 'SUSPENDED', 0], $this->situacao($c));

        // Suspenso à mão enquanto contratava durante o teste: volta ao teste, e a contratação segue de pé.
        $t = $this->emTeste();
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $this->suspender($t, 'ABUSE');
        $this->assertSame('CHECKOUT_PENDING', $this->reativar($t, ['planCode' => 'BUSINESS'])->assertStatus(409)->json('error.code'));
        $this->reativar($t)->assertOk();
        $this->assertSame(['PENDING_PAYMENT', 'TRIAL', 0], $this->situacao($t));
    }

    public function test_trocar_de_plano_ao_reativar_leva_o_valor_novo_ao_provedor(): void
    {
        $t = $this->ativo();
        $this->suspender($t);
        $this->reativar($t, ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertOk();
        $s = $this->sub($t);
        $this->assertEquals(419, (string) $s->contractedPrice);
        $this->assertEquals(419, $this->gateway()->getSubscription($s->asaasSubscriptionId)['value']);
    }

    public function test_reativar_suspenso_mantem_o_cancelamento_agendado(): void
    {
        $t = $this->ativo();
        $t['client']->post('/subscription/cancel', ['reason' => 'x'])->assertOk();
        $cancelAt = $this->sub($t)->cancelAt;
        $this->suspender($t);
        $r = $this->reativar($t)->assertOk();
        $this->assertSame('ACTIVE', $r->json('status'));
        $s = $this->sub($t);
        $this->assertEquals($cancelAt, $s->cancelAt);
        $this->assertSame('INACTIVE', $s->asaasStatus);
        $this->assertSame('INACTIVE', $this->gateway()->getSubscription($s->asaasSubscriptionId)['status']);
        // Trocar de plano religaria a recorrência de uma assinatura que vai ser cancelada.
        $this->suspender($t);
        $this->assertSame('CANCEL_SCHEDULED', $this->reativar($t, ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertStatus(409)->json('error.code'));

        $this->reativar($t)->assertOk();
        $this->sub($t)->update(['cancelAt' => Carbon::now()->subSecond()]);
        app(SubscriptionService::class)->applyScheduled();
        $this->assertSame(['CANCELED', 'CANCELED'], array_slice($this->situacao($t), 0, 2));
    }

    public function test_suspenso_em_plano_gratuito_nao_passa_a_plano_pago_sem_cobranca(): void
    {
        $gratis = $this->planoFixture('GRATIS', '0.00');
        $t = $this->emTeste();
        $this->tenantRow($t)->update(['status' => 'ACTIVE']);
        $this->sub($t)->update(['status' => 'ACTIVE', 'planId' => $gratis->id, 'contractedPrice' => '0.00']);
        $this->suspender($t);
        $this->assertSame('BILLING_CUSTOMER_REQUIRED', $this->reativar($t, ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY'])->assertStatus(409)->json('error.code'));
        $this->reativar($t)->assertOk();
        $this->assertSame([$gratis->id, 'ACTIVE'], [$this->sub($t)->planId, $this->tenantRow($t)->status]);
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
    }
}
