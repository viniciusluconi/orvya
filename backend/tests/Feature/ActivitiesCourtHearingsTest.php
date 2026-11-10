<?php

namespace Tests\Feature;

use App\Core\Shared\CourtHearings;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** Audiências nos andamentos dos tribunais (packages/shared/src/court-hearings.test.ts). */
class ActivitiesCourtHearingsTest extends TestCase
{
    /** Como `toMatchObject`: confere só os campos informados. @param array<string, mixed> $expected */
    private function assertDetected(array $expected, string $html): void
    {
        $detection = CourtHearings::detectCourtHearing($html);
        $this->assertNotNull($detection, $html);
        foreach ($expected as $field => $value) {
            $this->assertArrayHasKey($field, $detection, $html);
            $this->assertSame($value, $detection[$field], "$field em: $html");
        }
    }

    public function test_combina_o_titulo_com_data_horario_e_modalidade_presentes_somente_na_descricao(): void
    {
        $this->assertDetected(
            ['event' => 'SCHEDULED', 'title' => 'Audiência de conciliação', 'date' => '2026-12-18', 'time' => '14:30', 'modality' => 'VIRTUAL', 'meetingUrl' => 'https://meet.example/sala', 'courtRoom' => '3'],
            '<p><strong>AUDIÊNCIA AGENDADA</strong><br>Conciliação. Data: 18/12/2026 às 14h30.<br>Modalidade: videoconferência<br>Link: https://meet.example/sala<br>Sala: 3</p>',
        );
    }

    public function test_detecta_o_ato_na_descricao_mesmo_com_titulo_generico(): void
    {
        $this->assertDetected(
            ['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2026-11-05', 'time' => '09:00', 'modality' => 'PRESENCIAL', 'courthouse' => 'Central', 'location' => 'Rua A, 100', 'courtRoom' => '12'],
            '<p><strong>PROFERIDO DESPACHO</strong><br>Designo audiência de instrução para 5 de novembro de 2026 às 9 horas, presencial.<br>Fórum: Central<br>Local: Rua A, 100<br>Sala 12</p>',
        );
    }

    /** @return array<string, array{string}> */
    public static function horarios(): array
    {
        return ['14h30' => ['14h30'], '14:30' => ['14:30'], '14h30min' => ['14h30min'], 'por extenso' => ['14 horas e 30 minutos']];
    }

    #[DataProvider('horarios')]
    public function test_extrai_o_horario(string $time): void
    {
        $this->assertSame('14:30', CourtHearings::detectCourtHearing("Audiência agendada para 18/12/2026 às $time")['time'] ?? null);
    }

    public function test_distingue_a_data_antiga_da_nova_em_redesignacoes(): void
    {
        $this->assertDetected(
            ['event' => 'RESCHEDULED', 'date' => '2026-11-20', 'time' => '15:30', 'previousDate' => '2026-11-10', 'previousTime' => '10:00', 'modality' => 'HIBRIDO'],
            'Audiência redesignada de 10/11/2026 às 10h para 20/11/2026 às 15h30. Modalidade híbrida.',
        );
        $this->assertDetected(['date' => '2026-11-20', 'time' => '15:30'], 'Audiência anteriormente designada para 10/11/2026 às 10h, agora redesignada para 20/11/2026 às 15:30.');
    }

    public function test_preserva_o_horario_anterior_em_uma_redesignacao_no_mesmo_dia(): void
    {
        $this->assertDetected(
            ['event' => 'RESCHEDULED', 'date' => '2026-12-18', 'time' => '16:00', 'previousDate' => '2026-12-18', 'previousTime' => '14:30'],
            'Redesignação de audiência de 18/12/2026 às 14h30 para 18/12/2026 às 16h.',
        );
    }

    public function test_detecta_cancelamento_sem_exigir_uma_nova_data(): void
    {
        $this->assertDetected(['event' => 'CANCELED', 'date' => null, 'time' => null], '<p>AUDIÊNCIA CANCELADA</p><p>Retire-se de pauta.</p>');
        $this->assertDetected(['event' => 'CANCELED', 'date' => '2026-11-20', 'time' => '10:00'], 'Torno sem efeito a audiência de conciliação do dia 20/11/2026 às 10h.');
    }

