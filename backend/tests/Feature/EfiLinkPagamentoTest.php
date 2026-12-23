<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\ProviderCharge;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiGateway;
use App\Modules\Efi\EfiService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Link de pagamento (cartão) da Efí: vencimento, endereço e as rotas próprias de alterar e reenviar. */
class EfiLinkPagamentoTest extends TestCase
{
    use EfiExtratoCenario;

    private EfiFake $efi;

    protected function setUp(): void
    {
        parent::setUp();
        EfiClient::resetTokens();
        $this->fakePix();
        $this->efi = new EfiFake('https://cobrancas-h.api.efipay.com.br');
        $this->efi->install();
    }

    private static function day(int $n): string
    {
        return Carbon::now('America/Sao_Paulo')->addDays($n)->format('Y-m-d');
    }

    /** Escritório com um link de R$ 90 que vence em 5 dias. */
    private function officeWithLink(): array
    {
        $t = $this->office();
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => ['cpf' => '52998224725'], 'emails' => [['type' => 'PERSONAL', 'address' => 'cli@teste.local']], 'createdById' => $t['user']->id]);
        $t['link'] = $t['client']->post('/financial/charges', ['accountId' => $t['account']->id, 'contactId' => $contact->id, 'billingType' => 'CREDIT_CARD', 'value' => '90.00', 'installmentCount' => 1, 'dueDate' => self::day(5), 'interestPct' => 0, 'fine' => ['type' => 'PERCENTAGE', 'value' => 0], 'discount' => ['type' => 'PERCENTAGE', 'value' => 0, 'dueDateLimitDays' => 0], 'description' => 'Consulta'])->assertStatus(201)->json('id');

        return $t;
    }

    public function test_link_aparece_no_periodo_e_na_planilha(): void
    {
        $t = $this->officeWithLink();
        $q = "accountId={$t['account']->id}&from=".self::day(0).'&to='.self::day(30);
        $list = $t['client']->get("/financial/charges?$q")->assertStatus(200);
        self::assertSame([self::day(5)], array_column($list->json('items'), 'dueDate'));
        self::assertSame("https://pagamento.efipay.com.br/{$t['link']}", $list->json('items.0.invoiceUrl'));
        self::assertSame('CREDIT_CARD', $list->json('items.0.billingType'));
        self::assertStringContainsString("https://pagamento.efipay.com.br/{$t['link']}", $t['client']->get("/financial/charges/export?$q")->assertStatus(200)->getContent());
        self::assertSame("https://pagamento.efipay.com.br/{$t['link']}", $t['client']->get("/financial/charges/{$t['link']}/detail?accountId={$t['account']->id}")->assertStatus(200)->json('links.view'));
    }

    public function test_link_emitido_fora_do_orvya_traz_forma_vencimento_e_endereco(): void
    {
        $link = ['payment_method' => 'credit_card', 'expire_at' => '2026-12-01', 'payment_url' => 'https://pagamento.efipay.com.br/7'];
        $p = EfiGateway::fromEfi(['id' => 7, 'status' => 'link', 'total' => 9000, 'link' => $link], null, '2026-11-20');
        self::assertSame(['CREDIT_CARD', '2026-12-01', 'PENDING', 'https://pagamento.efipay.com.br/7'], [$p['billingType'], $p['dueDate'], $p['status'], $p['invoiceUrl']]);
        self::assertSame('OVERDUE', EfiGateway::fromEfi(['id' => 7, 'status' => 'link', 'total' => 9000, 'link' => $link], null, '2026-12-02')['status']);
        self::assertSame('UNDEFINED', EfiGateway::fromEfi(['id' => 7, 'status' => 'link', 'total' => 9000, 'link' => ['payment_method' => 'all'] + $link])['billingType']);
        // Na emissão do boleto, `link` é o próprio endereço.
        self::assertSame('https://link.efipay.com.br/8', EfiGateway::fromEfi(['charge_id' => 8, 'status' => 'waiting', 'total' => 1, 'link' => 'https://link.efipay.com.br/8'])['invoiceUrl']);
    }

    public function test_vencimento_guardado_na_emissao_vale_quando_a_efi_nao_informa(): void
    {
        $t = $this->officeWithLink();
        self::assertSame(self::day(5), EfiGateway::fromEfi(['charge_id' => 1, 'status' => 'link', 'total' => 1], app(EfiService::class)->meta($t['account']->id)->get([$t['link']])[$t['link']])['dueDate']);
    }

    public function test_altera_vencimento_e_reenvia_pelas_rotas_do_link(): void
    {
        $t = $this->officeWithLink();
        $account = $t['account']->id;
        $t['client']->post("/financial/charges/{$t['link']}/due-date", ['accountId' => $account, 'dueDate' => self::day(20)])->assertSuccessful();
        self::assertSame(self::day(20), $this->efi->charges[(int) $t['link']]['expire_at']);
        $t['client']->get("/financial/charges?accountId=$account");
        self::assertSame(self::day(20), ProviderCharge::admin()->where('accountId', $account)->where('externalId', $t['link'])->value('dueDate'));
        $t['client']->post("/financial/charges/{$t['link']}/resend", ['accountId' => $account, 'email' => 'cli@teste.local'])->assertSuccessful();
        self::assertSame([['charge' => (int) $t['link'], 'email' => 'cli@teste.local']], $this->efi->resends);
    }
}
