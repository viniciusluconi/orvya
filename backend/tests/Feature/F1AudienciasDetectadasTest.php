<?php

namespace Tests\Feature;

use App\Core\Shared\CourtHearings;
use App\Modules\Activities\CourtHearingMatch;
use Illuminate\Support\Carbon;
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

    /** @return list<array{string, array<string, mixed>}> */
    public static function atos(): array
    {
        return [
            ['Fica cancelada a audiência do dia 10/01/2027 às 9h e designada nova audiência para o dia 20/02/2027 às 14h', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Cancelo a audiência de 10/01/2027 às 9h. Designo nova audiência para o dia 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ["AUDIÊNCIA CANCELADA\nNova data: 20/02/2027 às 14h", ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => null]],
            ['Audiência de conciliação cancelada em razão do acordo. Designada audiência de instrução para 15/03/2027 às 10h', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-03-15', 'time' => '10:00', 'previousDate' => null]],
            ['Cancelo a audiência de conciliação. Designo audiência de instrução para o dia 15/03/2027', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-03-15']],
            ['Audiência de conciliação cancelada. Audiência de instrução designada para 15/03/2027 às 10h, por videoconferência.', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-03-15', 'modality' => 'VIRTUAL']],
            ['Cancelo a audiência de conciliação do dia 10/01/2027 às 9h e designo nova para 20/02/2027 às 14h', ['event' => 'RESCHEDULED', 'title' => 'Audiência de conciliação', 'date' => '2027-02-20', 'previousDate' => '2027-01-10']],
            ['Designo audiência de instrução para 15/03/2027 às 10h, cancelada a do dia 10/01/2027 às 9h.', ['event' => 'RESCHEDULED', 'date' => '2027-03-15', 'time' => '10:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Designada audiência de instrução para 15/03/2027 às 10h. A audiência de conciliação do dia 10/01/2027 foi cancelada.', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-03-15', 'time' => '10:00']],
            ['Cancelo a audiência presencial do dia 10/01/2027 às 9h e designo audiência por videoconferência para 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'modality' => 'VIRTUAL']],
            ['Cancelo a audiência redesignada para 10/01/2027 às 9h e designo nova audiência para 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'previousDate' => '2027-01-10']],
            ['Cancelada a perícia e designada audiência de instrução para 20/02/2027 às 14h.', ['event' => 'SCHEDULED', 'date' => '2027-02-20']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('atos')]
    public function test_separa_a_audiencia_nova_da_cancelada(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function soCancelamento(): array
    {
        return [
            ['Cancelo a audiência designada para 10/01/2027 às 9h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Fica cancelada a audiência de conciliação anteriormente designada para o dia 10/01/2027 às 9h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ["AUDIÊNCIA CANCELADA\nAudiência de conciliação designada para 10/01/2027 às 9h", ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Audiência designada para 10/01/2027 às 9h. Audiência cancelada em 05/01/2027.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Foi designada audiência para 10/01/2027 às 9h. A audiência foi cancelada.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência de instrução do dia 10/01/2027 às 9h. Oportunamente será designada nova data para conciliação.', ['event' => 'CANCELED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelada a audiência de conciliação redesignada para o dia 10/01/2027 às 9h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência de conciliação do dia 10/01/2027 às 9h, mantida a audiência de instrução designada para 20/02/2027 às 14h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('soCancelamento')]
    public function test_andamento_que_so_cancela_continua_cancelamento(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function redesignada(): array
    {
        return [
            ['Audiência designada para 10/11/2026 às 10h redesignada para 20/11/2026.', ['event' => 'RESCHEDULED', 'date' => '2026-11-20', 'time' => null, 'previousDate' => '2026-11-10', 'previousTime' => '10:00']],
            ['Cancelada a audiência de 10/11/2026 às 10h e redesignada para 20/11/2026 às 15h.', ['event' => 'RESCHEDULED', 'date' => '2026-11-20', 'time' => '15:00', 'previousDate' => '2026-11-10', 'previousTime' => '10:00']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('redesignada')]
    public function test_redesignacao_traz_a_data_nova(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return array{id: string, title: string, startAt: Carbon, allDay: bool} */
    private static function hearing(string $id, string $title, string $startAt): array
    {
        return ['id' => $id, 'title' => $title, 'startAt' => Carbon::parse($startAt, 'America/Sao_Paulo')->utc(), 'allDay' => false];
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function soCanceladaCitada(): array
    {
        return [
            ['A audiência de conciliação designada para 10/01/2027 às 9h foi cancelada por se tratar de matéria que exige instrução.', ['event' => 'CANCELED', 'title' => 'Audiência de conciliação', 'date' => '2027-01-10', 'time' => '09:00']],
            ['A audiência de conciliação designada para 10/01/2027 às 9h foi cancelada. Aguarde-se a instrução do feito.', ['event' => 'CANCELED', 'title' => 'Audiência de conciliação', 'date' => '2027-01-10', 'time' => '09:00']],
            ['A audiência de instrução designada para 10/01/2027 às 9h fica cancelada, ante a proposta de conciliação apresentada.', ['event' => 'CANCELED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-01-10', 'time' => '09:00']],
            ['A audiência designada para 10/01/2027 às 9h foi cancelada, conforme decisão do dia 05/01/2027.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['A nova audiência designada para 10/01/2027 às 9h foi cancelada.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['A audiência designada para 10/01/2027 às 9h, nos termos do art. 334 do CPC, foi cancelada.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência designada para 10/01/2027 às 9h e a audiência designada para 20/02/2027 às 14h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Oportunamente será designada nova data. A audiência cancelada estava marcada para 10/01/2027 às 9h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelada a audiência do dia 10/01/2027 às 9h, passando para o dia 20/02/2027 às 14h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('soCanceladaCitada')]
    public function test_audiencia_cancelada_que_o_texto_descreve_nao_vira_audiencia_nova(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function outroAto(): array
    {
        return [
            ['Cancelo a audiência designada para 10/01/2027 às 9h. Designo perícia médica para o dia 20/03/2027 às 10h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo perícia médica para o dia 20/03/2027 às 10h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Perícia designada para o dia 20/03/2027 às 10h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo o dia 20/03/2027 às 10h para a perícia médica.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo leilão para o dia 20/03/2027 às 10h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo hasta pública para o dia 20/03/2027.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo sessão de julgamento virtual para 20/03/2027.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo como perito o Dr. Fulano, com laudo para 20/03/2027.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo defensor dativo para a audiência do dia 20/03/2027 às 10h.', ['event' => 'CANCELED', 'date' => '2027-01-10', 'time' => '09:00']],
            ['AUDIÊNCIA CANCELADA. Designo perícia para o dia 20/03/2027 às 10h.', ['event' => 'CANCELED', 'date' => null, 'time' => null]],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('outroAto')]
    public function test_data_de_outro_ato_nao_e_a_da_audiencia(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return list<array{string, array<string, mixed>}> */
    public static function novaDepoisDaCancelada(): array
    {
        return [
            ['A audiência designada para 10/01/2027 às 9h foi cancelada. Designo nova audiência para o dia 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Audiência designada para o dia 10/01/2027, às 9h, fica cancelada. Nova data: 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Foi designada audiência para 10/01/2027 às 9h. A audiência foi cancelada. Nova data: 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Audiência de conciliação designada para 10/01/2027 às 9h foi cancelada. Audiência de instrução designada para 20/02/2027 às 14h.', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => null]],
            ['Audiência de conciliação cancelada. A de instrução fica designada para 20/02/2027 às 14h.', ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2027-02-20']],
            ['Audiência designada para 20/02/2027 às 14h, cancelada a anterior.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'previousDate' => null]],
            ['Cancelada a audiência do dia 10/01/2027 às 9h. Designada para o dia 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Cancelada a audiência do dia 10/01/2027, às 9h, por motivo de saúde do juiz, e designada para o dia 20/02/2027, às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Cancelada a audiência e designada para o dia 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => null, 'previousTime' => null]],
            ['Cancelo a audiência do dia 10/01/2027 às 9h e a transfiro para o dia 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Redesigno para 20/02/2027 às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo, desde já, o dia 20/02/2027, às 14h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Fica designado o dia 20/02/2027 às 14h para a realização da audiência.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
            ['Cancelo a audiência do dia 10/01/2027 às 9h. Designo nova audiência para 20/02/2027 às 14h e perícia para 20/03/2027 às 10h.', ['event' => 'RESCHEDULED', 'date' => '2027-02-20', 'time' => '14:00', 'previousDate' => '2027-01-10', 'previousTime' => '09:00']],
        ];
    }

    /** @param array<string, mixed> $expected */
    #[DataProvider('novaDepoisDaCancelada')]
    public function test_acha_a_audiencia_nova_depois_da_cancelada(string $text, array $expected): void
    {
        $this->assertDetected($text, $expected);
    }

    /** @return list<array{string, list<?string>}> [texto, ação com a agenda vazia, só a antiga, só a nova e as duas] */
    public static function planos(): array
    {
        return [
            ['A audiência de conciliação designada para 10/01/2027 às 9h foi cancelada. Aguarde-se a instrução do feito.', [null, 'CANCEL antiga', null, 'CANCEL antiga']],
            ['A audiência designada para 10/01/2027 às 9h foi cancelada, conforme decisão do dia 05/01/2027.', [null, 'CANCEL antiga', null, 'CANCEL antiga']],
            ['Cancelo a audiência designada para 10/01/2027 às 9h. Designo perícia médica para o dia 20/02/2027 às 14h.', [null, 'CANCEL antiga', null, 'CANCEL antiga']],
            ['A audiência designada para 10/01/2027 às 9h foi cancelada. Designo nova audiência para o dia 20/02/2027 às 14h.', ['CREATE', 'RESCHEDULE antiga', null, null]],
            ['Cancelada a audiência do dia 10/01/2027 às 9h. Designada para o dia 20/02/2027 às 14h.', ['CREATE', 'RESCHEDULE antiga', null, null]],
            ['Cancelada a audiência do dia 10/01/2027, às 9h, por motivo de saúde do juiz, e designada para o dia 20/02/2027, às 14h.', ['CREATE', 'RESCHEDULE antiga', null, null]],
            ['Cancelo a audiência do dia 10/01/2027 às 9h e a transfiro para o dia 20/02/2027 às 14h.', ['CREATE', 'RESCHEDULE antiga', null, null]],
        ];
    }

    /** @param list<?string> $expected */
    #[DataProvider('planos')]
    public function test_plano_segue_a_audiencia_certa_em_qualquer_agenda(string $text, array $expected): void
    {
        $detection = CourtHearings::detectCourtHearing($text);
        $old = self::hearing('antiga', 'Audiência de conciliação', '2027-01-10 09:00');
        $new = self::hearing('nova', 'Audiência de conciliação', '2027-02-20 14:00');
        $plans = array_map(static function (array $active) use ($detection): ?string {
            $plan = CourtHearingMatch::planCourtHearing($detection, $active);

            return $plan === null ? null : trim($plan['action'].' '.implode(' ', array_column($plan['candidates'], 'id')));
        }, [[], [$old], [$new], [$old, $new]]);
        $this->assertSame($expected, $plans);
    }

    public function test_plano_altera_a_antiga_e_nunca_cancela_a_nova(): void
    {
        $detection = CourtHearings::detectCourtHearing('Fica cancelada a audiência do dia 10/01/2027 às 9h e designada nova audiência para o dia 20/02/2027 às 14h');
        $old = self::hearing('antiga', 'Audiência', '2027-01-10 09:00');
        $new = self::hearing('nova', 'Audiência', '2027-02-20 14:00');
        $this->assertSame(['action' => 'RESCHEDULE', 'candidates' => [$old]], CourtHearingMatch::planCourtHearing($detection, [$old]));
        $this->assertSame(['action' => 'CREATE', 'candidates' => []], CourtHearingMatch::planCourtHearing($detection, []));
        $this->assertNull(CourtHearingMatch::planCourtHearing($detection, [$old, $new]));

        // De outro tipo, a nova é criada com o título dela; a cancelada não muda de nome nem de data.
        $detection = CourtHearings::detectCourtHearing('Audiência de conciliação cancelada em razão do acordo. Designada audiência de instrução para 15/03/2027 às 10h');
        $old = self::hearing('antiga', 'Audiência de conciliação', '2027-01-10 09:00');
        $this->assertSame(['action' => 'CREATE', 'candidates' => []], CourtHearingMatch::planCourtHearing($detection, [$old]));
    }
}
