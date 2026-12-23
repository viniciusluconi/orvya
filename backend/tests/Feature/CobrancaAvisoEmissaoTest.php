<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Efi\EfiClient;
use Illuminate\Support\Str;
use Tests\TestCase;

/** O provedor aceitou a cobrança com diferença do que foi pedido (texto cortado, prazo recusado): quem emite fica sabendo. */
class CobrancaAvisoEmissaoTest extends TestCase
{
    use AsaasFixtures;

    private EfiFake $efi;

    private function efiOffice(array $settings = []): array
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        EfiClient::resetTokens();
        $this->efi = new EfiFake('https://cobrancas-h.api.efipay.com.br');
        $this->efi->install();
        $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/connect", ['provider' => 'EFI', 'environment' => 'SANDBOX', 'clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET])->assertStatus(200);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeSettings' => json_encode($settings + ['finePct' => 0, 'interestPct' => 0, 'discount' => null, 'registerFees' => false])]);

        return $t;
    }

    private static function carnet(array $t, array $x = []): array
    {
        return $x + ['accountId' => $t['account']->id, 'contactId' => $t['contact']->id, 'billingType' => 'CARNET', 'value' => '300.00', 'installmentCount' => 3, 'dueDate' => self::addDays(self::todaySP(), 5), 'description' => mb_substr(str_repeat('Honorários do acordo ', 20), 0, 180)];
    }

    public function test_carne_com_texto_cortado_avisa_tambem_na_resposta_repetida(): void
    {
        $t = $this->efiOffice();
        $key = ['Idempotency-Key' => (string) Str::uuid()];
        $a = $t['client']->post('/financial/charges', self::carnet($t), $key)->assertStatus(201);
        $this->assertStringContainsString('até 80 letras', (string) $a->json('notice'));
        $b = $t['client']->post('/financial/charges', self::carnet($t), $key)->assertStatus(201);
        $this->assertSame([$a->json('id'), $a->json('notice')], [$b->json('id'), $b->json('notice')]);
        // O texto que coube não gera aviso nenhum.
        $this->assertNull($t['client']->post('/financial/charges', self::carnet($t, ['description' => 'Acordo']))->assertStatus(201)->json('notice'));
    }

    public function test_emissao_reencontrada_depois_de_resposta_incerta_tambem_avisa(): void
    {
        $t = $this->efiOffice();
        $key = ['Idempotency-Key' => (string) Str::uuid()];
        $this->efi->loseNext['/v1/carnet'] = 503;
        $a = $t['client']->post('/financial/charges', self::carnet($t), $key)->assertStatus(201);
        $this->assertStringContainsString('até 80 letras', (string) $a->json('notice'));
        $this->assertCount(1, $this->efi->carnets);
    }

    public function test_boleto_de_lancamento_com_texto_cortado_avisa(): void
    {
        $t = $this->efiOffice(['instructions' => str_repeat('Depois do vencimento, fale com o escritório. ', 12)]);
        $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertSuccessful();
        $this->assertStringContainsString('até 400 letras', (string) $r->json('notice'));
        $this->assertSame('PENDING', FinancialEntry::admin()->findOrFail($t['entry']->id)->chargeStatus);
        $this->assertArrayNotHasKey('notice', $t['client']->get("/financial/entries/{$t['entry']->id}/charge")->assertStatus(200)->json());
    }
}
