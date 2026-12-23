<?php

namespace Tests\Feature;

use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\ProviderCharge;
use App\Models\ProviderStatementLine;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/** Troca e remoção da credencial da Efí: cópias locais da conta anterior (02-1a-14) e notificações já emitidas (02-1b-07). */
class EfiCredenciamentoTest extends TestCase
{
    use AsaasFixtures {
        setUp as baseSetUp;
    }

    private EfiFake $efi;

    protected function setUp(): void
    {
        $this->baseSetUp();
        EfiClient::resetTokens();
        EfiClient::$retryDelaysMs = [0, 0, 0];
        $this->efi = new EfiFake('https://cobrancas-h.api.efipay.com.br');
        $this->efi->install(['https://cobrancas.api.efipay.com.br']);
    }

    private function base(array $t): string
    {
        return "/financial/accounts/{$t['account']->id}/charge-provider";
    }

    private function connect(array $t, string $env = 'SANDBOX'): void
    {
        $t['client']->post($this->base($t).'/connect', ['provider' => 'EFI', 'environment' => $env, 'clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET])->assertStatus(200);
    }

    /** Conta com um boleto no espelho, uma linha de extrato e o certificado. */
    private function efiOffice(): array
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connect($t);
        $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $t['client']->get("/financial/charges?accountId={$t['account']->id}")->assertStatus(200);
        ProviderStatementLine::admin()->create(['tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'provider' => 'EFI', 'externalId' => 'E'.self::uid(), 'source' => 'PIX_IN', 'direction' => 'IN', 'amount' => '10.00', 'occurredAt' => Carbon::now()]);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeCertificateEnc' => 'v1:certificado', 'statementSyncedAt' => Carbon::now()]);
        $this->assertSame([1, 1], $this->copies($t));

        return $t;
    }

    /** @return array{0: int, 1: int} cobranças no espelho e linhas do extrato */
    private function copies(array $t): array
    {
        return [ProviderCharge::admin()->where('accountId', $t['account']->id)->count(), ProviderStatementLine::admin()->where('accountId', $t['account']->id)->count()];
    }

    private function storedClient(array $t, string $clientId): void
    {
        $a = $t['account']->fresh();
        FinancialAccount::admin()->where('id', $a->id)->update(['chargeCredentialsEnc' => app(EfiService::class)->seal($a->id, $a->tenantId, ['clientId' => $clientId] + app(EfiService::class)->credentialsOf($a))]);
    }

    public function test_de_homologacao_para_producao_as_cobrancas_e_o_extrato_de_teste_saem(): void
    {
        $t = $this->efiOffice();
        $this->efi->charges = [];
        $this->connect($t, 'PRODUCTION');
        $this->assertSame([0, 0], $this->copies($t));
        $a = $t['account']->fresh();
        $this->assertNull($a->statementSyncedAt);
        // O certificado é da conta e do ambiente anteriores.
        $this->assertNull($a->chargeCertificateEnc);
        $this->assertSame(0, $t['client']->get("/financial/charges?accountId={$t['account']->id}")->assertStatus(200)->json('total'));
    }

    public function test_mesma_conta_mantem_espelho_extrato_e_certificado(): void
    {
        $t = $this->efiOffice();
        $this->connect($t);
        $this->assertSame([1, 1], $this->copies($t));
        // Aplicação nova na mesma conta (outro Client_Id): a Efí reconhece as cobranças do espelho.
        $this->storedClient($t, 'Client_Id_antigo');
        $this->connect($t);
        $this->assertSame([1, 1], $this->copies($t));
        $this->assertNotNull($t['account']->fresh()->chargeCertificateEnc);
        // Outra conta no mesmo ambiente: nenhuma cobrança reconhecida.
        $this->storedClient($t, 'Client_Id_antigo');
        $this->efi->charges = [];
        $this->connect($t);
        $this->assertSame([0, 0], $this->copies($t));
    }

    public function test_remover_e_credenciar_de_novo_mantem_a_notificacao_dos_boletos_ja_emitidos(): void
    {
        $t = $this->efiOffice();
        $sent = collect($this->efi->requests)->last(static fn ($r) => $r['path'] === '/v1/charge/one-step');
        $token = basename($sent['body']['metadata']['notification_url']);
        $id = (int) FinancialEntry::admin()->findOrFail($t['entry']->id)->chargeExternalId;
        $t['client']->del($this->base($t))->assertStatus(204);
        $a = $t['account']->fresh();
        $this->assertSame([false, null, null], [$a->chargeEnabled, $a->chargeProvider, $a->chargeWebhookTokenHash]);
        // Só o token da notificação fica: a credencial sai.
        $this->assertSame(['notificationToken' => $token], app(EfiService::class)->credentialsOf($a));
        $this->connect($t);
        $notification = $this->efi->transition($id, 'paid', ['paid_at' => gmdate('Y-m-d H:i:s')]);
        // A consulta à Efí roda na fila: executa aqui o que a notificação enfileirou.
        Queue::fake([HandlerJob::class]);
        $this->call('POST', "/api/v1/webhooks/efi/tenant/{$t['tenant']->id}/$token", [], [], [], ['CONTENT_TYPE' => 'application/x-www-form-urlencoded'], http_build_query(['notification' => $notification]))->assertStatus(200);
        foreach (Queue::pushed(HandlerJob::class, static fn (HandlerJob $j) => $j->jobName === 'efi.notification.fetch') as $job) {
            app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, 0, $job->tries, []);
        }
        $this->assertTrue(FinancialEntry::admin()->findOrFail($t['entry']->id)->settled);
    }
}
