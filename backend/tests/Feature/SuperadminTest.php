<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Core\Services\SessionService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\FinancialCategory;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Plan;
use App\Models\Session;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\TenantExport;
use App\Models\User;
use App\Modules\Superadmin\TenantsAdminService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** apps/api/test/superadmin.api.test.ts */
class SuperadminTest extends TestCase
{
    public function test_sa01_usuario_sem_papel_recebe_404(): void
    {
        $client = $this->createTenantWithOwner()['client'];
        foreach (['/superadmin/dashboard', '/superadmin/tenants', '/superadmin/users', '/superadmin/settings', '/superadmin/system'] as $p) {
            $this->assertSame(404, $client->get($p)->status(), $p);
        }
        $this->assertSame(404, $client->post('/superadmin/tenants', [])->status());
    }

    public function test_sa02_support_le_e_recebe_403_em_mutacoes(): void
    {
        $sup = $this->createSuperAdmin('SUPPORT');
        $tenant = $this->createTenantWithOwner()['tenant'];
        foreach (['/superadmin/tenants', "/superadmin/tenants/{$tenant->id}", '/superadmin/users', '/superadmin/admins', '/superadmin/limits', '/superadmin/audit-logs', '/superadmin/settings'] as $p) {
            $this->assertSame(200, $sup['client']->get($p)->status(), $p);
        }
        $this->assertSame(403, $sup['client']->post("/superadmin/tenants/{$tenant->id}/suspend", ['reason' => 'ABUSE', 'notify' => false])->status());
        $this->assertSame(403, $sup['client']->put('/superadmin/settings/maintenance', ['value' => ['enabled' => true, 'blockNonAdminLogin' => false]])->status());
        $this->assertSame(403, $sup['client']->post('/superadmin/admins', ['email' => 'x@y.com', 'role' => 'SUPPORT'])->status());
        $this->assertSame(403, $sup['client']->post("/superadmin/tenants/{$tenant->id}/impersonate", ['mode' => 'READ_WRITE', 'reason' => 'Chamado de teste 123'])->status());
    }

    public function test_sa03_ultimo_super_admin_protegido(): void
    {
        $a = $this->createSuperAdmin();
        $others = User::admin()->where('platformRole', 'SUPER_ADMIN')->where('isActive', true)->where('id', '!=', $a['user']->id)->pluck('id')->all();
        User::admin()->whereIn('id', $others)->update(['platformRole' => 'SUPPORT']);
        try {
            // A própria conta não altera nem remove o próprio acesso (recusa antes da regra do último Super Admin).
            $this->assertSame('SELF_PLATFORM_ACCESS', $a['client']->patch("/superadmin/admins/{$a['user']->id}", ['role' => 'SUPPORT'])->json('error.code'));
            $this->assertSame(422, $a['client']->del("/superadmin/admins/{$a['user']->id}")->status());
            $this->assertSame('SUPER_ADMIN', User::admin()->find($a['user']->id)->platformRole);
            $this->assertSame('LAST_SUPER_ADMIN', $a['client']->patch("/superadmin/users/{$a['user']->id}", ['isActive' => false])->json('error.code'));
            $email = 'novo-sa-'.self::uid().'@teste.local';
            $this->assertSame(201, $a['client']->post('/superadmin/admins', ['email' => $email, 'name' => 'Novo Admin', 'role' => 'SUPER_ADMIN'])->status());
            $this->assertSame(409, $a['client']->post('/superadmin/admins', ['email' => $email, 'role' => 'SUPPORT'])->status());
            // Com outro Super Admin, a proteção do último não se aplica (quem rebaixa é outra pessoa).
            $b = $this->createSuperAdmin();
            $this->assertSame(200, $b['client']->patch("/superadmin/admins/{$a['user']->id}", ['role' => 'SUPPORT'])->status());
            $this->assertGreaterThan(0, OutboundMessage::admin()->where('template', 'superadmin.change')->where('createdAt', '>=', Carbon::now()->subMinute())->count());
        } finally {
            User::admin()->whereIn('id', $others)->update(['platformRole' => 'SUPER_ADMIN']);
        }
    }

