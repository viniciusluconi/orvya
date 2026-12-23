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

    public function test_horario_da_audiencia_em_outras_redacoes(): void
    {
        $start = static fn (string $text) => self::suggest($text)[0]['startAt'] ?? null;
        foreach ([
            'Audiência designada para o dia 10/03/2027 (quarta-feira), às 14h00' => '17:00',
            'Audiência em 10/03/2027 no horário das 14:30' => '17:30',
            'Audiência em 10/03/2027, quarta-feira, com início às 14 horas' => '17:00',
            'Audiência em 10/03/2027, na sala 2, às 14h30min' => '17:30',
            'Audiência. Data: 10/03/2027. Hora: 14:00.' => '17:00',
            'Audiência designada para as 14h30 do dia 10/03/2027' => '17:30',
            'Audiência designada para as 14:00 horas, no dia 10/03/2027, na sala 2' => '17:00',
            'Audiência em 10/03/2027, das 14h às 15h' => '17:00',
            'Audiência em 10/03/2027 às 9:00.' => '12:00',
        ] as $text => $utc) {
            $this->assertSame("2027-03-10T$utc:00.000Z", $start($text), $text);
            $this->assertSame('Data de audiência encontrada no texto (10/03/2027).', self::suggest($text)[0]['reason'], $text);
        }
        // O horário de uma data não passa para a outra.
        $two = self::suggest('Audiência em 10/03/2027 às 14h e nova audiência em 17/03/2027 às 15h');
        $this->assertSame(['2027-03-10T17:00:00.000Z', '2027-03-17T18:00:00.000Z'], array_column($two, 'startAt'));
    }

    public function test_sem_horario_no_texto_o_motivo_avisa_que_a_hora_e_sugerida(): void
    {
        foreach ([
            'Audiência designada para 10/03/2027, na sala 12: videoconferência.',
            'Audiência em 10/03/2027. O rol de testemunhas pode ser entregue às 18h do dia anterior.',
            'Audiência de 10/02/2026 às 14h redesignada para 10/03/2027',
        ] as $text) {
            $found = self::suggest($text)[0];
            $this->assertSame('2027-03-10T12:00:00.000Z', $found['startAt'], $text);
            $this->assertSame('Data de audiência encontrada no texto (10/03/2027), sem o horário: 9h é só uma sugestão, confira a hora.', $found['reason'], $text);
        }
    }

    public function test_data_que_nao_existe_nao_vira_audiencia_nem_tarefa_em_outro_dia(): void
    {
        $this->assertSame([], self::suggest('Audiência em 31/02/2027 às 9h.'));
        $this->assertSame([], self::suggest('Comparecer ao cartório em 30/02/2027.'));
        $this->assertCount(1, self::suggest('Audiência em 29/02/2028 às 9h.'));
    }
}
