<?php

namespace Tests\Feature;

use App\Core\Shared\Dates;
use App\Modules\Publications\PublicationRules;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Regra do prazo sugerido a partir da publicação: contagem escrita, área penal, feriado da comarca, data e hora do texto. */
class Lote03RegrasTest extends TestCase
{
    /** @return array<string, true> */
    private static function nationals(int ...$years): array
    {
        $set = [];
        foreach ($years as $year) {
            foreach (Dates::nationalHolidays($year) as $h) {
                $set[$h['date']] = true;
            }
        }

        return $set;
    }

    /** @return list<array<string, mixed>> */
    private static function suggest(string $text, string $published = '2026-10-20', string $today = '2026-10-21', mixed ...$rest): array
    {
        return PublicationRules::suggestFromText($text, Carbon::parse("{$published}T12:00:00-03:00"), self::nationals(2026, 2027, 2028), Carbon::parse("{$today}T12:00:00Z"), ...$rest);
    }

    public function test_dias_corridos_escritos_de_outras_formas_contam_em_dias_corridos(): void
    {
        // Disponibilizada na terça 20/10/2026: publicada em 21/10, contada a partir de 22/10. O 10º dia corrido (sábado
        // 31/10) passa para terça 03/11, por causa de Finados; em dias úteis seria 05/11.
        foreach ([
            'no prazo de 10 (dez) dias, contados em dias corridos, manifeste-se',
            'prazo de 10 (dez) dias, em dias corridos',
            'prazo de 10 dias, corridos',
            'prazo de 10 (dez) dias (corridos)',
            'prazo de 10 dias contínuos',
            'prazo de 10 dias consecutivos',
            'prazo de 10 dias ininterruptos',
            'prazo de 10 dias para pagamento, na forma do art. 152 do ECA, contados em dias corridos',
            'prazo de 10 dias, contado de forma contínua',
            'Manifeste-se no prazo de 10 dias. O prazo será contado em dias corridos.',
        ] as $text) {
            $found = self::suggest($text);
            $this->assertSame(['2026-11-03'], array_column($found, 'dueDate'), $text);
            $this->assertStringContainsString('contados em dias corridos', $found[0]['reason'], $text);
        }
        // O que está escrito para outro prazo não muda este.
        foreach ([
            'prazo de 10 dias para réplica e, após, 5 dias corridos para o perito',
            'prazo de 10 dias para réplica e, após, em cinco dias corridos, ao perito',
            'prazo de 10 dias, contados em dias úteis. Prazo de 5 dias corridos ao perito',
        ] as $text) {
            $this->assertSame('2026-11-05', self::suggest($text)[0]['dueDate'], $text);
        }
        // Mesmo número com contagens diferentes: os dois aparecem.
        $this->assertSame(['2026-11-05', '2026-11-03'], array_column(self::suggest('prazo de 10 dias úteis para a autora e prazo de 10 dias corridos para a ré'), 'dueDate'));
    }

    public function test_numero_por_extenso_em_qualquer_ordem(): void
    {
        $days = static fn (string $text) => array_map(static fn (array $s) => preg_match('/"prazo de (\d+) dias?"/', $s['reason'], $m) ? (int) $m[1] : null, self::suggest($text));
        $this->assertSame([15], $days('para, no prazo de quinze (15) dias, apresentar contestação'));
        $this->assertSame([15], $days('no prazo de 15 (quinze) dias'));
        $this->assertSame([25], $days('no prazo de vinte e cinco dias'));
        $this->assertSame([25], $days('no prazo de vinte e cinco (25) dias'));
        $this->assertSame([40], $days('no prazo de quarenta dias'));
        $this->assertSame([120], $days('no prazo de cento e vinte dias'));
        $this->assertSame([15], $days('no prazo improrrogável de 15 dias'));
        $this->assertSame([15], $days('no prazo comum e improrrogável de 15 (quinze) dias'));
        $this->assertSame([15], $days('no prazo máximo de até 15 dias'));
        $this->assertSame([], $days('Alvará com prazo de validade de 30 dias.'));
        $this->assertSame([], $days('Aguarde o prazo de manifestação.'));
    }

    public function test_prazo_de_um_dia_sai_no_singular(): void
    {
        $this->assertStringStartsWith('Publicação menciona "prazo de 1 dia", contado em dias úteis. ', self::suggest('Manifeste-se no prazo de 1 dia.')[0]['reason']);
        $this->assertStringStartsWith('Publicação menciona "prazo de 2 dias", contados em dias úteis. ', self::suggest('Manifeste-se no prazo de 2 dias.')[0]['reason']);
    }
}
