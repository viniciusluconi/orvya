<?php

namespace Tests\Unit;

use App\Core\Shared\Dates;
use App\Modules\Captain\LegalBase\LegalBaseParser;
use App\Modules\Captain\LegalBase\LegalBaseService;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * A versão 2 da base jurídica do Assistente: divide-se nos mesmos trechos da versão 1 (o código fixa seções pelo número)
 * e os exemplos de prazo escritos nela são os que {@see Dates::deadline()} calcula. As datas são lidas do próprio texto:
 * mudar o texto ou a contagem quebra o teste.
 */
class BaseJuridicaVersao2Test extends TestCase
{
    private static function source(int $version): string
    {
        return (string) file_get_contents(dirname(__DIR__, 2)."/resources/captain/base-juridica-v$version.md");
    }

    /** @return array{label: string|null, baseDate: string|null, sections: list<array{position: int, partNumber: string, partTitle: string, number: string, title: string, content: string, verifyCount: int, isCore: bool, tokens: int}>} */
    private static function parsed(int $version): array
    {
        return LegalBaseParser::parse(self::source($version));
    }

    private static function content(string $number): string
    {
        return array_column(self::parsed(2)['sections'], 'content', 'number')[$number];
    }

    public function test_versao_1_continua_igual_a_que_foi_implantada(): void
    {
        // O banco guarda o texto da versão 1: o arquivo não muda; correção entra em versão nova.
        $this->assertSame('375d1391ad64e532fd54ed01b4796ed8be7e7e3863ef67442074c8159d654636', hash('sha256', self::source(1)));
        $this->assertSame(['1.0', '2026-12-11'], [self::parsed(1)['label'], self::parsed(1)['baseDate']]);
    }

    public function test_versao_2_divide_nos_mesmos_trechos_da_versao_1(): void
    {
        [$v1, $v2] = [self::parsed(1), self::parsed(2)];
        $this->assertSame(['2.0', '2026-12-23'], [$v2['label'], $v2['baseDate']]);
        // Só a data entre parênteses do título da 9.14 muda.
        $shape = static fn (array $parsed) => array_map(static fn (array $s) => [
            $s['position'], $s['partNumber'], $s['partTitle'], $s['number'], preg_replace('/ \(até [\d\/]+\)$/u', '', $s['title']), $s['isCore'],
        ], $parsed['sections']);
        $this->assertCount(139, $v2['sections']);
        $this->assertSame($shape($v1), $shape($v2));
        $this->assertSame([], LegalBaseParser::warnings($v2['sections']));
        foreach ($v2['sections'] as $s) {
            $this->assertSame(0, preg_match_all('/^```/m', $s['content']) % 2, 'bloco de código aberto em '.$s['number']);
            $this->assertLessThanOrEqual(LegalBaseService::TOOL_BUDGET, $s['tokens'], $s['number'].' não cabe em buscar_base_juridica');
        }
    }

    /**
     * Cada exemplo com prazo na versão 2: a seção, o texto com a data inicial e os vencimentos, o prazo e o marco.
     *
     * @return array<string, array{0: string, 1: string, 2: int, 3: bool, 4: bool, 5: list<bool>}>
     */
    public static function examples(): array
    {
        // Seção, expressão (data inicial e vencimentos), dias, dias úteis, data é a da publicação, suspensão de cada vencimento.
        return [
            '4.3, exemplo 1' => ['4.3', '/\*\*Exemplo 1:.*?disponibilizada no DJEN em (\S+).*?Termo final estimado: (\d\d\/\d\d\/\d{4})/s', 5, true, false, [true]],
            '4.3, exemplo 2' => ['4.3', '/\*\*Exemplo 2:.*?disponibilizada no DJEN em (\S+).*?Termo final estimado: (\d\d\/\d\d\/\d{4})/s', 15, true, false, [true]],
            '4.3, exemplo 3' => ['4.3', '/\*\*Exemplo 3:.*?intimada em (\S+).*?Termo final estimado: (\d\d\/\d\d\/\d{4}).*?calcular_prazo devolveria (\d\d\/\d\d\/\d{4})/s', 5, false, true, [false, true]],
            '4.4' => ['4.4', '/disponibilizada no DJEN em (\d\d\/\d\d\/\d{4}).*?Termo final estimado: (\d\d\/\d\d\/\d{4})/s', 15, true, false, [true]],
            '3.G, resposta à acusação' => ['3.G', '/acusado citado em (\d\d\/\d\d\/\d{4})\. Solto, o prazo termina em (\d\d\/\d\d\/\d{4})\. Preso, .*?trate (\d\d\/\d\d\/\d{4}) como data-limite/u', 10, false, true, [true, false]],
            '8.15, Lei Maria da Penha' => ['8.15', '/citação em (\d\d\/\d\d\/\d{4});.*?termo final em (\d\d\/\d\d\/\d{4}), e não (\d\d\/\d\d\/\d{4})/u', 10, false, true, [false, true]],
        ];
    }

    /** @param list<bool> $suspensions */
    #[DataProvider('examples')]
    public function test_exemplos_de_prazo_batem_com_o_calculo_do_sistema(string $section, string $pattern, int $days, bool $businessDays, bool $fromPublication, array $suspensions): void
    {
        $this->assertSame(1, preg_match($pattern, self::content($section), $m), "exemplo não encontrado em $section");
        $holidays = [];
        foreach ([2026, 2027] as $year) {
            foreach (Dates::nationalHolidays($year) as $h) {
                $holidays[$h['date']] = true;
            }
        }
        $date = static fn (string $br) => Carbon::createFromFormat('!d/m/Y', $br, 'UTC');
        foreach ($suspensions as $i => $suspension) {
            $r = Dates::deadline($date($m[1]), $days, $holidays, $businessDays, $suspension, $fromPublication);
            $this->assertSame($m[$i + 2], $r['due']->format('d/m/Y'));
        }
    }

    /** O passo a passo dos exemplos 1 e 2: publicação, início e cada dia contado. */
    public function test_publicacao_e_inicio_dos_exemplos_batem_com_o_calculo_do_sistema(): void
    {
        $text = self::content('4.3');
        foreach ([['2026-11-19', 5, 'Publicação: %s', 'Início do prazo: %s'], ['2026-12-14', 15, 'Publicação: %s', 'Início: %s']] as [$from, $days, $published, $start]) {
            $r = Dates::deadline(Dates::parseISODate($from), $days, ['2026-11-20' => true]);
            $this->assertStringContainsString(sprintf($published, $r['published']->format('d/m')), $text);
            $this->assertStringContainsString(sprintf($start, $r['start']->format('d/m')), $text);
        }
    }
}