    public function test_cria_escritorio_com_titular_convidado_e_slug_duplicado(): void
    {
        $sa = $this->createSuperAdmin();
        $slug = 'escritorio-'.self::uid();
        $email = 'titular-'.self::uid().'@teste.local';
        $r = $sa['client']->post('/superadmin/tenants', ['name' => 'Oliveira Advocacia', 'slug' => $slug, 'planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY', 'initialState' => ['mode' => 'TRIAL', 'trialDays' => 12], 'owner' => ['mode' => 'INVITE', 'name' => 'Carlos Oliveira', 'email' => $email]]);
        $this->assertSame(201, $r->status(), $r->getContent());
        $this->assertSame('TRIAL', $r->json('status'));
        $this->assertSame($slug, $r->json('slug'));
        $this->assertSame(12.0, round((Carbon::parse($r->json('trialEndsAt'))->getTimestamp() - time()) / 86400));
        $id = $r->json('id');
        $this->assertGreaterThan(10, FinancialCategory::admin()->where('tenantId', $id)->count());
        $this->assertSame('INVITED', Membership::admin()->where('tenantId', $id)->firstOrFail()->status);
        $this->assertSame(1, OutboundMessage::admin()->where('to', $email)->where('template', 'membership.invite')->count());
        $dup = $sa['client']->post('/superadmin/tenants', ['name' => 'Outro', 'slug' => $slug, 'planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY', 'initialState' => ['mode' => 'COMPLIMENTARY'], 'owner' => ['mode' => 'EXISTING', 'email' => $email]]);
        $this->assertSame(409, $dup->status());
        $this->assertSame('SLUG_TAKEN', $dup->json('error.code'));
        $this->assertSame(1, AuditLog::admin()->where('action', 'tenant.create')->where('entityId', $id)->count());
    }

    public function test_trial_e_limites_customizados(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $id = $t['tenant']->id;
        Subscription::admin()->firstOrCreate(['tenantId' => $id], ['planId' => Plan::admin()->where('code', 'PROFISSIONAL')->value('id'), 'cycle' => 'MONTHLY', 'status' => 'TRIAL']);
        $this->assertSame('INVALID_TENANT_STATE', $sa['client']->post("/superadmin/tenants/$id/trial-extension", ['days' => 5])->json('error.code'));
        $ends = Carbon::now()->addDays(3)->startOfSecond();
        Tenant::admin()->where('id', $id)->update(['status' => 'TRIAL', 'trialEndsAt' => $ends]);
        $r = $sa['client']->post("/superadmin/tenants/$id/trial-extension", ['days' => 5, 'reason' => 'Pedido comercial']);
        $this->assertSame(200, $r->status(), $r->getContent());
        $this->assertSame(5 * 86400, Carbon::parse($r->json('trialEndsAt'))->getTimestamp() - $ends->getTimestamp());
        $lim = $sa['client']->put("/superadmin/tenants/$id/limits", ['limits' => ['maxUsers' => ['value' => 8, 'expiresAt' => '2030-12-31']], 'reason' => 'Campanha']);
        $this->assertSame(200, $lim->status(), $lim->getContent());
        $this->assertSame(8, $lim->json('effectiveLimits.maxUsers'));
        $this->assertSame('CUSTOM', $sa['client']->get("/superadmin/tenants/$id")->json('limitSources.maxUsers'));
        $this->assertSame('Seu teste grátis foi estendido — Orvya', OutboundMessage::admin()->where('tenantId', $id)->where('template', 'trial-extended')->value('subject'));
    }

