<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Notices;
use App\Models\AuditLog;
use App\Models\GlobalSetting;
use App\Models\OutboundMessage;
use App\Models\Plan;
use App\Models\PlatformNotice;
use App\Models\Session;
use App\Models\WebhookEvent;
use App\Modules\Superadmin\RetentionService;
use App\Modules\Superadmin\ZipBuilder;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** apps/api/test/superadmin-operations.api.test.ts, retention.service.test.ts e crons. */
class SuperadminOperationsTest extends TestCase
{
    public function test_noticia_publica_rascunho_publicacao_retirada_e_permissoes(): void
    {
        $admin = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM'])['client'];
        $reader = $this->createSuperAdmin('SUPPORT', ['PLATFORM'])['client'];
        $other = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS'])['client'];
        $feed = fn () => $this->getJson('/api/v1/public/news')->assertOk();
        $draft = ['title' => 'Agenda '.self::uid(), 'category' => 'NEWS', 'body' => 'Conheça os filtros da agenda.', 'published' => false];
        $this->getJson('/api/v1/superadmin/news')->assertUnauthorized();
        $other->get('/superadmin/news')->assertForbidden();
        $reader->post('/superadmin/news', $draft)->assertForbidden();
        $admin->post('/superadmin/news', array_merge($draft, ['category' => 'RELEASE']))->assertUnprocessable();
        $created = $admin->post('/superadmin/news', $draft)->assertCreated()->assertJsonPath('publishedAt', null);
        $id = $created->json('id');
        $path = '/superadmin/news/'.$id;

        try {
            $reader->get('/superadmin/news')->assertOk()->assertJsonFragment(['id' => $id]);
            $feed()->assertJsonMissing(['id' => $id]);
            $published = array_merge($draft, ['published' => true]);
            $result = $admin->put($path, $published + ['expectedUpdatedAt' => $created->json('updatedAt')])->assertOk();
            $firstDate = $result->json('publishedAt');
            $this->assertNotNull($firstDate);
            $article = collect($feed()->json('items'))->firstWhere('id', $id);
            $this->assertSame($draft['body'], $article['body']);
            $this->assertArrayNotHasKey('updatedAt', $article);
            $this->getJson('/api/v1/public/news?category=NEWS')->assertOk()->assertJsonFragment(['id' => $id]);
            $this->getJson('/api/v1/public/news?category=GUIDE')->assertOk()->assertJsonMissing(['id' => $id]);
            $this->getJson('/api/v1/public/news?limit=1')->assertOk()->assertJsonCount(1, 'items');
            $this->getJson('/api/v1/public/news?limit=16')->assertUnprocessable();
            $change = array_merge($published, ['title' => 'Agenda revisada '.self::uid()]);
            $edited = $admin->put($path, $change + ['expectedUpdatedAt' => $result->json('updatedAt')])->assertOk();
            $edited->assertJsonPath('publishedAt', $firstDate);
            $admin->put($path, $draft + ['expectedUpdatedAt' => '2000-01-01T00:00:00.000Z'])->assertConflict();
            $admin->put($path, $draft + ['expectedUpdatedAt' => $edited->json('updatedAt')])->assertOk()->assertJsonPath('publishedAt', null);
            $feed()->assertJsonMissing(['id' => $id]);
            $reader->del($path)->assertForbidden();
        } finally {
            $admin->del($path)->assertNoContent();
        }
        $reader->get('/superadmin/news')->assertJsonMissing(['id' => $id]);
    }

    public function test_avisos_manutencao_crud_e_dispensa(): void
    {
        $sa = $this->createSuperAdmin();
        $office = $this->createTenantWithOwner();
        $off = ['enabled' => false, 'message' => null, 'blockNonAdminLogin' => false];
        try {
            $this->assertSame(200, $sa['client']->put('/superadmin/settings/maintenance', ['value' => ['enabled' => true, 'message' => 'Voltamos às 18h', 'blockNonAdminLogin' => false]])->status());
            $first = $office['client']->get('/notices')->json('0');
            $this->assertSame('maintenance', $first['id']);
            $this->assertSame('Voltamos às 18h', $first['text']);
            $this->assertFalse($first['dismissible']);
        } finally {
            $sa['client']->put('/superadmin/settings/maintenance', ['value' => $off]);
        }
        $this->assertNotContains('maintenance', array_column($office['client']->get('/notices')->json(), 'id'));
    }

