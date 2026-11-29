<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Services\StorageService;
use App\Models\Alert;
use App\Models\OutboundMessage;
use App\Models\Tenant;
use App\Models\TenantExport;
use App\Modules\Superadmin\DiscontinuedArchiveService;
use App\Modules\Superadmin\TenantsAdminService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;
use ZipArchive;

/**
 * Assinatura digital, certificados A1 do escritório, WhatsApp e intimações eletrônicas individuais foram removidos
 * (migration 2026_11_11_100000; docs/modulos/descontinuados.md). As rotas não voltam, o esquema public não os recria
 * e os dados preservados em `arquivo_descontinuado` ficam fora do runtime, mas saem no expurgo do escritório excluído.
 */
class RecursosDescontinuadosTest extends TestCase
{
    public function test_rotas_removidas_respondem_404(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        foreach ([['get', '/signatures'], ['post', '/signatures'], ['post', '/signatures/upload'], ['get', '/signatures/x'], ['get', '/office/certificates'], ['post', '/office/certificates'], ['del', '/office/certificates/x'], ['get', '/support/chat/status'], ['post', '/support/chat'], ['get', '/support/chat/messages'], ['post', '/support/chat/messages']] as [$method, $path]) {
            $this->assertSame(404, $c->{$method}($path)->status(), "$method $path");
        }
        foreach ([['get', '/public/signatures/token'], ['post', '/public/signatures/verify']] as [$method, $path]) {
            $this->assertSame(404, $this->{$method.'Json'}("/api/v1$path")->status(), "$method $path");
        }
        $sa = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM', 'OPERATIONS'])['client'];
        foreach ([['get', '/platform/signature-certificate'], ['put', '/superadmin/integrations/maps'], ['post', '/superadmin/integrations/maps/test']] as [$method, $path]) {
            $this->assertSame(404, $sa->{$method}($path)->status(), "$method $path");
        }
        $this->assertArrayNotHasKey('maps', $sa->get('/superadmin/integrations')->assertOk()->json());
    }

    public function test_esquema_public_nao_recria_os_recursos_removidos(): void
    {
        $owner = DB::connection('owner');
        $this->assertSame([], array_column($owner->select("SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND (relname LIKE 'Signature%' OR relname = 'DigitalCertificate')"), 'relname'));
        $this->assertSame([], array_column($owner->select("SELECT typname FROM pg_type WHERE typnamespace = 'public'::regnamespace AND typname LIKE 'Signature%'"), 'typname'));
        $this->assertSame([], array_column($owner->select("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'Plan' AND column_name IN ('maxSignatureSends', 'whatsappEnabled')) OR (table_name = 'PublicationSearch' AND column_name = 'courtCodes'))"), 'column_name'));
        $this->assertSame(0, (int) $owner->selectOne("SELECT count(*) AS n FROM \"FeatureFlag\" WHERE key IN ('whatsapp', 'signatures')")->n);
        // O runtime dos escritórios não enxerga o arquivo.
        $this->assertFalse((bool) $owner->selectOne("SELECT has_schema_privilege('orvya_app', 'arquivo_descontinuado', 'USAGE') AS ok")->ok);
    }

    public function test_modalidade_intimacao_e_recusada_tambem_no_banco(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $this->expectExceptionMessage('PublicationSearch_kind_check');
        DB::connection('admin')->table('PublicationSearch')->insert(['id' => 'ps'.self::uid(), 'tenantId' => $tenant->id, 'kind' => 'INTIMACAO', 'personKind' => 'PJ', 'name' => 'Escritório', 'homonymRisk' => false, 'scope' => 'ALL', 'states' => '{}', 'recipientIds' => '{'.$user->id.'}', 'activeFrom' => Carbon::now()]);
    }

    public function test_expurgo_do_escritorio_excluido_leva_os_registros_arquivados(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['tenant' => $other] = $this->createTenantWithOwner();
        $admin = DB::connection('admin');
        foreach ([$tenant, $other] as $t) {
            Ctx::runAsTenant($t->id, static fn () => DB::connection('owner')->table('arquivo_descontinuado.DigitalCertificate')->insert(['id' => 'dc'.self::uid(), 'tenantId' => $t->id, 'label' => 'A1', 'storageKey' => "tenants/{$t->id}/certificates/a.enc", 'passwordEnc' => 'x']));
        }
        Tenant::admin()->where('id', $tenant->id)->update(['deletedAt' => Carbon::now(), 'status' => 'CANCELED']);
        foreach ([null, Carbon::now()->addDay()] as $future) {
            Tenant::admin()->where('id', $tenant->id)->update(['purgeScheduledAt' => $future]);
            try {
                app(TenantsAdminService::class)->purge($tenant->id);
                $this->fail('Sem vencimento, nenhum dado pode ser removido.');
            } catch (AppError $e) {
                $this->assertSame('Não há expurgo vencido para este escritório.', $e->getMessage());
            }
            $this->assertSame(1, $admin->table('arquivo_descontinuado.DigitalCertificate')->where('tenantId', $tenant->id)->count());
        }
        Tenant::admin()->where('id', $tenant->id)->update(['purgeScheduledAt' => Carbon::now()->subSecond()]);
        $counts = app(TenantsAdminService::class)->purge($tenant->id)['counts'];
        $this->assertSame(1, $counts['arquivo_descontinuado.DigitalCertificate']);
        $this->assertSame(0, $admin->table('arquivo_descontinuado.DigitalCertificate')->where('tenantId', $tenant->id)->count());
        $this->assertSame(1, $admin->table('arquivo_descontinuado.DigitalCertificate')->where('tenantId', $other->id)->count());
        $this->limpar($other->id);
    }

