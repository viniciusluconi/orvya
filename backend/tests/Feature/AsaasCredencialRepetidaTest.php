<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Asaas\AsaasService;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Escritório que já tinha a mesma conta do Asaas em duas contas financeiras, antes de o credenciamento recusar a repetição
 * (02-1a-05): as duas guardam o mesmo webhook, com o token da última. Ao desfazer a repetição, a que fica volta a dar baixa.
 */
class AsaasCredencialRepetidaTest extends TestCase
{
    use AsaasFixtures;
    use AsaasProvedorFalso;

    private const CHAVE = '$aact_hmlg_a';

    /** A conta padrão, credenciada antes, e "Custas", que ficou com o token do webhook. @return array{0: array<string, mixed>, 1: FinancialAccount} */
    private function repeated(): array
    {
        $t = $this->tenantWithCharge();
        $last = FinancialAccount::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Custas', 'kind' => 'CHECKING', 'isActive' => true]);
        $this->fakeAsaas();
        $this->connect($t, $last->id)->assertStatus(200);
        $last->refresh();
        FinancialAccount::admin()->where('id', $t['account']->id)->update([
            'chargeEnabled' => true, 'chargeProvider' => 'ASAAS', 'chargeStatus' => 'ACTIVE', 'chargeEnvironment' => 'SANDBOX', 'chargeWalletId' => $last->chargeWalletId, 'chargeWebhookId' => $last->chargeWebhookId, 'chargeWebhookTokenHash' => str_repeat('a', 64),
            'chargeCredentialsEnc' => app(AsaasService::class)->encryptAccountKey($t['account']->id, $t['tenant']->id, self::CHAVE), 'chargeCredentialedAt' => now()->subYear(),
        ]);

        return [$t, $last];
    }

    private function connect(array $t, string $accountId, string $key = self::CHAVE)
    {
        return $t['client']->post("/financial/accounts/$accountId/charge-provider/connect", ['provider' => 'ASAAS', 'environment' => 'SANDBOX', 'apiKey' => $key]);
    }

    private function remove(array $t, string $accountId): void
    {
        $t['client']->del("/financial/accounts/$accountId/charge-provider")->assertSuccessful();
    }

    /** @return list<array<string, mixed>> */
    private function hooks(): array
    {
        return array_values(array_filter($this->asaas[self::CHAVE]['webhooks'], static fn ($w) => empty($w['deleted'])));
    }

    /** O provedor tem um webhook ligado, com o token que a conta aceita. */
    private function assertReceives(string $accountId): void
    {
        $a = FinancialAccount::admin()->findOrFail($accountId);
        $hooks = $this->hooks();
        $this->assertCount(1, $hooks);
        $this->assertSame([$hooks[0]['id'], Crypto::sha256($hooks[0]['authToken']), 'ACTIVE'], [$a->chargeWebhookId, $a->chargeWebhookTokenHash, $a->chargeStatus]);
    }

    public function test_remover_qualquer_das_duas_deixa_a_outra_recebendo(): void
    {
        foreach (['a que tem o token', 'a que não tem'] as $case) {
            [$t, $last] = $this->repeated();
            [$gone, $stays] = $case === 'a que tem o token' ? [$last->id, $t['account']->id] : [$t['account']->id, $last->id];
            $this->remove($t, $gone);
            $this->assertReceives($stays);
            // Sem repetição, remover a última apaga o webhook.
            $this->remove($t, $stays);
            $this->assertSame([], $this->hooks(), $case);
        }
    }

    public function test_depois_de_remover_a_repetida_o_pagamento_da_que_fica_da_baixa(): void
    {
        [$t, $last] = $this->repeated();
        $id = 'pay_'.self::uid();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeProvider' => 'ASAAS', 'chargeExternalId' => $id, 'chargeStatus' => 'PENDING']);
        $this->remove($t, $last->id);
        $this->postJson("/api/v1/webhooks/asaas/tenant/{$t['tenant']->id}", ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_RECEIVED', 'dateCreated' => gmdate('Y-m-d H:i:s'), 'payment' => ['object' => 'payment', 'id' => $id, 'status' => 'RECEIVED', 'value' => 1500, 'externalReference' => "entry:{$t['entry']->id}"]], ['asaas-access-token' => $this->hooks()[0]['authToken']])->assertStatus(200);
        $this->assertTrue(FinancialEntry::admin()->findOrFail($t['entry']->id)->settled);
    }

    public function test_trocar_a_chave_de_uma_por_outra_conta_do_asaas_tambem_devolve_o_webhook(): void
    {
        [$t, $last] = $this->repeated();
        $this->connect($t, $last->id, '$aact_hmlg_outra')->assertStatus(200);
        $this->assertReceives($t['account']->id);
        $this->assertCount(1, $this->asaas['$aact_hmlg_outra']['webhooks']);
    }

    public function test_se_nao_der_para_passar_o_webhook_a_conta_fica_pendente_e_a_verificacao_resolve(): void
    {
        [$t, $last] = $this->repeated();
        $this->asaasHook = static fn (string $method, string $path) => $method === 'PUT' && str_starts_with($path, '/webhooks/') ? Http::response([], 400) : null;
        $this->remove($t, $last->id);
        $this->assertSame('WEBHOOK_PENDING', $t['account']->fresh()->chargeStatus);
        $this->asaasHook = null;
        $this->assertSame('ACTIVE', $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/webhook/verify")->assertStatus(200)->json('status'));
        $this->assertReceives($t['account']->id);
    }

    public function test_remover_nao_apaga_o_webhook_que_ficou_com_outro_escritorio(): void
    {
        $t = $this->office();
        $this->fakeAsaas();
        $this->connect($t, $t['account']->id)->assertStatus(200);
        $id = array_key_first($this->asaas[self::CHAVE]['webhooks']);
        $this->asaas[self::CHAVE]['webhooks'][$id]['url'] = 'https://app.exemplo.com/api/v1/webhooks/asaas/tenant/outro';
        $this->remove($t, $t['account']->id);
        $this->assertCount(1, $this->hooks());
    }
}
