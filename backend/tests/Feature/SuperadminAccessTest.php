<?php

namespace Tests\Feature;

use App\Core\Shared\Permissions;
use App\Models\AuditLog;
use App\Models\InstallationState;
use App\Models\User;
use Tests\TestCase;

/** apps/api/test/superadmin-access.api.test.ts (só rotas deste módulo: as de plans/ops/billing ficam com seus módulos). */
class SuperadminAccessTest extends TestCase
{
    private const PAGES = ['CLIENTS' => ['tenants', 'users', 'admins', 'limits', 'accounts/stats', 'support/conversations', 'support/conversations/counts', 'support/contacts', 'support/quick-replies', 'support/settings'], 'BILLING' => [], 'PLATFORM' => ['audit-logs', 'integrations', 'integrations/smtp/messages', 'integrations/whatsapp', 'integrations/whatsapp/overview', 'integrations/whatsapp/templates'], 'OPERATIONS' => ['feature-flags', 'features', 'reviews/catalog', 'reviews', 'integrations/anthropic', 'integrations/github']];

    public function test_area_permite_a_propria_e_bloqueia_as_demais(): void
    {
        foreach (Permissions::PLATFORM_AREAS as $area) {
            $limited = $this->createSuperAdmin('SUPER_ADMIN', [$area]);
            foreach (self::PAGES as $other => $paths) {
                foreach ($paths as $path) {
                    $this->assertSame($other === $area ? 200 : 403, $limited['client']->get("/superadmin/$path")->status(), "$area $path");
                }
            }
            $overview = $limited['client']->get('/superadmin/dashboard');
            $this->assertSame(200, $overview->status(), $overview->getContent());
            $this->assertTrue($overview->json('scoped'));
            $this->assertNull($overview->json('kpis'));
            $settings = $limited['client']->get('/superadmin/settings');
            $this->assertSame(200, $settings->status());
            if ($area !== 'BILLING') {
                $this->assertArrayNotHasKey('billing.general', $settings->json());
            }
            if ($area !== 'OPERATIONS') {
                $this->assertArrayNotHasKey('security', $settings->json());
            }
            $this->assertSame(403, $limited['client']->get('/superadmin/search?q=teste')->status());
            $this->assertSame(200, $limited['client']->get('/superadmin/options/plans')->status());
        }
    }

    public function test_concede_e_altera_areas_sessao_perde_acesso(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createTenantWithOwner();
        $grant = $admin['client']->post('/superadmin/admins', ['email' => $target['email'], 'role' => 'SUPER_ADMIN', 'platformAreas' => ['CLIENTS']]);
        $this->assertSame(201, $grant->status(), $grant->getContent());
        $this->assertSame(['CLIENTS'], $grant->json('platformAreas'));
        $this->assertSame(200, $target['client']->get('/superadmin/users')->status());
        $edit = $admin['client']->patch("/superadmin/admins/{$target['user']->id}", ['role' => 'SUPER_ADMIN', 'platformAreas' => ['BILLING', 'OPERATIONS']]);
        $this->assertSame(['BILLING', 'OPERATIONS'], $edit->json('platformAreas'));
        $this->assertSame(403, $target['client']->get('/superadmin/users')->status());
        $audit = AuditLog::admin()->where('action', 'superadmin.update')->where('entityId', $target['user']->id)->orderBy('createdAt', 'desc')->firstOrFail();
        $this->assertSame(['CLIENTS'], $audit->before['platformAreas']);
        $this->assertSame(['BILLING', 'OPERATIONS'], $audit->after['platformAreas']);
    }

    public function test_acesso_limitado_nao_amplia_permissoes(): void
    {
        $limited = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $full = $this->createSuperAdmin();
        $c = $limited['client'];
        $this->assertSame(403, $c->patch("/superadmin/admins/{$limited['user']->id}", ['role' => 'SUPER_ADMIN', 'platformAreas' => Permissions::PLATFORM_AREAS])->status());
        $this->assertSame(403, $c->post('/superadmin/admins', ['email' => 'escalation-'.self::uid().'@teste.local', 'name' => 'Outro', 'role' => 'SUPER_ADMIN'])->status());
        $this->assertSame(403, $c->del("/superadmin/admins/{$full['user']->id}")->status());
        $this->assertSame(403, $c->patch("/superadmin/users/{$full['user']->id}", ['email' => 'takeover-'.self::uid().'@teste.local'])->status());
        $this->assertSame(403, $c->post("/superadmin/users/{$full['user']->id}/password-reset", ['delivery' => 'LINK'])->status());
        $this->assertSame(403, $c->put('/superadmin/integrations/smtp', [])->status());
        $this->assertSame(403, $c->post('/superadmin/system/queues/orvya/retry-failed')->status());
        $this->assertSame(403, $c->post('/superadmin/reviews', ['key' => 'processos'])->status());
        $this->assertSame(403, $c->post('/superadmin/integrations/github/tasks', ['kind' => 'git.push'])->status());
    }

