<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\ProviderCharge;
use App\Modules\Charges\ProviderChargeMirrorService;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiGateway;
use App\Modules\Efi\EfiNotificationsService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Boleto pago com juros, multa ou desconto: o extrato soma o que entrou na conta, e a cobrança guarda os dois valores. */
class EfiValorPagoTest extends TestCase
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

    private function paid(array $t, array $event): string
    {
        $charge = $this->efi->addExternal(['total' => 9000, 'customer' => ['name' => 'Pagador', 'cpf' => '52998224725'], 'expire_at' => self::day(-3)]);
        $token = $this->efi->transition($charge['charge_id'], 'paid', ['received_by_bank_at' => self::day(0)] + $event);
        app(EfiNotificationsService::class)->fetch($t['tenant']->id, $t['account']->id, $token);

        return (string) $charge['charge_id'];
    }

    public function test_extrato_soma_o_valor_pago_e_a_cobranca_mantem_o_original(): void
    {
        $t = $this->officeWithCertificate();
        $id = $this->paid($t, ['value' => 9500]);
        $row = ProviderCharge::admin()->where('accountId', $t['account']->id)->where('externalId', $id)->firstOrFail();
        self::assertSame('90', (string) $row->value);
        self::assertEquals(95, $row->payment['paidValue']);
        self::assertSame('95.00', $t['client']->get("{$t['base']}/statement")->json('totals.in'));
        self::assertSame('95.00', $t['client']->get("{$t['base']}/statement/c:$id")->json('amount'));
        self::assertStringContainsString(';95,00;', $t['client']->get("{$t['base']}/statement/export")->getContent());

        // A listagem da Efí pode não trazer o valor pago: a sincronização seguinte não o perde.
        app(ProviderChargeMirrorService::class)->sync(FinancialAccount::admin()->findOrFail($t['account']->id), 60);
        self::assertSame('95.00', $t['client']->get("{$t['base']}/statement")->json('totals.in'));
    }

    public function test_sem_valor_no_evento_vale_o_da_cobranca(): void
    {
        $t = $this->officeWithCertificate();
        $id = $this->paid($t, []);
        self::assertArrayNotHasKey('paidValue', ProviderCharge::admin()->where('accountId', $t['account']->id)->where('externalId', $id)->firstOrFail()->payment);
        self::assertSame('90.00', $t['client']->get("{$t['base']}/statement")->json('totals.in'));
    }

    public function test_valor_pago_da_listagem_da_efi(): void
    {
        $p = EfiGateway::fromEfi(['id' => 5, 'status' => 'paid', 'total' => 9000, 'payment' => ['payment_method' => 'banking_billet', 'paid_at' => '2026-12-01 10:00:00', 'paid_value' => 8550, 'banking_billet' => ['expire_at' => '2026-12-05']]]);
        self::assertSame([90, 85.5, '2026-12-01'], [$p['value'], $p['paidValue'], $p['paymentDate']]);
        self::assertArrayNotHasKey('paidValue', EfiGateway::fromEfi(['id' => 5, 'status' => 'waiting', 'total' => 9000]));
    }
}