    public function test_avisos_crud_dispensa_e_auditoria(): void
    {
        $sa = $this->createSuperAdmin();
        $office = $this->createTenantWithOwner();
        $input = ['text' => 'Aviso '.self::uid(), 'icon' => 'info-circle', 'color' => 'blue', 'enabled' => true, 'dismissible' => true, 'hasButton' => false, 'buttonText' => '', 'buttonUrl' => '', 'expiresAt' => Carbon::now()->addDay()->toIso8601String()];
        $defaults = Notices::NOTICE_DEFAULTS;
        $body = array_merge($defaults, $input);
        unset($body['id'], $body['createdAt'], $body['updatedAt']);
        $created = $sa['client']->post('/superadmin/notices', $body);
        $this->assertSame(201, $created->status(), $created->getContent());
        $id = $created->json('id');
        $this->assertSame(1, AuditLog::admin()->where('action', 'notice.create')->where('entityId', $id)->count());
        $this->assertContains($id, array_column($office['client']->get('/notices')->json(), 'id'));
        $this->assertSame(204, $office['client']->post("/notices/$id/dismiss")->getStatusCode());
        $this->assertNotContains($id, array_column($office['client']->get('/notices')->json(), 'id'));
        $this->assertSame(204, $sa['client']->del("/superadmin/notices/$id")->getStatusCode());
        $this->assertNull(PlatformNotice::admin()->find($id));
    }