    /** Certificado A1 e pesquisa de intimações arquivados do escritório, como a migration deixou. */
    private function arquivar(string $tenantId): void
    {
        Ctx::runAsTenant($tenantId, static function () use ($tenantId) {
            $owner = DB::connection('owner');
            $owner->table('arquivo_descontinuado.DigitalCertificate')->insert(['id' => 'dc'.self::uid(), 'tenantId' => $tenantId, 'label' => 'Certificado A1', 'storageKey' => "tenants/$tenantId/certificates/a.enc", 'passwordEnc' => 'cifrada', 'oabUf' => 'SP', 'oabNumber' => '123456']);
            $owner->table('arquivo_descontinuado.PublicationSearchIntimacao')->insert(['id' => 'ps'.self::uid(), 'tenantId' => $tenantId, 'kind' => 'INTIMACAO', 'personKind' => 'PJ', 'name' => 'Escritório', 'homonymRisk' => false, 'scope' => 'ALL', 'courtCodes' => '{TJSP}', 'recipientIds' => '{}', 'activeFrom' => Carbon::now(), 'publicationIds' => '{pub1,pub2}']);
        });
    }

    private function limpar(string $tenantId): void
    {
        Ctx::runAsTenant($tenantId, static function () use ($tenantId) {
            foreach (['DigitalCertificate', 'PublicationSearchIntimacao', 'AvisoEscritorio'] as $table) {
                DB::connection('owner')->table("arquivo_descontinuado.$table")->where('tenantId', $tenantId)->delete();
            }
        });
    }

    public function test_aviso_unico_aos_administradores_com_prazo_de_90_dias(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $this->arquivar($tenant->id);
        try {
            $service = app(DiscontinuedArchiveService::class);
            $this->assertSame(['envelopes' => 0, 'certificates' => 1, 'searches' => 1], $service->tenantsWithData()[$tenant->id]);
            $service->notifyPending();
            $notice = $service->notices()[$tenant->id];
            $prazo = Carbon::parse($notice->prazo);
            $this->assertTrue($prazo->between(Carbon::now()->addDays(89), Carbon::now()->addDays(91)), (string) $prazo);
            $this->assertSame(1, (int) $notice->destinatarios);
            $mail = OutboundMessage::admin()->where('tenantId', $tenant->id)->where('template', 'discontinued.notice')->get();
            $this->assertCount(1, $mail);
            $this->assertSame($user->email, $mail[0]->to);
            $html = (string) $mail[0]->payload['html'];
            $date = $prazo->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y');
            foreach ([$date, '1 certificado digital A1 cadastrado', '1 pesquisa de intimações eletrônicas', 'suporte@orvya.net'] as $text) {
                $this->assertStringContainsString($text, $html);
            }
            $alert = Alert::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->firstOrFail();
            $this->assertTrue((bool) $alert->important);
            $this->assertStringContainsString($date, $alert->title);
            // Aviso único: a próxima execução do cron não repete e-mail, notificação nem prazo.
            $service->notifyPending();
            $this->assertSame(1, OutboundMessage::admin()->where('tenantId', $tenant->id)->where('template', 'discontinued.notice')->count());
            $this->assertSame(1, Alert::admin()->where('tenantId', $tenant->id)->count());
            $this->assertSame($notice->prazo, $service->notices()[$tenant->id]->prazo);
        } finally {
            $this->limpar($tenant->id);
        }
    }

    public function test_expurgo_recusado_antes_do_aviso_e_do_fim_do_prazo(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $this->arquivar($tenant->id);
        $service = app(DiscontinuedArchiveService::class);
        try {
            $this->assertNotSame([], $service->purgeBlockers());
            $this->artisan('orvya:expurgar-arquivo-descontinuado', ['--executar' => true, '--confirmar' => 'EXPURGAR'])->assertExitCode(1);
            $service->notifyPending();
            $this->artisan('orvya:expurgar-arquivo-descontinuado', ['--executar' => true, '--confirmar' => 'EXPURGAR'])->assertExitCode(1);
            $this->assertTrue($service->exists());
            // Todos avisados: o expurgo só fica liberado depois dos 90 dias.
            $this->assertNotSame([], $service->purgeBlockers(Carbon::now()->addDays(89)));
            $this->assertSame([], $service->purgeBlockers(Carbon::now()->addDays(91)));
        } finally {
            $this->limpar($tenant->id);
        }
    }

