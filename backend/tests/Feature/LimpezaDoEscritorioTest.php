<?php

namespace Tests\Feature;

use App\Models\Bill;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Limpezas de Configurações › Escritório: o que elas recusam e o que não pode sobrar. */
class LimpezaDoEscritorioTest extends TestCase
{
    use AcessoFixtures;

    /** @param array{user: object, tenant: object} $o @param array<string, mixed> $extra */
    private static function lancamento(array $o, array $extra): FinancialEntry
    {
        $tenantId = $o['tenant']->id;

        return FinancialEntry::admin()->create($extra + [
            'tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::now()->addDays(5), 'description' => 'Parcela', 'value' => '100.00',
            'categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->firstOrFail()->id,
            'accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->firstOrFail()->id, 'createdById' => $o['user']->id,
        ]);
    }

    public function test_cobranca_em_aberto_no_provedor_impede_as_duas_limpezas(): void
    {
        $o = $this->escritorio();
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $o;
        FinancialAccount::admin()->where('tenantId', $tenant->id)->update(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS']);
        $cliente = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $user->id]);
        $avulso = self::lancamento($o, ['chargeExternalId' => 'pay_1', 'chargeStatus' => 'PENDING']);
        // A fatura e o lançamento dela têm a mesma cobrança: conta uma vez.
        $daFatura = self::lancamento($o, ['chargeExternalId' => 'pay_2', 'chargeStatus' => 'OVERDUE']);
        $fatura = Bill::admin()->create(['tenantId' => $tenant->id, 'number' => 1, 'clientId' => $cliente->id, 'issueDate' => Carbon::now(), 'dueDate' => Carbon::now(), 'grossValue' => '100.00', 'taxes' => [],
            'netValue' => '100.00', 'status' => 'OVERDUE', 'entryId' => $daFatura->id, 'chargeExternalId' => 'pay_2', 'chargeStatus' => 'OVERDUE']);

        foreach (['cleanup-financial' => 'LIMPAR', 'cleanup-account' => $tenant->name] as $rota => $confirm) {
            $client->post("/office/maintenance/$rota", ['confirm' => $confirm])->assertStatus(409)
                ->assertJsonPath('error.code', 'CLEANUP_OPEN_CHARGES')
                ->assertJsonPath('error.message', 'Há 2 cobranças em aberto no provedor de cobrança. Cancele-as no Financeiro antes da limpeza, para o cliente não pagar uma cobrança que sumiu daqui.');
        }
        $this->assertNotNull(FinancialEntry::admin()->find($avulso->id));
        $this->assertNotNull(Bill::admin()->find($fatura->id));

        // Cancelada, paga ou de conta que já não está conectada (não há como cancelar por aqui): a limpeza segue.
        FinancialEntry::admin()->where('id', $avulso->id)->update(['chargeStatus' => 'RECEIVED']);
        FinancialEntry::admin()->where('id', $daFatura->id)->update(['chargeStatus' => 'CANCELED']);
        Bill::admin()->where('id', $fatura->id)->update(['chargeStatus' => 'CANCELED']);
        self::lancamento($o, ['chargeExternalId' => 'pay_3', 'chargeStatus' => 'PENDING', 'accountId' => FinancialAccount::admin()->create(['tenantId' => $tenant->id, 'name' => 'Antiga', 'kind' => 'CHECKING'])->id]);
        $client->post('/office/maintenance/cleanup-financial', ['confirm' => 'LIMPAR'])->assertOk()->assertJson(['entries' => 3, 'bills' => 1]);
    }
}
