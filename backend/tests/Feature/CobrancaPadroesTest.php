<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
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

    public function test_desconto_padrao_de_100_por_cento_ou_mais_e_recusado_no_campo(): void
    {
        $t = $this->connected('ASAAS');
        $settings = static fn (array $discount) => ['finePct' => 2, 'interestPct' => 1, 'discount' => $discount, 'notifyPayer' => false, 'registerFees' => true];
        foreach ([100, 150] as $value) {
            $this->assertSame(['discount.value', 'O desconto deve ser menor que 100%.'], self::fieldError($t['client']->put("{$t['base']}/settings", $settings(['type' => 'PERCENTAGE', 'value' => $value, 'dueDateLimitDays' => 0]))));
        }
        $this->assertSame(['discount.dueDateLimitDays', 'Máximo 60'], self::fieldError($t['client']->put("{$t['base']}/settings", $settings(['type' => 'PERCENTAGE', 'value' => 5, 'dueDateLimitDays' => 61]))));
        $t['client']->put("{$t['base']}/settings", $settings(['type' => 'PERCENTAGE', 'value' => 99.9, 'dueDateLimitDays' => 60]))->assertStatus(200);
        // Em reais, o limite depende do valor de cada cobrança.
        $t['client']->put("{$t['base']}/settings", $settings(['type' => 'FIXED', 'value' => 150, 'dueDateLimitDays' => 0]))->assertStatus(200);
        $this->assertSame('settings.discount.value', self::fieldError($t['client']->post("{$t['base']}/connect", ['provider' => 'ASAAS', 'environment' => 'SIMULATED', 'settings' => ['discount' => ['type' => 'PERCENTAGE', 'value' => 150]]]))[0]);
    }

    public function test_juros_acima_do_maximo_da_efi_sao_recusados_em_vez_de_cortados(): void
    {
        $t = $this->connected('EFI', 'SANDBOX');
        $this->assertSame(['interestPct', 'Máximo de 9,9% ao mês nas cobranças da Efí.'], self::fieldError($this->charge($t, ['interestPct' => 20])));
        $this->assertSame([], $this->efi->charges);
        $this->charge($t, ['interestPct' => 9.9])->assertStatus(201)->assertJsonPath('interestPct', 9.9);

        $settings = ['finePct' => 2, 'interestPct' => 10, 'notifyPayer' => false, 'registerFees' => true];
        $this->assertSame('interestPct', self::fieldError($t['client']->put("{$t['base']}/settings", $settings))[0]);
        $credentials = ['provider' => 'EFI', 'environment' => 'SANDBOX', 'clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET];
        $this->assertSame('interestPct', self::fieldError($t['client']->post("{$t['base']}/connect", $credentials + ['settings' => $settings]))[0]);
        $t['client']->put("{$t['base']}/settings", ['interestPct' => 9.9] + $settings)->assertStatus(200);

        $asaas = $this->connected('ASAAS');
        $asaas['client']->put("{$asaas['base']}/settings", $settings)->assertStatus(200);
        $this->charge($asaas, ['interestPct' => 20])->assertStatus(201);
    }

    public function test_recredenciar_na_efi_confere_os_juros_ja_salvos_na_conta(): void
    {
        $t = $this->connected('ASAAS');
        $settings = ['finePct' => 2, 'interestPct' => 10, 'notifyPayer' => false, 'registerFees' => true];
        $t['client']->put("{$t['base']}/settings", $settings)->assertStatus(200);
        $connect = static fn (array $extra = []) => $t['client']->post("{$t['base']}/connect", $extra + ['provider' => 'EFI', 'environment' => 'SIMULATED', 'clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET]);
        $connect()->assertStatus(409)->assertJsonPath('error.code', 'CHARGE_PROVIDER_IN_USE');
        $t['client']->del($t['base'])->assertStatus(204);
        $this->assertSame(['interestPct', 'Máximo de 9,9% ao mês nas cobranças da Efí.'], self::fieldError($connect()));
        $this->assertSame('interestPct', self::fieldError($connect(['settings' => ['finePct' => 1]]))[0]);
        $connect(['settings' => ['interestPct' => 9.9]])->assertStatus(200)->assertJsonPath('settings.interestPct', 9.9);
        $connect()->assertStatus(200);
        // Padrão salvo na própria conta Efí quando o limite era 10%.
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeSettings' => $settings]);
        $this->assertSame('interestPct', self::fieldError($connect())[0]);
    }

    public function test_link_de_cartao_da_efi_nao_mostra_juros_nem_multa_que_nao_cobra(): void
    {
        $t = $this->connected('EFI', 'SANDBOX');
        // Os aplicativos mandam os padrões da conta também no cartão.
        $id = $this->charge($t, ['billingType' => 'CREDIT_CARD', 'interestPct' => 20])->assertStatus(201)->json('id');
        $detail = $t['client']->get("/financial/charges/$id/detail?accountId={$t['account']->id}")->assertStatus(200);
        $this->assertSame([0, 0], [$detail->json('charge.interestPct'), $detail->json('charge.fine.value')]);
        $boleto = $this->charge($t)->assertStatus(201);
        $this->assertSame([1, 2], [$boleto->json('interestPct'), $boleto->json('fine.value')]);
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

    public function test_cobranca_cancelada_pelo_escritorio_sai_como_cancelada_no_detalhe_e_no_carne(): void
    {
        $t = $this->connected('EFI', 'SANDBOX');
        $account = $t['account']->id;
        $id = $this->charge($t)->json('id');
        $t['client']->del("/financial/charges/$id?accountId=$account")->assertStatus(204);
        $t['client']->get("/financial/charges/$id/detail?accountId=$account")->assertStatus(200)->assertJsonPath('charge.statusLabel', 'Cancelada');

        $carnet = $this->charge($t, ['billingType' => 'CARNET', 'installmentCount' => 2])->assertStatus(201)->json('installment');
        $canceled = $t['client']->post("/financial/charges/carnets/$carnet/cancel", ['accountId' => $account])->assertStatus(200);
        $this->assertSame(['Cancelada', 'Cancelada'], array_column($canceled->json('parcels'), 'statusLabel'));
    }

    public function test_planilhas_baixadas_a_noite_levam_a_data_de_hoje_no_nome(): void
    {
        // 22h30 de ontem em Brasília, já o dia seguinte em UTC. O acesso é feito nesse horário, para a sessão valer.
        $today = Carbon::now('America/Sao_Paulo')->subDay()->format('Y-m-d');
        Carbon::setTestNow(Carbon::parse("$today 22:30", 'America/Sao_Paulo')->utc());
        $t = $this->connected('EFI');
        $name = static fn (TestResponse $r) => $r->assertStatus(200)->headers->get('content-disposition');
        $this->assertStringContainsString("cobrancas-$today.csv", $name($t['client']->get("/financial/charges/export?accountId={$t['account']->id}")));
        $this->assertStringContainsString("extrato-efi-$today.csv", $name($t['client']->get("/financial/efi/{$t['account']->id}/statement/export?from=$today&to=$today")));
    }

    public function test_notify_client_continua_aceito_e_nao_promete_aviso(): void
    {
        $this->assertTrue(Schemas::charge()->parse(['notifyClient' => true])['notifyClient']);
    }

    private function entryCharge(array $t, array $settings): TestResponse
    {
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeSettings' => json_encode($settings + ['finePct' => 2, 'interestPct' => 1, 'discount' => null, 'notifyPayer' => false, 'registerFees' => false])]);
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->firstOrFail();
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => self::addDays(self::todaySP(), 5), 'description' => 'Consulta', 'value' => '50.00', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id]);

        return $t['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO']);
    }

    public function test_boleto_de_lancamento_recusa_juros_e_desconto_padrao_que_o_boleto_nao_levaria(): void
    {
        $t = $this->connected('EFI', 'SANDBOX');
        $r = $this->entryCharge($t, ['interestPct' => 10])->assertStatus(422)->assertJsonPath('error.code', 'CHARGE_INTEREST_LIMIT');
        $this->assertStringContainsString('9,9%', $r->json('error.message'));
        $this->assertSame([], $this->efi->charges);
        $this->entryCharge($t, ['interestPct' => 9.9])->assertStatus(201);

        $discount = static fn (float $value) => ['discount' => ['type' => 'FIXED', 'value' => $value, 'dueDateLimitDays' => 0]];
        foreach (['EFI' => $t, 'ASAAS' => $this->connected('ASAAS')] as $provider => $office) {
            foreach ([50, 80] as $value) {
                $this->entryCharge($office, $discount($value))->assertStatus(422)->assertJsonPath('error.code', 'CHARGE_DISCOUNT_LIMIT');
            }
            $this->entryCharge($office, $discount(49.99))->assertStatus(201);
        }
        $this->entryCharge($t, ['discount' => ['type' => 'PERCENTAGE', 'value' => 100, 'dueDateLimitDays' => 0]])->assertStatus(422)->assertJsonPath('error.code', 'CHARGE_DISCOUNT_LIMIT');
        // No Asaas os juros vão até 10%.
        $this->entryCharge($this->connected('ASAAS'), ['interestPct' => 10])->assertStatus(201);
    }
}