    public function test_aviso_sem_destinatario_nao_conta_prazo_e_pode_ser_reparado(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $this->arquivar($tenant->id);
        $service = app(DiscontinuedArchiveService::class);
        try {
            DB::connection('owner')->table('arquivo_descontinuado.AvisoEscritorio')->insert(['tenantId' => $tenant->id, 'prazo' => Carbon::now()->subYear(), 'destinatarios' => 0]);
            $user->update(['isActive' => false]);
            $service->notifyPending();
            $this->assertArrayNotHasKey($tenant->id, $service->notices());
            $this->assertNotSame([], $service->purgeBlockers());
            $user->update(['isActive' => true]);
            $service->notifyPending();
            $notice = $service->notices()[$tenant->id];
            $this->assertSame(1, (int) $notice->destinatarios);
            $lastDay = Carbon::parse($notice->prazo)->setTimezone('America/Sao_Paulo')->endOfDay();
            $this->assertNotSame([], $service->purgeBlockers($lastDay));
            $this->assertSame([], $service->purgeBlockers($lastDay->copy()->addSecond()));
            TenantExport::admin()->create(['tenantId' => $tenant->id, 'requestedById' => $user->id, 'status' => 'QUEUED']);
            $this->assertNotSame([], $service->purgeBlockers($lastDay->copy()->addSecond()));
        } finally {
            $this->limpar($tenant->id);
        }
    }

    public function test_expurgo_e_pedido_de_exportacao_nao_podem_ser_iniciados_juntos(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $client] = $this->createSuperAdmin();
        $path = "/superadmin/tenants/{$tenant->id}/exports";
        $owner = DB::connection('owner');
        $owner->transaction(function () use ($owner, $client, $path, $tenant) {
            $owner->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [DiscontinuedArchiveService::PURGE_LOCK]);
            $client->post($path, ['includeFiles' => false])->assertConflict()->assertJsonPath('error.code', 'ARCHIVE_PURGE_IN_PROGRESS');
            $this->assertFalse(TenantExport::admin()->where('tenantId', $tenant->id)->exists());
        });
        $client->post($path, ['includeFiles' => false])->assertAccepted();
    }

    public function test_exportacao_traz_o_arquivo_sem_segredos_nem_certificados(): void
    {
        $sa = $this->createSuperAdmin();
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $id = $tenant->id;
        $this->arquivar($id);
        $storage = app(StorageService::class);
        $storage->ensureBucket();
        $storage->put("tenants/$id/signatures/relatorio.pdf", '%PDF relatorio', 'application/pdf');
        $storage->put("tenants/$id/certificates/a.enc", 'cifrado', 'application/octet-stream');
        try {
            $r = $sa['client']->post("/superadmin/tenants/$id/exports", ['includeFiles' => true]);
            $this->assertSame(202, $r->status(), $r->getContent());
            $this->assertTrue(app(JobsService::class)->runNow('tenants.export', ['exportId' => $r->json('id'), '__tenantId' => $id, '__userId' => $sa['user']->id])['ok']);
            $file = tempnam(sys_get_temp_dir(), 'exp');
            file_put_contents($file, $sa['client']->get('/superadmin/exports/'.$r->json('id').'/download')->baseResponse->getContent());
            $zip = new ZipArchive;
            $this->assertTrue($zip->open($file) === true);
            $cert = (string) $zip->getFromName('data/arquivo_descontinuado/DigitalCertificate.jsonl');
            $this->assertStringContainsString('"oabNumber":"123456"', $cert);
            $this->assertStringNotContainsString('passwordEnc', $cert);
            $search = json_decode(trim((string) $zip->getFromName('data/arquivo_descontinuado/PublicationSearchIntimacao.jsonl')), true);
            $this->assertSame(['TJSP'], $search['courtCodes']);
            $this->assertSame(['pub1', 'pub2'], $search['publicationIds']);
            $manifest = json_decode((string) $zip->getFromName('manifest.json'), true);
            $this->assertSame(1, $manifest['counts']['arquivo_descontinuado.DigitalCertificate']);
            $this->assertSame('%PDF relatorio', $zip->getFromName("files/tenants/$id/signatures/relatorio.pdf"));
            $this->assertFalse($zip->getFromName("files/tenants/$id/certificates/a.enc"));
            $zip->close();
            unlink($file);
        } finally {
            $this->limpar($id);
            $storage->remove("tenants/$id/signatures/relatorio.pdf");
            $storage->remove("tenants/$id/certificates/a.enc");
        }
    }
}