    public function test_renova_teste_gratis_encerrado_contando_de_hoje(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $id = $t['tenant']->id;
        Subscription::admin()->firstOrCreate(['tenantId' => $id], ['planId' => Plan::admin()->where('code', 'PROFISSIONAL')->value('id'), 'cycle' => 'MONTHLY', 'status' => 'TRIAL']);
        Tenant::admin()->where('id', $id)->update(['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->subDays(4)]);
        $this->assertSame('TENANT_READ_ONLY', $t['client']->post('/contacts', ['name' => 'x-'.self::uid()])->json('error.code'));
        $now = time();
        $r = $sa['client']->post("/superadmin/tenants/$id/trial-extension", ['days' => 10, 'reason' => 'Nova rodada de testes']);
        $this->assertSame(200, $r->status(), $r->getContent());
        $this->assertSame('TRIAL', $r->json('status'));
        // Encerrado, os dias contam a partir de agora (e não do fim antigo) e o escritório volta a gravar.
        $this->assertEqualsWithDelta($now + 10 * 86400, Carbon::parse($r->json('trialEndsAt'))->getTimestamp(), 5);
        $this->assertEqualsWithDelta($now + 10 * 86400, Subscription::admin()->where('tenantId', $id)->firstOrFail()->currentPeriodEnd->getTimestamp(), 5);
        $t['client']->post('/contacts', ['kind' => 'PERSON', 'name' => 'Depois da renovação'])->assertStatus(201);
        $this->assertSame('Seu teste grátis foi renovado — Orvya', OutboundMessage::admin()->where('tenantId', $id)->where('template', 'trial-extended')->value('subject'));
    }

    public function test_suspender_bloqueia_somente_leitura_e_reativa(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $id = $t['tenant']->id;
        Subscription::admin()->create(['tenantId' => $id, 'planId' => Plan::admin()->where('code', 'PROFISSIONAL')->value('id'), 'cycle' => 'MONTHLY', 'status' => 'ACTIVE']);
        $col = $this->addMember($id, 'COLLABORATOR');
        $s = $sa['client']->post("/superadmin/tenants/$id/suspend", ['reason' => 'ABUSE', 'detail' => 'Uso indevido', 'notify' => true]);
        $this->assertSame(200, $s->status(), $s->getContent());
        $this->assertSame('SUSPENDED', $s->json('status'));
        $this->assertSame(403, $this->clientFor($col['user']->id, $id)->get('/contacts')->status());
        $this->assertSame(200, $t['client']->get('/contacts')->status());
        $w = $t['client']->post('/contacts', ['name' => 'x-'.self::uid()]);
        $this->assertSame('TENANT_READ_ONLY', $w->json('error.code'));
        $this->assertSame(409, $sa['client']->post("/superadmin/tenants/$id/suspend", ['reason' => 'ABUSE', 'notify' => false])->status());
        $re = $sa['client']->post("/superadmin/tenants/$id/reactivate", ['graceDays' => 7]);
        $this->assertSame(200, $re->status(), $re->getContent());
        $this->assertSame('ACTIVE', $re->json('status'));
        $this->assertNotNull($re->json('dunningPausedUntil'));
    }

    /** Sessão real do painel com cookies explícitos: impersonação depende do PARENT_COOKIE. */
    private function panel(string $userId): array
    {
        $token = Crypto::token(32);
        Session::admin()->create(['id' => Crypto::sha256($token), 'kind' => 'APP', 'userId' => $userId, 'tenantId' => null, 'expiresAt' => Carbon::now()->addHours(12), 'absoluteExpiresAt' => Carbon::now()->addDay()]);

        return [SessionService::SESSION_COOKIE => $token, SessionService::CSRF_COOKIE => 'csrf-teste'];
    }

    private function send(string $method, string $path, array $cookies, array $body = [])
    {
        return $this->call($method, '/api/v1'.$path, [], $cookies, [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'csrf-teste'], json_encode($body));
    }

    private static function cookieValue($response, string $name): ?string
    {
        foreach ($response->headers->getCookies() as $cookie) {
            if ($cookie->getName() === $name) {
                return $cookie->getValue();
            }
        }

        return null;
    }

    public function test_requisicao_atrasada_da_impersonacao_encerrada_nao_apaga_o_cookie_do_painel(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $id = $t['tenant']->id;
        $cookies = $this->panel($sa['user']->id);
        $panelToken = $cookies[SessionService::SESSION_COOKIE];
        $imp = $this->send('POST', "/superadmin/tenants/$id/impersonate", $cookies, ['mode' => 'READ_ONLY', 'reason' => 'Chamado #4822 — conferir dados', 'minutes' => 30]);
        $this->assertSame(200, $imp->status(), $imp->getContent());
        $child = [SessionService::SESSION_COOKIE => self::cookieValue($imp, SessionService::SESSION_COOKIE), SessionService::PARENT_COOKIE => $panelToken, SessionService::CSRF_COOKIE => 'csrf-teste'];
        $this->assertSame($panelToken, self::cookieValue($this->send('POST', '/superadmin/impersonation/end', $child), SessionService::SESSION_COOKIE));
        // Uma requisição do escritório que saiu antes do "Voltar ao painel" chega depois, com o cookie antigo: 401, sem
        // apagar o cookie de sessão que o encerramento acabou de pôr (o do painel).
        $late = $this->send('GET', '/alerts/counts', $child);
        $this->assertSame(401, $late->status());
        $this->assertNull(self::cookieValue($late, SessionService::SESSION_COOKIE));
        $this->assertSame(200, $this->send('GET', '/superadmin/dashboard', $cookies)->status());
        // Cookie de sessão desconhecida continua sendo apagado.
        $unknown = $this->send('GET', '/alerts/counts', [SessionService::SESSION_COOKIE => 'token-que-nao-existe']);
        $this->assertSame(401, $unknown->status());
        $this->assertSame('', self::cookieValue($unknown, SessionService::SESSION_COOKIE));
    }

    public function test_impersonacao_le_bloqueia_encerra_e_restaura(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $id = $t['tenant']->id;
        $cookies = $this->panel($sa['user']->id);
        $panelToken = $cookies[SessionService::SESSION_COOKIE];
        $this->assertSame(422, $this->send('POST', "/superadmin/tenants/$id/impersonate", $cookies, ['mode' => 'READ_ONLY', 'reason' => 'curto'])->status());
        $imp = $this->send('POST', "/superadmin/tenants/$id/impersonate", $cookies, ['mode' => 'READ_ONLY', 'reason' => 'Chamado #4821 — conferir dados', 'minutes' => 30]);
        $this->assertSame(200, $imp->status(), $imp->getContent());
        $this->assertSame('READ_ONLY', $imp->json('mode'));
        $this->assertSame($panelToken, self::cookieValue($imp, SessionService::PARENT_COOKIE));
        $child = [SessionService::SESSION_COOKIE => self::cookieValue($imp, SessionService::SESSION_COOKIE), SessionService::PARENT_COOKIE => $panelToken, SessionService::CSRF_COOKIE => 'csrf-teste'];
        $this->assertSame(200, $this->send('GET', '/contacts', $child)->status());
        $this->assertSame('IMPERSONATION_READ_ONLY', $this->send('POST', '/contacts', $child, ['name' => 't-'.self::uid()])->json('error.code'));
        $this->assertSame(404, $this->send('GET', '/superadmin/dashboard', $child)->status());
        $this->assertSame(0, Membership::admin()->where('tenantId', $id)->where('userId', $sa['user']->id)->count());
        $end = $this->send('POST', '/superadmin/impersonation/end', $child);
        $this->assertSame(200, $end->status(), $end->getContent());
        $this->assertSame("/superadmin/tenants/$id", $end->json('redirectTo'));
        $this->assertSame($panelToken, self::cookieValue($end, SessionService::SESSION_COOKIE));
        $this->assertSame(401, $this->send('POST', '/superadmin/impersonation/end', $child)->status());
        $this->assertSame(409, $this->send('POST', '/superadmin/impersonation/end', $cookies)->status());
        $this->assertSame(2, AuditLog::admin()->where('tenantId', $id)->whereIn('action', ['tenant.impersonate.start', 'tenant.impersonate.stop'])->count());
        $rw = $this->send('POST', "/superadmin/tenants/$id/impersonate", $cookies, ['mode' => 'READ_WRITE', 'reason' => 'Chamado #4822 — criar contato']);
        $this->assertSame(200, $rw->status());
        $writer = [SessionService::SESSION_COOKIE => self::cookieValue($rw, SessionService::SESSION_COOKIE), SessionService::PARENT_COOKIE => $panelToken, SessionService::CSRF_COOKIE => 'csrf-teste'];
        $this->assertSame(201, $this->send('POST', '/contacts', $writer, ['name' => 'imp-'.self::uid()])->status());
    }

    public function test_exclusao_confirmacao_exportacao_e_purge(): void
    {
        $sa = $this->createSuperAdmin();
        // Só letras: a busca também procura os algarismos do texto no CNPJ e, por acaso, acharia outros escritórios.
        $t = $this->createTenantWithOwner(['name' => 'Silva & Associados '.strtr(self::uid(), '0123456789', 'ghijklmnop')]);
        $id = $t['tenant']->id;
        $name = $t['tenant']->name;
        $reason = 'Solicitação do titular por e-mail';
        $wrong = $sa['client']->del("/superadmin/tenants/$id", ['confirmName' => mb_strtolower($name), 'reason' => $reason, 'skipExport' => true]);
        $this->assertSame(422, $wrong->status());
        $this->assertSame('CONFIRMATION_MISMATCH', $wrong->json('error.code'));
        $this->assertSame(428, $sa['client']->del("/superadmin/tenants/$id", ['confirmName' => $name, 'reason' => $reason, 'skipExport' => false])->status());
        $other = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $id, 'userId' => $other['user']->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE']);
        $storage = app(StorageService::class);
        $storage->put("tenants/$id/document.txt", 'Documento', 'text/plain');
        $ok = $sa['client']->del("/superadmin/tenants/$id", ['confirmName' => $name, 'reason' => $reason, 'skipExport' => true]);
        $this->assertSame(200, $ok->status(), $ok->getContent());
        $this->assertNotEmpty($ok->json('purgedAt'));
        $this->assertSame([], $storage->list("tenants/$id/")['items']);
        $this->assertSame(0, Membership::admin()->where('tenantId', $id)->count());
        $tomb = Tenant::admin()->findOrFail($id);
        $this->assertNotNull($tomb->purgedAt);
        $this->assertNull($tomb->purgeScheduledAt);
        $this->assertSame(401, $t['client']->get('/contacts')->status());
        $this->assertSame([], $sa['client']->get('/superadmin/tenants?includeDeleted=1&q='.urlencode($name))->json('data'));
        $res = $sa['client']->post("/superadmin/tenants/$id/restore");
        $this->assertSame('CANNOT_RESTORE', $res->json('error.code'));
    }

    public function test_exclusao_nao_antecipa_prazo_nem_interrompe_exportacao(): void
    {
        ['client' => $client] = $this->createSuperAdmin();
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $path = "/superadmin/tenants/{$tenant->id}";
        $delete = ['confirmName' => $tenant->name, 'reason' => 'Encerramento definitivo do contrato', 'skipExport' => true];
        $export = $client->post("$path/exports", ['includeFiles' => false])->assertAccepted()->json('id');
        $client->del($path, $delete)->assertConflict()->assertJsonPath('error.code', 'EXPORT_IN_PROGRESS');
        $this->assertNull($tenant->fresh()->deletedAt);

        $due = Carbon::now()->addDay();
        $tenant->update(['deletedAt' => Carbon::now(), 'purgeScheduledAt' => $due]);
        $client->del($path, $delete)->assertConflict()->assertJsonPath('error.code', 'PURGE_NOT_DUE');
        $this->assertTrue($tenant->fresh()->purgeScheduledAt->isFuture());

        $tenant->update(['purgeScheduledAt' => Carbon::now()->subSecond()]);
        TenantExport::admin()->whereKey($export)->update(['status' => 'RUNNING']);
        $service = app(TenantsAdminService::class);
        $service->purgeDue();
        $this->assertNull($tenant->fresh()->purgedAt);
        $this->assertSame('RUNNING', TenantExport::admin()->findOrFail($export)->status);
        $client->post("$path/exports", ['includeFiles' => false])->assertConflict()->assertJsonPath('error.code', 'EXPORT_UNAVAILABLE');

        TenantExport::admin()->whereKey($export)->update(['status' => 'FAILED']);
        $service->purgeDue();
        $this->assertNotNull($tenant->fresh()->purgedAt);
        $client->post("$path/exports", ['includeFiles' => false])->assertConflict()->assertJsonPath('error.code', 'EXPORT_UNAVAILABLE');
    }

    public function test_exclusao_sem_dispensa_exige_exportacao_ainda_disponivel(): void
    {
        ['client' => $client, 'user' => $admin] = $this->createSuperAdmin();
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $path = "/superadmin/tenants/{$tenant->id}";
        $now = Carbon::now();
        $expired = TenantExport::admin()->create(['tenantId' => $tenant->id, 'requestedById' => $admin->id,
            'status' => 'DONE', 'finishedAt' => $now->copy()->subDays(2), 'expiresAt' => $now->copy()->subDay(), 'fileKey' => "exports/{$tenant->id}/expired.zip"]);
        $client->get($path)->assertOk()->assertJsonPath('recentExport', null);
        $client->del($path, ['confirmName' => $tenant->name, 'reason' => 'Encerramento definitivo do contrato', 'skipExport' => false])
            ->assertStatus(428)->assertJsonPath('error.code', 'EXPORT_REQUIRED');
        $this->assertNull($tenant->fresh()->deletedAt);

        $expired->update(['expiresAt' => $now->copy()->addDay()]);
        $failed = TenantExport::admin()->create(['tenantId' => $tenant->id, 'requestedById' => $admin->id, 'status' => 'FAILED']);
        $failed->update(['createdAt' => $now->copy()->addSecond()]);
        $client->get($path)->assertOk()->assertJsonPath('lastExport.id', $failed->id)->assertJsonPath('recentExport.id', $expired->id);
    }

    public function test_exportacao_zip_sem_segredos_e_purge(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $id = $t['tenant']->id;
        FinancialCategory::admin()->create(['tenantId' => $id, 'name' => 'Categoria '.self::uid(), 'color' => '#336699']);
        $r = $sa['client']->post("/superadmin/tenants/$id/exports", ['includeFiles' => false]);
        $this->assertSame(202, $r->status(), $r->getContent());
        $this->assertSame(409, $sa['client']->post("/superadmin/tenants/$id/exports", ['includeFiles' => false])->status());
        $exportId = $r->json('id');
        $this->assertSame('QUEUED', TenantExport::admin()->findOrFail($exportId)->status);
        $this->assertTrue(app(JobsService::class)->runNow('tenants.export', ['exportId' => $exportId, '__tenantId' => $id, '__userId' => $sa['user']->id])['ok']);
        $dl = $sa['client']->get("/superadmin/exports/$exportId/download");
        $this->assertSame(200, $dl->getStatusCode());
        $zip = $dl->baseResponse->getContent();
        $this->assertSame('PK', substr($zip, 0, 2));
        $this->assertStringContainsString('manifest.json', $zip);
        $this->assertStringContainsString('data/FinancialCategory.jsonl', $zip);
        $deleted = $sa['client']->del("/superadmin/tenants/$id", ['confirmName' => $t['tenant']->name, 'reason' => 'Encerramento definitivo do contrato', 'skipExport' => false]);
        $this->assertSame(200, $deleted->status(), $deleted->getContent());
        $this->assertSame(0, TenantExport::admin()->where('tenantId', $id)->count());
        $this->assertSame([], app(StorageService::class)->list("exports/$id/")['items']);
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $id)->where('action', 'tenant.purge')->count());
        $this->assertSame(0, FinancialCategory::admin()->where('tenantId', $id)->count());
    }

