<?php

namespace Tests\Feature;

use App\Core\Shared\CourtNames;
use App\Models\Matter;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Juízo no formato do app (App\Core\Shared\CourtNames). Os mesmos casos conferem o espelho normalizeCourtName
 * (packages/shared/src/court-names.test.ts).
 */
class CourtNamesTest extends TestCase
{
    /** Números CNJ de exemplo (dígitos válidos): o segmento (J), o tribunal (TR) e a origem (OOOO) dão a UF. */
    private const PR = '00012342520268160021';

    private const SC = '00012341920268240048';

    private const RS = '00012349620268210017';

    private const SP = '10001236420268260100';

    private const RJ = '00012340420268190001';

    private const MT = '00012340320268110041';

    private const DF = '00012343720268070001';

    private const BA = '00012342320268050250';

    private const RO = '00012342020268220001';

    private const MG = '00012349420268130704';

    private const MS = '00012344820268120017';

    private const TRT8 = '00012345920265080001';

    private const TRT9 = '00012343220265090195';

    private const TRT12 = '00012344920265120033';

    private const TRT24 = '00012341420265240066';

    private const JFPR = '50012340620264047005';

    private const TRF4 = '50012346920264040000';

    /** [nome recebido, classe processual, número CNJ, tribunal, juízo no app] */
    private const CASES = [
        ['Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', 'Execução de Título Extrajudicial', self::PR, 'TJPR', '1º Juizado Especial Cível de Cascavel/PR'],
        ['Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', 'Procedimento do Juizado Especial da Fazenda Pública', self::PR, 'TJPR', '1º Juizado Especial da Fazenda Pública de Cascavel/PR'],
        ['Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', 'Cumprimento de Sentença contra a Fazenda Pública', self::PR, 'TJPR', '1º Juizado Especial da Fazenda Pública de Cascavel/PR'],
        ['Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', 'Termo Circunstanciado', self::PR, 'TJPR', '1º Juizado Especial Criminal de Cascavel/PR'],
        ['Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', '', self::PR, 'TJPR', '1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel/PR'],
        ['3º Juizado Especial Cível de Cascavel', 'Procedimento do Juizado Especial Cível', self::PR, 'TJPR', '3º Juizado Especial Cível de Cascavel/PR'],
        ['3º Juizado Especial Cível de Cascavel/PR', 'Execução de Título Extrajudicial', self::PR, 'TJPR', '3º Juizado Especial Cível de Cascavel/PR'],
        ['5ª Vara Cível de Cascavel', 'Execução de Título Extrajudicial', self::PR, 'TJPR', '5ª Vara Cível de Cascavel/PR'],
        ['2ª Vara da Família e Sucessões de Cascavel', 'Alimentos - Lei Especial Nº 5.478/68', self::PR, 'TJPR', '2ª Vara de Família e Sucessões de Cascavel/PR'],
        ['Vara da Infância e da Juventude - Seção Infracional - Capitão Leônidas Marques', 'Processo de Apuração de Ato Infracional', self::PR, 'TJPR', 'Vara da Infância e Juventude de Capitão Leônidas Marques/PR'],
        ['Medianeira - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública', 'Cumprimento de Sentença', self::PR, 'TJPR', 'Vara Cível de Medianeira/PR'],
        ['Medianeira - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública', 'Procedimento do Juizado Especial Cível', self::PR, 'TJPR', 'Juizado Especial Cível de Medianeira/PR'],
        ['Medianeira - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública', 'Execução Fiscal', self::PR, 'TJPR', 'Vara da Fazenda Pública de Medianeira/PR'],
        ['São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal', 'Ação Penal - Procedimento Ordinário', self::PR, 'TJPR', 'Vara Criminal de São Miguel do Iguaçu/PR'],
        ['São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal', 'Termo Circunstanciado', self::PR, 'TJPR', 'Juizado Especial Criminal de São Miguel do Iguaçu/PR'],
        ['São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal', 'Divórcio Litigioso', self::PR, 'TJPR', 'Vara de Família e Sucessões de São Miguel do Iguaçu/PR'],
        ['Salto do Lontra - Juízo Único', 'Procedimento do Juizado Especial Cível', self::PR, 'TJPR', 'Juízo Único de Salto do Lontra/PR'],
        ['Salto do Lontra - Juízo Único', 'Ação Penal - Procedimento Ordinário', self::PR, 'TJPR', 'Juízo Único de Salto do Lontra/PR'],
        ['Salto do Lontra - Juízo Único', 'Execução de Título Extrajudicial', self::PR, 'TJPR', 'Juízo Único de Salto do Lontra/PR'],
        ['Juízo da Secretaria do Cível e do Crime do Juízo Único de Catanduvas', 'Procedimento do Juizado Especial Cível', self::PR, 'TJPR', 'Juízo Único de Catanduvas/PR'],
        ['Juízo da Vara do Crime e Anexos do Juízo Único de Alto Piquiri', 'Inquérito Policial', self::PR, 'TJPR', 'Juízo Único de Alto Piquiri/PR'],
        ['Curitiba - 1ª Vara de Execuções Fiscais Estaduais', 'Execução Fiscal', self::PR, 'TJPR', '1ª Vara de Execuções Fiscais Estaduais de Curitiba/PR'],
        ['2º Juizado de Violência Doméstica e Familiar Contra a Mulher e Vara de Crimes Contra Crianças, Adolescentes e Idosos de Cascavel', 'Medidas Protetivas de Urgência (Lei Maria da Penha) Criminal', self::PR, 'TJPR', '2º Juizado de Violência Doméstica e Familiar contra a Mulher de Cascavel/PR'],
        ['2º Juizado de Violência Doméstica e Familiar Contra a Mulher e Vara de Crimes Contra Crianças, Adolescentes e Idosos de Cascavel', 'Ação Penal - Procedimento Ordinário', self::PR, 'TJPR', '2º Juizado de Violência Doméstica e Familiar contra a Mulher e Vara de Crimes contra Crianças, Adolescentes e Idosos de Cascavel/PR'],
        ['1ª VARA CÍVEL DE CASCAVEL - PROJUDI', 'Cumprimento de Sentença', self::PR, 'TJPR', '1ª Vara Cível de Cascavel/PR'],
        ['Vara de Inquéritos Policiais de Curitiba', 'Inquérito Policial', self::PR, 'TJPR', 'Vara de Inquéritos Policiais de Curitiba/PR'],
        ['Vara Cível de Fazenda Rio Grande', 'Procedimento Comum Cível', self::PR, 'TJPR', 'Vara Cível de Fazenda Rio Grande/PR'],
        ['3jfz — Cascavel', 'Procedimento do Juizado Especial da Fazenda Pública', self::PR, 'TJPR', '3º Juizado Especial da Fazenda Pública de Cascavel/PR'],
        ['Fp — Cascavel', 'Procedimento Comum Cível', self::PR, 'TJPR', 'Vara da Fazenda Pública de Cascavel/PR'],
        ['4vr — Cascavel', 'Ação Penal - Procedimento Ordinário', self::PR, 'TJPR', '4ª Vara Criminal de Cascavel/PR'],
        ['Vdf — Cascavel', 'Ação Penal - Procedimento Sumário', self::PR, 'TJPR', 'Juizado de Violência Doméstica e Familiar contra a Mulher de Cascavel/PR'],
        ['2 — Cascavel', 'Execução de Título Extrajudicial', self::PR, 'TJPR', '2º Juizado Especial Cível de Cascavel/PR'],
        ['7ª Câmara Cível', 'Apelação Cível', self::PR, 'TJPR', '7ª Câmara Cível'],
        ['1º Vice-Presidência', 'Petição Cível', self::PR, 'TJPR', '1ª Vice-Presidência'],
        ['4ª Turma Recursal dos Juizados Especiais', 'Recurso Inominado Cível', self::PR, 'TJPR', '4ª Turma Recursal dos Juizados Especiais'],
        ['3ª Turma Recursal de Curitiba', 'Agravo Interno', self::PR, 'TJPR', '3ª Turma Recursal de Curitiba/PR'],
        ['Gabinete do Desembargador Lauri Caetano da Silva', 'Agravo de Instrumento', self::PR, 'TJPR', 'Gabinete do Desembargador Lauri Caetano da Silva'],
        ['Vara Cível de Cascavel (Antiga 2ª Vara)', 'Procedimento Comum Cível', self::PR, 'TJPR', 'Vara Cível de Cascavel (Antiga 2ª Vara)'],
        ['02ª VARA DO TRABALHO DE CASCAVEL', 'Ação Trabalhista - Rito Sumaríssimo', self::TRT9, 'TRT9', '2ª Vara do Trabalho de Cascavel/PR'],
        ['3vtr — Cascavel', 'Ação Trabalhista', self::TRT9, 'TRT9', '3ª Vara do Trabalho de Cascavel/PR'],
        ['VARA DO TRABALHO DE INDAIAL', 'Ação Trabalhista - Rito Ordinário', self::TRT12, 'TRT12', 'Vara do Trabalho de Indaial/SC'],
        ['Juízo Substituto da 1ª VF de Umuarama', 'Ação Penal - Procedimento Ordinário', self::JFPR, 'TRF4', '1ª Vara Federal de Umuarama/PR'],
        ['1ª Vara Federal de Cascavel', 'Procedimento Comum Cível', self::JFPR, 'JFPR', '1ª Vara Federal de Cascavel/PR'],
        ['CENTRAL DE PERÍCIAS - CASCAVEL', 'Procedimento Comum Cível', self::JFPR, 'TRF4', 'Central de Perícias de Cascavel/PR'],
        ['3° Núcleo de Justiça 4.0 - PR', 'Cumprimento de Sentença contra a Fazenda Pública', self::JFPR, 'TRF4', '3º Núcleo de Justiça 4.0 - PR'],
        ['4ª Turma Recursal do Paraná', 'Recurso Inominado Cível', self::TRF4, 'TRF4', '4ª Turma Recursal do Paraná'],
        ['Terceira Vara Cível da Comarca de Joinville', 'Monitória', self::SC, 'TJSC', '3ª Vara Cível de Joinville/SC'],
        ['Juízo da 1ª Vara da Comarca de Penha', 'Procedimento Comum Cível', self::SC, 'TJSC', '1ª Vara Cível de Penha/SC'],
        ['Juízo da Vara Única da Comarca de São Domingos', 'Carta Precatória Cível', self::SC, 'TJSC', 'Vara Única de São Domingos/SC'],
        ['Juízo da Vara Única da Comarca de São Domingos', 'Procedimento do Juizado Especial Cível', self::SC, 'TJSC', 'Vara Única de São Domingos/SC'],
        ['Primeiro Juizado Especial Cível - Foro Central da Comarca de Joinville', 'Procedimento do Juizado Especial Cível', self::SC, 'TJSC', '1º Juizado Especial Cível de Joinville/SC'],
        ['Vara da Família, Órfãos, Sucessões e Infância e Juventude da Comarca de Rio do Sul', 'Alimentos', self::SC, 'TJSC', 'Vara de Família, Órfãos e Sucessões de Rio do Sul/SC'],
        ['3cdc — Florianópolis', 'Agravo de Instrumento', self::SC, 'TJSC', '3ª Câmara de Direito Civil'],
        ['Vara do Jec - Passo Fundo/RS', 'Carta Precatória Cível', self::RS, 'TJRS', 'Juizado Especial Cível de Passo Fundo/RS'],
        ['Vara Judicial - Flores da Cunha/RS', 'Carta Precatória Cível', self::RS, 'TJRS', 'Vara Judicial de Flores da Cunha/RS'],
        ['Foro de Marília - 3ª Vara Cível', 'Carta Precatória Cível', self::SP, 'TJSP', '3ª Vara Cível de Marília/SP'],
        ['Foro Central Cível - 25ª Vara Cível', 'Execução de Título Extrajudicial', self::SP, 'TJSP', '25ª Vara Cível de São Paulo/SP'],
        ['Foro de Limeira - Vara do Juizado Especial Cível e Criminal', 'Carta Precatória Cível', self::SP, 'TJSP', 'Juizado Especial Cível de Limeira/SP'],
        ['1ª Vara Cível - Foro Regional I - Santana', 'Procedimento Comum Cível', self::SP, 'TJSP', '1ª Vara Cível de São Paulo/SP (Foro Regional I - Santana)'],
        ['Processamento 12º Grupo - 24ª Câmara Direito Privado - Páteo do Colégio, 73 - 3º andar', 'Embargos de Declaração Cível', self::SP, 'TJSP', '24ª Câmara de Direito Privado'],
        ['6º Juizado Especial Cível da Comarca da Capital Lagoa', 'Procedimento do Juizado Especial Cível', self::RJ, 'TJRJ', '6º Juizado Especial Cível do Rio de Janeiro/RJ'],
        ['Cabo Frio Jui Esp Civ', 'Carta Precatória Cível', self::RJ, 'TJRJ', 'Juizado Especial Cível de Cabo Frio/RJ'],
        ['JUIZADOS ESPECIAIS DE LUCAS DO RIO VERDE', 'Carta Precatória Cível', self::MT, 'TJMT', 'Juizado Especial Cível de Lucas do Rio Verde/MT'],
        ['4ª VARA ESP. FAMÍLIA E SUCESSÕES DE CUIABÁ', 'Inventário', self::MT, 'TJMT', '4ª Vara de Família e Sucessões de Cuiabá/MT'],
        ['Sexto Juizado Especial Cível de Cuiabá - Sdcr', 'Carta Precatória Cível', self::MT, 'TJMT', '6º Juizado Especial Cível de Cuiabá/MT'],
        ['2º Juizado Especial da Fazenda Pública do DF', 'Procedimento do Juizado Especial da Fazenda Pública', self::DF, 'TJDFT', '2º Juizado Especial da Fazenda Pública do DF'],
        ['1ª V DOS FEITOS DE REL DE CONS CIV E COMERCIAIS DE SERRINHA', 'Carta Precatória Cível', self::BA, 'TJBA', '1ª Vara Cível de Serrinha/BA'],
        ['Porto Velho - 2º Juizado Especial Cível', 'Procedimento do Juizado Especial Cível', self::RO, 'TJRO', '2º Juizado Especial Cível de Porto Velho/RO'],
        ['Unidade Jurisdicional Única do Juizado Especial de Unaí', 'Carta Precatória Cível', self::MG, 'TJMG', 'Juizado Especial Cível de Unaí/MG'],
        ['Nova Andradina - Juizado Especial Adjunto Civel', 'Execução de Título Extrajudicial', self::MS, 'TJMS', 'Juizado Especial Cível de Nova Andradina/MS'],
        ['Secef (Precatórios)', 'Precatório', self::TRT9, 'TRT9', 'Secef (Precatórios)'],
        ['COORDENADORIA DE CLASSIFICAÇÃO E DISTRIBUIÇÃO DE PROCESSOS', 'Recurso Especial', '', 'STJ', 'Coordenadoria de Classificação e Distribuição de Processos'],
        ['TERCEIRA TURMA', 'Recurso Especial', '', 'STJ', '3ª Turma'],
        ['1ª Vara Federal de Cascavel', '', '', 'TRF4', '1ª Vara Federal de Cascavel'],
        ['', 'Execução de Título Extrajudicial', self::PR, 'TJPR', ''],
    ];