    public function test_aceita_os_nomes_dos_atos_e_titulos_quebrados_em_linhas(): void
    {
        $this->assertDetected(['event' => 'CANCELED'], 'CANCELAMENTO DE AUDIÊNCIA');
        $this->assertDetected(['event' => 'RESCHEDULED'], 'Redesignação de audiência para 18/12/2026 às 10h.');
        $this->assertDetected(['event' => 'SCHEDULED'], "AGENDAR AUDIÊNCIA\nConciliação em 18/12/2026 às 10h.");
        $this->assertDetected(['event' => 'SCHEDULED', 'date' => '2026-12-18', 'time' => '10:00'], "AUDIÊNCIA\nAGENDADA\n18/12/2026 às 10h.");
    }

    public function test_nao_trata_a_data_do_rodape_ou_da_publicacao_como_data_de_audiencia(): void
    {
        $this->assertDetected(['date' => null, 'time' => null], "AUDIÊNCIA AGENDADA\nMovimentado por: Sistema em 02/11/2026 às 10h.");
        $this->assertDetected(['date' => null, 'time' => null], "AUDIÊNCIA AGENDADA\nData de publicação: 02/11/2026.");
    }

    public function test_nao_inventa_data_nem_horario_e_rejeita_valores_invalidos(): void
    {
        $this->assertDetected(['date' => null, 'time' => null], 'Audiência agendada. Aguardando definição de horário.');
        $this->assertDetected(['date' => null, 'time' => null], 'Audiência designada para 31/02/2026 às 25:99.');
        $this->assertDetected(['date' => '2026-12-18', 'time' => null], 'Audiência agendada para 18/12/2026.');
    }

    /** @return array<string, array{string}> */
    public static function semConfirmacao(): array
    {
        return self::named([
            'Audiência realizada em 10/11/2026 às 14h.',
            'Requer a redesignação da audiência para 18/12/2026 às 14h.',
            'Pedido de cancelamento de audiência.',
            'Audiência não foi cancelada.',
            'Prazo cancelado. Comparecer à audiência em 18/12/2026.',
            'Conclusos para decisão.',
        ]);
    }

    #[DataProvider('semConfirmacao')]
    public function test_evita_sugestoes_sem_confirmacao_do_ato(string $text): void
    {
        $this->assertNull(CourtHearings::detectCourtHearing($text));
    }

    public function test_decodifica_os_textos_html_e_mantem_as_linhas_de_titulo_e_complemento(): void
    {
        $this->assertSame("AUDIÊNCIA\nLocal: Fórum & sala 2", CourtHearings::courtMovementText('<p><strong>AUDI&#202;NCIA</strong><br>Local: F&oacute;rum &amp; sala &#x32;</p>'));
        $this->assertDetected(['date' => '2026-12-18', 'time' => '10:00'], 'AUDI&#202;NCIA AGENDADA<br>Data: 2026-12-18 &#224;s 10:00');
    }

    public function test_nao_sugere_audiencia_a_partir_do_carimbo_do_evento_referido(): void
    {
        $this->assertNull(CourtHearings::detectCourtHearing('EXPEDIÇÃO DE LINK AUDIENCIA<br>Referente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA(03/11/2026 14:19:24). Identificador do Cumprimento: 0008'));
    }

    /** @return array<string, array{string}> */
    public static function atosQueRepetemOutroAndamento(): array
    {
        return self::named([
            'LEITURA DE INTIMAÇÃO REALIZADA<br>Referente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (03/11/2026 14:19:24)',
            'CONFIRMADA A INTIMAÇÃO ELETRÔNICA<br>Referente à Mov. AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA (03/11/2026 14:19)',
            'DECORRIDO PRAZO<br>Referente ao evento (seq. 51) AUDIÊNCIA DE CONCILIAÇÃO REDESIGNADA(04/11/2026 09:02:11)',
            'EXPEDIÇÃO DE INTIMAÇÃO<br>Referente ao evento seq. 12 AUDIÊNCIA CANCELADA(05/11/2026 08:00:00)',
        ]);
    }

    #[DataProvider('atosQueRepetemOutroAndamento')]
    public function test_ignora_atos_que_so_repetem_outro_andamento(string $html): void
    {
        $this->assertNull(CourtHearings::detectCourtHearing($html));
    }

