<?php

namespace Tests\Feature;

use App\Models\PlatformInvoice;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/AssinaturaFixtures.php';

/** Emissão sem resposta do provedor: a trava contra a segunda cobrança tem prazo e saída para o escritório. */
class AssinaturaEmissaoIncertaTest extends TestCase
{
    use AssinaturaFixtures;

    /** Contratação cuja criação não chegou ao provedor. */
    private function semEmissao(): array
    {
        $t = $this->trial();
        ProvedorRoteiro::$antes['createSubscription'][] = self::semRede();
        $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(502);
        $s = $this->sub($t);
        $this->assertSame(['PENDING_PAYMENT', 'VERIFYING', null], [$s->status, $s->asaasStatus, $s->asaasSubscriptionId]);

        return $t;
    }

    private function passar(array &$t, int $minutos): void
    {
        Carbon::setTestNow(Carbon::now()->addMinutes($minutos));
        $t['client'] = $this->clientFor($t['user']->id, $t['tenant']->id);
    }

    public function test_logo_depois_da_falha_a_trava_segura_e_a_mensagem_diz_o_que_fazer(): void
    {
        $t = $this->semEmissao();
        foreach ([$t['client']->post('/subscription/checkout', $this->corpo()), $t['client']->del('/subscription/checkout'), $t['client']->post('/subscription/cancel', ['reason' => 'x'])] as $r) {
            $r->assertStatus(409);
            $this->assertSame('ISSUANCE_VERIFYING', $r->json('error.code'));
            $this->assertStringContainsString('minutos', $r->json('error.message'));
            $this->assertStringNotContainsString('Verificar emissão', $r->json('error.message'));
        }
        $this->assertSame(1, count(array_keys(ProvedorRoteiro::$chamadas, 'createSubscription', true)));
    }

    public function test_depois_do_prazo_a_consulta_sem_resultado_libera_retomar(): void
    {
        $t = $this->semEmissao();
        $this->passar($t, 11);
        $r = $t['client']->post('/subscription/checkout', $this->corpo());
        $r->assertOk();
        $this->assertNotEmpty($r->json('invoice.invoiceUrl'));
        $this->assertSame('ACTIVE', $this->sub($t)->asaasStatus);
        $this->assertSame(1, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_depois_do_prazo_desistir_devolve_o_teste_e_permite_outro_plano(): void
    {
        $t = $this->semEmissao();
        $this->passar($t, 11);
        $t['client']->del('/subscription/checkout')->assertOk();
        $this->assertSame(['TRIAL', null], [$this->sub($t)->status, $this->sub($t)->asaasStatus]);
        $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'))->assertOk();
    }

    public function test_depois_do_prazo_cancelar_e_o_super_admin_tambem_saem(): void
    {
        $t = $this->semEmissao();
        $this->passar($t, 11);
        $t['client']->post('/subscription/cancel', ['reason' => 'x'])->assertOk();
        $this->assertSame('CANCELED', $this->sub($t)->status);

        Carbon::setTestNow();
        $t = $this->semEmissao();
        $this->passar($t, 11);
        $sa = $this->createSuperAdmin()['client'];
        $sa->post("/superadmin/subscriptions/{$this->sub($t)->id}/sync")->assertSuccessful();
        $this->assertNotNull($this->sub($t)->asaasSubscriptionId);
    }

    public function test_processo_interrompido_no_meio_e_contratacao_travada_antes_deste_controle_tambem_saem(): void
    {
        foreach ([['ISSUING', Carbon::now()->subMinutes(11)], ['VERIFYING', null]] as [$situacao, $desde]) {
            $t = $this->semEmissao();
            $this->sub($t)->update(['asaasStatus' => $situacao, 'lastAsaasOpAt' => $desde]);
            $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
            $this->assertNotNull($this->sub($t)->asaasSubscriptionId);
        }
        $t = $this->semEmissao();
        $this->sub($t)->update(['asaasStatus' => 'ISSUING', 'lastAsaasOpAt' => Carbon::now()->subMinute()]);
        $this->assertSame('ISSUANCE_VERIFYING', $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(409)->json('error.code'));
    }

    /** Só a consulta que respondeu é conclusiva: provedor fora do ar não libera uma segunda emissão. */
    public function test_consulta_que_falha_nao_libera_mesmo_depois_do_prazo(): void
    {
        $t = $this->semEmissao();
        $this->passar($t, 60);
        ProvedorRoteiro::$antes['findSubscription'] = [self::semRede(), self::semRede()];
        $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(502);
        $t['client']->del('/subscription/checkout')->assertStatus(502);
        $this->assertSame('VERIFYING', $this->sub($t)->asaasStatus);
        $this->assertSame(1, count(array_keys(ProvedorRoteiro::$chamadas, 'createSubscription', true)));
    }

    /** A resposta se perdeu, mas o aviso do provedor chegou: a recorrência existe e desistir precisa removê-la. */
    public function test_aviso_de_criacao_antes_da_retomada_nao_esconde_a_recorrencia(): void
    {
        $t = $this->trial();
        ProvedorRoteiro::$depois['createSubscription'][] = self::semRede();
        $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(502);
        $remota = $this->gateway()->findSubscriptionByExternalReference("sub:{$this->sub($t)->id}");
        app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'SUBSCRIPTION_CREATED', 'subscription' => $remota]], ['inline' => 'await']);