    /** [campos do processo, contexto, juízo escolhido] */
    private const MATTER_CASES = [
        [['1º Juizado Especial Cível de Cascavel/PR', 'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', null], ['actionType' => 'Execução de Título Extrajudicial', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], '1º Juizado Especial Cível de Cascavel/PR'],
        [['Salto do Lontra - Juízo Único', 'Juizado Especial Cível de Salto do Lontra', null], ['actionType' => 'Execução de Título Extrajudicial', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], 'Juízo Único de Salto do Lontra/PR'],
        [['Juizado Especial Cível de Catanduvas/PR', 'Juízo da Secretaria do Cível e do Crime do Juízo Único de Catanduvas', null], ['actionType' => 'Execução de Título Extrajudicial', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], 'Juizado Especial Cível de Catanduvas/PR'],
        [['São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal', 'Juizado Especial Cível de São Miguel do Iguaçu', null], ['actionType' => 'Execução de Título Extrajudicial', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], 'Juizado Especial Cível de São Miguel do Iguaçu/PR'],
        [['Palotina - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública', 'Vara da Fazenda Pública de Palotina', null], ['actionType' => 'Procedimento Comum Cível', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], 'Vara da Fazenda Pública de Palotina/PR'],
        [['2vr — Cascavel', '4ª Vara Criminal de Cascavel', null], ['actionType' => 'Ação Penal - Procedimento Ordinário', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], '4ª Vara Criminal de Cascavel/PR'],
        [['2vdf — Cascavel', '2º Juizado de Violência Doméstica e Familiar contra a Mulher e Vara de Crimes contra Crianças, Adolescentes e Idosos de Cascavel', null], ['actionType' => 'Ação Penal - Procedimento Ordinário', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], '2º Juizado de Violência Doméstica e Familiar contra a Mulher de Cascavel/PR'],
        [['Fp — Cascavel', 'CEJUSC Curitiba - Fundiário - PRO CART - Vara da Fazenda Pública - Cascavel', null], ['actionType' => 'Procedimento Comum Cível', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], 'Vara da Fazenda Pública de Cascavel/PR'],
        [['2 Juizado Especial Cível', 'Juízo da 2º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', null], ['actionType' => 'Execução de Título Extrajudicial', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], '2º Juizado Especial Cível de Cascavel/PR'],
        [['4ª Vara Criminal de Cascavel/PR', 'Gabinete da Desembargadora Maria Lucia de Paula Espindola', null], ['actionType' => 'Ação Penal', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'FIRST'], '4ª Vara Criminal de Cascavel/PR'],
        [['Gabinete do Desembargador Luiz Carlos Gabardo', 'Vara Cível de Realeza', null], ['actionType' => 'Apelação Cível', 'cnjNumber' => self::PR, 'courtCode' => 'TJPR', 'instance' => 'SECOND'], 'Gabinete do Desembargador Luiz Carlos Gabardo'],
        [['1ª Vara do Trabalho de Ponta Porã/MS', 'Vara do Trabalho de Ponta Porã', null], ['actionType' => 'Ação Trabalhista', 'cnjNumber' => self::TRT24, 'courtCode' => 'TRT24', 'instance' => 'FIRST'], '1ª Vara do Trabalho de Ponta Porã/MS'],
        [['2ª Vara Cível', 'Foro Central'], ['actionType' => 'Ação de cobrança', 'cnjNumber' => self::SP, 'courtCode' => 'TJSP', 'instance' => 'SECOND'], '2ª Vara Cível de São Paulo/SP'],
        [['2ª Vara Cível', 'Foro Central'], ['actionType' => 'Ação de cobrança'], '2ª Vara Cível - Foro Central'],
        [['1ª', 'Vara Cível', 'Foro k3j9x2'], ['cnjNumber' => self::SP, 'instance' => 'FIRST'], '1ª Vara Cível - Foro k3j9x2'],
        [['3ª Vara Cível / Foro Central', null, null], ['cnjNumber' => self::SP, 'instance' => 'FIRST'], '3ª Vara Cível de São Paulo/SP'],
        [[null, '', '  '], ['actionType' => 'Execução de Título Extrajudicial'], null],
    ];