    public function test_rejeita_areas_invalidas_e_preserva_na_omissao(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        foreach ([[], ['CLIENTS', 'CLIENTS'], ['UNKNOWN']] as $areas) {
            $this->assertSame(422, $admin['client']->patch("/superadmin/admins/{$target['user']->id}", ['role' => 'SUPER_ADMIN', 'platformAreas' => $areas])->status());
        }
        $updated = $admin['client']->patch("/superadmin/admins/{$target['user']->id}", ['role' => 'SUPPORT']);
        $this->assertSame(200, $updated->status(), $updated->getContent());
        $this->assertSame(['OPERATIONS'], $updated->json('platformAreas'));
    }

    public function test_administrador_padrao_protegido(): void
    {
        $primary = $this->createSuperAdmin();
        $other = $this->createSuperAdmin();
        $id = $primary['user']->id;
        $previous = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
        InstallationState::admin()->where('id', 1)->update(['firstSuperAdminId' => $id]);
        try {
            foreach ([['role' => 'SUPPORT'], ['role' => 'SUPER_ADMIN', 'platformAreas' => ['CLIENTS']]] as $body) {
                $this->assertSame('PRIMARY_SUPER_ADMIN_PROTECTED', $other['client']->patch("/superadmin/admins/$id", $body)->json('error.code'));
            }
            $this->assertSame('PRIMARY_SUPER_ADMIN_PROTECTED', $other['client']->del("/superadmin/admins/$id")->json('error.code'));
            foreach ([['isActive' => false], ['name' => 'Alterado']] as $body) {
                $this->assertSame('PRIMARY_SUPER_ADMIN_PROTECTED', $other['client']->patch("/superadmin/users/$id", $body)->json('error.code'));
            }
            $this->assertSame(409, $other['client']->post("/superadmin/users/$id/password-reset", ['delivery' => 'LINK'])->status());
            $this->assertSame('SUPER_ADMIN', User::admin()->findOrFail($id)->platformRole);
            $listed = collect($other['client']->get('/superadmin/admins')->json())->firstWhere('id', $id);
            $this->assertTrue($listed['isPrimary']);
            $this->assertSame(Permissions::PLATFORM_AREAS, $listed['platformAreas']);
        } finally {
            InstallationState::admin()->where('id', 1)->update(['firstSuperAdminId' => $previous]);
        }
    }

    public function test_historico_contextual_sem_liberar_auditoria_global(): void
    {
        $clients = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $first = $this->createTenantWithOwner();
        $second = $this->createTenantWithOwner();
        $this->assertSame(200, $clients['client']->patch("/superadmin/tenants/{$first['tenant']->id}", ['name' => 'Cadastro com histórico'])->status());
        $row = collect($clients['client']->get("/superadmin/tenants/{$first['tenant']->id}/audit")->json('data'))->firstWhere('action', 'tenant.update');
        $this->assertNotEmpty($row['summary']);
        $this->assertSame(200, $clients['client']->get("/superadmin/tenants/{$first['tenant']->id}/audit/{$row['id']}")->status());
        $this->assertSame(404, $clients['client']->get("/superadmin/tenants/{$second['tenant']->id}/audit/{$row['id']}")->status());
        $this->assertSame(403, $clients['client']->get("/superadmin/audit-logs/{$row['id']}")->status());
    }

    public function test_perfil_tecnico_nao_executa_tarefa_financeira(): void
    {
        // A execução manual de tarefas saiu com a página Sistema; as ações financeiras seguem fora da área Operação.
        $ops = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $this->assertSame(403, $ops['client']->post('/superadmin/integrations/asaas/webhook')->status());
        $this->assertSame(403, $ops['client']->get('/superadmin/billing/summary')->status());
        $tenant = $this->createTenantWithOwner();
        $this->assertSame(403, $ops['client']->post('/superadmin/tenants/bulk', ['action' => 'reactivate', 'ids' => [$tenant['tenant']->id]])->status());
        $this->assertSame(200, $ops['client']->post('/superadmin/system/queues/orvya/retry-failed')->status());
    }
}