    public function test_csv_bom_separador_e_filtro(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner(['name' => 'CSV Teste '.self::uid()]);
        $r = $sa['client']->get('/superadmin/tenants/export.csv?q='.urlencode($t['tenant']->name));
        $this->assertSame(200, $r->getStatusCode());
        $text = $r->baseResponse->getContent();
        $this->assertStringStartsWith("\u{FEFF}", $text);
        $lines = explode("\r\n", trim($text));
        $this->assertCount(2, $lines);
        $this->assertSame('Escritório', str_replace("\u{FEFF}", '', explode(';', $lines[0])[0]));
        $this->assertStringContainsString($t['tenant']->name, $lines[1]);
    }

    public function test_usuarios_link_revogacao_e_auditoria(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $link = $sa['client']->post("/superadmin/users/{$t['user']->id}/password-reset", ['delivery' => 'LINK']);
        $this->assertSame(200, $link->status(), $link->getContent());
        $this->assertStringContainsString('/reset-password/', $link->json('link'));
        $this->assertGreaterThan(0, $sa['client']->post("/superadmin/users/{$t['user']->id}/sessions/revoke", [])->json('revoked'));
        $this->assertSame(401, $t['client']->get('/auth/me')->status());
        $a = $sa['client']->get("/superadmin/audit-logs?action=user.&actorId={$sa['user']->id}");
        $this->assertContains('user.password_reset.link', array_column($a->json('data'), 'action'));
        $this->assertSame(200, $sa['client']->get('/superadmin/audit-logs/'.$a->json('data.0.id'))->status());
        $this->assertSame(422, $sa['client']->get('/superadmin/audit-logs?from=2020-01-01&to=2026-01-01')->status());
        // Atividades mostra o nome da ação também nas que vêm dos escritórios e da conta da pessoa.
        $t = $this->createTenantWithOwner();
        $t['client']->put('/me/preferences', ['timezone' => 'America/Manaus'])->assertOk();
        $row = $sa['client']->get("/superadmin/audit-logs?action=user.preferences.&actorId={$t['user']->id}")->json('data.0');
        $this->assertSame(['user.preferences.update', 'Preferências do perfil alteradas', 'Preferências do perfil alteradas'], [$row['action'], $row['actionLabel'], $row['summary']]);
    }

