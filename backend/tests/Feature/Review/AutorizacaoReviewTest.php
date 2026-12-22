<?php

namespace Tests\Feature\Review;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Tenant;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * Revisão de autorização (review/findings/autorizacao.md, hoje na tag arquivo/porte-revisao-2026-11-18): modo somente leitura do escritório
 * (suspenso, cancelado, trial vencido), vínculo inativo/portal, CSRF e RLS do papel orvya_app.
 * Comparado com core/auth.guard.ts do original.
 */
class AutorizacaoReviewTest extends TestCase
{
    /** @return array{0: ApiClient, 1: ApiClient, 2: Tenant} admin, membro comum, escritório */
    private function office(array $tenantChanges = []): array
    {
        ['client' => $admin, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $member] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        if ($tenantChanges) {
            Tenant::admin()->where('id', $tenant->id)->update($tenantChanges);
        }

        return [$admin, $member, $tenant];
    }

    public static function readOnlyStates(): array
    {
        return [
            'suspenso' => [['status' => 'SUSPENDED']],
            'cancelado' => [['status' => 'CANCELED']],
            'trial vencido' => [['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->subDay()]],
        ];
    }

    #[DataProvider('readOnlyStates')]
    public function test_escritorio_somente_leitura(array $changes): void
    {
        [$admin, $member] = $this->office($changes);

        // Admin lê, mas não escreve.
        $admin->get('/contacts')->assertOk();
        $admin->post('/contacts', ['kind' => 'PERSON', 'name' => 'REV-aut ro'])->assertStatus(403)->assertJsonPath('error.code', 'TENANT_READ_ONLY');
        // Rotas AllowReadOnly continuam liberadas para escrita.
        $admin->post('/alerts/read-all')->assertSuccessful();
        // Rotas NoTenant (perfil) não sofrem o bloqueio.
        $admin->put('/me/preferences', [])->assertSuccessful();

        // Membro comum é bloqueado até em leitura, exceto nas rotas NoTenant.
        $member->get('/contacts')->assertStatus(403)->assertJsonPath('error.code', 'TENANT_BLOCKED');
        $member->post('/contacts', ['kind' => 'PERSON', 'name' => 'REV-aut ro'])->assertStatus(403)->assertJsonPath('error.code', 'TENANT_READ_ONLY');
        $member->get('/me/profile')->assertOk();
    }

    /** A lista de processos é uma leitura por POST: não pode cair no bloqueio de escrita. */
    #[DataProvider('readOnlyStates')]
    public function test_escritorio_somente_leitura_lista_processos_e_nao_grava(array $changes): void
    {
        [$admin, $member, $tenant] = $this->office($changes);
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'title' => 'Processo '.self::uid(), 'type' => 'CASE', 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'createdById' => $admin->userId, 'responsibleId' => $admin->userId]);

        $admin->post('/matters/search', ['q' => $matter->title])->assertOk()->assertJsonPath('total', 1)->assertJsonPath('items.0.id', $matter->id);
        $writes = [['post', '/matters'], ['put', "/matters/{$matter->id}"], ['patch', "/matters/{$matter->id}/important"], ['post', "/matters/{$matter->id}/close"], ['del', "/matters/{$matter->id}"], ['post', '/matters/bulk']];
        foreach ($writes as [$method, $path]) {
            $admin->{$method}($path)->assertStatus(403)->assertJsonPath('error.code', 'TENANT_READ_ONLY');
        }
        $this->assertSame($matter->getAttributes(), $matter->fresh()->getAttributes());

        // Quem não administra continua sem acesso, como nas leituras por GET.
        $member->post('/matters/search')->assertStatus(403)->assertJsonPath('error.code', 'TENANT_BLOCKED');
    }

    public function test_trial_em_dia_permite_escrita(): void
    {
        [$admin, $member] = $this->office(['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->addDays(3)]);
        $admin->post('/contacts', ['kind' => 'PERSON', 'name' => 'REV-aut trial'])->assertSuccessful();
        $member->get('/contacts')->assertOk();
    }

    public function test_vinculo_inativo_ou_de_outro_escritorio_nao_entra(): void
    {
        [$admin, $member, $tenant] = $this->office();
        [, , $other] = $this->office();

        // Sessão apontando para escritório sem vínculo: NO_TENANT, sem dados.
        $foreign = $this->clientFor($admin->userId, $other->id);
        $foreign->get('/contacts')->assertStatus(403)->assertJsonPath('error.code', 'NO_TENANT');

        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $member->userId)->update(['status' => 'INACTIVE']);
        $member->get('/contacts')->assertStatus(403)->assertJsonPath('error.code', 'NO_TENANT');

        // Sessão de portal com vínculo de escritório: não vira portal nem escritório. Sem acesso ao portal, ela não serve
        // para nada e é encerrada (antes, seguia aberta respondendo NO_TENANT).
        $portal = $this->clientFor($admin->userId, $tenant->id, 'PORTAL');
        $portal->get('/contacts')->assertStatus(404);
        $portal->get('/portal/me')->assertStatus(401)->assertJsonPath('error.code', 'UNAUTHENTICATED');
        $portal->get('/auth/me')->assertStatus(401);
        $admin->get('/contacts')->assertOk();
    }

    public function test_csrf_obrigatorio_em_mutacao(): void
    {
        [$admin] = $this->office();
        // Sem cabeçalho (cookie presente) e com cabeçalho diferente do cookie.
        $this->call('POST', '/api/v1/contacts', [], ['orvya_csrf' => 'a'], [], ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json'], '{}')
            ->assertStatus(403)->assertJsonPath('error.code', 'CSRF_INVALID');
        $admin->post('/contacts', ['kind' => 'PERSON', 'name' => 'x'], ['X-CSRF-Token' => 'outro'])
            ->assertStatus(403)->assertJsonPath('error.code', 'CSRF_INVALID');
    }

    public function test_rls_do_papel_app_isola_escritorios_mesmo_sem_filtro(): void
    {
        [, , $a] = $this->office();
        [, , $b] = $this->office();
        Contact::admin()->create(['tenantId' => $b->id, 'kind' => 'PERSON', 'name' => 'REV-aut rls', 'createdById' => $b->ownerUserId]);

        $count = fn () => (int) Db::app()->selectOne('SELECT count(*) AS n FROM "Contact" WHERE "tenantId" = ?', [$b->id])->n;
        $this->assertSame(0, Ctx::runAsTenant($a->id, $count), 'contexto A não pode ver linhas de B');
        $this->assertSame(1, Ctx::runAsTenant($b->id, $count));
        // Sem escritório no contexto nada fica visível (e o valor anterior não fica grudado na conexão).
        $this->assertSame(0, Ctx::run(new RequestCtx('sem-escritorio'), $count));
        // Escrita direta com tenantId de outro escritório é recusada pelo WITH CHECK.
        $this->expectException(QueryException::class);
        Ctx::runAsTenant($a->id, fn () => Db::app()->insert('INSERT INTO "Contact" (id, "tenantId", kind, name, "createdAt", "updatedAt") VALUES (?, ?, \'PERSON\', \'REV-aut x\', now(), now())', ['rev'.self::uid(), $b->id]));
    }
}
