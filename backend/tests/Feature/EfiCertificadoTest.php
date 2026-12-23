<?php

namespace Tests\Feature;

use App\Models\Alert;
use App\Models\FinancialAccount;
use App\Models\Tenant;
use App\Modules\Efi\EfiAccountService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Certificado da conta Efí: remoção sem perder o extrato, aviso de vencimento, pesquisa por valor e trava da sincronização. */
class EfiCertificadoTest extends TestCase
{
    use EfiExtratoCenario;

    private const P12_SEM_CHAVE = 'MIICRAIBAzCCAfoGCSqGSIb3DQEHAaCCAesEggHnMIIB4zCCAd8GCSqGSIb3DQEHAaCCAdAEggHMMIIByDCCAcQGCyqGSIb3DQEMCgEDoIIBszCCAa8GCiqGSIb3DQEJFgGgggGfBIIBmzCCAZcwggE9oAMCAQICFBmEs4r41Sm4eTKExjcoouo0EWBpMAoGCCqGSM49BAMCMCAxHjAcBgNVBAMMFW9ydnlhLXRlc3RlLXNlbS1jaGF2ZTAgFw0yNjEyMjMwMjU0MjBaGA8yMTI2MTEyOTAyNTQyMFowIDEeMBwGA1UEAwwVb3J2eWEtdGVzdGUtc2VtLWNoYXZlMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEavx8eBPRTY4ZPABH3BUPNU3ugazZvRTUtqj6GJlisZSSQ636oj4g7Ql0W5BIsqjsehbQc2wycDlgij89A4DB36NTMFEwHQYDVR0OBBYEFOcS1s9NuBoAEuPwhJHtwIjQYp5YMB8GA1UdIwQYMBaAFOcS1s9NuBoAEuPwhJHtwIjQYp5YMA8GA1UdEwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIhALKesJs4FA6CU6PFXavLY/6E6U6Ng70WOPHYJVZMCk8YAiBoV7GxvV+QTvu8UrH+4LfZuLyv74D/rdu4kLaWcsxtsjBBMDEwDQYJYIZIAWUDBAIBBQAEIFIc2iixIzuojrmGNse2fyNECkQBcI6zNmOalj15fPSABAh/85NJjkMwjwICCAA=';

    protected function setUp(): void
    {
        parent::setUp();
        $this->fakePix();
    }

    public function test_remover_o_certificado_mantem_o_extrato_guardado(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['recebidos'] = [self::received('E1', '300.00', 3600)];
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        $t['client']->del("{$t['base']}/certificate")->assertStatus(204);

        $st = $t['client']->get("{$t['base']}/statement")->assertStatus(200);
        self::assertSame('300.00', $st->json('totals.in'));
        self::assertFalse($t['client']->get("{$t['base']}/certificate")->json('available'));
        $t['client']->get("{$t['base']}/balance")->assertStatus(422);
        self::assertTrue($t['client']->post("{$t['base']}/statement/sync")->json('skipped'));

        // Certificado novo da mesma conta: retoma sem duplicar.
        $t['client']->upload("{$t['base']}/certificate", 'file', self::p12(), 'cert.p12')->assertStatus(200);
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        self::assertSame(1, $t['client']->get("{$t['base']}/statement")->json('total'));
    }

    public function test_conta_sem_certificado_e_sem_historico_continua_pedindo_o_certificado(): void
    {
        $t = $this->office();
        self::assertSame('EFI_CERTIFICATE_MISSING', $t['client']->get("{$t['base']}/statement")->assertStatus(422)->json('error.code'));
    }

    public function test_certificado_sem_a_chave_privada_e_recusado_como_arquivo_invalido(): void
    {
        // .p12 só com o certificado (openssl pkcs12 -export -nokeys): nenhuma nova tentativa faria a conexão funcionar.
        $semChave = base64_decode(self::P12_SEM_CHAVE);
        $t = $this->office();
        $r = $t['client']->upload("{$t['base']}/certificate", 'file', $semChave, 'cert.p12')->assertStatus(422);
        self::assertStringContainsString('Arquivo de certificado inválido', (string) $r->json('error.details.fieldErrors.0.message'));
        self::assertNull(self::account($t['account']->id)->chargeCertificateEnc);
    }

    public function test_aviso_de_vencimento_nao_vai_para_escritorio_excluido(): void
    {
        $alive = $this->office();
        $gone = $this->office();
        FinancialAccount::admin()->whereIn('id', [$alive['account']->id, $gone['account']->id])->update(['chargeCertificateEnc' => 'x', 'chargeCertificateExpiresAt' => Carbon::now()->addDays(3)]);
        Tenant::admin()->where('id', $gone['tenant']->id)->update(['deletedAt' => Carbon::now()]);
        app(EfiAccountService::class)->checkCertificates();
        self::assertSame(1, Alert::admin()->where('tenantId', $alive['tenant']->id)->count());
        self::assertSame(0, Alert::admin()->where('tenantId', $gone['tenant']->id)->count());
    }

    public function test_pesquisa_por_valor_aceita_ponto_ou_virgula(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['recebidos'] = [self::received('E1', '1234.56', 3600), self::received('E2', '1234.00', 3600), self::received('E3', '12.50', 3600)];
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        $find = static fn (string $q) => array_column($t['client']->get("{$t['base']}/statement?q=".rawurlencode($q))->json('items'), 'endToEndId');
        foreach (['1234.56' => ['E1'], '1.234,56' => ['E1'], '1234,56' => ['E1'], 'R$ 1.234,56' => ['E1'], '1.234' => ['E2'], '1234' => ['E2'], '12.50' => ['E3'], '12,5' => ['E3'], '123456' => []] as $q => $ids) {
            self::assertSame($ids, $find((string) $q), "pesquisa por $q");
        }
    }

    public function test_sincronizacao_so_solta_a_propria_trava(): void
    {
        $t = $this->officeWithCertificate();
        $key = "efi:statement:lock:{$t['account']->id}";
        // A sincronização passou do prazo da trava e outra começou no meio dela.
        $this->pix['recebidos'] = [self::received('E1', '1.00', 60)];
        $svc = app(EfiAccountService::class);
        $this->aoConsultar = static fn () => Redis::connection()->set($key, 'outra-sincronizacao', 'EX', 600);
        $svc->sync(self::account($t['account']->id));
        self::assertSame('outra-sincronizacao', Redis::connection()->get($key));
        Redis::connection()->del($key);
        $this->aoConsultar = null;
        $svc->sync(self::account($t['account']->id));
        self::assertEmpty(Redis::connection()->get($key));
    }
}
