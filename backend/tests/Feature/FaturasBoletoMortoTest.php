<?php

namespace Tests\Feature;

use App\Models\Bill;
use App\Models\Contact;
use App\Models\Membership;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Boleto cancelado ou fatura já paga: o PDF e o Portal não mostram mais como pagar. */
class FaturasBoletoMortoTest extends TestCase
{
    use FinancialFixtures;

    private const CHARGE = ['chargeUrl' => 'https://cobranca.exemplo/1', 'boletoUrl' => 'https://cobranca.exemplo/1.pdf', 'identificationField' => '34191.79001', 'pixPayload' => '000201'];

    /** @return array<string, array{0: array<string, mixed>, 1: bool}> */
    public static function situations(): array
    {
        return [
            'em aberto com boleto vivo' => [['status' => 'OPEN', 'chargeStatus' => 'PENDING'], true],
            'vencida com boleto vencido' => [['status' => 'OVERDUE', 'chargeStatus' => 'OVERDUE'], true],
            'boleto cancelado' => [['status' => 'OPEN', 'chargeStatus' => 'CANCELED'], false],
            'boleto estornado' => [['status' => 'OPEN', 'chargeStatus' => 'REFUNDED'], false],
            'paga por fora com boleto vivo' => [['status' => 'PAID', 'chargeStatus' => 'PENDING'], false],
            'paga pelo boleto' => [['status' => 'PAID', 'chargeStatus' => 'RECEIVED'], false],
        ];
    }

    #[DataProvider('situations')]
    public function test_pdf_e_portal_so_mostram_cobranca_que_ainda_se_paga(array $situation, bool $payable): void
    {
        $s = $this->office();
        $bill = Bill::admin()->create(['tenantId' => $s['tenant']->id, 'number' => 1, 'clientId' => $s['contact']->id, 'issueDate' => Carbon::parse('2026-10-01', 'UTC'), 'dueDate' => Carbon::parse('2026-10-30', 'UTC'), 'grossValue' => '100.00', 'netValue' => '100.00', 'taxes' => [], 'chargeExternalId' => 'pay_1', 'paidAt' => $situation['status'] === 'PAID' ? Carbon::parse('2026-10-05', 'UTC') : null] + $situation + self::CHARGE);

        Http::fake(['*/v1/reports/pdf' => Http::response('%PDF-1.7 teste', 200, ['Content-Type' => 'application/pdf'])]);
        $s['client']->get("/financial/bills/{$bill->id}/pdf?layout=grouped")->assertOk();
        $sent = collect(Http::recorded())->map(static fn ($pair) => $pair[0])->first(static fn (ClientRequest $r) => str_ends_with($r->url(), '/v1/reports/pdf'))->data();
        $texts = array_column($sent['blocks'], 'text');
        $this->assertSame($payable, in_array('Linha digitável', $texts, true));
        $this->assertSame($payable, in_array('Pague online: https://cobranca.exemplo/1', $texts, true));
        $totals = collect($sent['blocks'])->last(static fn ($b) => $b['kind'] === 'table')['rows'];
        $this->assertSame($situation['status'] === 'PAID' ? 'Valor líquido' : 'Valor líquido a pagar', end($totals)[0]);

        $invoice = $this->portalOf($s['tenant']->id, $s['contact'])->get('/portal/invoices')->assertOk()->json(0);
        $this->assertEquals($payable ? self::CHARGE : array_fill_keys(array_keys(self::CHARGE), null), array_intersect_key($invoice, self::CHARGE));
        $this->assertArrayNotHasKey('chargeStatus', $invoice);
    }

    private function portalOf(string $tenantId, Contact $contact)
    {
        $user = User::admin()->create(['email' => 'portal-'.self::uid().'@teste.local', 'name' => 'Cliente Portal', 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $user->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'isCustomerPortal' => true, 'contactId' => $contact->id]);

        return $this->clientFor($user->id, $tenantId, 'PORTAL');
    }
}