    /** [contexto, UF] */
    private const UF_CASES = [
        [['cnjNumber' => self::PR], 'PR'],
        [['cnjNumber' => '0001234-56.2026.8.26.0100'], 'SP'],
        [['cnjNumber' => self::TRT9], 'PR'],
        [['cnjNumber' => self::TRT8], null],
        [['cnjNumber' => self::JFPR], 'PR'],
        [['cnjNumber' => self::TRF4, 'courtCode' => 'TRF4'], null],
        [['courtCode' => 'TJDFT'], 'DF'],
        [['courtCode' => 'TRT9'], 'PR'],
        [['courtCode' => 'JFSC'], 'SC'],
        [['courtCode' => 'TJMMG'], 'MG'],
        [['cnjNumber' => '123'], null],
        [[], null],
    ];

    public function test_normaliza_os_nomes_recebidos_das_buscas_do_cadastro_e_da_importacao(): void
    {
        foreach (self::CASES as [$value, $actionType, $cnjNumber, $courtCode, $expected]) {
            $this->assertSame($expected, CourtNames::normalize($value, ['actionType' => $actionType, 'cnjNumber' => $cnjNumber, 'courtCode' => $courtCode]), "$value ($actionType)");
        }
        $this->assertSame('', CourtNames::normalize(null));
        $this->assertSame('', CourtNames::normalize('   ', ['actionType' => 'Execução de Título Extrajudicial']));
    }

