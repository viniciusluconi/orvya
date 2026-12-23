<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\FinancialEntry;
use App\Models\ProviderCustomerLink;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Cliente do Asaas de cada contato: troca de conta ou ambiente (02-1a-01) e cadastro corrigido no Orvya (02-T2-03). */
class AsaasClienteProvedorTest extends TestCase
{
    use AsaasFixtures;
    use AsaasProvedorFalso;

    private const SANDBOX = '$aact_hmlg_a';

    private const PRODUCAO = '$aact_prod_b';

    private function base(array $t): string
    {
        return "/financial/accounts/{$t['account']->id}/charge-provider";
    }

    private function connect(array $t, string $env, string $key): void
    {
        $t['client']->post($this->base($t).'/connect', ['provider' => 'ASAAS', 'environment' => $env, 'apiKey' => $key])->assertStatus(200);
    }

    private function links(array $t): array
    {
        return ProviderCustomerLink::admin()->where('accountId', $t['account']->id)->pluck('externalCustomerId')->all();
    }

    /** Emite para o lançamento e cancela, para poder emitir de novo. */
    private function charge(array $t, int $status = 201): ?string
    {
        $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus($status);

        return $r->json('chargeExternalId');
    }

    private function free(array $t): void
    {
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeExternalId' => null, 'chargeStatus' => null]);
    }

    public function test_do_simulado_para_producao_o_cliente_e_cadastrado_de_novo(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $this->charge($t);
        $this->free($t);
        $this->fakeAsaas();
        $t['client']->del($this->base($t))->assertStatus(204);
        $this->connect($t, 'PRODUCTION', self::PRODUCAO);
        $this->assertSame([], $this->links($t));
        $id = $this->charge($t);
        $this->assertSame($this->links($t)[0], $this->asaas[self::PRODUCAO]['payments'][$id]['customer']);
    }

    public function test_trocar_a_chave_por_outra_conta_limpa_vinculos_e_o_cache_de_clientes(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->fakeAsaas();
        $this->connect($t, 'SANDBOX', self::SANDBOX);
        $this->charge($t);
        $this->free($t);
        $cache = "asaas:customers:{$t['account']->id}";
        Redis::connection()->hset($cache, 'cus_x', '{"name":"Antigo"}');
        $this->connect($t, 'PRODUCTION', self::PRODUCAO);
        $this->assertSame([], $this->links($t));
        $this->assertSame(0, (int) Redis::connection()->exists($cache));
        $this->charge($t);
    }

    public function test_recredenciar_a_mesma_conta_mantem_o_vinculo(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->fakeAsaas();
        $this->connect($t, 'SANDBOX', self::SANDBOX);
        $this->charge($t);
        $before = $this->links($t);
        $this->connect($t, 'SANDBOX', self::SANDBOX);
        $t['client']->del($this->base($t))->assertStatus(204);
        $this->connect($t, 'SANDBOX', self::SANDBOX);
        $this->assertSame($before, $this->links($t));
        $this->assertCount(1, $this->asaas[self::SANDBOX]['customers']);
    }

    public function test_vinculo_antigo_que_nao_existe_no_provedor_se_recupera_na_emissao(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->fakeAsaas();
        $this->credentialAsaas($t);
        ProviderCustomerLink::admin()->create(['tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'provider' => 'ASAAS', 'contactId' => $t['contact']->id, 'externalCustomerId' => 'cus_de_outra_conta']);
        $id = $this->charge($t);
        $customer = $this->asaas[self::SANDBOX]['payments'][$id]['customer'];
        $this->assertNotSame('cus_de_outra_conta', $customer);
        $this->assertSame([$customer], $this->links($t));

        // Cliente excluído no painel do Asaas: outro é cadastrado, e não uma cobrança para quem não existe mais.
        $this->free($t);
        $this->asaas[self::SANDBOX]['payments'] = [];
        $this->asaas[self::SANDBOX]['customers'][$customer]['deleted'] = true;
        $this->charge($t);
        $this->assertNotSame([$customer], $this->links($t));
    }

    public function test_cadastro_corrigido_e_opcao_de_avisos_chegam_ao_cliente_do_provedor(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->fakeAsaas();
        $this->credentialAsaas($t);
        $this->charge($t);
        $this->free($t);
        $this->asaas[self::SANDBOX]['payments'] = [];
        $id = $this->links($t)[0];
        $this->asaas[self::SANDBOX]['customers'][$id]['mobilePhone'] = '11999990000';
        $this->assertTrue($this->asaas[self::SANDBOX]['customers'][$id]['notificationDisabled']);

        $cpf = self::cpf();
        Contact::admin()->where('id', $t['contact']->id)->update(['name' => 'Nome Corrigido', 'documents' => json_encode(['cpf' => $cpf]), 'emails' => json_encode([['type' => 'PERSONAL', 'address' => 'novo@teste.local']])]);
        $t['client']->put($this->base($t).'/settings', ['finePct' => 2, 'interestPct' => 1, 'notifyPayer' => true, 'registerFees' => true])->assertStatus(200);
        $this->charge($t);
        $c = $this->asaas[self::SANDBOX]['customers'][$id];
        $this->assertSame(['Nome Corrigido', $cpf, 'novo@teste.local', false], [$c['name'], $c['cpfCnpj'], $c['email'], $c['notificationDisabled']]);
        // O que o Orvya não tem (o telefone, preenchido no Asaas) não é apagado.
        $this->assertSame('11999990000', $c['mobilePhone']);
        $this->assertSame([$id], $this->links($t));
    }

    public function test_falha_ao_atualizar_o_cliente_nao_emite_com_o_dado_antigo(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->fakeAsaas();
        $this->credentialAsaas($t);
        $this->charge($t);
        $this->free($t);
        $this->asaas[self::SANDBOX]['payments'] = [];
        $this->asaasHook = static fn (string $method, string $path) => $method === 'PUT' && str_starts_with($path, '/customers/') ? Http::response([], 503) : null;
        $this->charge($t, 502);
        $this->assertSame([], $this->asaas[self::SANDBOX]['payments']);
    }
}
