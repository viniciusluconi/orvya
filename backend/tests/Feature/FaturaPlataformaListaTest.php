<?php

namespace Tests\Feature;

use App\Modules\Subscription\BillingAdminQueries;
use App\Modules\Subscription\InvoicesAdminService;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Lista, totais e planilhas de cobranças e assinaturas do Super Admin. */
class FaturaPlataformaListaTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_totais_ignoram_canceladas_e_descontam_estornos(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/invoices/{$this->renovacao($t)->id}/cancel", ['reason' => 'Desistência'])->assertOk();
        $totais = fn () => $sa->get("/superadmin/invoices?tenantId={$t['tenant']->id}")->json('totals');
        $this->assertSame(['gross' => '219.00', 'paid' => '219.00', 'open' => '0.00'], $totais());
        $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '100.00', 'reason' => 'Desconto'])->assertOk();
        $this->assertSame(['gross' => '219.00', 'paid' => '119.00', 'open' => '0.00'], $totais());
    }

    public function test_filtro_invalido_e_ignorado_em_vez_de_dar_erro(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $total = $sa->get("/superadmin/invoices?tenantId={$t['tenant']->id}")->json('total');
        foreach (['dueFrom=abc', 'dueTo=2026-13-45', 'paidFrom=2026-02-31', 'paidTo=abc'] as $filtro) {
            $r = $sa->get("/superadmin/invoices?tenantId={$t['tenant']->id}&$filtro");
            $r->assertOk();
            $this->assertSame($total, $r->json('total'), $filtro);
        }
        $sa->get('/superadmin/invoices/export.csv?dueFrom=abc')->assertOk();
        $sa->get('/superadmin/subscriptions?cycle=xx')->assertOk();
        $this->assertSame(0, $sa->get('/superadmin/subscriptions?cycle=YEARLY&q='.urlencode($t['tenant']->name))->json('total'));
    }

    public function test_planilhas_usam_os_nomes_da_tela(): void
    {
        $t = $this->ativo('PROFISSIONAL', 'MONTHLY', 'PIX');
        $this->avulsa($t, ['billingType' => 'CREDIT_CARD'])->assertStatus(201);
        $csv = app(InvoicesAdminService::class)->csv(['tenantId' => $t['tenant']->id]);
        foreach (['Assinatura', 'Avulsa', 'Cartão de crédito'] as $rotulo) {
            $this->assertStringContainsString(";$rotulo;", $csv);
        }
        $this->assertDoesNotMatchRegularExpression('/;(SUBSCRIPTION|MANUAL|PIX_|UNDEFINED|CREDIT_CARD);/', $csv);

        $plano = $this->sub($t)->plan;
        $linhas = explode("\r\n", app(BillingAdminQueries::class)->subscriptionsCsv(['q' => $t['tenant']->name]));
        $this->assertStringContainsString(";{$plano->name};", $linhas[1]);
        $this->assertStringNotContainsString($plano->code, $linhas[1]);
        $this->sub($t)->update(['billingType' => 'CREDIT_CARD']);
        $this->assertStringContainsString(';Cartão de crédito;', app(BillingAdminQueries::class)->subscriptionsCsv(['q' => $t['tenant']->name]));
    }
}
