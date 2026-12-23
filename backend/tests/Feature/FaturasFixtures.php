<?php

namespace Tests\Feature;

use App\Models\Bill;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Modules\Asaas\WebhooksService;

/** Fatura do escritório com boleto/PIX emitido no provedor simulado. */
trait FaturasFixtures
{
    use FinancialFixtures;

    /** Escritório com conta credenciada (simulada) e uma fatura em aberto. */
    protected function officeWithBill(?string $dueDate = null): array
    {
        $s = $this->billable();
        Contact::admin()->where('id', $s['contact']->id)->update(['kind' => 'PERSON', 'documents' => json_encode(['cpf' => '52998224725'])]);
        $s['client']->post("/financial/accounts/{$s['defaultAccount']['id']}/asaas/connect", ['environment' => 'SIMULATED'])->assertOk();
        $s['bill'] = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][0]['id']], 'dueDate' => $dueDate ?? self::today()])->assertStatus(201)->json();

        return $s;
    }

    protected function issueCharge(array $s): string
    {
        return $s['client']->post("/financial/bills/{$s['bill']['id']}/charge", ['billingType' => 'UNDEFINED'])->assertStatus(201)->json('chargeExternalId');
    }

    /** Evento do provedor pela conta da cobrança, no mesmo caminho do webhook. */
    protected function providerEvent(array $s, string $event, string $paymentId, array $payment = []): void
    {
        app(WebhooksService::class)->ingest([
            'scope' => 'TENANT', 'provider' => 'ASAAS', 'tenantId' => $s['tenant']->id, 'accountId' => $s['defaultAccount']['id'],
            'payload' => ['id' => 'evt_'.self::uid(), 'event' => $event, 'dateCreated' => gmdate('Y-m-d H:i:s', time() - 3 * 3600 + 60), 'payment' => $payment + ['id' => $paymentId, 'status' => substr($event, 8), 'value' => 938.5, 'externalReference' => "bill:{$s['bill']['id']}"]],
        ], ['inline' => 'await']);
    }

    protected function billOf(array $s): Bill
    {
        return Bill::admin()->findOrFail($s['bill']['id']);
    }

    protected function secondAccount(array $s): FinancialAccount
    {
        return FinancialAccount::admin()->create(['tenantId' => $s['tenant']->id, 'name' => 'Caixa', 'kind' => 'CASH', 'isActive' => true]);
    }
}
