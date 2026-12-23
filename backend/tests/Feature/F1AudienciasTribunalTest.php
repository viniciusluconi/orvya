<?php

namespace Tests\Feature;

use App\Core\Services\EngineClient;
use App\Core\Shared\CourtCodes;
use App\Modules\Matters\CourtLink;
use App\Modules\Matters\EngineCourtDataProvider;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Sigla do tribunal: o catálogo diz TJDF e TREPR; as fontes dizem TJDFT e TRE-PR. */
class F1AudienciasTribunalTest extends TestCase
{
    public function test_tjdft_das_fontes_e_o_tjdf_do_catalogo(): void
    {
        foreach (['TJDFT', 'tjdft', 'TJDFT-G2', 'PUBLIC-COURTS:TJDFT', 'TJDF', 'Tribunal de Justiça do Distrito Federal e dos Territórios'] as $input) {
            $this->assertSame('TJDF', CourtCodes::normalize($input), $input);
        }
        $this->assertSame('TJDFT', CourtCodes::external('TJDF'));
        $this->assertSame('TJDFT', CourtCodes::external('TJDFT'));
        $this->assertSame('TRE-PR', CourtCodes::external('TREPR'));
        $this->assertSame('TREPR', CourtCodes::normalize('TRE-PR'));
    }

    public function test_resultado_da_busca_encontra_o_tribunal_do_df(): void
    {
        // Resultados já gravados trazem a sigla da fonte, sem passar pela conversão da entrada.
        $court = CourtLink::resolveResultCourt('TJDFT', null);
        $this->assertSame('TJDF', $court?->code);
        $this->assertSame($court->id, CourtLink::resolveResultCourt('TJDFT', $court->id)?->id);
        $this->assertSame('TJDF', CourtLink::resolveResultCourt('TJDFT_G2', null)?->code);
    }

    public function test_busca_pela_oab_pede_o_tribunal_com_a_sigla_da_fonte(): void
    {
        Http::fake(['*/v1/court/provider/searchByOab' => Http::response(['result' => [['cnjNumber' => '2', 'courtCode' => 'TJDFT']]])]);
        $provider = new EngineCourtDataProvider($this->app->make(EngineClient::class));
        $this->assertSame('TJDF', $provider->searchByOab('123', 'DF', 'TJDF')[0]['courtCode']);
        $provider->searchByOab('123', 'PR', 'TREPR');
        $sent = Http::recorded()->map(static fn (array $pair) => $pair[0]->data()['courtCode'])->all();
        $this->assertSame(['TJDFT', 'TRE-PR'], $sent);
    }

    public function test_campo_tribunal_acha_a_sigla_das_fontes(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $this->assertContains('TJDF', array_column($client->get('/suggest?type=court&q=TJDFT')->assertOk()->json(), 'code'));
    }
}
