<?php

namespace Tests\Unit;

use App\Core\Shared\Dates;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\TestCase;

/**
 * Datas, feriados nacionais e prazos (os mesmos casos de packages/shared/src/shared.test.ts). Os dois casos de aceite do
 * alinhamento de 18/11/2026: 15 dias úteis da disponibilização de 20/10/2026 vencem em 12/11/2026, e os da
 * disponibilização de 01/12/2026, com a suspensão de 20/12 a 20/01, em 25/01/2027.
 */
class DatesTest extends TestCase
{
    /** @return array<string, true> */
    private static function holidays(int ...$years): array
    {
        $set = [];
        foreach ($years as $year) {
            foreach (Dates::nationalHolidays($year) as $h) {
                $set[$h['date']] = true;
            }
        }

        return $set;
    }

    private static function iso(Carbon $date): string
    {
        return Dates::toISODate($date);
    }

    public function test_pascoa_e_feriados_moveis(): void
    {
        $this->assertSame('2026-04-05', self::iso(Dates::easterSunday(2026)));
        $this->assertSame('2025-04-20', self::iso(Dates::easterSunday(2025)));
        $dates = array_column(Dates::nationalHolidays(2026), 'date');
        foreach (['2026-02-16', '2026-02-17', '2026-04-03', '2026-06-04', '2026-11-02', '2026-11-20'] as $date) {
            $this->assertContains($date, $dates);
        }
    }

    public function test_dias_uteis_pulam_fim_de_semana_feriados_e_viram_o_ano(): void
    {
        $hol = self::holidays(2026, 2027);
        $add = static fn (string $date, int $n, bool $business = true) => self::iso(Dates::addBusinessDays(Dates::parseISODate($date), $n, $hol, $business));
        $this->assertSame('2026-04-06', $add('2026-04-02', 1), 'pula a Sexta-feira Santa e o fim de semana');
        $this->assertSame('2026-04-02', $add('2026-04-06', -1), 'n negativo volta pulando os mesmos dias');
        $this->assertSame('2026-04-05', $add('2026-04-02', 3, false), 'dias corridos');
        $this->assertSame('2027-01-04', $add('2026-12-30', 2), 'virada do ano com a Confraternização');
        $this->assertSame('2026-12-31', $add('2027-01-04', -1));
        $this->assertSame('2027-02-10', $add('2027-02-05', 1), 'Carnaval de 2027');
        $this->assertSame('2026-06-05', $add('2026-06-03', 1), 'Corpus Christi');
        $this->assertSame(3, Dates::countBusinessDays(Dates::parseISODate('2026-02-13'), Dates::parseISODate('2026-02-20'), $hol));
    }

    public function test_suspensao_de_20_de_dezembro_a_20_de_janeiro(): void
    {
        foreach (['2026-12-20' => true, '2026-12-31' => true, '2027-01-20' => true, '2026-12-19' => false, '2027-01-21' => false, '2026-07-10' => false] as $date => $suspended) {
            $this->assertSame($suspended, Dates::isRecessSuspension(Dates::parseISODate($date)), $date);
        }
    }

    public function test_prazo_conta_da_publicacao_no_dia_util_seguinte_a_disponibilizacao(): void
    {
        $hol = self::holidays(2026, 2027);
        $r = Dates::deadline(Dates::parseISODate('2026-10-20'), 15, $hol);
        $this->assertSame(['2026-10-21', '2026-10-22', '2026-11-12', false], [self::iso($r['published']), self::iso($r['start']), self::iso($r['due']), $r['suspended']]);
    }

    public function test_prazo_com_a_suspensao_do_art_220(): void
    {
        $hol = self::holidays(2026, 2027);
        $r = Dates::deadline(Dates::parseISODate('2026-12-01'), 15, $hol);
        $this->assertSame(['2027-01-25', true], [self::iso($r['due']), $r['suspended']]);
        $this->assertSame('2026-12-23', self::iso(Dates::deadline(Dates::parseISODate('2026-12-01'), 15, $hol, suspension: false)['due']));
        // Disponibilizada durante a suspensão: a contagem começa em 21/01.
        $this->assertSame('2027-01-21', self::iso(Dates::deadline(Dates::parseISODate('2027-01-15'), 1, $hol)['start']));
    }

    public function test_prazo_em_dias_corridos_e_a_partir_da_publicacao(): void
    {
        $hol = self::holidays(2026, 2027);
        // Contagem de 22/10; o 10º dia é sábado 31/10, segunda 02/11 é Finados, vence na terça 03/11.
        $this->assertSame('2026-11-03', self::iso(Dates::deadline(Dates::parseISODate('2026-10-20'), 10, $hol, businessDays: false)['due']));
        $this->assertSame('2026-11-12', self::iso(Dates::deadline(Dates::parseISODate('2026-10-21'), 15, $hol, fromPublication: true)['due']));
        // Publicada na sexta: a contagem começa na segunda (Súmula 310 do STF).
        $this->assertSame('2026-10-26', self::iso(Dates::deadline(Dates::parseISODate('2026-10-23'), 1, $hol, fromPublication: true)['start']));
    }
}
