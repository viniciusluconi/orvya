<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiGateway;
use App\Modules\Efi\EfiStatus;
use App\Modules\Efi\RealEfiGateway;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Emissão na Efí: adoção depois de resposta incerta, mensagem do boleto e do carnê e prazo para pagar depois do vencimento. */
class EfiEmissaoTest extends TestCase
{
    private const PAYER = ['name' => 'Maria Teste', 'document' => '94271564656', 'email' => 'maria@teste.local'];

    private EfiFake $efi;

    protected function setUp(): void
    {
        parent::setUp();
        EfiClient::resetTokens();
        Http::preventStrayRequests();
        $this->efi = new EfiFake;
        $this->efi->install();
    }

    private static function day(int $n): string
    {
        return EfiGateway::addDays(EfiStatus::todaySP(), $n);
    }

    private function gateway(?int $daysToWriteOff = null): RealEfiGateway
    {
        return new RealEfiGateway(new EfiClient(['clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET], $this->efi->host), 'SANDBOX', ['notificationUrl' => null, 'daysToWriteOff' => $daysToWriteOff, 'meta' => EfiFake::memoryMeta()]);
    }

    private function sent(string $path): array
    {
        return array_values(array_filter($this->efi->requests, static fn ($r) => $r['method'] === 'POST' && $r['path'] === $path));
    }

    private static function billet(array $x = []): array
    {
        return $x + ['customer' => 'x', 'payer' => self::PAYER, 'billingType' => 'BOLETO', 'value' => 50, 'dueDate' => self::day(10), 'externalReference' => 'entry:e1'];
    }

    private static function carnet(array $x = []): array
    {
        return $x + ['customer' => 'x', 'payer' => self::PAYER, 'billingType' => 'CARNET', 'totalValue' => 300, 'installmentCount' => 3, 'dueDate' => self::day(5), 'externalReference' => 'charge:k1'];
    }

    public function test_resposta_incerta_nao_devolve_o_boleto_que_ja_morreu(): void
    {
        $gw = $this->gateway();
        foreach (['expired', 'refunded', 'canceled'] as $dead) {
            $old = $gw->createPayment(self::billet(['dueDate' => self::day(1)]));
            $this->efi->transition((int) $old['id'], $dead);
        }
        $this->efi->failNext['/v1/charge/one-step'] = ['status' => 503];
        try {
            $gw->createPayment(self::billet());
            self::fail('Era esperada a falha da emissão');
        } catch (AppError $e) {
            self::assertSame(502, $e->status);
        }
        self::assertNull($gw->findPaymentByExternalReference('entry:e1'));
        $new = $gw->createPayment(self::billet());
        self::assertSame($new['id'], $gw->findPaymentByExternalReference('entry:e1')['id']);
    }

    public function test_palavra_maior_que_a_linha_continua_na_seguinte(): void
    {
        self::assertSame(str_repeat('a', 100)."\n".str_repeat('a', 20).' fim', EfiGateway::billetMessage(str_repeat('a', 120).' fim'));
        self::assertSame("Pague em\n".str_repeat('b', 100)."\n".str_repeat('b', 50), EfiGateway::billetMessage('Pague em '.str_repeat('b', 150)));
        self::assertSame(4, substr_count((string) EfiGateway::billetMessage(str_repeat('c', 900)), "\n") + 1);
    }
}
