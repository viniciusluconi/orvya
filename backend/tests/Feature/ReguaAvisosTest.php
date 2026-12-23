<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\User;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\DunningService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Cobrança automática: o que as Regras e a tela Inadimplência dizem é o que a régua faz. */
class ReguaAvisosTest extends TestCase
{
    use FaturaPlataformaFixtures;

    private const POLITICA = ['enabled' => true, 'overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60, 'notifyAllAdmins' => true, 'skipComplimentary' => true];

    protected function tearDown(): void
    {
        $this->regua()->savePolicy(self::POLITICA);
        parent::tearDown();
    }

    private function regua(): DunningService
    {
        return app(DunningService::class);
    }

    private function politica(array $campos = []): void
    {
        $this->regua()->savePolicy($campos + self::POLITICA);
    }

    private function linha(array $t): array
    {
        return collect($this->regua()->list(['pageSize' => '100'])['data'])->firstWhere('tenant.id', $t['tenant']->id);
    }

    public function test_a_proxima_acao_so_promete_o_que_a_regua_vai_fazer(): void
    {
        $this->politica();
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $espera = fn (string $texto, string $caso = '') => $this->assertSame($texto, $this->linha($t)['nextAction'], $caso);
        $this->vencer($inv->id, 12);
        $espera('Suspensão em 3 dias');
        $this->vencer($inv->id, 14);
        $espera('Suspensão em 1 dia');
        $this->vencer($inv->id, 15);
        $espera('Suspensão na próxima verificação');

        $this->politica(['enabled' => false]);
        $this->assertSame(['skipped' => true], $this->regua()->run());
        $espera('Cobrança automática desligada');
        $this->politica();
        $this->sub($t)->update(['isComplimentary' => true]);
        $espera('Cortesia, sem medida automática');
        $this->politica(['skipComplimentary' => false]);
        $espera('Suspensão na próxima verificação');
        $this->politica();
        $this->sub($t)->update(['isComplimentary' => false]);
        $this->tenantRow($t)->update(['dunningPausedUntil' => Carbon::parse('2099-03-10T15:00:00Z')]);
        $espera('Régua pausada até 10/03/2099');
        $this->tenantRow($t)->update(['dunningPausedUntil' => null]);

        $this->regua()->run();
        $this->assertSame(['SUSPENDED', 'SUSPENDED', 4], $this->situacao($t));
        $espera('Cancelamento em 45 dias');
        $this->tenantRow($t)->update(['suspendedReason' => 'ABUSE']);
        $espera('Suspenso por outro motivo');
        $this->sub($t)->update(['status' => 'CANCELED']);
        $espera('Assinatura cancelada');
    }

    public function test_as_regras_recusam_o_aviso_que_nunca_sairia(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $r = $sa->put('/superadmin/dunning/policy', ['overdueNoticeDays' => [1, 20]] + self::POLITICA)->assertStatus(422);
        $this->assertStringContainsString('antes da suspensão', json_encode($r->json(), JSON_UNESCAPED_UNICODE));
        $r = $sa->put('/superadmin/dunning/policy', ['overdueNoticeDays' => [1, 3, 5, 7]] + self::POLITICA)->assertStatus(422);
        $this->assertStringContainsString('no máximo três avisos', json_encode($r->json(), JSON_UNESCAPED_UNICODE));

        // Política gravada antes destes limites: vale o que a régua já enviava, sem perder o resto da configuração.
        app(SettingsService::class)->set('billing.dunning', ['overdueNoticeDays' => [30, 9, 2, 4, 7], 'suspendAfterDays' => 20, 'cancelAfterDays' => 45]);
        $p = $sa->get('/superadmin/dunning/policy')->assertOk();
        $this->assertSame([[2, 4, 7], 20, 45], [$p->json('overdueNoticeDays'), $p->json('suspendAfterDays'), $p->json('cancelAfterDays')]);
    }

    public function test_depois_de_uma_pausa_sai_so_o_aviso_do_dia(): void
    {
        $this->politica();
        $t = $this->ativo();
        $this->vencer($this->renovacao($t)->id, 12);
        $this->regua()->run();
        $this->assertSame(['dunning-overdue-3'], $this->emails($t, 'dunning%'));
        $this->assertSame(['PAST_DUE', 'PAST_DUE', 3], $this->situacao($t));
    }

    public function test_so_o_titular_recebe_quando_a_regra_manda(): void
    {
        $t = $this->ativo();
        $socio = User::admin()->create(['email' => 'socio-'.self::uid().'@teste.local', 'name' => 'Sócio', 'passwordHash' => '!x']);
        Membership::admin()->create(['tenantId' => $t['tenant']->id, 'userId' => $socio->id, 'profile' => 'COORDINATOR', 'isAdmin' => true, 'status' => 'ACTIVE']);
        $inv = $this->renovacao($t);
        $para = fn (string $modelo) => OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', $modelo)->orderBy('to')->pluck('to')->all();

        $this->politica();
        $this->vencer($inv->id, 2);
        $this->regua()->run();
        $this->assertEqualsCanonicalizing([$t['email'], $socio->email], $para('dunning-overdue-1'));

        $this->politica(['notifyAllAdmins' => false]);
        $this->vencer($inv->id, 6);
        $this->regua()->run();
        $this->assertSame([$t['email']], $para('dunning-overdue-2'));
        // Titular sem acesso: o aviso não se perde.
        Membership::admin()->where('tenantId', $t['tenant']->id)->where('userId', $t['user']->id)->update(['status' => 'INACTIVE']);
        $this->vencer($inv->id, 11);
        $this->regua()->run();
        $this->assertSame([$socio->email], $para('dunning-overdue-3'));
    }

    public function test_cada_cancelamento_avisa_o_escritorio(): void
    {
        $this->politica();
        $t = $this->ativo();
        foreach ([1, 2] as $vez) {
            $this->vencer($this->renovacao($t)->id, 61);
            $this->regua()->run();
            $this->assertSame(['CANCELED', 'CANCELED', 5], $this->situacao($t));
            $this->assertCount($vez, $this->emails($t, 'dunning-canceled'));
            OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->update(['status' => 'SENT']);
            $t['sa']['client']->post("/superadmin/tenants/{$t['tenant']->id}/reactivate", ['graceDays' => 0])->assertOk();
            $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
        }
    }

    public function test_cortesia_que_entra_na_regua_recebe_os_avisos(): void
    {
        $this->politica(['skipComplimentary' => false]);
        $t = $this->ativo();
        $this->sub($t)->update(['isComplimentary' => true]);
        $this->vencer($this->renovacao($t)->id, 2);
        $this->assertNull($this->sub($t)->pastDueSince);
        $this->regua()->run();
        $this->assertSame(['dunning-overdue-1'], $this->emails($t, 'dunning%'));
    }

    public function test_recuperado_soma_so_a_fatura_paga_depois_de_vencer(): void
    {
        $kpis = fn (array $q = []) => $this->regua()->list($q)['kpis'];
        $t = $this->ativo();
        $antes = $kpis()['recovered30d'];
        $dia = static fn (int $d) => B::dateOf(self::emDias($d));
        $this->fatura($t['first'])->update(['dueDate' => $dia(-3), 'paidAt' => $dia(-5)]);
        $this->assertSame($antes, $kpis()['recovered30d']);
        $this->fatura($t['first'])->update(['dueDate' => $dia(-3), 'paidAt' => $dia(-1)]);
        $this->assertEqualsWithDelta(219, (float) $kpis()['recovered30d'] - (float) $antes, 0.001);

        // O total vencido é o de todos, como os outros indicadores, e não o da lista filtrada.
        $this->vencer($this->renovacao($t)->id, 3);
        $this->assertSame($kpis()['overdueTotal'], $kpis(['stage' => '5', 'plan' => 'NENHUM'])['overdueTotal']);
    }
}
