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
}