    public function test_aplicar_de_novo_ou_passar_pela_caixa_dos_nomes_do_banco_nao_muda_o_juizo(): void
    {
        foreach (self::CASES as [$value, $actionType, $cnjNumber, $courtCode]) {
            $context = ['actionType' => $actionType, 'cnjNumber' => $cnjNumber, 'courtCode' => $courtCode];
            $once = CourtNames::normalize($value, $context);
            $this->assertSame($once, CourtNames::normalize($once, $context), $value);
            $this->assertSame($once, DB::connection('admin')->selectOne('SELECT name_case(?::text) AS v', [$once])->v, $value);
        }
    }

    public function test_escolhe_o_juizo_entre_os_campos_do_processo(): void
    {
        foreach (self::MATTER_CASES as [$values, $context, $expected]) {
            $this->assertSame($expected, CourtNames::normalizeMatter($values, $context), (string) json_encode($values, JSON_UNESCAPED_UNICODE));
        }
    }

    public function test_uf_pelo_numero_cnj_ou_pela_sigla_do_tribunal(): void
    {
        foreach (self::UF_CASES as [$context, $expected]) {
            $this->assertSame($expected, CourtNames::courtUf($context), (string) json_encode($context));
        }
    }

    public function test_processo_salvo_pela_api_grava_o_juizo_normalizado_num_campo_so(): void
    {
        $t = $this->createTenantWithOwner();
        $token = bin2hex(random_bytes(4));
        $body = [
            'type' => 'LAWSUIT',
            'title' => "Execução $token",
            'parties' => [
                ['contactName' => "Cliente $token", 'roleName' => 'Exequente', 'isClient' => true, 'isMainClient' => true],
                ['contactName' => "Devedor $token", 'roleName' => 'Executado', 'isClient' => false],
            ],
            'instance' => 'FIRST',
            'cnjNumber' => self::PR,
            'actionType' => 'Execução de Título Extrajudicial',
            'courtDivision' => 'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
            'courtBranch' => '1° JUIZADO ESPECIAL CIVEL DE CASCAVEL',
            'responsibleId' => $t['user']->id,
            'visibility' => 'PUBLIC',
        ];
        $created = $t['client']->post('/matters', $body);
        $this->assertSame(201, $created->getStatusCode(), $created->getContent());
        $this->assertSame(['1º Juizado Especial Cível de Cascavel/PR', null, null], [$created->json('courtDivision'), $created->json('courtBranch'), $created->json('courtForum')]);
        $stored = Matter::admin()->find($created->json('id'));
        $this->assertSame(['1º Juizado Especial Cível de Cascavel/PR', null, null], [$stored->courtDivision, $stored->courtBranch, $stored->courtForum]);

        // A classe decide a competência do órgão misto também na edição.
        $edited = $t['client']->put("/matters/{$stored->id}", ['title' => $created->json('title'), 'actionType' => 'Procedimento do Juizado Especial da Fazenda Pública',
            'courtDivision' => 'Juízo da 2º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel', 'courtBranch' => null,
            'parties' => array_map(static fn ($p) => ['contactId' => $p['contactId'], 'roleId' => $p['roleId'], 'isClient' => $p['isClient'], 'isMainClient' => $p['isMainClient']], $created->json('parties'))] + $body, ['If-Match' => '1']);
        $edited->assertOk();
        $this->assertSame('2º Juizado Especial da Fazenda Pública de Cascavel/PR', $edited->json('courtDivision'));
    }
}
