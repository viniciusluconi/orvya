<?php

namespace Tests\Feature;

use App\Core\Services\EngineClient;
use App\Core\Shared\CourtCodes;
use App\Modules\Matters\CourtLink;
use App\Modules\Matters\EngineCourtDataProvider;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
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

    /** @return list<array{string, string}> */
    public static function digitadas(): array
    {
        return [
            ['TRF 4ª Região', 'TRF-4'], ['TRT 9ª Região', 'TRT-9'], ['TRT da 9ª', 'TRT-9'], ['trt da 12a região', 'TRT-12'],
            ['TJ do Paraná', 'TJPR'], ['TJ Paraná', 'TJPR'], ['TJ-PR', 'TJPR'], ['TRE do Paraná', 'TREPR'],
        ];
    }

    #[DataProvider('digitadas')]
    public function test_campo_tribunal_acha_a_sigla_como_a_pessoa_digita(string $typed, string $code): void
    {
        $this->assertSame($code, CourtCodes::normalize($typed));
        ['client' => $client] = $this->createTenantWithOwner();
        $this->assertContains($code, array_column($client->get('/suggest?type=court&q='.rawurlencode($typed))->assertOk()->json(), 'code'));
    }

    public function test_nome_que_nao_e_sigla_fica_como_veio(): void
    {
        foreach (['2ª Seção', 'Juízo 1º', 'Câmara 3'] as $name) {
            $this->assertSame($name, CourtCodes::normalize($name));
        }
        $this->assertSame('TJPR', CourtCodes::normalize('tj pr'));
    }
}
