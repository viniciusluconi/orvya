<?php

namespace Tests\Feature;

use App\Models\Tenant;
use App\Modules\Superadmin\TenantsAdminService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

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
        foreach ([['get', '/signatures'], ['post', '/signatures'], ['post', '/signatures/upload'], ['get', '/signatures/x'], ['get', '/office/certificates'], ['post', '/office/certificates'], ['del', '/office/certificates/x']] as [$method, $path]) {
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
            DB::connection('owner')->table('arquivo_descontinuado.DigitalCertificate')->insert(['id' => 'dc'.self::uid(), 'tenantId' => $t->id, 'label' => 'A1', 'storageKey' => "tenants/{$t->id}/certificates/a.enc", 'passwordEnc' => 'x']);
        }
        Tenant::admin()->where('id', $tenant->id)->update(['deletedAt' => Carbon::now(), 'status' => 'CANCELED']);
        $counts = app(TenantsAdminService::class)->purge($tenant->id)['counts'];
        $this->assertSame(1, $counts['arquivo_descontinuado.DigitalCertificate']);
        $this->assertSame(0, $admin->table('arquivo_descontinuado.DigitalCertificate')->where('tenantId', $tenant->id)->count());
        $this->assertSame(1, $admin->table('arquivo_descontinuado.DigitalCertificate')->where('tenantId', $other->id)->count());
        DB::connection('owner')->table('arquivo_descontinuado.DigitalCertificate')->where('tenantId', $other->id)->delete();
    }
}
