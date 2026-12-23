<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Modules\Asaas\Schemas;
use App\Modules\Efi\EfiClient;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Padrões de cobrança da conta e limites do provedor: o que não vale no boleto é recusado ou não aparece como se valesse. */
class CobrancaPadroesTest extends TestCase
{
    use AsaasFixtures {
        setUp as private asaasSetUp;
        tearDown as private asaasTearDown;
    }

    private EfiFake $efi;

    /** @var list<string> */
    private array $accounts = [];

    protected function setUp(): void
    {
        $this->asaasSetUp();
        EfiClient::resetTokens();
        EfiClient::$retryDelaysMs = [0, 0, 0];
        $this->efi = new EfiFake('https://cobrancas-h.api.efipay.com.br');
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        FinancialAccount::admin()->whereIn('id', $this->accounts)->update(['chargeEnabled' => false]);
        $this->asaasTearDown();
    }

    private function connected(string $provider, string $environment = 'SIMULATED'): array
    {
        $this->efi->install();
        $t = $this->office();
        $this->accounts[] = $t['account']->id;
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => ['cpf' => self::cpf()], 'emails' => [['type' => 'PERSONAL', 'address' => 'cli-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        $t['base'] = "/financial/accounts/{$t['account']->id}/charge-provider";
        $t['client']->post("{$t['base']}/connect", ['provider' => $provider, 'environment' => $environment, 'clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET])->assertStatus(200);

        return $t;
    }

    private function charge(array $t, array $extra = []): TestResponse
    {
        return $t['client']->post('/financial/charges', $extra + ['accountId' => $t['account']->id, 'contactId' => $t['contact']->id, 'billingType' => 'BOLETO', 'value' => '90.00', 'dueDate' => self::addDays(self::todaySP(), 5), 'interestPct' => 1, 'fine' => ['type' => 'PERCENTAGE', 'value' => 2]]);
    }

    private static function fieldError(TestResponse $r): array
    {
        $r->assertStatus(422);

        return [$r->json('error.details.fieldErrors.0.path'), $r->json('error.details.fieldErrors.0.message')];
    }

    public function test_boleto_expirado_sai_como_expirada_na_lista_e_na_planilha(): void
    {
        $t = $this->connected('EFI', 'SANDBOX');
        $this->efi->transition((int) $this->charge($t)->json('id'), 'expired');
        $query = "accountId={$t['account']->id}&fresh=true";
        $t['client']->post('/financial/charges/sync', ['accountId' => $t['account']->id])->assertStatus(200);
        $this->assertSame('Expirada', $t['client']->get("/financial/charges?$query")->json('items.0.statusLabel'));
        $csv = $t['client']->get("/financial/charges/export?$query")->assertStatus(200)->getContent();
        $this->assertStringContainsString(';Expirada;', $csv);
        $this->assertStringNotContainsString('CANCELED', $csv);
    }

    public function test_planilhas_baixadas_a_noite_levam_a_data_de_hoje_no_nome(): void
    {
        $t = $this->connected('EFI');
        // 22h30 de Brasília, já o dia seguinte em UTC.
        $today = Carbon::now('America/Sao_Paulo')->format('Y-m-d');
        Carbon::setTestNow(Carbon::parse("$today 22:30", 'America/Sao_Paulo')->utc());
        $name = static fn (TestResponse $r) => $r->assertStatus(200)->headers->get('content-disposition');
        $this->assertStringContainsString("cobrancas-$today.csv", $name($t['client']->get("/financial/charges/export?accountId={$t['account']->id}")));
        $this->assertStringContainsString("extrato-efi-$today.csv", $name($t['client']->get("/financial/efi/{$t['account']->id}/statement/export?from=$today&to=$today")));
    }
}