    public function test_email_lista_sem_conteudo_e_reenvia_so_falha(): void
    {
        $admin = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM']);
        $base = ['channel' => 'EMAIL', 'template' => 'generic', 'subject' => 'Assunto de teste', 'payload' => ['html' => '<p>conteudo-secreto</p>', 'text' => 'conteudo-secreto']];
        $failed = OutboundMessage::admin()->create($base + ['to' => 'falha-'.self::uid().'@teste.local', 'status' => 'FAILED', 'error' => 'Servidor recusou', 'attempts' => 5, 'lastAttemptAt' => Carbon::now()]);
        $sent = OutboundMessage::admin()->create($base + ['to' => 'enviado-'.self::uid().'@teste.local', 'status' => 'SENT', 'sentAt' => Carbon::now(), 'attempts' => 1]);
        $list = $admin['client']->get('/superadmin/integrations/smtp/messages?status=FAILED&q='.urlencode($failed->to));
        $this->assertSame(200, $list->status(), $list->getContent());
        $this->assertCount(1, $list->json('data'));
        $this->assertSame($failed->id, $list->json('data.0.id'));
        $this->assertStringNotContainsString('conteudo-secreto', $list->getContent());
        $this->assertSame(200, $admin['client']->post("/superadmin/integrations/smtp/messages/{$failed->id}/retry")->status());
        $this->assertLessThan(5, OutboundMessage::admin()->findOrFail($failed->id)->attempts);
        $this->assertSame(1, AuditLog::admin()->where('action', 'system.mail.retry')->where('entityId', $failed->id)->where('actorId', $admin['user']->id)->count());
        $this->assertSame('MAIL_NOT_FAILED', $admin['client']->post("/superadmin/integrations/smtp/messages/{$sent->id}/retry")->json('error.code'));
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['BILLING'])['client']->get('/superadmin/integrations/smtp/messages')->status());
        $this->assertSame(403, $this->createSuperAdmin('SUPPORT', ['PLATFORM'])['client']->post("/superadmin/integrations/smtp/messages/{$failed->id}/retry")->status());
    }

    public function test_ips_autorizados_lista_antiga_e_formato(): void
    {
        $settings = app(SettingsService::class);
        $admin = $this->createSuperAdmin();
        $legacy = 'billing.efi.webhookIpAllowlist';
        $settings->set($legacy, ['198.51.100.9']);
        try {
            $view = $admin['client']->get('/superadmin/settings')->json('billing\.webhookIps') ?? $admin['client']->get('/superadmin/settings')->json()['billing.webhookIps'];
            $this->assertSame('default', $view['source']);
            $this->assertSame(['198.51.100.9'], $view['value']['efi']);
            foreach (['nao-e-ip', '999.8.7.6', '198.51.100.9/33', '2001:db8::/129', 'deadbeef'] as $invalid) {
                $this->assertSame(422, $admin['client']->put('/superadmin/settings/billing.webhookIps', ['value' => ['asaas' => [$invalid], 'efi' => []]])->status());
            }
            $this->assertSame(200, $admin['client']->put('/superadmin/settings/billing.webhookIps', ['value' => ['asaas' => ['203.0.113.0/24'], 'efi' => []]])->status());
            $this->assertSame(['203.0.113.0/24'], $settings->webhookAllowlist('asaas'));
            $this->assertSame(1, AuditLog::admin()->where('action', 'setting.update')->where('entityId', 'billing.webhookIps')->where('actorId', $admin['user']->id)->count());
        } finally {
            $settings->remove('billing.webhookIps');
            $settings->remove($legacy);
        }
    }

    public function test_smtp_pela_rota_generica_exige_o_mesmo_esquema_e_area(): void
    {
        config(['orvya.smtp.host' => null]);
        $platform = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM'])['client'];
        $operations = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS'])['client'];
        $path = '/superadmin/settings/mail.smtp';
        $input = ['host' => 'smtp.invalid', 'port' => 70000, 'security' => 'inválida', 'fromName' => 'Teste', 'fromEmail' => 'invalido'];
        $before = GlobalSetting::admin()->find('mail.smtp')?->getAttributes();
        $operations->put($path, ['value' => $input])->assertForbidden();
        $platform->put($path, ['value' => $input])->assertUnprocessable();
        $this->assertSame($before, GlobalSetting::admin()->find('mail.smtp')?->getAttributes());
    }

    public function test_signup_nao_regrava_a_regra_comercial_sem_acesso_a_area(): void
    {
        $platform = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM'])['client'];
        $billing = $this->createSuperAdmin('SUPER_ADMIN', ['BILLING'])['user'];
        $settings = app(SettingsService::class);
        $keys = ['billing.general', 'signup.enabled', 'signup.trialPlanCode'];
        $before = GlobalSetting::admin()->whereIn('key', $keys)->get()->keyBy('key');
        $path = '/superadmin/settings/signup';
        $input = ['enabled' => false, 'trialPlanCode' => Plan::admin()->where('isActive', true)->firstOrFail()->code];
        try {
            $settings->set('billing.general', ['firstDueDays' => 7], $billing->id);
            $platform->put($path, ['value' => $input + ['trialFallbackPlanCode' => $input['trialPlanCode']]])->assertForbidden();
            $platform->put($path, ['value' => $input + ['trialFallbackPlanCode' => null]])->assertOk();
            $rule = GlobalSetting::admin()->findOrFail('billing.general');
            $this->assertSame(['firstDueDays' => 7], $rule->value);
            $this->assertSame($billing->id, $rule->updatedBy);
        } finally {
            foreach ($keys as $key) {
                if (isset($before[$key])) {
                    $settings->set($key, $before[$key]->value, $before[$key]->updatedBy);
                } else {
                    $settings->remove($key);
                }
            }
        }
    }

    public function test_saude_dos_servicos_no_painel_e_paginas_tecnicas_removidas(): void
    {
        $admin = $this->createSuperAdmin();
        $dashboard = $admin['client']->get('/superadmin/dashboard');
        $this->assertSame(200, $dashboard->status(), $dashboard->getContent());
        $services = collect($dashboard->json('services'))->keyBy('key');
        foreach (['api', 'database', 'redis', 'worker', 'scheduler', 'storage', 'mail'] as $key) {
            $this->assertContains($services[$key]['status'] ?? null, ['ok', 'warning', 'error', 'off'], $key);
        }
        $this->assertSame('ok', $services['database']['status']);
        $this->assertNotNull($dashboard->json('version.app'));
        foreach (['/superadmin/system/jobs', '/superadmin/database', '/superadmin/ops/servers', '/superadmin/app-version'] as $path) {
            $this->assertSame(404, $admin['client']->get($path)->status(), $path);
        }
    }

    public function test_testes_de_integracao_exigem_escrita(): void
    {
        $support = $this->createSuperAdmin('SUPPORT', ['PLATFORM']);
        $this->assertSame(403, $support['client']->post('/superadmin/integrations/smtp/test', ['to' => 'a@b.co'])->status());
        $this->assertSame(403, $support['client']->post('/superadmin/integrations/storage/test')->status());
    }

    public function test_crons_com_mesmos_nomes_e_padroes(): void
    {
        $crons = array_column(app(JobsService::class)->listCrons(), 'pattern', 'name');
        $this->assertSame('45 4 * * *', $crons['retention.purge']);
        $this->assertSame('0 5 * * *', $crons['tenants.purge']);
        $this->assertSame('*/15 * * * *', $crons['exports.cleanup']);
        foreach (['tenants.export', 'asaas.webhook.register', 'storage.copy'] as $job) {
            $this->assertContains($job, app(JobsService::class)->handlerNames());
        }
    }

    public function test_retencao_preserva_em_processamento_e_audita(): void
    {
        $old = Carbon::now()->subDays(400);
        $make = fn (string $status) => WebhookEvent::admin()->create(['provider' => 'ASAAS', 'externalId' => 'evt_'.self::uid(), 'eventType' => 'TESTE', 'payload' => [], 'status' => $status, 'receivedAt' => $old]);
        $done = $make('PROCESSED');
        $failed = $make('FAILED');
        $user = $this->createSuperAdmin();
        $sessionId = hash('sha256', self::uid());
        Session::admin()->create(['id' => $sessionId, 'kind' => 'APP', 'userId' => $user['user']->id, 'expiresAt' => $old, 'absoluteExpiresAt' => $old]);
        $result = app(RetentionService::class)->purge();
        $this->assertSame(0, $result['failed']);
        $this->assertArrayNotHasKey('auditLogs', $result);
        $this->assertNull(WebhookEvent::admin()->find($done->id));
        $this->assertNotNull(WebhookEvent::admin()->find($failed->id));
        $this->assertNull(Session::admin()->find($sessionId));
        $this->assertGreaterThan(0, AuditLog::admin()->where('action', 'retention.purge')->where('createdAt', '>=', Carbon::now()->subMinute())->count());
    }

    public function test_retencao_respeita_o_instante_limite_independente_do_fuso(): void
    {
        $settings = $this->mock(SettingsService::class);
        $settings->shouldReceive('invalidate')->with('retention');
        $settings->shouldReceive('get')->with('retention', [])->andReturn(['webhookDays' => 14]);
        $now = Carbon::parse('2026-11-26T19:00:00+09:00');
        $limit = $now->copy()->utc()->subDays(14);
        $make = static fn (Carbon $at) => WebhookEvent::admin()->create(['provider' => 'ASAAS', 'externalId' => 'evt_'.self::uid(), 'eventType' => 'TESTE', 'payload' => [], 'status' => 'PROCESSED', 'receivedAt' => $at]);
        $expired = $make($limit->copy()->subSecond());
        $boundary = $make($limit);
        $within = $make($limit->copy()->addMinute());
        app(RetentionService::class)->purge($now);
        $this->assertNull($expired->fresh());
        $this->assertNotNull($boundary->fresh());
        $this->assertNotNull($within->fresh());
    }

    public function test_retencao_legada_invalida_nao_antecipa_expurgo(): void
    {
        $settings = $this->mock(SettingsService::class);
        $settings->shouldReceive('invalidate')->with('retention');
        $settings->shouldReceive('get')->with('retention', [])->andReturn(['webhookDays' => 'inválido']);
        $this->expectException(\UnexpectedValueException::class);
        app(RetentionService::class)->purge();
    }

    public function test_zip_le_com_zip_archive(): void
    {
        $zip = new ZipBuilder;
        $zip->add('data/a.txt', 'conteúdo');
        $zip->add('manifest.json', '{}');
        $path = tempnam(sys_get_temp_dir(), 'zip');
        file_put_contents($path, $zip->toBuffer());
        $archive = new \ZipArchive;
        $this->assertTrue($archive->open($path) === true);
        $this->assertSame('conteúdo', $archive->getFromName('data/a.txt'));
        $archive->close();
        unlink($path);
    }
}