    public function test_aceita_o_evento_referido_quando_ele_traz_explicitamente_a_data_agendada(): void
    {
        $this->assertDetected(
            ['event' => 'SCHEDULED', 'date' => '2026-12-10', 'time' => '14:00', 'modality' => 'VIRTUAL', 'rule' => 'SCHEDULED/REFERENCIA'],
            'LEITURA DE INTIMAÇÃO REALIZADA<br>Referente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (Agendada para: 10 de dezembro de 2026 às 14:00, Modalidade: Videoconferência)(03/11/2026 14:19:24)',
        );
    }

    public function test_nao_usa_o_carimbo_com_segundos_como_data_nem_horario_da_audiencia_do_proprio_andamento(): void
    {
        $this->assertDetected(['event' => 'SCHEDULED', 'date' => null, 'time' => null, 'rule' => 'SCHEDULED/SEM_DATA'], 'AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA(03/11/2026 14:19:24)');
    }

    public function test_mantem_data_com_segundos_quando_o_texto_diz_que_e_a_data_agendada(): void
    {
        $this->assertDetected(['date' => '2026-12-18', 'time' => '14:00'], 'Audiência de conciliação designada para 18/12/2026 14:00:00');
    }

    public function test_extrai_data_horario_e_modalidade_de_agendada_para(): void
    {
        $projudi = 'AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA<br>(Agendada para: 03 de junho de 2025 às 16:30, em 4ª Vara Criminal de Cascavel, Modalidade: Presencial)';
        $this->assertDetected(['event' => 'SCHEDULED', 'title' => 'Audiência de instrução e julgamento', 'date' => '2025-06-03', 'time' => '16:30', 'modality' => 'PRESENCIAL', 'rule' => 'SCHEDULED/AGENDADA_PARA'], $projudi);
        $this->assertGreaterThanOrEqual(0.85, CourtHearings::detectCourtHearing($projudi)['confidence']);
    }

    /** @return array<string, array{string, string, string}> */
    public static function datasAgendadas(): array
    {
        return [
            'parênteses' => ['AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (Agendada para: 10/12/2026 às 09:00, Modalidade: Videoconferência)', '2026-12-10', '09:00'],
            'para o dia' => ['Audiência de conciliação designada para o dia 10/12/2026, às 9h.', '2026-12-10', '09:00'],
            'por extenso' => ['Fica designada audiência de instrução para o dia 10 de dezembro de 2026, às 14h30.', '2026-12-10', '14:30'],
            'redesignada' => ['AUDIÊNCIA REDESIGNADA (Agendada para: 11/12/2026 às 15:00)', '2026-12-11', '15:00'],
            'em linhas' => ["Audiência agendada.\nData: 12/12/2026\nHorário: 10:15", '2026-12-12', '10:15'],
        ];
    }

    #[DataProvider('datasAgendadas')]
    public function test_le_a_data_agendada_indicada_pelo_texto(string $html, string $date, string $time): void
    {
        $this->assertDetected(['date' => $date, 'time' => $time], $html);
    }

    /** @return array<string, array{string}> */
    public static function datasDeAtosDoProcesso(): array
    {
        return self::named([
            'Audiência designada. Manifestem-se as partes até 10/11/2026.',
            'Audiência designada. Certidão expedida em 03/11/2026 às 14:00.',
            "AUDIÊNCIA DESIGNADA\nData da intimação: 03/11/2026",
            'Audiência designada. Prazo final: 10/11/2026 23:59:59',
            'Audiência de conciliação designada. Juntada em 03/11/2026.',
        ]);
    }

    #[DataProvider('datasDeAtosDoProcesso')]
    public function test_descarta_datas_de_atos_do_processo(string $html): void
    {
        $this->assertDetected(['date' => null, 'time' => null], $html);
    }

    public function test_nao_le_horario_solto_quando_nao_ha_data_agendada(): void
    {
        $this->assertDetected(['date' => null, 'time' => null], 'Audiência designada. Processo 0001234-56.2026 juntado às 14:19:24.');
    }

    /** @param list<string> $texts @return array<string, array{string}> */
    private static function named(array $texts): array
    {
        $cases = [];
        foreach ($texts as $text) {
            $cases[mb_substr($text, 0, 60)] = [$text];
        }

        return $cases;
    }
}
