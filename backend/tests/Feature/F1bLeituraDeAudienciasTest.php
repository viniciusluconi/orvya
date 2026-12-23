<?php

namespace Tests\Feature;

use App\Core\Shared\CourtHearings;
use App\Modules\Activities\CourtHearingMatch;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** Leitura das audiências nos andamentos (os mesmos textos de packages/shared/src/court-hearings-leitura.test.ts). */
class F1bLeituraDeAudienciasTest extends TestCase
{
    /** "RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência"; "nada" quando o texto não gera sugestão. */
    private static function summary(string $text): string
    {
        $detection = CourtHearings::detectCourtHearing($text);
        if ($detection === null) {
            return 'nada';
        }
        $when = static fn (?string $date, ?string $time): string => trim("$date $time") ?: 'sem data';

        return $detection['event'].' '.$when($detection['date'], $detection['time'])
            .($detection['previousDate'] === null ? '' : ', antes '.$when($detection['previousDate'], $detection['previousTime']))
            .', '.$detection['title'];
    }

    /** @return list<array{string, string}> */
    public static function bateria(): array
    {
        return [
            ['Audiência de conciliação cancelada.', 'CANCELED sem data, Audiência de conciliação'],
            ['Fica cancelada a audiência designada para o dia 10/03/2027, às 14:00 horas, em razão de acordo entre as partes.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Cancelada a audiência de instrução e julgamento marcada para 10/03/2027 às 14h, por ausência de intimação da testemunha. Intimem-se.', 'CANCELED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Tendo em vista o pedido de fls. 45, cancelo a audiência aprazada para 10/03/2027 às 14h e redesigno-a para 22/04/2027 às 15h30.', 'RESCHEDULED 2027-04-22 15:30, antes 2027-03-10 14:00, Audiência'],
            ['Audiência de Conciliação redesignada para 22/04/2027 15:30.', 'RESCHEDULED 2027-04-22 15:30, Audiência de conciliação'],
            ['Redesigno a audiência de instrução anteriormente marcada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h30min.', 'RESCHEDULED 2027-04-22 15:30, antes 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Audiência de instrução realizada em 10/03/2027 às 14:00. Conciliação infrutífera.', 'nada'],
            ['Audiência designada para 10/03/2027 às 14h. Não haverá cancelamento, salvo acordo.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Designada audiência de conciliação por videoconferência para 10/03/2027, às 14 horas, link: https://exemplo.jus.br/sala.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Indefiro o pedido de cancelamento da audiência designada para 10/03/2027 às 14h, que fica mantida.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Mantenho a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Retiro de pauta a audiência do dia 10/03/2027 às 14h. Aguarde-se nova designação.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência cancelada pelo juízo. Nova audiência será designada oportunamente.', 'CANCELED sem data, Audiência'],
            ['Cancelo a audiência de conciliação do dia 10/03/2027. Cite-se o réu para contestar em 15 dias.', 'CANCELED 2027-03-10, Audiência de conciliação'],
            ['Cancelo a audiência designada para 10/03/2027 às 14h. Prazo para contestação até 25/03/2027.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência UNA designada para 10/03/2027 às 09:20h, na modalidade telepresencial.', 'SCHEDULED 2027-03-10 09:20, Audiência una'],
            ['Tipo: Inicial por videoconferência; Data: 10/03/2027; Hora: 09:20; Situação: Cancelada', 'nada'],
            ['Audiência inicial por videoconferência cancelada (10/03/2027 09:20 VARA DO TRABALHO DE EXEMPLO)', 'CANCELED 2027-03-10 09:20, Audiência inicial'],
            ['Audiência inicial por videoconferência designada (10/03/2027 09:20 VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 09:20, Audiência inicial'],
            ['Audiência una por videoconferência redesignada (22/04/2027 10:00 VARA DO TRABALHO DE EXEMPLO)', 'RESCHEDULED 2027-04-22 10:00, Audiência una'],
            ['Cancelada a audiência de conciliação - 10/03/2027 14:00 - Motivo: Redesignada. Nova data 22/04/2027 14:00.', 'RESCHEDULED 2027-04-22 14:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência Conciliação Designada para 10/03/2027 14:00 CEJUSC.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência Conciliação Cancelada para 10/03/2027 14:00 CEJUSC.', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Certifico que a audiência designada para o dia 10/03/2027 às 14h não se realizou em virtude da ausência do autor. Redesignada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Suspendo a audiência designada para 10/03/2027 às 14h até o julgamento do agravo.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Defiro o adiamento. A audiência de 10/03/2027 às 14h fica adiada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Defiro o adiamento da audiência do dia 10/03/2027 às 14h, sem nova data por ora.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Antecipo a audiência do dia 22/04/2027 às 15h para o dia 10/03/2027 às 14h.', 'RESCHEDULED 2027-03-10 14:00, antes 2027-04-22 15:00, Audiência'],
            ['Ciência às partes do cancelamento da audiência de 10/03/2027 às 14h e da designação de nova audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Tornada sem efeito a designação da audiência de 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência de instrução designada para 1º/04/2027 às 13h30.', 'SCHEDULED 2027-04-01 13:30, Audiência de instrução e julgamento'],
            ['Designo audiência de instrução e julgamento para o dia 1º de abril de 2027, às 13h30min.', 'SCHEDULED 2027-04-01 13:30, Audiência de instrução e julgamento'],
            ['Designo audiência para o dia 05 de abril de 2027, das 14h às 16h.', 'SCHEDULED 2027-04-05 14:00, Audiência'],
            ['Sessão de julgamento designada para 10/03/2027 às 14h.', 'nada'],
            ['Designo leilão para 10/03/2027 às 14h, cancelando a audiência designada para 05/03/2027 às 10h.', 'CANCELED 2027-03-05 10:00, Audiência'],
            ['Nomeio perito. Perícia designada para 10/03/2027 às 14h. Cancele-se a audiência de 05/03/2027 às 10h.', 'CANCELED 2027-03-05 10:00, Audiência'],
            ['A audiência não será cancelada e ocorrerá em 10/03/2027 às 14h.', 'nada'],
            ['Audiência de conciliação cancelada em 05/02/2027. Designada audiência de instrução para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Em 05/02/2027 foi cancelada a audiência que ocorreria em 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Intimem-se as partes da audiência de conciliação no dia 10/03/2027 às 14h, sob pena de multa em caso de ausência.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
        ];
    }

    /** Regra: as formas mais comuns de cada tribunal. */
    #[DataProvider('bateria')]
    public function test_le_as_formas_dos_tribunais(string $text, string $expected): void
    {
        $this->assertSame($expected, self::summary($text));
    }

    /** @return list<array{string, string}> */
    public static function redesignadas(): array
    {
        return [
            ['Audiência de instrução e julgamento redesignada conduzida por Juiz(a) em/para 22/04/2027 15:00, 2ª Vara Cível de Exemplo.', 'RESCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['Audiência inicial por videoconferência redesignada (22/04/2027 09:20 2ª VARA DO TRABALHO DE EXEMPLO)', 'RESCHEDULED 2027-04-22 09:20, Audiência inicial'],
            ['Audiência inicial designada para 10/03/2027 às 09:20 redesignada para 22/04/2027 às 09:20, Sala 1', 'RESCHEDULED 2027-04-22 09:20, antes 2027-03-10 09:20, Audiência inicial'],
            ['Audiência de Conciliação redesignada - Local CEJUSC - 22/04/2027 15:00. Refer. Evento 12 - Audiência anteriormente designada para 10/03/2027 14:00', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência Redesignada<br>Conciliação Data: 22/04/2027 Hora 15:00 Local: CEJUSC Situacão: Pendente', 'RESCHEDULED 2027-04-22 15:00, Audiência de conciliação'],
            ['Audiência Designada<br>Conciliação Data: 10/03/2027 Hora 14:00 Local: CEJUSC Situacão: Redesignada', 'RESCHEDULED sem data, Audiência de conciliação'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para o dia 10/03/2027, às 14:00 horas, para o dia 22/04/2027, às 15:00 horas.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência de instrução e julgamento aprazada para 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Transfiro a audiência designada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Remarco a audiência agendada para 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Altero a data da audiência marcada para 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Adio a audiência do dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Antecipo a audiência designada para 22/04/2027 às 15h para 10/03/2027 às 14h.', 'RESCHEDULED 2027-03-10 14:00, antes 2027-04-22 15:00, Audiência'],
            ['Redesigno para 22/04/2027 às 15h a audiência anteriormente designada para 10/03/2027 às 14h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno para o dia 22/04/2027, às 15h, a audiência do dia 10/03/2027, às 14h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Em razão do feriado, a audiência designada para 10/03/2027 às 14h foi redesignada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h foi transferida para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['A audiência do dia 10/03/2027 às 14h foi antecipada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['A data da audiência de 10/03/2027 às 14h foi alterada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesignada a audiência de conciliação do dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Ficando a audiência de 10/03/2027 às 14h redesignada, de ofício, para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h, ante a ausência de citação do réu, para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h. Nova data: 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h, que fica designada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Defiro o pedido de adiamento. Redesigno a audiência marcada para 10/03/2027 às 14h para 22/04/2027 às 15h. Intimem-se.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência que ocorreria em 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência que estava marcada para 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesignando a audiência designada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h, intimem-se as partes.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigne-se a audiência designada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Certifico que, por ordem do MM. Juiz, a audiência designada para 10/03/2027 às 14h foi redesignada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência de instrução designada para as 14h do dia 10/03/2027 para as 15h30 do dia 22/04/2027.', 'RESCHEDULED 2027-04-22 15:30, antes 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Redesigno a audiência do dia 10.03.2027, às 14h, para o dia 22.04.2027, às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10 de março de 2027, às 14 horas, para o dia 22 de abril de 2027, às 15 horas.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para o dia 10/03/2027 (quarta-feira), às 14h, para o dia 22/04/2027 (quinta-feira), às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Por necessidade de readequação da pauta, redesigno a audiência de instrução, antes marcada para 10/03/2027 às 14h, para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['O MM. Juiz redesignou a audiência do dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência marcada<br>para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Altero o horário da audiência designada para 10/03/2027 às 14h para as 16h.', 'RESCHEDULED 2027-03-10 16:00, antes 2027-03-10 14:00, Audiência'],
            ['Em 05/02/2027 foi redesignada a audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['Decisão de 05/02/2027: Redesigno a audiência de instrução para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['Redesigno a audiência para 22/04/2027 às 15h. Prazo de 10 dias para o rol de testemunhas, até 10/03/2027.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['A audiência redesignada para 22/04/2027 às 15h foi novamente redesignada para 20/05/2027 às 16h.', 'RESCHEDULED 2027-05-20 16:00, antes 2027-04-22 15:00, Audiência'],
            ['Audiência de conciliação redesignada.', 'RESCHEDULED sem data, Audiência de conciliação'],
            ['Redesigno a audiência. Fica designada para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h não se realizou. Redesigno para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Certifico que não se realizou a audiência designada para 10/03/2027 às 14h, sendo redesignada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h não ocorreu por falta de intimação. Designo nova audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Prejudicada a audiência de 10/03/2027 às 14h. Redesigno para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Suspendo a audiência designada para 10/03/2027 às 14h e designo nova data para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Cancelando a audiência designada para 10/03/2027 às 14h, designo nova audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Audiência suspensa, com continuação designada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['Audiência suspensa. Designada a continuação para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['Cancelo a audiência designada para 10/03/2027 às 14h, que fica redesignada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Cancelo a audiência de 10/03/2027 às 14h. Redesigno a audiência anteriormente marcada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Audiência de 10/03/2027 às 14h cancelada e redesignada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência para 22/04/2027 às 15h. Perícia designada para 10/03/2027 às 14h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['Vistos. Considerando que este magistrado estará em gozo de férias no período de 01/03/2027 a 30/03/2027, redesigno a audiência de instrução e julgamento, anteriormente designada para o dia 10/03/2027, às 14h, para o dia 22/04/2027, às 15h. Intimem-se.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Considerando a Portaria nº 12/2027, que suspendeu o expediente forense no dia 10/03/2027, redesigno a audiência designada para aquela data, às 14h, para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['INFORMAÇÃO DE SECRETARIA: a audiência que se realizaria em 10/03/2027 às 14h passou para o dia 22/04/2027 às 15h, conforme determinado.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Ata de audiência. Aos 10/03/2027, às 14h, aberta a audiência de conciliação, ausente o réu, que não foi citado. Pelo MM. Juiz foi dito: redesigno a audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência de conciliação'],
            ['A audiência marcada para 10/03/2027 às 14h, em razão do feriado municipal, será realizada no dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Leilão realizado em 10/03/2027. Redesigno a audiência de instrução para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['Redesigno a audiência designada para o dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h e a perícia para 20/05/2027 às 9h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência de conciliação do dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h, mantida a audiência de instrução designada para 20/05/2027 às 16h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Em atenção à decisão de 05/02/2027 e à certidão de 08/02/2027, redesigno a audiência para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['Redesigno a audiência inicialmente aprazada para 10/03/2027, 14h, passando para 22/04/2027, 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h, a qual passa a ser designada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Não localizada a testemunha, adio a audiência de 10/03/2027 às 14h e designo o dia 22/04/2027 às 15h para sua continuação.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Não realizada a audiência de 10/03/2027 às 14h, designo nova audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Suspendo a audiência, que terá continuidade no dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['DESPACHO Processo nº 0001234-56.2026.8.26.0100 Vistos. Fls. 88: defiro. Redesigno a audiência de conciliação, marcada para o dia 10/03/2027 às 14 horas, para o dia 22/04/2027 às 15 horas, a ser realizada na sala virtual do CEJUSC, link https://exemplo.jus.br/x. Int.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Fls. 88: Ante o motivo apresentado, defiro o pedido e transfiro a audiência aprazada para o próximo dia 10/03/2027, às 14h, para o dia 22/04/2027, às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Fls. 88: atenda-se. Fica a audiência do dia 10/03/2027, às 14 horas, transferida para o dia 22/04/2027, às 15 horas.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Por ordem do Juiz, redesigna-se a audiência de instrução, que seria realizada em 10/03/2027, às 14h, para 22/04/2027, às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Redesigno para 22/04/2027, às 15h, a audiência que se realizaria em 10/03/2027, às 14h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Reagendamento da audiência para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['Determino a alteração da data da audiência de 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Determino a transferência da audiência designada para 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Fica alterada a data da audiência de 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Intimem-se as testemunhas da nova data da audiência, redesignada de 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Cancelo a audiência designada para 10/03/2027 às 14h, remarcando-a para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Suspendo a audiência designada para 10/03/2027 às 14h, que será retomada em 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Disponibilizado no DJEN em 05/02/2027 às 10:00. Audiência redesignada para o dia 22/04/2027, às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['Audiência de Conciliação cancelada - 10/03/2027 14:00; Audiência de Conciliação designada - 22/04/2027 15:00', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Redesigno a audiência designada à fl. 55 para o dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada no evento 12 para o dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada no evento 12 para o dia 22/04/2027 às 15h.', 'RESCHEDULED sem data, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h. REDESIGNADA para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h. Redesignação: 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Tendo em vista que o dia 10/03/2027 será feriado municipal, redesigno para o dia 22/04/2027, às 15h, a audiência que estava designada para as 14h daquela data.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['De ordem, informo às partes a alteração da audiência do dia 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Audiência do dia 10/03/2027 às 14h, remarcada a pedido do Ministério Público, ocorrerá em 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h. A nova audiência ocorrerá no dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h. A audiência ocorrerá no dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h, a ser realizada em 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Defiro o adiamento e redesigno a audiência de 10/03/2027 às 14h, que será realizada em 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Fica redesignada para o dia 22/04/2027 às 15h a audiência de conciliação que seria realizada no dia 10/03/2027 às 14h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Acolho a justificativa. Adie-se a audiência de 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Adia-se a audiência designada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Procedo à remarcação da audiência designada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Suspensa a audiência de 10/03/2027 às 14h. Designada nova audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Audiência de 10/03/2027 às 14h não realizada por falta de energia elétrica. Nova audiência em 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Audiência de 10/03/2027 às 14h não realizada por falta de energia elétrica; redesignada para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Suspensa a audiência de hoje, 05/02/2027. Designo sua continuação para 10/03/2027 às 14h.', 'RESCHEDULED 2027-03-10 14:00, antes 2027-02-05, Audiência'],
            ['Redesigno a audiência do dia 10/03/2027 às 14h, por conta do feriado do dia 12/03/2027, para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Por conta do feriado do dia 10/03/2027, redesigno a audiência para o dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência'],
            ['O autor requereu a redesignação da audiência de 10/03/2027 às 14h. Defiro. Redesigno a audiência para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Remarque-se a audiência designada para 10/03/2027 às 14h para 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Fica adiada para 22/04/2027 às 15h a audiência designada para 10/03/2027 às 14h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Houve redesignação da audiência designada para 10/03/2027 às 14h, que ocorrerá em 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência'],
            ['Audiência una redesignada (22/04/2027 15:00 2ª VT) - anterior: 10/03/2027 14:00', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência una'],
            ['Audiência Conciliação não-realizada para 10/03/2027 14:00. Audiência Conciliação designada para 22/04/2027 15:00.', 'RESCHEDULED 2027-04-22 15:00, antes 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência de instrução suspensa. Prossegue no dia 22/04/2027 às 15h.', 'RESCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['A audiência de 10/03/2027 às 14h foi antecipada para as 13h do mesmo dia.', 'RESCHEDULED 2027-03-10 13:00, antes 2027-03-10 14:00, Audiência'],
        ];
    }

    /** Regra: a data nova é a de destino, e a antiga fica como anterior. */
    #[DataProvider('redesignadas')]
    public function test_redesignacao_usa_a_data_de_destino(string $text, string $expected): void
    {
        $this->assertSame($expected, self::summary($text));
    }

    /** @return list<array{string, string}> */
    public static function canceladas(): array
    {
        return [
            ['Audiência Conciliação cancelada para 10/03/2027 14:00 1ª Vara Cível de Exemplo.', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência Instrução e Julgamento não-realizada para 10/03/2027 14:00 1ª Vara Cível de Exemplo.', 'CANCELED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Audiência de conciliação não-realizada conduzida por Conciliador(a) em/para 10/03/2027 14:00, Central de Conciliação.', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência inicial cancelada (10/03/2027 09:20 VARA DO TRABALHO DE EXEMPLO)', 'CANCELED 2027-03-10 09:20, Audiência inicial'],
            ['Audiência de encerramento de instrução cancelada (10/03/2027 09:20 VARA DO TRABALHO DE EXEMPLO)', 'CANCELED 2027-03-10 09:20, Audiência de encerramento de instrução'],
            ['Audiência inicial não realizada (10/03/2027 09:20 VARA DO TRABALHO DE EXEMPLO)', 'CANCELED 2027-03-10 09:20, Audiência inicial'],
            ['Audiência inicial por videoconferência designada para 10/03/2027 09:20 foi cancelada', 'CANCELED 2027-03-10 09:20, Audiência inicial'],
            ['Audiência de Conciliação cancelada - Local CEJUSC - 10/03/2027 14:00. Refer. Evento 12', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência de Conciliação não realizada - Local CEJUSC - 10/03/2027 14:00. Refer. Evento 12', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência Designada<br>Instrução e Julgamento Data: 10/03/2027 Hora 14:00 Local: Vara Única Situacão: Cancelada', 'CANCELED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['AUDIÊNCIA DE CONCILIAÇÃO NÃO REALIZADA (Agendada para: 10 de março de 2027 às 14:00)', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência de Conciliação Desmarcada<br>(Agendada para 10/03/2027 14:00)', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['AUDIÊNCIA DE INSTRUÇÃO SUSPENSA (Agendada para: 10 de março de 2027 às 14:00)', 'CANCELED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h. Intimem-se.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h redesignada.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['A audiência do dia 10/03/2027 às 14h será redesignada oportunamente.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência do dia 10/03/2027 às 14h para data a ser definida pela secretaria.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência de 10/03/2027 às 14h adiada sine die.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Adio a audiência de 10/03/2027 às 14h, sem nova data.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Redesigno a audiência designada para 10/03/2027 às 14h para o dia 22/04, às 15h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Resta prejudicada a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h não se realizou.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h não será realizada.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Não será realizada a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Suspendo a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Fica suspensa a audiência designada para o dia 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h fica suspensa até ulterior deliberação.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Determino a suspensão da audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Suspendo o processo e a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Suspendo, por ora, a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologo o acordo, cancelando a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologo o acordo, cancelando-se a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologo o acordo, ficando cancelada a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologo o acordo. Cancele-se a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologo o acordo. Retire-se de pauta a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologo o acordo e retiro a audiência de 10/03/2027 às 14h da pauta.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['A audiência de 10/03/2027 às 14h foi retirada de pauta.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Desmarco a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Revogo a designação da audiência de 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Revogo o despacho que designou a audiência para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Dispenso a audiência designada para 10/03/2027 às 14h, ante o desinteresse das partes.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h foi cancelada.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência de conciliação redesignada para 10/03/2027 às 14h foi cancelada.', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Proceda-se ao cancelamento da audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Dê-se baixa na pauta, cancelando a audiência de instrução do dia 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Suspensa a audiência designada para 10/03/2027 às 14h, aguarde-se o julgamento do conflito de competência em 22/04/2027.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Designo a perícia para o dia 22/04/2027 às 15h e suspendo a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Suspendo a audiência designada para 10/03/2027 às 14h e designo leilão para 22/04/2027 às 15h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência de 10/03/2027 às 14h cancelada. Contestação até 22/04/2027.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Defiro o pedido de cancelamento da audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Vistos. HOMOLOGO, por sentença, o acordo celebrado entre as partes. Em consequência, JULGO EXTINTO o processo. Cancele-se a audiência de conciliação designada para 10/03/2027 às 14h, retirando-a de pauta. P.R.I.', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Ante o acordo de 05/02/2027, fica sem efeito a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Tendo em vista o falecimento do autor, suspendo o feito, ficando prejudicada a audiência agendada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Diante da impossibilidade de comparecimento da testemunha, determino a retirada de pauta da audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Exclua-se da pauta a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Informo que não haverá a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h não mais ocorrerá.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h fica sem efeito.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Chamo o feito à ordem para tornar sem efeito a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Desdesigno a audiência marcada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Aguarde-se a decisão do agravo, suspendendo-se, até lá, a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Concedo a liminar para suspender a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Determino a imediata suspensão do processo, inclusive da audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Defiro o requerimento retro para cancelar a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência de conciliação designada para 10/03/2027 às 14h. Frustrada a citação, cancele-se a audiência.', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência de conciliação do dia 10/03/2027 às 14h redesignada, aguardando nova data.', 'CANCELED 2027-03-10 14:00, Audiência de conciliação'],
            ['Retiro de pauta a audiência designada para 10/03/2027 às 14h e incluo-a na pauta de 22/04/2027 às 15h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Suspendo a audiência designada para 10/03/2027 às 14h, até a decisão do IRDR, prevista para 22/04/2027.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Certifico que a audiência redesignada para 10/03/2027 às 14h foi cancelada em 05/02/2027 por determinação do Juízo.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Audiência Instrução e Julgamento não realizada para 10/03/2027 14:00 1ª Vara Cível.', 'CANCELED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Homologado o acordo, dispensada a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologado o acordo, resta sem objeto a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Diante do pagamento, declaro prejudicada a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Extingo o processo sem resolução do mérito. Baixe-se da pauta a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Extingo o processo. Libere-se a pauta de audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Por ora, não se realizará a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Suspendo os atos processuais, inclusive a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Recebo os embargos com efeito suspensivo, ficando suspensa a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Retiro o processo da pauta da audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Homologo a transação e determino a baixa da audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
            ['Apresentado acordo até 05/03/2027, fica cancelada a audiência designada para 10/03/2027 às 14h.', 'CANCELED 2027-03-10 14:00, Audiência'],
        ];
    }

    /** Regra: suspensa, retirada de pauta, prejudicada ou sem data nova não continua agendada. */
    #[DataProvider('canceladas')]
    public function test_audiencia_que_nao_vai_ocorrer_nao_fica_agendada(string $text, string $expected): void
    {
        $this->assertSame($expected, self::summary($text));
    }

    /** @return list<array{string, string}> */
    public static function designadas(): array
    {
        return [
            ['Audiência Conciliação designada para 10/03/2027 14:00 1ª Vara Cível de Exemplo.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência una designada (10/03/2027 09:20 - 1ª VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 09:20, Audiência una'],
            ['Audiência de instrução por videoconferência designada (10/03/2027 14:00 VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Audiência de conciliação em execução designada (10/03/2027 14:00 CEJUSC-JT DE EXEMPLO)', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência una por videoconferência designada (10/03/2027 08:35 VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 08:35, Audiência una'],
            ['Audiência de Conciliação - designada - Local Sala de Audiências 1 - 10/03/2027 14:00. Refer. Evento 12', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência de conciliação designada - 10/03/2027 14:00 - por videoconferência', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Despacho/Decisão - Determina Citação/Intimação. Designada audiência de instrução - 10/03/2027 14:00', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Audiência de Instrução e Julgamento Designada<br>Data: 10/03/2027 Hora 14:00 Local: Sala de Audiências', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (Agendada para: 10 de março de 2027 às 14:00, Modalidade: Videoconferência)', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA (Para 10 de março de 2027 às 14:00 - Sala 3)', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['LEITURA DE INTIMAÇÃO REALIZADA<br>Referente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (Agendada para: 10 de março de 2027 às 14:00, Modalidade: Videoconferência)(03/02/2027 14:19:24)', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência designada para 10/03/2027 às 14h. Ausente a parte ré. Designo nova audiência para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência'],
            ['Audiência de conciliação realizada em 10/03/2027 às 14h, sem acordo. Designo audiência de instrução para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['Audiência de conciliação designada para 10/03/2027 às 14h restou infrutífera. Designo audiência de instrução para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['Realizada audiência de conciliação em 10/03/2027 às 14h, infrutífera. Aguarde-se designação de audiência de instrução.', 'SCHEDULED sem data, Audiência de instrução e julgamento'],
            ['Indefiro o cancelamento da audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Indefiro o pedido de redesignação da audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Não há motivo para o cancelamento da audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Não haverá redesignação da audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h não será redesignada.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h. Havendo acordo, a audiência será cancelada.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h. Caso as partes não tenham interesse, a audiência será cancelada.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h. A audiência poderá ser redesignada a pedido das partes.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Designo audiência de conciliação para 10/03/2027 às 14h. A audiência somente será cancelada se ambas as partes manifestarem desinteresse.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência de conciliação para 10/03/2027 às 14h. Eventual pedido de cancelamento da audiência deverá ser feito com 10 dias de antecedência.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Mantida a audiência designada para 10/03/2027 às 14h, indefiro a suspensão do processo.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h, ficando suspensa a execução.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Suspendo o processo até a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h. Alterado o endereço do réu para Rua 10, casa 5.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência por videoconferência designada para 10/03/2027 às 14h, pois a ré foi transferida para outra comarca.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h foi convertida para a modalidade virtual.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Designo perícia para 10/03/2027 às 14h. Após, será designada audiência de instrução.', 'SCHEDULED sem data, Audiência de instrução e julgamento'],
            ['Designo leilão para 10/03/2027 às 14h. A audiência de conciliação será designada depois.', 'SCHEDULED sem data, Audiência de conciliação'],
            ['Designo perícia médica para 10/03/2027 às 14h e audiência de instrução para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['Designada audiência para 10/03/2027 às 14h. Leilão designado para 05/03/2027 às 9h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Fica designada audiência de conciliação para o dia 10 (dez) de março de 2027, às 14 (quatorze) horas, na sala de audiências deste juízo.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência de instrução e julgamento para às 14h30 do dia 10/03/2027.', 'SCHEDULED 2027-03-10 14:30, Audiência de instrução e julgamento'],
            ['Ficam as partes intimadas da audiência designada para 10/03/2027, quarta-feira, às 14hs.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['INTIMAÇÃO: comparecer à audiência designada para o dia 10/03/2027, às 14:00hs, no Fórum.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Intimação das partes para a audiência de conciliação a ser realizada em 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência de instrução e julgamento, na modalidade híbrida, designada para 10/03/2027, às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Nos termos do art. 334 do CPC, designo audiência de conciliação para o dia 10/03/2027, às 14h. Cite-se o réu, com antecedência mínima de 20 dias.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência preliminar de conciliação para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência para 10/03/2027 às 14h, conforme requerido na petição inicial.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Aguarde-se a audiência já designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Vistos. Saneado o feito, defiro a produção de prova oral. Designo audiência de instrução e julgamento para o dia 10/03/2027, às 14h. Rol de testemunhas em 15 dias, sob pena de preclusão. Eventual impossibilidade de comparecimento deverá ser comunicada até 05/03/2027.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Ata de audiência. Aos 10 de março de 2027, às 14h, realizada audiência de conciliação, que restou infrutífera. Pelo MM. Juiz foi designada audiência de instrução para o dia 22/04/2027, às 15h, saindo os presentes intimados.', 'SCHEDULED 2027-04-22 15:00, Audiência de instrução e julgamento'],
            ['Intimação do advogado do autor para a audiência de conciliação que será realizada em 10/03/2027, às 14h, por videoconferência.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Suspendo a tramitação do incidente. Aguarde-se a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Designo audiência para 10/03/2027 às 14h, suspensa a exigibilidade do crédito até lá.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Designo audiência para 10/03/2027 às 14h. Cancelo o alvará expedido em 05/02/2027.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Indefiro o requerimento para cancelar a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Mantenho a audiência designada para 10/03/2027 às 14h, pois não comprovado motivo para sua redesignação.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Fica mantida a audiência designada para 10/03/2027 às 14h, indeferido o adiamento.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Designo audiência de conciliação para 10/03/2027 às 14h. Se a parte ré não tiver interesse, deverá informar com 10 dias de antecedência, hipótese em que a audiência será cancelada.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência de conciliação para 10/03/2027 às 14h. Não localizado o réu, redesigne-se a audiência.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência de conciliação para 10/03/2027 às 14h. Na ausência de citação, a audiência será redesignada.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência para 10/03/2027 às 14h. Ficam advertidas as partes de que a audiência só será redesignada por motivo de força maior.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Expedida/certificada a intimação eletrônica - Audiência de conciliação designada para 10/03/2027 14:00', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência designada para o dia 10/03/2027, quarta-feira, às 13h45min, na Sala 02 do Fórum.', 'SCHEDULED 2027-03-10 13:45, Audiência'],
            ['Designo audiência para o dia 10/03/2027, às 9h30.', 'SCHEDULED 2027-03-10 09:30, Audiência'],
            ['Designo o dia 10/03/2027, às 14h, para a realização da audiência de instrução.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Para realização de audiência de conciliação, fica designado o dia 10/03/2027, às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Audiência de instrução e inspeção judicial designadas para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Juntado o laudo da perícia, designo audiência de instrução para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Perícia designada para 10/03/2027 às 14h. Audiência a ser designada após o laudo.', 'SCHEDULED sem data, Audiência'],
            ['Onde se lê audiência designada para 10/03/2027 às 14h, leia-se audiência designada para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência'],
            ['Retifico o despacho anterior: a audiência fica designada para 22/04/2027 às 15h, e não para 10/03/2027 às 14h.', 'SCHEDULED 2027-04-22 15:00, Audiência'],
            ['Tendo em vista que a audiência designada para 10/03/2027 às 14h restou frustrada, designo nova audiência para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência'],
            ['Restou infrutífera a audiência designada para 10/03/2027 às 14h. Designo nova audiência para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência'],
            ['Audiência iniciada em 10/03/2027 às 14h e suspensa; continuação designada para 22/04/2027 às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência'],
            ['Intimação eletrônica expedida em 05/02/2027. Audiência de conciliação designada para 10/03/2027 às 14:00. Prazo: 15 dias.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência de conciliação para 10/03/2027 às 14h. Caso não haja interesse, as partes deverão peticionar pelo cancelamento da audiência.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Designo audiência de conciliação para 10/03/2027 às 14h, advertindo que o pedido de cancelamento só será apreciado se formulado por ambas as partes.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Fica designada audiência de instrução para 10/03/2027 às 14h, não sendo admitida a redesignação.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Audiência designada para 10/03/2027 às 14h, sob pena de cancelamento em caso de ausência.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Aguarde-se a audiência designada para 10/03/2027 às 14h. Prejudicada a análise do pedido de tutela.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h será realizada na forma virtual, prejudicada a expedição de precatória.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Designo audiência para 10/03/2027 às 14h. Altero o valor da causa para R$ 10.000,00.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência designada para 10/03/2027 às 14h, alterada a modalidade para virtual.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Transfiro os valores bloqueados para conta judicial. Designo audiência para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Suspendo a perícia. Designo audiência de conciliação para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de conciliação'],
            ['Cancelo a perícia designada para 05/03/2027 às 9h. Designo audiência de instrução para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Redesigno a perícia para 05/03/2027 às 9h. Fica mantida a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Data de disponibilização: 05/02/2027. Data de publicação: 08/02/2027. Audiência designada para o dia 10/03/2027, às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['(…) audiência una designada para o dia 10/03/2027, às 14:00, na forma presencial, sob as cominações do art. 844 da CLT.', 'SCHEDULED 2027-03-10 14:00, Audiência una'],
            ['Designo audiência para oitiva das testemunhas para o dia 10/03/2027, às 14h, em prosseguimento à instrução.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Ante a informação de que o réu não foi citado para a audiência designada para 10/03/2027 às 14h, designo nova data, qual seja, 22/04/2027, às 15h.', 'SCHEDULED 2027-04-22 15:00, Audiência'],
            ['Redesignada a perícia, permanece a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Ratifico a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Reitere-se a intimação para a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h ocorrerá de forma telepresencial.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h será realizada presencialmente, no Fórum.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Encerrada a audiência de conciliação. Designo audiência de instrução para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Aberta a audiência, não houve acordo. Designo audiência de instrução para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Na audiência de 05/02/2027 as partes saíram intimadas da audiência de instrução designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de instrução e julgamento'],
            ['Torno sem efeito a decisão que cancelou a audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Reconsidero o cancelamento da audiência designada para 10/03/2027 às 14h, que fica mantida.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Diga o autor sobre o adiamento da audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Certifico que não houve redesignação da audiência designada para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['A audiência designada para 10/03/2027 às 14h está mantida, não havendo que se falar em redesignação.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
            ['Audiência una designada para 10/03/2027 às 14h, dispensada a presença das testemunhas.', 'SCHEDULED 2027-03-10 14:00, Audiência una'],
            ['Audiência designada para 10/03/2027 às 14h, que será cancelada caso as partes apresentem acordo.', 'SCHEDULED 2027-03-10 14:00, Audiência'],
        ];
    }

    /** Regra: hipótese, pedido, outro ato e audiência passada não mudam a designada. */
    #[DataProvider('designadas')]
    public function test_designada_continua_designada(string $text, string $expected): void
    {
        $this->assertSame($expected, self::summary($text));
    }

    /** @return list<array{string, string}> */
    public static function nada(): array
    {
        return [
            ['Audiência de conciliação realizada conduzida por Conciliador(a) em/para 10/03/2027 14:00, Central de Conciliação.', 'nada'],
            ['Juntada de ata da audiência', 'nada'],
            ['Audiência de instrução realizada (10/03/2027 14:00 VARA DO TRABALHO DE EXEMPLO)', 'nada'],
            ['Audiência de Conciliação - realizada - sem acordo - Local CEJUSC - 10/03/2027 14:00. Refer. Evento 12', 'nada'],
            ['Audiência Designada<br>Instrução e Julgamento Data: 10/03/2027 Hora 14:00 Local: Vara Única Situacão: Realizada', 'nada'],
            ['AUDIÊNCIA DE CONCILIAÇÃO REALIZADA (Agendada para: 10 de março de 2027 às 14:00, Modalidade: Videoconferência)', 'nada'],
            ['AUDIÊNCIA DE CONCILIAÇÃO NEGATIVA (Agendada para: 10 de março de 2027 às 14:00)', 'nada'],
            ['Não será realizada audiência de conciliação neste feito.', 'nada'],
            ['A audiência designada para 10/03/2027 às 14h foi realizada, conforme termo anexo.', 'nada'],
            ['A parte autora requereu a redesignação da audiência designada para 10/03/2027 às 14h.', 'nada'],
            ['Manifeste-se a parte autora sobre o pedido de suspensão da audiência designada para 10/03/2027 às 14h.', 'nada'],
            ['Sessão de julgamento designada para 10/03/2027 às 14h, sem necessidade de audiência.', 'nada'],
            ['Intime-se o autor para justificar a ausência na audiência de 10/03/2027 às 14h.', 'nada'],
            ['Certifico e dou fé que designei audiência de conciliação para o dia 10/03/2027 às 14h.', 'nada'],
            ['Audiência de instrução realizada em 10/03/2027 às 14h. Alegações finais até 22/04/2027.', 'nada'],
            ['Fica Vossa Senhoria intimada para comparecer à audiência que se realizará no dia 10/03/2027, às 14h.', 'nada'],
            ['Não haverá audiência no dia 10/03/2027 às 14h, em razão de ponto facultativo.', 'nada'],
            ['Deixo de realizar a audiência designada para 10/03/2027 às 14h.', 'nada'],
            ['Nada a prover quanto ao pedido de adiamento da audiência designada para 10/03/2027 às 14h.', 'nada'],
            ['Designada audiência para 10/03/2027 às 14h. O pedido de adiamento da audiência deverá ser instruído com atestado médico.', 'nada'],
            ['A autora pede o adiamento da audiência designada para 10/03/2027 às 14h, por motivo de saúde.', 'nada'],
            ['Juntada de petição requerendo a redesignação da audiência designada para 10/03/2027 às 14h.', 'nada'],
            ['PETIÇÃO - Requerimento de Cancelamento de Audiência.', 'nada'],
            ['Vista à parte contrária sobre o requerimento de adiamento da audiência designada para 10/03/2027 às 14h.', 'nada'],
            ['Cancelem-se as audiências designadas para 10/03/2027 às 14h.', 'nada'],
            ['Audiência Preliminar realizada para 10/03/2027 14:00 Juizado Especial Criminal.', 'nada'],
            ['A audiência de 10/03/2027 às 14h ficou para 22/04/2027 às 15h.', 'nada'],
            ['Redesigno as audiências designadas para 10/03/2027 às 14h para 22/04/2027 às 15h.', 'nada'],
            ['Comunicado: mudança de data da audiência. De: 10/03/2027 às 14h. Para: 22/04/2027 às 15h.', 'nada'],
            ['Suspendam-se as audiências, inclusive a designada para 10/03/2027 às 14h.', 'nada'],
            ['Em razão da pandemia, estão suspensas as audiências presenciais, inclusive a de 10/03/2027 às 14h.', 'nada'],
            ['Certifico que o autor não compareceu à audiência de 10/03/2027 às 14h.', 'nada'],
            ['Juntada do termo da audiência de 10/03/2027 às 14h.', 'nada'],
            ['O autor requereu o cancelamento da audiência designada para 10/03/2027 às 14h. Indefiro o pedido.', 'nada'],
        ];
    }

    /** Regra: pedido, notícia e audiência já realizada não viram sugestão. */
    #[DataProvider('nada')]
    public function test_nao_sugere_sem_ato_de_pauta(string $text, string $expected): void
    {
        $this->assertSame($expected, self::summary($text));
    }

    /** @return list<array{string, string}> */
    public static function tipos(): array
    {
        return [
            ['Audiência Custódia designada para 10/03/2027 09:20 Vara Criminal de Exemplo.', 'SCHEDULED 2027-03-10 09:20, Audiência de custódia'],
            ['Audiência Justificação designada para 10/03/2027 09:20 Vara Cível de Exemplo.', 'SCHEDULED 2027-03-10 09:20, Audiência de justificação'],
            ['Audiência Preliminar designada para 10/03/2027 09:20 Juizado Especial Criminal.', 'SCHEDULED 2027-03-10 09:20, Audiência preliminar'],
            ['Audiência de mediação designada para 10/03/2027 09:20 CEJUSC.', 'SCHEDULED 2027-03-10 09:20, Audiência de mediação'],
            ['Audiência Admonitória designada para 10/03/2027 09:20 Vara de Execuções Penais.', 'SCHEDULED 2027-03-10 09:20, Audiência admonitória'],
            ['Audiência de saneamento designada para 10/03/2027 09:20 1ª Vara Cível.', 'SCHEDULED 2027-03-10 09:20, Audiência de saneamento'],
            ['Audiência inicial designada (10/03/2027 09:20 VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 09:20, Audiência inicial'],
            ['Audiência de encerramento de instrução designada (10/03/2027 09:20 VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 09:20, Audiência de encerramento de instrução'],
            ['Audiência de julgamento designada (10/03/2027 17:00 VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 17:00, Audiência de julgamento'],
            ['Audiência de Justificação Prévia designada - Local Sala 1 - 10/03/2027 14:00. Refer. Evento 3', 'SCHEDULED 2027-03-10 14:00, Audiência de justificação'],
            ['Audiência Designada<br>Justificação Data: 10/03/2027 Hora 14:00 Local: Sala 1 Situacão: Pendente', 'SCHEDULED 2027-03-10 14:00, Audiência de justificação'],
            ['Audiência Designada<br>Preliminar Data: 10/03/2027 Hora 14:00 Local: Sala 1 Situacão: Pendente', 'SCHEDULED 2027-03-10 14:00, Audiência preliminar'],
            ['Designo audiência admonitória para o dia 10/03/2027, às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência admonitória'],
            ['Designo audiência de justificação prévia para o dia 10/03/2027, às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência de justificação'],
            ['Designo audiência preliminar para 10/03/2027 às 14h.', 'SCHEDULED 2027-03-10 14:00, Audiência preliminar'],
            ['Incluído(a) em pauta. Audiência inicial designada para 10/03/2027 09:20, sala virtual.', 'SCHEDULED 2027-03-10 09:20, Audiência inicial'],
            ['Audiência de encerramento de instrução por videoconferência designada para 10/03/2027 às 11h30.', 'SCHEDULED 2027-03-10 11:30, Audiência de encerramento de instrução'],
            ['Audiência Admonitória Designada<br>Data: 10/03/2027 Hora 14:00 Local: Sala 1 Situacão: Pendente', 'SCHEDULED 2027-03-10 14:00, Audiência admonitória'],
            ['Audiência inicial (rito ordinário) por videoconferência designada (10/03/2027 08:00 5ª VARA DO TRABALHO DE EXEMPLO)', 'SCHEDULED 2027-03-10 08:00, Audiência inicial'],
            ['Audiência de Mediação designada - Local CEJUSC - 10/03/2027 14:00. Refer. Evento 7', 'SCHEDULED 2027-03-10 14:00, Audiência de mediação'],
        ];
    }

    /** Regra: o tipo do nome da audiência vai para o título. */
    #[DataProvider('tipos')]
    public function test_tipo_do_nome_vai_para_o_titulo(string $text, string $expected): void
    {
        $this->assertSame($expected, self::summary($text));
    }

    /** Cada verbo com cada forma de citar a data antiga e de escrever a nova. */
    public function test_toda_combinacao_de_verbo_e_participio_usa_a_data_de_destino(): void
    {
        foreach (['Redesigno', 'Transfiro', 'Remarco', 'Altero', 'Adio', 'Antecipo', 'Reagendo', 'Postergo', 'Redesigne-se', 'Redesignando'] as $verb) {
            foreach (['designada para', 'marcada para', 'aprazada para', 'agendada para', 'anteriormente designada para', 'que estava marcada para', 'prevista para'] as $old) {
                foreach (['22/04/2027 às 15h30', 'o dia 22/04/2027, às 15h30min', 'o dia 22 de abril de 2027, às 15:30 horas', 'as 15h30 do dia 22/04/2027'] as $new) {
                    $text = "$verb a audiência de instrução $old 10/03/2027 às 14h para $new.";
                    $this->assertSame('RESCHEDULED 2027-04-22 15:30, antes 2027-03-10 14:00, Audiência de instrução e julgamento', self::summary($text), $text);
                }
            }
        }
    }

    /** @return list<array{string, list<?string>}> [texto, ação com a agenda vazia, só a antiga, só a nova e as duas] */
    public static function planos(): array
    {
        $moved = ['CREATE', 'RESCHEDULE antiga', null, null];
        $canceled = [null, 'CANCEL antiga', null, 'CANCEL antiga'];

        return [
            ['Redesigno a audiência designada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', $moved],
            ['Transfiro a audiência aprazada para 10/03/2027 às 14h para o dia 22/04/2027 às 15h.', $moved],
            ['A audiência designada para 10/03/2027 às 14h não se realizou. Redesignada para 22/04/2027 às 15h.', $moved],
            ['Retiro de pauta a audiência de 10/03/2027 às 14h e a redesigno para 22/04/2027 às 15h.', $moved],
            ['Suspendo a audiência designada para 10/03/2027 às 14h até o julgamento do agravo.', $canceled],
            ['Redesigno a audiência designada para 10/03/2027 às 14h para data a ser definida.', $canceled],
            ['Designo leilão para 22/04/2027 às 15h, cancelando a audiência designada para 10/03/2027 às 14h.', $canceled],
            ['Audiência inicial por videoconferência cancelada (10/03/2027 14:00 VARA DO TRABALHO DE EXEMPLO)', $canceled],
            ['Audiência inicial por videoconferência designada (22/04/2027 15:00 VARA DO TRABALHO DE EXEMPLO)', ['CREATE', 'CREATE', null, null]],
        ];
    }

    /** @param list<?string> $expected */
    #[DataProvider('planos')]
    public function test_plano_segue_a_audiencia_certa_em_qualquer_agenda(string $text, array $expected): void
    {
        $detection = CourtHearings::detectCourtHearing($text);
        $this->assertNotNull($detection, $text);
        $hearing = static fn (string $id, string $startAt): array => ['id' => $id, 'title' => 'Audiência', 'startAt' => Carbon::parse($startAt, 'America/Sao_Paulo')->utc(), 'allDay' => false];
        $old = $hearing('antiga', '2027-03-10 14:00');
        $new = $hearing('nova', '2027-04-22 15:00');
        $plans = array_map(static function (array $active) use ($detection): ?string {
            $plan = CourtHearingMatch::planCourtHearing($detection, $active);

            return $plan === null ? null : trim($plan['action'].' '.implode(' ', array_column($plan['candidates'], 'id')));
        }, [[], [$old], [$new], [$old, $new]]);
        $this->assertSame($expected, $plans);
    }
}
