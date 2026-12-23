<?php

namespace Tests\Feature;

use App\Models\Bill;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Asaas\AsaasService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Emissão e cancelamento da cobrança de lançamento e fatura no provedor (02-2-02, 02-1a-07, 02-1a-08, 02-1a-09, 02-1a-10). */
class AsaasEmissaoTest extends TestCase
{
    use AsaasFixtures;
    use AsaasProvedorFalso;

    private const CHAVE = '$aact_hmlg_a';

    /** Lançamento de R$ 1.500,00 em conta credenciada no Asaas em memória. */
    private function ready(): array
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->asaas = [];
        $this->fakeAsaas();
        $this->credentialAsaas($t);

        return $t;
    }

    private function bill(array $t, int $dueIn = 5): Bill
    {
        $due = self::addDays(self::todaySP(), $dueIn);
        $bill = Bill::admin()->create(['tenantId' => $t['tenant']->id, 'number' => random_int(1, 1000000), 'clientId' => $t['contact']->id, 'issueDate' => Carbon::now(), 'dueDate' => $due, 'grossValue' => '1500.00', 'taxes' => [], 'netValue' => '1500.00', 'status' => $dueIn < 0 ? 'OVERDUE' : 'OPEN', 'entryId' => $t['entry']->id]);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['billId' => $bill->id, 'dueDate' => $due]);

        return $bill;
    }

    /** @return array<string, array<string, mixed>> cobranças vivas no provedor */
    private function alive(): array
    {
        return array_filter($this->asaas[self::CHAVE]['payments'] ?? [], static fn ($p) => empty($p['deleted']));
    }

    private function entry(array $t): FinancialEntry
    {
        return FinancialEntry::admin()->findOrFail($t['entry']->id);
    }

    /** Cobrança aceita pelo provedor e não gravada aqui (a gravação caiu depois do aceite). */
    private function orphan(array $t, array $patch = []): string
    {
        $id = 'pay_orfa_'.self::uid();
        $this->asaas[self::CHAVE] ??= ['customers' => [], 'payments' => [], 'webhooks' => []];
        $this->asaas[self::CHAVE]['payments'][$id] = $patch + ['id' => $id, 'status' => 'PENDING', 'value' => 1500, 'netValue' => 1498, 'billingType' => 'BOLETO', 'dueDate' => $this->entry($t)->dueDate->format('Y-m-d'), 'externalReference' => "entry:{$t['entry']->id}", 'deleted' => false];

        return $id;
    }

    /** Roda `$change` no meio da emissão, logo depois de o provedor aceitar a cobrança. */
    private function during(callable $change): void
    {
        $this->asaasHook = function (string $method, string $path) use ($change) {
            if (str_ends_with($path, '/identificationField')) {
                $this->asaasHook = null;
                $change();
            }

            return null;
        };
    }

    public function test_registro_alterado_durante_a_emissao_desfaz_a_cobranca_e_avisa(): void
    {
        $changes = [
            'excluído' => static fn ($t) => FinancialEntry::admin()->where('id', $t['entry']->id)->update(['deletedAt' => Carbon::now()]),
            'baixado' => static fn ($t) => FinancialEntry::admin()->where('id', $t['entry']->id)->update(['settled' => true]),
            'valor mudou' => static fn ($t) => FinancialEntry::admin()->where('id', $t['entry']->id)->update(['value' => '999.00']),
        ];
        foreach ($changes as $label => $change) {
            $t = $this->ready();
            $this->during(static fn () => $change($t));
            $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO']);
            $this->assertSame([409, 'CHARGE_TARGET_CHANGED'], [$r->status(), $r->json('error.code')], $label);
            $this->assertSame([], $this->alive(), $label);
            $this->assertNull($this->entry($t)->chargeExternalId, $label);
        }
    }

    public function test_fatura_cancelada_durante_a_emissao_nao_fica_com_boleto(): void
    {
        $t = $this->ready();
        $bill = $this->bill($t);
        $this->during(static function () use ($t, $bill) {
            Bill::admin()->where('id', $bill->id)->update(['status' => 'CANCELED']);
            FinancialEntry::admin()->where('id', $t['entry']->id)->update(['deletedAt' => Carbon::now()]);
        });
        $t['client']->post("/financial/bills/{$bill->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(409);
        $this->assertSame([], $this->alive());
        $this->assertNull($bill->fresh()->chargeExternalId);

        // Se nem o cancelamento passa, a mensagem diz que o boleto pode estar valendo.
        $t = $this->ready();
        $this->asaasHook = function (string $method, string $path) use ($t) {
            if (str_ends_with($path, '/identificationField')) {
                FinancialEntry::admin()->where('id', $t['entry']->id)->update(['settled' => true]);
            }

            return $method === 'DELETE' ? Http::response([], 503) : null;
        };
        $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(409);
        $this->assertStringContainsString('Cancele-a em Cobranças', $r->json('error.message'));
    }

    public function test_cobranca_ja_paga_adotada_na_nova_emissao_da_baixa(): void
    {
        $t = $this->ready();
        $id = $this->orphan($t, ['status' => 'RECEIVED', 'paymentDate' => '2026-12-20']);
        $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->assertSame([$id, 'RECEIVED'], [$r->json('chargeExternalId'), $r->json('status')]);
        $e = $this->entry($t);
        $this->assertTrue($e->settled);
        $this->assertSame('2026-12-20', $e->settledAt->format('Y-m-d'));
        $this->assertCount(1, $this->asaas[self::CHAVE]['payments']);
    }

    public function test_cobranca_antiga_com_valor_vencimento_ou_forma_diferente_e_trocada(): void
    {
        foreach ([['value' => 1000], ['dueDate' => self::addDays(self::todaySP(), 40)], ['billingType' => 'PIX']] as $patch) {
            $t = $this->ready();
            $old = $this->orphan($t, $patch);
            $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
            $alive = $this->alive();
            $this->assertSame([$r->json('chargeExternalId')], array_keys($alive), json_encode($patch));
            $this->assertNotSame($old, $r->json('chargeExternalId'));
            $p = array_values($alive)[0];
            $this->assertEquals([1500, $this->entry($t)->dueDate->format('Y-m-d'), 'BOLETO'], [$p['value'], $p['dueDate'], $p['billingType']]);
        }
        // Igual à pedida: adota, sem segunda emissão.
        $t = $this->ready();
        $old = $this->orphan($t);
        $this->assertSame($old, $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId'));
        $this->assertCount(1, $this->alive());
    }

    public function test_emissao_de_vencido_devolve_o_vencimento_real_da_cobranca(): void
    {
        $t = $this->ready();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['dueDate' => self::addDays(self::todaySP(), -20)]);
        $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->assertSame(self::todaySP(), array_values($this->alive())[0]['dueDate']);
        $this->assertSame(self::todaySP(), $r->json('chargeDueDate'));
        // O vencimento do registro não muda.
        $this->assertSame(self::addDays(self::todaySP(), -20), $r->json('dueDate'));
    }

    public function test_cancelar_cobranca_de_outra_credencial_avisa_antes_de_liberar_o_registro(): void
    {
        $t = $this->ready();
        $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->credentialAsaas($t, '$aact_hmlg_outra');
        $url = "/financial/entries/{$t['entry']->id}/charge";
        $r = $t['client']->del($url)->assertStatus(409);
        $this->assertSame('CHARGE_NOT_FOUND_AT_PROVIDER', $r->json('error.code'));
        $this->assertStringContainsString('pode continuar valendo', $r->json('error.message'));
        $this->assertSame('PENDING', $this->entry($t)->chargeStatus);
        // Avisada, a pessoa repete e o registro fica livre: não é beco sem saída.
        $t['client']->del($url)->assertStatus(204);
        $this->assertSame('CANCELED', $this->entry($t)->chargeStatus);
        $this->assertCount(1, $this->alive());

        // Provedor diferente do que emitiu: a cobrança nem é procurada na conta de hoje.
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'PENDING', 'chargeProvider' => 'EFI', 'chargeExternalId' => '12345']);
        $this->asaasCalls = [];
        $t['client']->del($url)->assertStatus(409);
        $this->assertSame([], $this->asaasCalls);
    }

    public function test_cancelar_cobranca_de_teste_depois_de_ir_para_producao_continua_livre(): void
    {
        foreach (['sim_pay_1' => null, 'pay_1' => 'https://sandbox.asaas.com/i/pay_1'] as $id => $url) {
            $t = $this->ready();
            $this->credentialAsaas($t, '$aact_prod_b', 'PRODUCTION');
            FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeExternalId' => $id, 'chargeStatus' => 'PENDING', 'chargeProvider' => 'ASAAS', 'chargeUrl' => $url]);
            $t['client']->del("/financial/entries/{$t['entry']->id}/charge")->assertStatus(204);
            $this->assertSame('CANCELED', $this->entry($t)->chargeStatus);
        }
    }

    public function test_cancelar_cobranca_viva_ou_ja_removida_no_provedor(): void
    {
        $t = $this->ready();
        $url = "/financial/entries/{$t['entry']->id}/charge";
        $id = $t['client']->post($url, ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $this->asaas[self::CHAVE]['payments'][$id]['deleted'] = true;
        $t['client']->del($url)->assertStatus(204);
        $this->assertSame('CANCELED', $this->entry($t)->chargeStatus);
        $id = $t['client']->post($url, ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $t['client']->del($url)->assertStatus(204);
        $this->assertTrue($this->asaas[self::CHAVE]['payments'][$id]['deleted']);
    }

    public function test_cancelar_sem_credencial_diz_o_que_fazer(): void
    {
        $t = $this->ready();
        $url = "/financial/entries/{$t['entry']->id}/charge";
        $t['client']->post($url, ['billingType' => 'BOLETO'])->assertStatus(201);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => false]);
        $r = $t['client']->del($url)->assertStatus(422);
        $this->assertSame('ACCOUNT_NOT_CREDENTIALED', $r->json('error.code'));
        $this->assertStringContainsString('Credencie-a de novo', $r->json('error.message'));
    }

    public function test_no_ambiente_simulado_a_nova_emissao_depois_do_estorno_e_outra_cobranca(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $issue = static fn () => $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $first = $issue();
        app(AsaasService::class)->simulatedForAccount($t['account']->id)->mutateSilently($first, ['status' => 'REFUNDED']);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'REFUNDED']);
        $this->assertNotSame($first, $issue());
    }
}