    /** Atividades: as faturas da plataforma ficam em Cobranças, e a cobrança automática não as repete. */
    public function test_atividades_separam_faturas_da_cobranca_automatica(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner()['tenant']->id;
        foreach (['billing.invoice.paid', 'billing.invoice.cancel', 'billing.dunning.pause', 'billing.webhook.reprocess'] as $action) {
            AuditLog::admin()->create(['tenantId' => $t, 'action' => $action, 'entity' => 'PlatformInvoice']);
        }
        $actions = static function (string $filter) use ($sa, $t): array {
            $r = $sa['client']->get("/superadmin/audit-logs?tenantId=$t&$filter")->assertOk();
            $found = array_column($r->json('data'), 'action');
            sort($found);
            self::assertSame(count($found), $r->json('total'));

            return $found;
        };
        $this->assertSame(['billing.invoice.cancel', 'billing.invoice.paid'], $actions('action=billing.invoice.'));
        $this->assertSame(['billing.dunning.pause', 'billing.webhook.reprocess'], $actions('action=billing.&actionExcept=billing.invoice.'));
        // Sem o parâmetro novo, o filtro por prefixo segue como era.
        $this->assertCount(4, $actions('action=billing.'));
        $csv = $sa['client']->get("/superadmin/audit-logs/export.csv?tenantId=$t&action=billing.&actionExcept=billing.invoice.")->assertOk()->baseResponse->getContent();
        $this->assertStringContainsString('billing.dunning.pause', $csv);
        $this->assertStringNotContainsString('billing.invoice.', $csv);
    }

