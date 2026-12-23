<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Core\Shared\Dates;
use App\Core\Shared\Validators;
use App\Models\Matter;
use App\Models\Publication;
use App\Modules\Publications\PublicationCsv;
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
            'prazo de 10 (dez) dias - corridos',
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
        // Nem o que o texto diz de outra contagem: 15 dias úteis vencem em 12/11; corridos, em 05/11.
        foreach ([
            'Cite-se o réu para contestar no prazo de 15 dias. Cumpra a tutela de urgência em 5 dias, contados em dias corridos.',
            'Conteste no prazo de 15 dias e cumpra a tutela de urgência em 5 (cinco) dias, contados em dias corridos.',
            'Conteste no prazo de 15 dias e cumpra a tutela em cinco dias, contados de forma contínua.',
            'Conteste no prazo de 15 dias. O prazo de 5 dias para o depósito será contado em dias corridos.',
            'Conteste no prazo de 15 dias. Prazo para o perito contado em dias corridos.',
            'Conteste no prazo de 15 dias. A multa será computada em dias corridos.',
            'Conteste no prazo de 15 dias. Os prazos processuais não são contados em dias corridos.',
            'Conteste no prazo de 15 dias. Não se contam os prazos em dias corridos.',
            'Conteste no prazo de 15 dias. Os prazos serão contados em dias úteis (art. 219 do CPC), e não em dias corridos.',
        ] as $text) {
            $found = self::suggest($text)[0];
            $this->assertSame('2026-11-12', $found['dueDate'], $text);
            $this->assertStringContainsString('contados em dias úteis', $found['reason'], $text);
        }
        $this->assertSame(['2026-10-26', '2026-11-12'], array_column(self::suggest('Deposite as chaves no prazo de 5 dias, contados em dias corridos. Conteste no prazo de 15 dias.'), 'dueDate'));
        // O que vale para todos os prazos vale para este.
        foreach ([
            'Conteste no prazo de 15 dias. Os prazos correm em dias corridos.',
            'Conteste no prazo de 15 dias. Fica ciente de que todos os prazos, nos termos do art. 152 da Lei 8.069/1990, são contados em dias corridos.',
            "Prazo de 15 dias\nOs prazos correm em dias corridos e não se suspendem",
            'Conteste no prazo de 15 dias. Prazo contado em dias corridos.',
            'Advirto que a contagem dos prazos se dará em dias corridos. Conteste no prazo de 15 dias.',
            'Contam-se em dias corridos os prazos deste procedimento. Conteste no prazo de 15 dias.',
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

    public function test_duracao_ou_antecedencia_nao_vira_o_horario(): void
    {
        foreach ([
            'Perícia em 10/03/2027, comparecer com 1 hora de antecedência, às 14h30.' => '2027-03-10T17:30:00.000Z',
            'Perícia em 10/03/2027, comparecer 1h30min antes, no horário das 14:30.' => '2027-03-10T17:30:00.000Z',
            'Audiência em 10/03/2027 (sala com 2 horas reservadas), às 14h.' => '2027-03-10T17:00:00.000Z',
            'Audiência em 10/03/2027 (sessão de 2 horas de duração), às 14h.' => '2027-03-10T17:00:00.000Z',
            'Audiência em 10/03/2027 14:00 às 15:00' => '2027-03-10T17:00:00.000Z',
        ] as $text => $start) {
            $this->assertSame($start, self::suggest($text)[0]['startAt'], $text);
        }
        foreach ([
            'Audiência em 10/03/2027, comparecendo a parte 1 hora antes do horário marcado.',
            'Audiência em 10/03/2027, comparecendo a parte 1 hora e 30 minutos antes do início.',
            'Audiência em 10/03/2027, com tolerância de 1 hora.',
        ] as $text) {
            $found = self::suggest($text)[0];
            $this->assertSame('2027-03-10T12:00:00.000Z', $found['startAt'], $text);
            $this->assertStringEndsWith('sem o horário: 9h é só uma sugestão, confira a hora.', $found['reason'], $text);
        }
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

    public function test_materia_criminal_conta_em_dias_corridos_e_com_reu_preso_nao_suspende(): void
    {
        // Art. 798 do CPP: dias corridos. Disponibilizada em 10/11/2026: publicada em 11/11, contada de 12/11; o 10º dia
        // (sábado 21/11) passa para segunda 23/11. Em dias úteis seria 26/11.
        $trial = '1ª Vara Criminal de Cascavel. Ação Penal. Apresente alegações finais no prazo de 10 (dez) dias.';
        $found = self::suggest($trial, '2026-11-10', '2026-11-11')[0];
        $this->assertSame('2026-11-23', $found['dueDate']);
        $this->assertSame('Publicação menciona "prazo de 10 dias", contados em dias corridos, porque há indicação de matéria criminal. Disponibilizada em 10/11/2026 e publicada em 11/11/2026; contagem a partir de 12/11/2026 (CPP, art. 798), com os feriados nacionais e os do escritório.', $found['reason']);

        // Recesso (20/12 a 20/01): suspende também no processo penal, salvo réu preso e Lei Maria da Penha (art. 798-A).
        $free = self::suggest($trial, '2026-12-15', '2026-12-23')[0];
        $this->assertSame('2027-01-27', $free['dueDate']);
        $this->assertStringStartsWith('Com réu preso ou na Lei Maria da Penha não há suspensão de fim de ano (CPP, art. 798-A) e o prazo vence em 28/12/2026. ', $free['reason']);
        $this->assertStringEndsWith(' e a suspensão de 20/12 a 20/01 (CPP, art. 798-A).', $free['reason']);
        foreach (['Réu preso. '.$trial, 'Lei Maria da Penha. '.$trial] as $text) {
            $jailed = self::suggest($text, '2026-12-15', '2026-12-23')[0];
            $this->assertSame('2026-12-28', $jailed['dueDate'], $text);
            $this->assertStringEndsWith(', sem a suspensão de 20/12 a 20/01, que não vale com réu preso nem na Lei Maria da Penha (CPP, art. 798-A).', $jailed['reason'], $text);
        }
        // Classe ou vara escrita de outro jeito.
        foreach (['Apelação Criminal nº 1.', 'Habeas Corpus Criminal.', 'Revisão Criminal.', 'Recurso em Sentido Estrito.', 'Execução da Pena.', 'Vara de Crimes Tributários e Lavagem de Bens.'] as $sign) {
            $this->assertSame('2026-11-23', self::suggest("$sign Manifeste-se no prazo de 10 dias.", '2026-11-10', '2026-11-11')[0]['dueDate'], $sign);
        }
        $this->assertSame('2027-01-27', self::suggest('Réu preso: não. '.$trial, '2026-12-15', '2026-12-23')[0]['dueDate']);
        // Fora do recesso, o réu preso não muda a conta nem o motivo.
        $this->assertStringEndsWith('com os feriados nacionais e os do escritório.', self::suggest('Réu preso. '.$trial, '2026-11-10', '2026-11-11')[0]['reason']);
    }

    public function test_indicio_duvidoso_de_materia_criminal_avisa_em_vez_de_adivinhar(): void
    {
        $doubt = self::suggest('Juizado Especial Cível e Criminal. Manifeste-se no prazo de 10 dias.', '2026-11-10', '2026-11-11')[0];
        $this->assertSame('2026-11-26', $doubt['dueDate']);
        $this->assertStringStartsWith('Há indício de matéria criminal: se o processo for penal, o prazo corre em dias corridos (CPP, art. 798) e vence em 23/11/2026. Publicação menciona', $doubt['reason']);
        // Texto que diz dias úteis em processo penal: fica o que está escrito, com o aviso.
        $written = self::suggest('Vara Criminal. Manifeste-se no prazo de 10 dias úteis.', '2026-11-10', '2026-11-11')[0];
        $this->assertSame('2026-11-26', $written['dueDate']);
        $this->assertStringStartsWith('Há indício de matéria criminal: se o processo for penal,', $written['reason']);
        // Infância e juventude: o ECA também conta em dias corridos nos procedimentos dele.
        $child = self::suggest('Vara da Infância e Juventude. Manifeste-se no prazo de 10 dias.', '2026-11-10', '2026-11-11')[0];
        $this->assertSame('2026-11-26', $child['dueDate']);
        $this->assertStringStartsWith('Há indício de matéria da infância e juventude: nos procedimentos do Estatuto da Criança e do Adolescente, o prazo corre em dias corridos (ECA, art. 152, § 2º) e vence em 23/11/2026. ', $child['reason']);
        foreach (['Nos termos do art. 152 do ECA, manifeste-se no prazo de 10 dias.', 'Apuração de ato infracional. Manifeste-se no prazo de 10 dias.'] as $text) {
            $this->assertStringStartsWith('Há indício de matéria da infância e juventude', self::suggest($text)[0]['reason'], $text);
        }
        // O nome Eça não é a sigla do Estatuto.
        foreach (['Rua Eça de Queiroz, 100.', 'RUA EÇA DE QUEIROZ, 100.', 'RUA ECA DE QUEIROZ, 100.', 'Rua Eca de Queiroz, 100.'] as $address) {
            $this->assertStringStartsWith('Publicação menciona', self::suggest("Endereço: $address Manifeste-se no prazo de 10 dias.")[0]['reason'], $address);
        }
        // Processo civil: "cláusula penal" e crime de desobediência não são indício.
        foreach (['Pague no prazo de 10 dias, sob pena de responsabilização civil e criminal.', '2ª Vara Cível. Cláusula penal. Pague no prazo de 10 dias, sob pena de crime de desobediência (art. 330 do Código Penal).', 'Manifeste-se no prazo de 10 dias.'] as $text) {
            $civil = self::suggest($text, '2026-11-10', '2026-11-11')[0];
            $this->assertSame('2026-11-26', $civil['dueDate'], $text);
            $this->assertStringStartsWith('Publicação menciona "prazo de 10 dias", contados em dias úteis. ', $civil['reason'], $text);
        }
    }

    public function test_juizo_e_classe_do_processo_decidem_a_contagem(): void
    {
        $due = static fn (string $text, string $court) => self::suggest($text, '2026-11-10', '2026-11-11', court: $court)[0];
        // O texto não diz a vara, mas o processo vinculado é criminal.
        $this->assertSame('2026-11-23', $due('Manifeste-se no prazo de 10 dias.', '4ª Vara Criminal de Cascavel/PR')['dueDate']);
        $this->assertSame('2026-11-23', $due('Manifeste-se no prazo de 10 dias.', 'Juízo Único de Salto do Lontra/PR Ação Penal - Procedimento Ordinário')['dueDate']);
        // O processo é cível e o texto só cita uma ação penal: conta em dias úteis e avisa.
        $cited = $due('Aguarde o desfecho da ação penal. Manifeste-se no prazo de 10 dias.', '5ª Vara Cível de Cascavel/PR');
        $this->assertSame('2026-11-26', $cited['dueDate']);
        $this->assertStringStartsWith('Há indício de matéria criminal', $cited['reason']);
        $this->assertStringStartsWith('Publicação menciona', $due('Manifeste-se no prazo de 10 dias.', '5ª Vara Cível de Cascavel/PR')['reason']);
    }

    public function test_classe_do_processo_decide_antes_do_nome_do_juizo_e_do_texto(): void
    {
        $found = static fn (string $court, string $class, string $text = 'Apresente alegações finais no prazo de 15 dias.') => self::suggest($text, court: $court, class: $class)[0];
        foreach (['Procedimento Especial da Lei Antitóxicos', 'Auto de Prisão em Flagrante', 'Crimes de Calúnia, Injúria e Difamação de Competência do Juiz Singular', 'Execução Criminal', 'Pedido de Prisão Preventiva', 'Ação Penal - Procedimento Ordinário', 'Termo Circunstanciado', 'Transferência entre Estabelecimentos Penais', 'Carta Testemunhável'] as $class) {
            foreach (['Vara Única de Palotina/PR', 'Vara Cível e Criminal de Palotina/PR'] as $court) {
                $criminal = $found($court, $class);
                $this->assertSame('2026-11-05', $criminal['dueDate'], "$court $class");
                $this->assertStringStartsWith('Publicação menciona "prazo de 15 dias", contados em dias corridos, porque há indicação de matéria criminal.', $criminal['reason'], "$court $class");
            }
        }
        // Classe de outra matéria no juízo misto: conta em dias úteis, sem aviso, mesmo com o nome dele no texto.
        $jec = 'Juizado Especial Cível e Criminal de Palotina/PR';
        foreach (['Apresente réplica no prazo de 15 dias.', 'Juizado Especial Cível e Criminal de Palotina. Apresente réplica no prazo de 15 dias.'] as $text) {
            $civil = $found($jec, 'Procedimento do Juizado Especial Cível', $text);
            $this->assertSame('2026-11-12', $civil['dueDate'], $text);
            $this->assertStringStartsWith('Publicação menciona', $civil['reason'], $text);
        }
        // Classe que serve às duas matérias não decide, e a que contradiz o juízo ou o texto avisa.
        $this->assertStringStartsWith('Há indício de matéria criminal', $found($jec, 'Carta Precatória')['reason']);
        $this->assertSame('2026-11-05', $found('2ª Câmara Criminal', 'Mandado de Segurança')['dueDate']);
        $this->assertSame('2026-11-12', $found('12ª Câmara Cível', 'Habeas Corpus Cível')['dueDate']);
        $this->assertStringStartsWith('Publicação menciona', $found('12ª Câmara Cível', 'Habeas Corpus Cível')['reason']);
        foreach ([['5ª Vara Cível de Cascavel/PR', 'Ação Penal - Procedimento Ordinário'], ['1ª Vara Criminal de Cascavel/PR', 'Procedimento Comum Cível']] as [$court, $class]) {
            $this->assertSame('2026-11-12', $found($court, $class)['dueDate']);
            $this->assertStringStartsWith('Há indício de matéria criminal', $found($court, $class)['reason']);
        }
        $this->assertStringStartsWith('Há indício de matéria criminal', $found('Vara Única de Palotina/PR', 'Procedimento Comum Cível', 'Aguarde o desfecho da ação penal. Manifeste-se no prazo de 15 dias.')['reason']);
        // Maria da Penha só na classe: não suspende no fim do ano.
        $this->assertSame('2026-12-28', self::suggest('Manifeste-se no prazo de 10 dias.', '2026-12-15', '2026-12-23', court: 'Vara Única de Palotina/PR', class: 'Medidas Protetivas de Urgência (Lei Maria da Penha) Criminal')[0]['dueDate']);

        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $this->assertSame('2026-11-05', $this->suggested($owner, 'Vara Única de Palotina/PR', self::cnj('16', '0126'), class: 'Procedimento Especial da Lei Antitóxicos')['dueDate']);
    }

    public function test_suspensao_desligada_pelo_escritorio_continua_valendo(): void
    {
        $found = self::suggest('Vara Criminal. Prazo de 10 dias para alegações finais.', '2026-12-15', '2026-12-23', suspension: false)[0];
        $this->assertSame('2026-12-28', $found['dueDate']);
        $this->assertStringEndsWith('com os feriados nacionais e os do escritório.', $found['reason']);
        // Cível no recesso: suspende (CPC, art. 220).
        $civil = self::suggest('Prazo de 10 dias para réplica.', '2026-12-15', '2026-12-23')[0];
        $this->assertSame('2027-02-01', $civil['dueDate']);
        $this->assertStringEndsWith(' e a suspensão de 20/12 a 20/01 (CPC, art. 220).', $civil['reason']);
    }

    public function test_prazo_que_ja_passou_continua_na_lista_com_aviso(): void
    {
        $late = self::suggest('Prazo de 5 dias para manifestação.', '2026-10-01', '2026-12-23')[0];
        $this->assertSame('2026-10-09', $late['dueDate']);
        $this->assertStringStartsWith('Este vencimento já passou. Publicação menciona', $late['reason']);
        // No próprio dia do vencimento ainda dá tempo.
        $this->assertStringStartsWith('Publicação menciona', self::suggest('Prazo de 5 dias para manifestação.', '2026-10-01', '2026-10-09')[0]['reason']);
    }

    private static function cnj(string $tr, string $court): string
    {
        $n7 = (string) random_int(1000000, 1899999);

        return $n7.Validators::cnjCheckDigits($n7, '2025', '8', $tr, $court)."20258$tr$court";
    }

    /** Sugestão do prazo de 15 dias de uma publicação do DJEN de 20/10/2026 (sem feriado do escritório, vence em 12/11/2026). */
    private function suggested(array $owner, ?string $court, ?string $cnj, bool $linked = true, ?string $unit = null, ?string $class = null, ?string $journal = null): array
    {
        $matter = $court === null ? null : Matter::admin()->create(['tenantId' => $owner['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id, 'cnjNumber' => $cnj, 'courtDivision' => $court, 'actionType' => $class]);
        $publication = Publication::admin()->create(['tenantId' => $owner['tenant']->id, 'source' => 'DJEN', 'content' => 'Manifeste-se no prazo de 15 (quinze) dias.', 'publishedAt' => Carbon::parse('2026-10-20T15:00:00Z'), 'status' => 'RECEIVED', 'cnjNumber' => $cnj, 'courtUnit' => $unit, 'journal' => $journal, 'matterId' => $linked ? $matter?->id : null]);
        $found = $owner['client']->get("/publications/{$publication->id}/suggestions");
        $found->assertOk();

        return $found->json('suggestions.0');
    }

    public function test_feriado_municipal_so_adia_o_prazo_da_mesma_comarca(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Aniversário da cidade', 'scope' => 'MUNICIPAL', 'uf' => 'PR', 'city' => 'CASCAVEL'])->assertStatus(201);
        $this->assertSame('2026-11-13', $this->suggested($owner, '1ª Vara Cível de Cascavel/PR', self::cnj('16', '0021'))['dueDate']);
        // Outra comarca e outro estado: não adia nem avisa.
        foreach (['3ª Vara Cível de Marília/SP' => ['26', '0344'], '2ª Vara da Fazenda Pública de Foz do Iguaçu/PR' => ['16', '0030']] as $court => $code) {
            $other = $this->suggested($owner, $court, self::cnj(...$code));
            $this->assertSame('2026-11-12', $other['dueDate'], $court);
            $this->assertStringStartsWith('Publicação menciona', $other['reason'], $court);
        }
        // Sem processo ou sem comarca conhecida: não adia, e o motivo diz qual feriado ficou de fora.
        foreach ([[null, null], [null, self::cnj('16', '0021')], ['Vara Cível', self::cnj('16', '0021')]] as [$court, $cnj]) {
            $unknown = $this->suggested($owner, $court, $cnj);
            $this->assertSame('2026-11-12', $unknown['dueDate']);
            $this->assertStringStartsWith('Feriado fora da conta, porque não dá para confirmar se vale na comarca do processo: Aniversário da cidade (28/10/2026, CASCAVEL/PR). Se valer, vence em 13/11/2026. Publicação menciona', $unknown['reason']);
        }
        // Só o estado do número já afasta o feriado de outro estado.
        $this->assertStringStartsWith('Publicação menciona', $this->suggested($owner, null, self::cnj('26', '0344'))['reason']);
        // O processo de mesmo número, ainda não vinculado, já diz a comarca.
        $this->assertSame('2026-11-13', $this->suggested($owner, '1ª Vara Cível de Cascavel/PR', self::cnj('16', '0021'), false)['dueDate']);
    }

    public function test_cidade_com_nome_dentro_de_outro_nao_se_confunde(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Padroeiro', 'scope' => 'MUNICIPAL', 'uf' => 'RJ', 'city' => 'Barra do Piraí'])->assertStatus(201);
        $this->assertSame('2026-11-13', $this->suggested($owner, '1ª Vara de Família e Sucessões de Barra do Piraí/RJ', self::cnj('19', '0006'))['dueDate']);
        $this->assertSame('2026-11-12', $this->suggested($owner, 'Vara Única de Piraí/RJ', self::cnj('19', '0043'))['dueDate']);
    }

    public function test_feriado_da_capital_vale_nos_foros_regionais(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Data municipal', 'scope' => 'MUNICIPAL', 'uf' => 'SP', 'city' => 'São Paulo'])->assertStatus(201);
        // O foro regional vem entre parênteses, depois da cidade: "1ª Vara Cível de São Paulo/SP (Foro Regional I - Santana)".
        $this->assertSame('2026-11-13', $this->suggested($owner, '1ª Vara Cível - Foro Regional I - Santana', self::cnj('26', '0001'))['dueDate']);
        // Digitado com o bairro no lugar da cidade: não dá para saber a comarca, e o motivo avisa.
        $typed = $this->suggested($owner, '2ª Vara Cível do Foro Regional de Santo Amaro/SP', self::cnj('26', '0002'));
        $this->assertSame('2026-11-12', $typed['dueDate']);
        $this->assertStringStartsWith('Feriado fora da conta', $typed['reason']);
    }

    public function test_nome_do_juizo_com_outras_palavras_nao_vira_cidade_errada(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        foreach ([
            ['PR', 'Curitiba', '16', ['2ª Vara Cível do Foro Central da Comarca da Região Metropolitana de Curitiba']],
            ['BA', 'Salvador', '05', ['3ª Vara de Relações de Consumo da Comarca de Salvador', '2ª Vara Cível e de Relações de Consumo de Salvador']],
            ['MT', 'Cuiabá', '11', ['Vara Especializada de Direito Bancário de Cuiabá']],
            ['MG', 'Belo Horizonte', '13', ['Vara de Tóxicos de Belo Horizonte']],
            ['RS', 'Porto Alegre', '21', ['Vara Regional do Meio Ambiente da Comarca de Porto Alegre']],
            ['SC', 'Florianópolis', '24', ['2ª Vara de Direito Bancário da Região Metropolitana de Florianópolis']],
            ['MA', 'São José de Ribamar', '10', ['1ª Vara Cível do Termo Judiciário de São José de Ribamar da Comarca da Ilha de São Luís']],
            ['RJ', 'São Gonçalo', '19', ['São Gonçalo- 3ª Vara Cível']],
            // O Distrito Federal não tem municípios: o feriado vale em todas as circunscrições.
            ['DF', 'Brasília', '07', ['1ª Vara Cível de Taguatinga']],
        ] as [$uf, $city, $tr, $units]) {
            $owner = $this->createTenantWithOwner();
            $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Data municipal', 'scope' => 'MUNICIPAL', 'uf' => $uf, 'city' => $city])->assertStatus(201);
            foreach ($units as $unit) {
                // Pelo órgão que expediu a publicação e pelo juízo do processo.
                $this->assertSame('2026-11-13', $this->suggested($owner, null, self::cnj($tr, '0001'), unit: $unit)['dueDate'], $unit);
                $this->assertSame('2026-11-13', $this->suggested($owner, $unit, self::cnj($tr, '0001'))['dueDate'], $unit);
            }
        }
        // Na dúvida (bairro do fórum regional, palavra de órgão que a regra não conhece), o motivo avisa.
        $owner = $this->createTenantWithOwner();
        $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Data municipal', 'scope' => 'MUNICIPAL', 'uf' => 'RJ', 'city' => 'Rio de Janeiro'])->assertStatus(201);
        foreach (['1ª Vara Cível da Regional da Barra da Tijuca', '2ª Vara de Assuntos Diversos do Rio de Janeiro'] as $unit) {
            $doubt = $this->suggested($owner, null, self::cnj('19', '0001'), unit: $unit);
            $this->assertSame('2026-11-12', $doubt['dueDate'], $unit);
            $this->assertStringStartsWith('Feriado fora da conta', $doubt['reason'], $unit);
        }
        // Sem a cidade no órgão, vale a do juízo do processo.
        $this->assertSame('2026-11-13', $this->suggested($owner, '1ª Vara Cível do Rio de Janeiro/RJ', self::cnj('19', '0001'), unit: '1ª Vara Cível da Regional da Barra da Tijuca')['dueDate']);
        // Município da região metropolitana: o feriado da capital não vale nele.
        $curitiba = $this->createTenantWithOwner();
        $curitiba['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Data municipal', 'scope' => 'MUNICIPAL', 'uf' => 'PR', 'city' => 'Curitiba'])->assertStatus(201);
        $this->assertSame('2026-11-12', $this->suggested($curitiba, null, self::cnj('16', '0033'), unit: '1ª Vara Cível de Pinhais da Comarca da Região Metropolitana de Curitiba')['dueDate']);
    }

    public function test_feriado_estadual_vale_no_estado_e_o_forense_sem_local_vale_para_todos(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Data estadual', 'scope' => 'ESTADUAL', 'uf' => 'PR'])->assertStatus(201);
        $this->assertSame('2026-11-13', $this->suggested($owner, 'Vara Única de Palotina/PR', self::cnj('16', '0126'))['dueDate']);
        $this->assertSame('2026-11-13', $this->suggested($owner, null, self::cnj('16', '0126'))['dueDate']);
        $this->assertSame('2026-11-12', $this->suggested($owner, '3ª Vara Cível de Marília/SP', self::cnj('26', '0344'))['dueDate']);

        $forensic = $this->createTenantWithOwner();
        $forensic['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Dia do Servidor', 'scope' => 'FORENSE'])->assertStatus(201);
        foreach ([['3ª Vara Cível de Marília/SP', self::cnj('26', '0344')], [null, null]] as [$court, $cnj]) {
            $this->assertSame('2026-11-13', $this->suggested($forensic, $court, $cnj)['dueDate']);
        }
        // Feriado do tribunal de um estado: só nos processos dele.
        $court = $this->createTenantWithOwner();
        $court['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Ponto facultativo do TJPR', 'scope' => 'FORENSE', 'uf' => 'PR'])->assertStatus(201);
        $this->assertSame('2026-11-13', $this->suggested($court, 'Vara Única de Palotina/PR', self::cnj('16', '0126'))['dueDate']);
        $this->assertSame('2026-11-12', $this->suggested($court, '3ª Vara Cível de Marília/SP', self::cnj('26', '0344'))['dueDate']);
    }

    public function test_feriado_do_estado_de_origem_nao_adia_o_prazo_no_tribunal_nacional_nem_no_regional(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Data estadual', 'scope' => 'ESTADUAL', 'uf' => 'PR'])->assertStatus(201);
        $doubt = 'Feriado fora da conta, porque não dá para confirmar se vale na comarca do processo: Data estadual (28/10/2026, PR). Se valer, vence em 13/11/2026.';
        foreach ([['STJ', 'TERCEIRA TURMA', null], ['STJ', 'TERCEIRA TURMA', '1ª Vara Cível de Cascavel/PR'], ['STJ', null, '1ª Vara Cível de Cascavel/PR'], ['Superior Tribunal de Justiça', null, null], ['STF', 'Plenário', null]] as [$journal, $unit, $court]) {
            $found = $this->suggested($owner, $court, self::cnj('16', '0021'), unit: $unit, journal: $journal);
            $this->assertSame('2026-11-12', $found['dueDate'], "$journal $unit $court");
            $this->assertStringStartsWith($doubt, $found['reason'], "$journal $unit $court");
        }
        // O tribunal regional federal reúne vários estados: a turma dele também não segue o feriado do estado de origem.
        $federal = '5001234'.Validators::cnjCheckDigits('5001234', '2025', '4', '04', '7005').'20254047005';
        $this->assertSame('2026-11-12', $this->suggested($owner, null, $federal, unit: '10ª Turma', journal: 'TRF4')['dueDate']);
        foreach (['1ª Vara Federal de Cascavel', '1ª Turma Recursal do Paraná'] as $unit) {
            $this->assertSame('2026-11-13', $this->suggested($owner, null, $federal, unit: $unit, journal: 'TRF4')['dueDate'], $unit);
        }
        // No tribunal do estado, o feriado do estado vale.
        $this->assertSame('2026-11-13', $this->suggested($owner, null, self::cnj('16', '0021'), unit: '5ª Câmara Cível', journal: 'TJPR')['dueDate']);
    }

    public function test_processo_criminal_vinculado_muda_a_contagem_da_publicacao(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        // 15 dias corridos a partir de 22/10: quinta 05/11/2026.
        $this->assertSame('2026-11-05', $this->suggested($owner, '4ª Vara Criminal de Cascavel/PR', self::cnj('16', '0021'))['dueDate']);
    }

    public function test_sugestao_para_o_processo_escolhido_antes_de_vincular(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $matter = static fn (array $o, string $court) => Matter::admin()->create(['tenantId' => $o['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $o['user']->id, 'createdById' => $o['user']->id, 'courtDivision' => $court]);
        $criminal = $matter($owner, '1ª Vara Criminal de Cascavel/PR');
        $publication = Publication::admin()->create(['tenantId' => $owner['tenant']->id, 'source' => 'DJEN', 'content' => 'Manifeste-se no prazo de 15 (quinze) dias.', 'publishedAt' => Carbon::parse('2026-10-20T15:00:00Z'), 'status' => 'RECEIVED', 'matterId' => $matter($owner, '2ª Vara Cível de Cascavel/PR')->id]);
        $url = "/publications/{$publication->id}/suggestions";
        $this->assertSame('2026-11-12', $owner['client']->get($url)->json('suggestions.0.dueDate'));
        $this->assertSame('2026-11-05', $owner['client']->get("$url?matterId={$criminal->id}")->json('suggestions.0.dueDate'));
        // Processo de outro escritório não é encontrado.
        $foreign = $owner['client']->get("$url?matterId={$matter($this->createTenantWithOwner(), '1ª Vara Criminal de Cascavel/PR')->id}");
        $foreign->assertStatus(422);
        $this->assertSame('Processo não encontrado.', $foreign->json('error.details.fieldErrors.0.message'));
    }

    public function test_orgao_que_o_djen_informa_diz_a_comarca_e_a_materia(): void
    {
        $this->travelTo(Carbon::parse('2026-10-21T15:00:00Z'));
        $owner = $this->createTenantWithOwner();
        $owner['client']->post('/holidays', ['date' => '2026-10-28', 'name' => 'Aniversário da cidade', 'scope' => 'MUNICIPAL', 'uf' => 'PR', 'city' => 'Cascavel'])->assertStatus(201);
        $cnj = self::cnj('16', '0021');
        // Sem processo cadastrado: a comarca e a matéria vêm do órgão que expediu a publicação.
        $this->assertSame('2026-11-13', $this->suggested($owner, null, $cnj, unit: '2ª VARA CÍVEL DA COMARCA DE CASCAVEL')['dueDate']);
        $other = $this->suggested($owner, null, self::cnj('16', '0030'), unit: '2ª Vara Cível de Foz do Iguaçu');
        $this->assertSame('2026-11-12', $other['dueDate']);
        $this->assertStringStartsWith('Publicação menciona', $other['reason']);
        $this->assertSame('2026-11-05', $this->suggested($owner, null, self::cnj('16', '0030'), unit: '1ª Vara Criminal de Foz do Iguaçu')['dueDate']);
        // Processo de Cascavel, publicação do tribunal: o feriado da comarca de origem não adia o prazo do recurso.
        $appeal = $this->suggested($owner, '1ª Vara Cível de Cascavel/PR', $cnj, unit: '5ª Câmara Cível');
        $this->assertSame('2026-11-12', $appeal['dueDate']);
        $this->assertStringStartsWith('Feriado fora da conta', $appeal['reason']);
        // Órgão de 1º grau sem a cidade no nome: vale a do processo.
        $this->assertSame('2026-11-13', $this->suggested($owner, '1ª Vara Cível de Cascavel/PR', $cnj, unit: 'Cartório da 1ª Vara Cível')['dueDate']);
        // Infância e juventude no texto continua avisando quando o órgão é uma câmara.
        $this->assertStringStartsWith('Há indício de matéria da infância e juventude', self::suggest('Origem: Vara da Infância e Juventude. Manifeste-se no prazo de 10 dias.', court: '12ª Câmara Cível')[0]['reason']);
    }

    public function test_feriado_municipal_ou_estadual_exige_o_local(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $paths = static fn (array $extra) => array_column($c->post('/holidays', $extra + ['date' => '2027-06-10', 'name' => 'Aniversário'])->json('error.details.fieldErrors') ?? [], 'message', 'path');
        $this->assertSame(['uf' => 'Informe o estado', 'city' => 'Informe a cidade'], $paths(['scope' => 'MUNICIPAL']));
        $this->assertSame(['uf' => 'Informe o estado'], $paths(['scope' => 'ESTADUAL']));
        $this->assertSame(['uf' => 'Informe o estado'], $paths(['scope' => 'FORENSE', 'city' => 'Bom Jesus']));
        $this->assertSame(['uf' => 'Informe um estado válido'], $paths(['scope' => 'MUNICIPAL', 'uf' => 'ZZ', 'city' => 'Bom Jesus']));
        $this->assertSame([], $paths(['scope' => 'FORENSE']));
    }

    public function test_mesmo_feriado_nao_entra_duas_vezes(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $post = static fn (array $extra = []) => $c->post('/holidays', $extra + ['date' => '2027-06-10', 'name' => 'Aniversário', 'scope' => 'MUNICIPAL', 'uf' => 'SP', 'city' => 'São Paulo']);
        $post()->assertStatus(201);
        $repeated = $post(['name' => 'Aniversário da cidade', 'city' => ' sao paulo ']);
        $repeated->assertStatus(422);
        $this->assertSame([['path' => 'date', 'message' => 'Já existe um feriado cadastrado nesta data para o mesmo local: Aniversário.']], $repeated->json('error.details.fieldErrors'));
        // Outra cidade na mesma data é outro feriado; outro escritório tem o dele.
        $post(['city' => 'Campinas'])->assertStatus(201);
        $this->assertCount(2, array_filter($c->get('/holidays?year=2027')->json(), static fn (array $h) => $h['date'] === '2027-06-10'));
        $this->createTenantWithOwner()['client']->post('/holidays', ['date' => '2027-06-10', 'name' => 'Aniversário', 'scope' => 'MUNICIPAL', 'uf' => 'SP', 'city' => 'São Paulo'])->assertStatus(201);
        // O nacional já conta sozinho: repetido, ficaria valendo mesmo depois de removido.
        $national = $post(['date' => '2027-12-25', 'name' => 'Natal']);
        $national->assertStatus(422);
        $this->assertSame('Esta data já é feriado nacional: Natal.', $national->json('error.details.fieldErrors.0.message'));
    }

    public function test_aspas_soltas_no_texto_nao_engolem_as_linhas_seguintes(): void
    {
        $contents = static fn (string $rows) => array_column(PublicationCsv::csvToItems("data;diario;conteudo;cnj\n$rows"), 'content');
        // Aspas no meio do campo são texto.
        $this->assertSame(['Monitor de 5" penhorado', 'Segunda publicação', 'Terceira'], $contents("20/10/2026;DJE;Monitor de 5\" penhorado;\n21/10/2026;DJE;Segunda publicação;\n22/10/2026;DJE;Terceira;\n"));
        // Dentro do campo entre aspas, as que não foram dobradas também: só fecham as que vêm antes do separador ou do fim da linha.
        $this->assertSame(['Intimação de "Fulano"; prazo de 15 dias', 'Segunda'], $contents("20/10/2026;DJE;\"Intimação de \"Fulano\"; prazo de 15 dias\";\n21/10/2026;DJE;\"Segunda\";\n"));
        // A citação que começa o campo fica com as duas aspas, também quando outra o termina.
        $this->assertSame(['"SENTENÇA" Vistos etc.', '"Autor" x "Réu"'], $contents("20/10/2026;DJE;\"SENTENÇA\" Vistos etc.;\n21/10/2026;DJE;\"Autor\" x \"Réu\";\n"));
        $this->assertSame([['  "Autor" x "Réu" ', 'Autor: "Fulano"', '"Autor", brasileiro; e outros']], PublicationCsv::parseCsv('  "Autor" x "Réu" ;"Autor: "Fulano"";"""Autor"", brasileiro; e outros"'));
        // O que já era lido certo continua: aspas dobradas, quebra de linha no campo, campo vazio e espaço em volta das aspas.
        $this->assertSame([['a', "b;\n\"c\"", '', ' d;e ']], PublicationCsv::parseCsv("a;\"b;\n\"\"c\"\"\";\"\"; \"d;e\" "));
    }

    public function test_aspas_que_nao_fecham_recusam_o_arquivo_com_a_linha(): void
    {
        $message = static function (string $csv): ?string {
            try {
                PublicationCsv::csvToItems($csv);
            } catch (AppError $e) {
                return $e->details['fieldErrors'][0]['message'] ?? $e->getMessage();
            }

            return null;
        };
        $head = "data;diario;conteudo;cnj\n20/10/2026;DJE;Primeira publicação;\n";
        // Sem fechar até o fim do arquivo, ou até o campo entre aspas de outra linha.
        $this->assertSame('Campo entre aspas não foi fechado (linha 3).', $message("$head\"21/10/2026;DJE;Segunda;\n22/10/2026;DJE;Terceira;\n"));
        $this->assertSame('Campo entre aspas não foi fechado (linha 3).', $message("{$head}21/10/2026;DJE;\"Segunda;\n22/10/2026;DJE;\"Terceira\";\n"));
        $this->assertNull($message("{$head}21/10/2026;DJE;\"Segunda\";\n"));
    }

    public function test_erro_da_importacao_indica_a_linha_mesmo_com_aspas_soltas_antes(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $csv = "data;diario;conteudo;cnj\n20/10/2026;DJE;Monitor de 5\" penhorado;\n21/10/2026;DJE;\"Intimação em\nduas linhas\";\n22/10/2026;DJE;oi;\n23/10/2026;DJE;Manifeste-se no prazo de 5 dias.;\n";
        $r = $c->post('/publications/import', ['csv' => $csv]);
        $r->assertStatus(201);
        $this->assertSame([3, [5]], [$r->json('imported'), array_column($r->json('errors'), 'line')]);
    }

    public function test_importacao_a_meia_noite_utc_e_o_dia_escrito(): void
    {
        $iso = static fn (string $v) => PublicationCsv::parsePubDate($v)?->format('Y-m-d\TH:i:s\Z');
        // Data exportada como meia-noite UTC: o mesmo dia da data pura, ao meio-dia de Brasília.
        foreach (['2026-10-22T00:00:00Z', '2026-10-22T00:00:00.000Z', '2026-10-22T00:00:00+00:00', '2026-10-22'] as $v) {
            $this->assertSame('2026-10-22T15:00:00Z', $iso($v), $v);
        }
        // Com hora ou fuso de verdade, fica o instante recebido.
        $this->assertSame('2026-10-22T03:00:00Z', $iso('2026-10-22T00:00:00-03:00'));
        $this->assertSame('2026-10-22T10:30:00Z', $iso('2026-10-22T10:30:00Z'));

        $this->travelTo(Carbon::parse('2026-10-23T15:00:00Z'));
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $c->post('/publications/import', ['items' => [['publishedAt' => '2026-10-22T00:00:00Z', 'content' => 'Manifeste-se no prazo de 5 dias.']]])->assertStatus(201);
        $found = $c->get('/publications/'.Publication::admin()->where('tenantId', $tenant->id)->value('id').'/suggestions')->json('suggestions.0');
        // Quinta 22/10: contada a partir de 23/10, vence na quinta 29/10.
        $this->assertSame('2026-10-29', $found['dueDate']);
        $this->assertStringContainsString('Data informada (22/10/2026)', $found['reason']);
        // As que já estavam gravadas à meia-noite UTC também contam do dia que a tela mostra.
        $stored = PublicationRules::suggestFromText('Manifeste-se no prazo de 5 dias.', Carbon::parse('2026-10-22T00:00:00Z'), self::nationals(2026), null, true)[0];
        $this->assertSame('2026-10-29', $stored['dueDate']);
    }

    public function test_importar_de_novo_o_que_estava_gravado_a_meia_noite_utc_nao_duplica(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $item = ['publishedAt' => '2026-10-22T00:00:00Z', 'journal' => 'DJE', 'content' => 'Manifeste-se no prazo de 5 dias.', 'cnjNumber' => self::cnj('16', '0021')];
        // Como a importação gravava a data exportada como meia-noite UTC.
        Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'publishedAt' => Carbon::parse($item['publishedAt']), 'status' => 'RECEIVED'] + $item);
        foreach ([$item, ['publishedAt' => '22/10/2026'] + $item] as $again) {
            $r = $c->post('/publications/import', ['items' => [$again]]);
            $this->assertSame([422, 'IMPORT_DUPLICATED'], [$r->getStatusCode(), $r->json('error.code')]);
        }
        // Junto de outra publicação do dia seguinte, só a nova entra.
        $r = $c->post('/publications/import', ['items' => [['publishedAt' => '2026-10-23T00:00:00Z'] + $item, $item]]);
        $this->assertSame([1, 1], [$r->json('imported'), $r->json('duplicated')]);
        $this->assertSame(2, Publication::admin()->where('tenantId', $tenant->id)->count());
    }
}
