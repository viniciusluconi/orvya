<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\FinancialAccount;
use App\Models\Tenant;
use App\Modules\Asaas\TenantAsaasService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Credencial do Asaas: mesma conta em dois lugares (02-1a-05), situação da integração (02-1a-15) e conferência do webhook (02-1a-23). */
class AsaasCredenciamentoTest extends TestCase
{
    use AsaasFixtures;
    use AsaasProvedorFalso;

    private const CHAVE = '$aact_hmlg_a';

    private function connect(array $t, string $accountId, string $key = self::CHAVE, string $env = 'SANDBOX')
    {
        return $t['client']->post("/financial/accounts/$accountId/charge-provider/connect", ['provider' => 'ASAAS', 'environment' => $env, 'apiKey' => $key]);
    }

    private function situation(array $t): ?string
    {
        return FinancialAccount::admin()->findOrFail($t['account']->id)->chargeStatus;
    }

    public function test_a_mesma_conta_do_asaas_nao_e_credenciada_em_duas_contas_financeiras(): void
    {
        $t = $this->office();
        $b = FinancialAccount::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Custas', 'kind' => 'CHECKING', 'isActive' => true]);
        $this->fakeAsaas();
        $this->connect($t, $t['account']->id)->assertStatus(200);
        $r = $this->connect($t, $b->id)->assertStatus(409);
        $this->assertSame('CHARGE_CREDENTIAL_IN_USE', $r->json('error.code'));
        $this->assertStringContainsString($t['account']->name, $r->json('error.message'));
        $this->assertFalse($b->fresh()->chargeEnabled);
        // Os avisos continuam chegando à primeira conta: o token do webhook não foi trocado.
        $hook = array_values($this->asaas[self::CHAVE]['webhooks'])[0];
        $this->assertSame(Crypto::sha256($hook['authToken']), $t['account']->fresh()->chargeWebhookTokenHash);
        // Outra chave da mesma conta do Asaas (mesma carteira) é o mesmo caso.
        $this->asaasHook = static fn (string $method, string $path) => $path === '/wallets/' ? Http::response(['data' => [['id' => 'wal_'.md5(self::CHAVE)]]]) : null;
        $this->connect($t, $b->id, '$aact_hmlg_nova')->assertStatus(409);
        $this->asaasHook = null;
        $this->connect($t, $b->id, '$aact_hmlg_outra')->assertStatus(200);
        // Trocar a chave da própria conta não é repetição.
        $this->connect($t, $t['account']->id)->assertStatus(200);
    }

    public function test_a_mesma_conta_em_outro_escritorio_nao_perde_o_webhook(): void
    {
        $a = $this->office();
        $b = $this->office();
        $this->fakeAsaas();
        $this->connect($a, $a['account']->id)->assertStatus(200);
        $this->connect($b, $b['account']->id)->assertStatus(200);
        $urls = array_column($this->asaas[self::CHAVE]['webhooks'], 'url');
        $this->assertCount(2, $urls);
        $this->assertStringEndsWith("/tenant/{$a['tenant']->id}", $urls[0]);
        $this->assertStringEndsWith("/tenant/{$b['tenant']->id}", $urls[1]);
        // De novo, cada um atualiza o seu.
        $this->connect($b, $b['account']->id)->assertStatus(200);
        $this->assertCount(2, $this->asaas[self::CHAVE]['webhooks']);
    }

    public function test_falha_passageira_nao_marca_erro_e_o_erro_se_desfaz_quando_a_chave_volta_a_responder(): void
    {
        $t = $this->office();
        $this->fakeAsaas();
        $this->connect($t, $t['account']->id)->assertStatus(200);
        $svc = app(TenantAsaasService::class);
        foreach ([503, 429] as $code) {
            $this->asaasHook = static fn () => Http::response([], $code);
            $svc->keepalive();
            $this->assertSame('ACTIVE', $this->situation($t), "HTTP $code");
        }
        $this->asaasHook = static fn () => Http::response([], 401);
        $svc->keepalive();
        $this->assertSame('ERROR', $this->situation($t));
        $this->asaasHook = null;
        $svc->keepalive();
        $this->assertSame('ACTIVE', $this->situation($t));

        // Chave boa e webhook interrompido: o erro continua.
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeStatus' => 'ERROR']);
        $id = array_key_first($this->asaas[self::CHAVE]['webhooks']);
        $this->asaas[self::CHAVE]['webhooks'][$id]['interrupted'] = true;
        $svc->keepalive();
        $this->assertSame('ERROR', $this->situation($t));
    }

    public function test_keepalive_nao_percorre_escritorio_excluido(): void
    {
        $t = $this->office();
        $this->fakeAsaas();
        $this->connect($t, $t['account']->id)->assertStatus(200);
        Tenant::admin()->where('id', $t['tenant']->id)->update(['deletedAt' => Carbon::now()]);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeLastCheckAt' => null]);
        app(TenantAsaasService::class)->keepalive();
        $this->assertNull(FinancialAccount::admin()->findOrFail($t['account']->id)->chargeLastCheckAt);
    }

    public function test_verificar_webhook_confere_endereco_e_se_esta_ligado(): void
    {
        $t = $this->office();
        $this->fakeAsaas();
        $this->connect($t, $t['account']->id)->assertStatus(200);
        $id = array_key_first($this->asaas[self::CHAVE]['webhooks']);
        $verify = fn () => $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/webhook/verify")->assertStatus(200)->json('status');
        $this->assertSame('ACTIVE', $verify());
        $good = $this->asaas[self::CHAVE]['webhooks'][$id];
        $this->asaas[self::CHAVE]['webhooks'][$id] = ['url' => 'https://outro.exemplo.com/avisos'] + $good;
        $this->assertSame('WEBHOOK_PENDING', $verify());
        $this->asaas[self::CHAVE]['webhooks'][$id] = ['enabled' => false] + $good;
        $this->assertSame('WEBHOOK_PENDING', $verify());
        $this->asaas[self::CHAVE]['webhooks'][$id] = ['interrupted' => true] + $good;
        $this->assertSame('ERROR', $verify());
    }
}
