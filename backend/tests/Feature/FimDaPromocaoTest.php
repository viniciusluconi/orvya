<?php

namespace Tests\Feature;

use App\Models\Plan;
use App\Models\PlanPrice;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Fim de uma promoção (como a Black November, que acaba em 01/12/2026 00:00 de Brasília): no instante do
 * `promoEndsAt` (exclusivo, em milissegundos), a prévia e a cobrança do checkout voltam sozinhas ao preço de tabela, e
 * a prévia feita antes do prazo não vale mais (409 PREVIEW_CHANGED), sem cobrar o preço promocional vencido. O
 * checkout usa o relógio real (`Js::now`): o prazo do teste é daqui a 1,5 segundo.
 */
class FimDaPromocaoTest extends TestCase
{
    use PlanosFixtures;

    public function test_no_instante_do_fim_a_previa_e_a_cobranca_voltam_ao_preco_de_tabela(): void
    {
        $t = $this->trial();
        $plan = Plan::admin()->create(['code' => 'PROMO_'.strtoupper(self::uid()), 'name' => 'Plano promoção', 'maxUsers' => 1, 'monitoredLawsuits' => 0, 'publicationNames' => 0, 'features' => new \stdClass, 'isPublic' => true, 'isActive' => true]);
        // O prazo vale a partir daqui (depois de preparar o escritório), para a primeira prévia cair antes dele.
        $ends = Carbon::now()->addMilliseconds(1500);
        PlanPrice::admin()->create(['planId' => $plan->id, 'cycle' => 'MONTHLY', 'value' => '119.00', 'promoValue' => '95.20', 'promoEndsAt' => $ends]);
        $params = ['planCode' => $plan->code, 'cycle' => 'MONTHLY'];

        $during = $t['client']->post('/subscription/checkout/preview', $params);
        $during->assertSuccessful();
        $this->assertSame(['95.20', '119.00', '23.80'], [$during->json('value'), $during->json('subtotal'), $during->json('discount')]);

        usleep(max(0, (int) (($ends->getTimestampMs() - (int) floor(microtime(true) * 1000)) * 1000)) + 100_000);
        $after = $t['client']->post('/subscription/checkout/preview', $params);
        $after->assertSuccessful();
        $this->assertSame(['119.00', '0.00'], [$after->json('value'), $after->json('discount')]);

        // Quem abriu o checkout antes do prazo e paga depois não leva o preço vencido: a prévia antiga é recusada.
        $stale = $t['client']->post('/subscription/checkout', $this->corpo($plan->code) + ['quoteToken' => $during->json('quoteToken')]);
        $stale->assertStatus(409);
        $this->assertSame('PREVIEW_CHANGED', $stale->json('error.code'));
        $paid = $t['client']->post('/subscription/checkout', $this->corpo($plan->code) + ['quoteToken' => $after->json('quoteToken')]);
        $paid->assertSuccessful();
        $this->assertSame('119.00', $paid->json('invoice.value'));
    }
}