        $t['client']->del('/subscription/checkout')->assertOk();
        $this->assertSame('TRIAL', $this->sub($t)->status);
        $this->assertTrue($this->gateway()->getSubscription($remota['id'])['deleted'] ?? false, 'a recorrência não pode continuar viva no provedor');
    }

    public function test_contratacao_nova_nao_herda_a_situacao_da_recorrencia_que_acabou_de_remover(): void
    {
        $t = $this->ativo();
        $antiga = $this->sub($t)->asaasSubscriptionId;
        $this->sub($t)->update(['isComplimentary' => true, 'lastAsaasOpAt' => Carbon::now()]);
        $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'))->assertOk();
        $this->assertNotSame($antiga, $this->sub($t)->asaasSubscriptionId);
    }

    /** Recorrência esquecida no provedor (de uma tentativa dada como recusada): desistir a encontra e remove. */
    public function test_assinatura_esquecida_com_outro_valor_sai_na_desistencia(): void
    {
        $t = $this->trial();
        $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'))->assertOk();
        $s = $this->sub($t);
        $orfa = $s->asaasSubscriptionId;
        $s->update(['asaasSubscriptionId' => null, 'asaasStatus' => 'ISSUANCE_FAILED', 'status' => 'TRIAL']);
        PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->delete();

        $r = $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(409);
        $this->assertSame('REMOTE_SUBSCRIPTION_MISMATCH', $r->json('error.code'));
        $this->assertStringContainsString('Desista', $r->json('error.message'));
        $t['client']->del('/subscription/checkout')->assertOk();
        $this->assertTrue($this->gateway()->getSubscription($orfa)['deleted'] ?? false, 'a recorrência antiga foi removida do provedor');
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
    }

    /** A cancelada guarda o id da recorrência antiga: ele não pode esconder que a emissão nova está sem resposta. */
    public function test_reativar_assinatura_cancelada_sem_resposta_nao_emite_outra_em_seguida(): void
    {
        $t = $this->ativo();
        $id = $this->sub($t)->id;
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/subscriptions/$id/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertSuccessful();
        ProvedorRoteiro::$chamadas = [];
        ProvedorRoteiro::$antes['createSubscription'][] = self::semRede();
        $sa->post("/superadmin/subscriptions/$id/reactivate", [])->assertStatus(502);

        $this->assertSame('ISSUANCE_VERIFYING', $sa->post("/superadmin/subscriptions/$id/reactivate", [])->assertStatus(409)->json('error.code'));
        $this->assertSame('ISSUANCE_VERIFYING', $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(409)->json('error.code'));
        $this->assertSame(1, count(array_keys(ProvedorRoteiro::$chamadas, 'createSubscription', true)));

        $this->passar($t, 11);
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $this->assertSame(2, count(array_keys(ProvedorRoteiro::$chamadas, 'createSubscription', true)));
    }

    /** O provedor avisa a criação com atraso, quando a pessoa já desistiu: não há emissão a esperar. */
    public function test_aviso_de_criacao_depois_da_desistencia_nao_segura_a_nova_contratacao(): void
    {
        $avisar = function (array $t, array $remota): void {
            app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'SUBSCRIPTION_CREATED', 'subscription' => ['status' => 'ACTIVE'] + $remota]], ['inline' => 'await']);
            $this->assertSame([null, 'ACTIVE'], [$this->sub($t)->asaasSubscriptionId, $this->sub($t)->asaasStatus]);
        };
        $t = $this->trial();
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $remota = $this->remota($t);
        $t['client']->del('/subscription/checkout')->assertOk();
        $avisar($t, $remota);
        $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'))->assertOk();

        $t = $this->ativo();
        $id = $this->sub($t)->id;
        $t['sa']['client']->post("/superadmin/subscriptions/$id/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertSuccessful();
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $remota = $this->remota($t);
        $t['client']->del('/subscription/checkout')->assertOk();
        $avisar($t, $remota);
        $t['sa']['client']->post("/superadmin/subscriptions/$id/reactivate", [])->assertSuccessful();
        $this->assertSame('ACTIVE', $this->sub($t)->status);
    }

    /** O aviso atrasado da exclusão da recorrência antiga não apaga a espera da emissão que ainda está sem resposta. */
    public function test_exclusao_da_recorrencia_antiga_nao_libera_uma_segunda_emissao(): void
    {
        $t = $this->ativo();
        $antiga = $this->remota($t);
        $id = $this->sub($t)->id;
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/subscriptions/$id/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertSuccessful();
        ProvedorRoteiro::$chamadas = [];
        ProvedorRoteiro::$antes['createSubscription'][] = self::semRede();
        $sa->post("/superadmin/subscriptions/$id/reactivate", [])->assertStatus(502);
        $this->assertSame([$antiga['id'], 'VERIFYING'], [$this->sub($t)->asaasSubscriptionId, $this->sub($t)->asaasStatus]);

        $avisar = static fn (string $evento, string $status = 'INACTIVE') => app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => $evento, 'subscription' => ['status' => $status] + $antiga]], ['inline' => 'await']);
        foreach (['SUBSCRIPTION_UPDATED', 'SUBSCRIPTION_INACTIVATED', 'SUBSCRIPTION_DELETED'] as $evento) {
            $avisar($evento);
            $this->assertSame('VERIFYING', $this->sub($t)->asaasStatus, $evento);
        }
        $this->assertSame('ISSUANCE_VERIFYING', $sa->post("/superadmin/subscriptions/$id/reactivate", [])->assertStatus(409)->json('error.code'));
        $this->assertSame(1, count(array_keys(ProvedorRoteiro::$chamadas, 'createSubscription', true)));

        // Sem a antiga gravada, a referência é a única pista, e o aviso continua sendo o da antiga.
        $this->sub($t)->update(['asaasSubscriptionId' => null]);
        $avisar('SUBSCRIPTION_DELETED', 'ACTIVE');
        $this->assertSame('VERIFYING', $this->sub($t)->asaasStatus);
    }
}
