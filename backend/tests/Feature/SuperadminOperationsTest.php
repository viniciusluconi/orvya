<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Core\Jobs\JobsService;
use App\Models\AuditLog;
use App\Models\OutboundMessage;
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
        $input = ['text' => 'Aviso '.self::uid(), 'icon' => 'info', 'color' => 'blue', 'enabled' => true, 'dismissible' => true, 'hasButton' => false, 'buttonText' => '', 'buttonUrl' => '', 'expiresAt' => Carbon::now()->addDay()->toIso8601String()];
        $defaults = \App\Core\Shared\Notices::NOTICE_DEFAULTS;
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
        $admin = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $base = ['channel' => 'EMAIL', 'template' => 'generic', 'subject' => 'Assunto de teste', 'payload' => ['html' => '<p>conteudo-secreto</p>', 'text' => 'conteudo-secreto']];
        $failed = OutboundMessage::admin()->create($base + ['to' => 'falha-'.self::uid().'@teste.local', 'status' => 'FAILED', 'error' => 'Servidor recusou', 'attempts' => 5, 'lastAttemptAt' => Carbon::now()]);
        $sent = OutboundMessage::admin()->create($base + ['to' => 'enviado-'.self::uid().'@teste.local', 'status' => 'SENT', 'sentAt' => Carbon::now(), 'attempts' => 1]);
        $list = $admin['client']->get('/superadmin/system/mail?status=FAILED&q='.urlencode($failed->to));
        $this->assertSame(200, $list->status(), $list->getContent());
        $this->assertCount(1, $list->json('data'));
        $this->assertSame($failed->id, $list->json('data.0.id'));
        $this->assertStringNotContainsString('conteudo-secreto', $list->getContent());
        $this->assertSame(200, $admin['client']->post("/superadmin/system/mail/{$failed->id}/retry")->status());
        $this->assertLessThan(5, OutboundMessage::admin()->findOrFail($failed->id)->attempts);
        $this->assertSame(1, AuditLog::admin()->where('action', 'system.mail.retry')->where('entityId', $failed->id)->where('actorId', $admin['user']->id)->count());
        $this->assertSame('MAIL_NOT_FAILED', $admin['client']->post("/superadmin/system/mail/{$sent->id}/retry")->json('error.code'));
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['BILLING'])['client']->get('/superadmin/system/mail')->status());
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
            $this->assertSame(422, $admin['client']->put('/superadmin/settings/billing.webhookIps', ['value' => ['asaas' => ['nao-e-ip'], 'efi' => []]])->status());
            $this->assertSame(200, $admin['client']->put('/superadmin/settings/billing.webhookIps', ['value' => ['asaas' => ['203.0.113.0/24'], 'efi' => []]])->status());
            $this->assertSame(['203.0.113.0/24'], $settings->webhookAllowlist('asaas'));
            $this->assertSame(1, AuditLog::admin()->where('action', 'setting.update')->where('entityId', 'billing.webhookIps')->where('actorId', $admin['user']->id)->count());
        } finally {
            $settings->remove('billing.webhookIps');
            $settings->remove($legacy);
        }
    }

    public function test_saude_do_sistema_e_tarefa_indisponivel(): void
    {
        $admin = $this->createSuperAdmin();
        $system = $admin['client']->get('/superadmin/system');
        $this->assertSame(200, $system->status(), $system->getContent());
        $this->assertIsBool($system->json('health.worker'));
        $this->assertSame(422, $admin['client']->post('/superadmin/system/jobs/storage.recalc/run')->status());
        $this->assertStringNotContainsString('storage.recalc', $admin['client']->get('/superadmin/system/jobs')->getContent());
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
        foreach (['tenants.export', 'asaas.webhook.register', 'storage.copy', 'database.transfer'] as $job) {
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
