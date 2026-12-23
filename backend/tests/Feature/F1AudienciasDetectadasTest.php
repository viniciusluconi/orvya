<?php

namespace Tests\Feature;

use App\Core\Shared\CourtHearings;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** Audiências nos andamentos: horários, datas e atos (packages/shared/src/court-hearings-atos.test.ts). */
class F1AudienciasDetectadasTest extends TestCase
{
    /** @param array<string, mixed> $expected */
    private function assertDetected(string $text, array $expected): void
    {
        $detection = CourtHearings::detectCourtHearing($text);
        $this->assertNotNull($detection, $text);
        $this->assertSame($expected, array_intersect_key(array_replace($expected, $detection), $expected), $text);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function intervalo(): array
    {
        return [
            ['Audiência de conciliação designada para 18/12/2026, das 14h às 15h, por videoconferência', ['date' => '2026-12-18', 'time' => '14:00']],
            ['Audiência designada para 18/12/2026, das 14:00 às 14:30', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026, no horário de 9h às 10h', ['time' => '09:00']],
            ['Audiência designada para 18/12/2026, no período das 13h30 às 14h', ['time' => '13:30']],
            ['Audiência designada para 18/12/2026, de 14:00 a 14:30', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026, entre 14h e 15h', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026, entre as 14 horas e as 15 horas', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026, das 14 às 15h', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026, 14 às 15h', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026, das 14 horas e 30 minutos às 15 horas', ['time' => '14:30']],
            ['Audiência de conciliação designada, em 18/12/2026, das 14h às 15h', ['date' => '2026-12-18', 'time' => '14:00']],
            ['Audiência designada para 18/12/2026, com duração de 1h, às 14h', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026, com início às 14h e término às 15h', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026 14:00 às 14:30', ['time' => '14:00']],
            ['Audiência designada para 18/12/2026 às 14h30 horas', ['time' => '14:30']],
            ['Audiência redesignada de 10/11/2026, das 10h às 11h, para 20/11/2026, das 15h às 16h', ['date' => '2026-11-20', 'time' => '15:00', 'previousDate' => '2026-11-10', 'previousTime' => '10:00']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('intervalo')]
    public function test_horario_de_intervalo_e_o_do_inicio(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function primeiro(): array
    {
        return [
            ['Audiência de instrução designada para 1º de fevereiro de 2027 às 14h', ['date' => '2027-02-01', 'time' => '14:00']],
            ['Audiência designada para 1º/02/2027 às 14h', ['date' => '2027-02-01']],
            ['Audiência designada para 1o de fevereiro de 2027 às 14h', ['date' => '2027-02-01']],
            ['Audiência designada para 1.º de fevereiro de 2027 às 14h', ['date' => '2027-02-01']],
            ['Audiência designada para 1&ordm; de fevereiro de 2027 &agrave;s 14h', ['date' => '2027-02-01', 'time' => '14:00']],
            ['Audiência designada para 1° de fevereiro de 2027 às 14h', ['date' => '2027-02-01']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('primeiro')]
    public function test_le_a_data_no_primeiro_dia_do_mes(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function ciencia(): array
    {
        return [
            ['Ciência da audiência agendada para 18/12/2026', ['date' => '2026-12-18']],
            ['Mandado de intimação da audiência marcada para o dia 18/12/2026.', ['date' => '2026-12-18']],
            ['Intimação para audiência designada para 18/12/2026, sexta-feira, às 14h', ['date' => '2026-12-18', 'time' => '14:00']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('ciencia')]
    public function test_data_anunciada_vale_em_ciencia_ou_intimacao(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    public function test_descarta_a_data_da_intimacao_ou_do_prazo(): void
    {
        $this->assertDetected("AUDIÊNCIA DESIGNADA\nData da intimação: 03/11/2026", ['date' => null, 'time' => null]);
        $this->assertDetected('Audiência designada. Prazo transferido para 10/01/2027.', ['date' => null, 'time' => null]);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function negativa(): array
    {
        return [
            ['Deixo de designar audiência de conciliação. Designo audiência de instrução e julgamento para o dia 10/02/2027, às 14h.', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-02-10', 'time' => '14:00']],
            ['Deixo de designar audiência de conciliação e designo audiência de instrução para o dia 10/02/2027, às 14h.', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-02-10']],
            ['Deixo de designar a audiência do art. 334 do CPC. Designo audiência de instrução para 10/02/2027.', ['event' => 'SCHEDULED', 'date' => '2027-02-10']],
            ['Audiência designada para 18/12/2026 às 14h. Não será redesignada.', ['event' => 'SCHEDULED', 'date' => '2026-12-18', 'time' => '14:00']],
            ['Audiência designada para 18/12/2026 às 14h. A audiência não será cancelada em caso de ausência.', ['event' => 'SCHEDULED', 'date' => '2026-12-18', 'time' => '14:00']],
            ['Audiência designada para 18/12/2026 às 14h, sob pena de cancelamento.', ['event' => 'SCHEDULED', 'date' => '2026-12-18']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('negativa')]
    public function test_frase_negativa_nao_esconde_a_audiencia_designada(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    public function test_negativa_sozinha_nao_vira_sugestao(): void
    {
        foreach (['Audiência não foi cancelada.', 'Deixo de designar audiência para 10/02/2027 às 14h.', 'A audiência não será cancelada em caso de ausência.', 'Não designada audiência de conciliação para 10.02.2027 às 14h.'] as $text) {
            $this->assertNull(CourtHearings::detectCourtHearing($text), $text);
        }
    }
}