    /** auth-revocation: desativar a pessoa pelo painel derruba as sessões abertas e barra sessões novas até reativar. */
    public function test_desativar_usuario_revoga_as_sessoes_e_reativar_libera(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $second = $this->clientFor($t['user']->id, $t['tenant']->id);
        $this->assertSame(200, $t['client']->get('/auth/me')->status());

        $off = $sa['client']->patch("/superadmin/users/{$t['user']->id}", ['isActive' => false]);
        $this->assertSame(200, $off->status(), $off->getContent());
        $this->assertFalse((bool) User::admin()->find($t['user']->id)->isActive);
        $this->assertSame(401, $t['client']->get('/auth/me')->status());
        $this->assertSame(401, $second->get('/workspace/summary')->status());
        $this->assertSame(0, Session::admin()->where('userId', $t['user']->id)->whereNull('revokedAt')->count());
        // Uma sessão gravada depois (sem passar pelo login) também não vale enquanto a pessoa estiver inativa.
        $this->assertSame(401, $this->clientFor($t['user']->id, $t['tenant']->id)->get('/auth/me')->status());
        $this->assertSame('user.deactivate', AuditLog::admin()->where('entityId', $t['user']->id)->orderByDesc('createdAt')->value('action'));

        $on = $sa['client']->patch("/superadmin/users/{$t['user']->id}", ['isActive' => true]);
        $this->assertSame(200, $on->status(), $on->getContent());
        $this->assertSame(401, $t['client']->get('/auth/me')->status(), 'a sessão revogada não volta com a reativação');
        $this->assertSame(200, $this->clientFor($t['user']->id, $t['tenant']->id)->get('/auth/me')->status());
        $this->assertSame('user.reactivate', AuditLog::admin()->where('entityId', $t['user']->id)->orderByDesc('createdAt')->value('action'));
    }

    public function test_configuracoes_allowlist_e_signup(): void
    {
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->put('/superadmin/settings/security', ['value' => ['impersonationMaxMinutes' => 60, 'superadminIpAllowlist' => ['203.0.113.0/24']]]);
        $this->assertSame(422, $r->status(), $r->getContent());
        $this->assertStringContainsString('não está na lista', $r->getContent());
        $s = $sa['client']->get('/superadmin/settings');
        $this->assertArrayHasKey('trialPlanCode', $s->json('signup.value'));
    }
}
