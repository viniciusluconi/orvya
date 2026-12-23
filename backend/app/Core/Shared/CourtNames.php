<?php

namespace App\Core\Shared;

use Normalizer;

/**
 * Juízo dos processos num formato único, em todos os lugares: "3º Juizado Especial Cível de Cascavel/PR", "5ª Vara Cível
 * de Cascavel/PR", "Juizado Especial Cível de São Miguel do Iguaçu/PR", "1ª Vara Federal de Cascavel/PR".
 *
 * Espelho de packages/shared/src/court-names.ts (as regras estão descritas lá), com os mesmos casos em
 * court-names.test.ts e tests/Feature/CourtNamesTest.php. Em resumo: lê os nomes das buscas, do cadastro e das importações;
 * órgão com várias competências fica com uma só, pela classe processual (execução de título → Cível, classe com
 * "Fazenda Pública" → Fazenda Pública, ação penal → Criminal...), mas Juízo Único, Vara Única e Vara Judicial ficam com o
 * próprio nome; a cidade vem do nome e a UF do nome, do número CNJ ou da sigla do tribunal; o que não for reconhecido fica
 * como veio, só com ajustes de forma. Aplicar de novo não muda nada.
 *
 * @phpstan-type Unit array{organ: string, competence: ?string, text?: string, federal?: bool, special?: string}
 * @phpstan-type Head array{kind: string, size: int, federal: bool, grade: ?string, gender: string, city: bool}
 * @phpstan-type Place array{city: ?string, prep: string, uf: ?string, label: ?string}
 * @phpstan-type Analysis array{text: string, grade: ?string, single: bool, direct: bool, compound: bool, city: bool, legacy: bool, recognized: bool}
 * @phpstan-type Context array{actionType?: ?string, cnjNumber?: ?string, courtCode?: ?string, instance?: ?string}
 */
final class CourtNames
{
    private const UFS = [
        'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS',
        'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
    ];

    /** UF pelo código do tribunal (TR) da Justiça Estadual (J = 8) e da Eleitoral (J = 6): 01 AC ... 16 PR ... 27 TO. */
    private const STATE_CODES = [
        'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS',
        'RO', 'RR', 'SC', 'SE', 'SP', 'TO',
    ];

    /** Regiões do Trabalho (J = 5) com um só estado; as regiões 8, 10, 11 e 14 têm dois e ficam sem UF. */
    private const LABOR_UF = [
        '01' => 'RJ', '02' => 'SP', '03' => 'MG', '04' => 'RS', '05' => 'BA', '06' => 'PE', '07' => 'CE', '09' => 'PR', '12' => 'SC',
        '13' => 'PB', '15' => 'SP', '16' => 'MA', '17' => 'ES', '18' => 'GO', '19' => 'AL', '20' => 'SE', '21' => 'RN', '22' => 'PI',
        '23' => 'MT', '24' => 'MS',
    ];

    /** Seção da Justiça Federal (J = 4) pelos dois primeiros dígitos da origem (OOOO). */
    private const FEDERAL_UF = [
        '30' => 'AC', '31' => 'AP', '32' => 'AM', '33' => 'BA', '34' => 'DF', '35' => 'GO', '36' => 'MT', '37' => 'MA', '38' => 'MG',
        '39' => 'PA', '40' => 'PI', '41' => 'RO', '42' => 'RR', '43' => 'TO', '50' => 'ES', '51' => 'RJ', '60' => 'MS', '61' => 'SP',
        '62' => 'MS', '63' => 'SP', '70' => 'PR', '71' => 'RS', '72' => 'SC', '80' => 'AL', '81' => 'CE', '82' => 'PB', '83' => 'PE',
        '84' => 'RN', '85' => 'SE',
    ];

    /** Justiça Militar estadual (J = 9). */
    private const MILITARY_UF = ['13' => 'MG', '21' => 'RS', '26' => 'SP'];

    /** "Comarca da Capital", "Foro Central": a capital da UF, com a preposição do nome. */
    private const CAPITALS = [
        'AC' => ['de', 'Rio Branco'], 'AL' => ['de', 'Maceió'], 'AP' => ['de', 'Macapá'], 'AM' => ['de', 'Manaus'],
        'BA' => ['de', 'Salvador'], 'CE' => ['de', 'Fortaleza'], 'DF' => ['de', 'Brasília'], 'ES' => ['de', 'Vitória'],
        'GO' => ['de', 'Goiânia'], 'MA' => ['de', 'São Luís'], 'MT' => ['de', 'Cuiabá'], 'MS' => ['de', 'Campo Grande'],
        'MG' => ['de', 'Belo Horizonte'], 'PA' => ['de', 'Belém'], 'PB' => ['de', 'João Pessoa'], 'PR' => ['de', 'Curitiba'],
        'PE' => ['do', 'Recife'], 'PI' => ['de', 'Teresina'], 'RJ' => ['do', 'Rio de Janeiro'], 'RN' => ['de', 'Natal'],
        'RS' => ['de', 'Porto Alegre'], 'RO' => ['de', 'Porto Velho'], 'RR' => ['de', 'Boa Vista'], 'SC' => ['de', 'Florianópolis'],
        'SP' => ['de', 'São Paulo'], 'SE' => ['de', 'Aracaju'], 'TO' => ['de', 'Palmas'],
    ];

    /** Cidades que pedem outra preposição quando o nome não traz nenhuma ("Rio de Janeiro - 6º Juizado"). */
    private const CITY_PREPS = ['rio de janeiro' => 'do', 'recife' => 'do'];

    /** Estados por extenso depois do órgão ("4ª Turma Recursal do Paraná"); Rio de Janeiro e São Paulo são também cidades. */
    private const STATE_NAMES = [
        'acre' => 'AC', 'alagoas' => 'AL', 'amapa' => 'AP', 'amazonas' => 'AM', 'bahia' => 'BA', 'ceara' => 'CE',
        'distrito federal' => 'DF', 'espirito santo' => 'ES', 'goias' => 'GO', 'maranhao' => 'MA', 'mato grosso' => 'MT',
        'mato grosso do sul' => 'MS', 'minas gerais' => 'MG', 'para' => 'PA', 'paraiba' => 'PB', 'parana' => 'PR', 'pernambuco' => 'PE',
        'piaui' => 'PI', 'rio grande do norte' => 'RN', 'rio grande do sul' => 'RS', 'rondonia' => 'RO', 'roraima' => 'RR',
        'santa catarina' => 'SC', 'sergipe' => 'SE', 'tocantins' => 'TO',
    ];

    private const PREPS = ['de', 'da', 'do', 'dos', 'das'];

    /** Palavras que ficam minúsculas no meio do nome, como na caixa dos nomes do banco. */
    private const PARTICLES = [
        'a', 'ao', 'aos', 'as', 'com', 'contra', 'da', 'das', 'de', 'do', 'dos', 'e', 'em', 'na', 'nas', 'no', 'nos', 'o', 'os', 'para',
        'pela', 'pelas', 'pelo', 'pelos', 'por', 'sob', 'sobre',
    ];

    private const KEEP_UPPER = ['CEJUSC', 'FGTS', 'INSS', 'DETRAN', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'];

    private const FEMININE = [
        'vara', 'camara', 'turma', 'secao', 'vice-presidencia', 'presidencia', 'central', 'coordenadoria', 'secretaria', 'unidade',
        'zona', 'circunscricao', 'subsecao', 'regiao', 'auditoria', 'delegacia', 'junta', 'corregedoria', 'diretoria',
    ];

    private const MASCULINE = [
        'juizado', 'juizo', 'nucleo', 'grupo', 'gabinete', 'oficio', 'cartorio', 'cejusc', 'centro', 'posto', 'foro', 'forum',
        'distrito', 'tribunal', 'orgao', 'conselho',
    ];

    /** Abreviações dos tribunais, uma palavra por vez ("1ª VF", "Vara do JEC", "Jui Esp Civ"). */
    private const SHORT = [
        'vf' => 'Vara Federal', 'jec' => 'Juizado Especial Cível', 'jecc' => 'Juizado Especial Cível e Criminal',
        'jecrim' => 'Juizado Especial Criminal', 'jefp' => 'Juizado Especial da Fazenda Pública', 'jef' => 'Juizado Especial Federal',
        'vep' => 'Vara de Execuções Penais', 'civ' => 'Cível', 'crim' => 'Criminal',
    ];

    /** Palavras que não são de cidade: um trecho com alguma delas é órgão, competência ou complemento. */
    private const LEGAL = '/^(?:varas?|juizad\w*|juizos?|especia\w*|civel|civeis|civil|criminal|criminais|crimes?|publicos?|familia|familiar|'
        .'sucessoes|orfaos|infancia|juventude|execuc\w*|fisca\w*|penal|penais|registros?|acidentes?|trabalho|trabalhista|falenc\w*|'
        .'recuperac\w*|judicia\w*|comarca|foro|forum|turmas?|recursa\w*|camaras?|secao|secoes|nucleo|justica|central|pericias?|'
        .'cejusc|setor|secretaria|gabinete|gab|desembargador\w*|juiz|juiza|ministr\w*|relator\w*|substitut\w*|grau|direito|privado|'
        .'comercia\w*|consumo|relacoes|feitos|violencia|domestica|mulher|criancas|adolescentes|idosos|empresaria\w*|ambienta\w*|'
        .'previdenc\w*|federa\w*|estadua\w*|municipa\w*|tributari\w*|cartas?|precatori\w*|distribuic\w*|distribuidor|'
        .'classificac\w*|processos?|processamento|auxilio|acoes|movimentac\w*|processua\w*|requisic\w*|pagamento|transito|detran|'
        .'cidadania|conflitos|soluc\w*|conciliac\w*|mediac\w*|anexos?|adjunt\w*|descentraliza\w*|regional|regiao|metropolitana|'
        .'distrital|presidencia|vice-presidencia|corregedoria|extrajudicial|juri|tribunal|plenario|pleno|orgao|grupo|inqueritos?|'
        .'policia\w*|garantias|custodia|audiencias?|unidade|jurisdiciona\w*|plantao|unica|unico|fgts|inss|subsecao|circunscricao|'
        .'zona|eleitora\w*|militar|auditoria|cartorio|oficio|contadoria|protocolo|atendimento|avancad\w*|posto|instancia|turno|'
        .'sessao|coordenadoria|diretoria)$/';

    /** Órgãos de 1º grau com competências: o nome é reescrito pelo vocabulário abaixo. A ordem importa. */
    private const HEADS = [
        ['/^juizado de violencia domestica e familiar contra a mulher(?= |$)/', 'VIOLENCIA'],
        ['/^(?:vara dos? |unidade jurisdicional (?:unica )?do )?juizados? especia(?:l|is)(?: adjunto)?(?: federa(?:l|is))?(?: adjunto)?(?= |$)/', 'JUIZADO'],
        ['/^vara unica(?= |$)/', 'UNICA'],
        ['/^vara judicial(?= |$)/', 'JUDICIAL'],
        ['/^vara(?: especializada| esp\.?)?(?: federal)?(?= |$)/', 'VARA'],
        ['/^juizo unico(?= |$)/', 'UNICO'],
        ['/^secretaria(?= d[aeo]s? (?:civel|crime|criminal|familia|infancia|fazenda)(?: |$))/', 'SECRETARIA'],
    ];

    /** Demais órgãos: o nome fica como veio. [padrão, grau, aceita cidade] */
    private const GENERIC = [
        ['/^turmas? recursa(?:l|is)(?= |$)/', 'SECOND', true],
        ['/^(?:nucleo|central|centro judiciario|cejusc|posto avancado|unidade avancada)(?= |$)/', 'FIRST', true],
        ['/^(?:camaras?|turmas?|secao|secoes|grupo|gabinete|vice-presidencia|presidencia|orgao especial|tribunal pleno|pleno|plenario|corregedoria)(?= |$)/', 'SECOND', false],
        ['/^(?:coordenadoria|secretaria|setor|diretoria|cartorio|distribuidor|contadoria|unidade)(?= |$)/', null, false],
    ];

    private const IGNORABLE = '/^(?:anexos?|corregedoria do foro extrajudicial|do juizo unico|adjunto|especializada(?: em)?|esp\.?|dos feitos)(?= |$)/';

    private const COMPETENCE_TEXT = [
        'CIVEL' => 'Cível', 'CRIMINAL' => 'Criminal', 'FAZENDA' => 'da Fazenda Pública', 'FAMILIA' => 'de Família e Sucessões',
        'INFANCIA' => 'da Infância e Juventude', 'EXEC_PENAL' => 'de Execuções Penais', 'EXEC_FISCAL' => 'de Execuções Fiscais',
        'REGISTROS' => 'de Registros Públicos', 'ACIDENTES' => 'de Acidentes do Trabalho', 'FALENCIA' => 'de Falências e Recuperação Judicial',
        'JURI' => 'do Tribunal do Júri', 'TRABALHO' => 'do Trabalho', 'VIOLENCIA' => '',
        'VULNERAVEIS' => 'de Crimes contra Crianças, Adolescentes e Idosos', 'CONSUMO' => 'de Relações de Consumo', 'COMERCIAL' => 'Comercial',
        'EMPRESARIAL' => 'Empresarial', 'AMBIENTAL' => 'Ambiental', 'PREVIDENCIARIA' => 'Previdenciária',
    ];

    /** Competências que confirmam a classe (pontuação da escolha entre os campos do processo). */
    private const MATCHES = [
        'CIVEL' => ['CIVEL'], 'JEC' => ['CIVEL'], 'FAZENDA' => ['FAZENDA', 'EXEC_FISCAL'], 'JEFP' => ['FAZENDA'],
        'CRIMINAL' => ['CRIMINAL', 'JURI', 'EXEC_PENAL', 'VIOLENCIA', 'VULNERAVEIS'], 'JECRIM' => ['CRIMINAL'], 'EXEC_PENAL' => ['EXEC_PENAL', 'CRIMINAL'],
        'VIOLENCIA' => ['VIOLENCIA', 'CRIMINAL'], 'JURI' => ['JURI', 'CRIMINAL'], 'FAMILIA' => ['FAMILIA'], 'INFANCIA' => ['INFANCIA'],
        'REGISTROS' => ['REGISTROS'], 'ACIDENTES' => ['ACIDENTES'], 'FALENCIA' => ['FALENCIA', 'EMPRESARIAL'], 'TRABALHO' => ['TRABALHO'],
    ];

    /**
     * Escolha entre as competências de um órgão misto: o primeiro nível com uma delas vence; duas no mesmo nível deixam o
     * nome com todas.
     */
    private const TIERS = [
        'CIVEL' => [['V:CIVEL'], ['J:CIVEL'], ['V:FAMILIA'], ['V:FAZENDA'], ['V:REGISTROS'], ['V:ACIDENTES'], ['V:FALENCIA'], ['V:EMPRESARIAL'],
            ['V:COMERCIAL'], ['V:CONSUMO'], ['J:FAZENDA'], ['V:INFANCIA']],
        'JEC' => [['J:CIVEL'], ['V:CIVEL'], ['J:FAZENDA']],
        'FAZENDA' => [['V:FAZENDA'], ['J:FAZENDA'], ['V:EXEC_FISCAL'], ['V:CIVEL'], ['J:CIVEL']],
        'JEFP' => [['J:FAZENDA'], ['V:FAZENDA'], ['J:CIVEL'], ['V:CIVEL']],
        'CRIMINAL' => [['V:CRIMINAL'], ['J:CRIMINAL'], ['V:JURI'], ['V:EXEC_PENAL'], ['J:VIOLENCIA', 'V:VULNERAVEIS'], ['V:INFANCIA']],
        'JECRIM' => [['J:CRIMINAL'], ['V:CRIMINAL']],
        'EXEC_PENAL' => [['V:EXEC_PENAL'], ['V:CRIMINAL'], ['J:CRIMINAL']],
        'VIOLENCIA' => [['J:VIOLENCIA'], ['V:CRIMINAL'], ['J:CRIMINAL']],
        'JURI' => [['V:JURI'], ['V:CRIMINAL']],
        'FAMILIA' => [['V:FAMILIA'], ['V:CIVEL'], ['J:CIVEL'], ['V:INFANCIA']],
        'INFANCIA' => [['V:INFANCIA'], ['V:FAMILIA'], ['V:CRIMINAL'], ['V:CIVEL']],
        'REGISTROS' => [['V:REGISTROS'], ['V:CIVEL'], ['V:FAMILIA']],
        'ACIDENTES' => [['V:ACIDENTES'], ['V:CIVEL'], ['V:FAZENDA']],
        'FALENCIA' => [['V:FALENCIA'], ['V:EMPRESARIAL'], ['V:CIVEL']],
        'TRABALHO' => [['V:TRABALHO'], ['V:CIVEL']],
    ];

    private const CRIMINAL_FAMILIES = ['CRIMINAL', 'JECRIM', 'EXEC_PENAL', 'VIOLENCIA', 'JURI'];

    private const JUIZADO_FAMILIES = ['JEC', 'JEFP', 'JECRIM'];

    /** Classe processual → família, na ordem em que são conferidas; sem nenhuma, Cível. */
    private const CLASS_FAMILIES = [
        ['/juizado especial da fazenda/', 'JEFP'],
        ['/juizado especial criminal|termo circunstanciado|transacao penal/', 'JECRIM'],
        ['/maria da penha|violencia domestica|medidas? protetivas?/', 'VIOLENCIA'],
        ['/(?:^| )juri(?: |$)/', 'JURI'],
        ['/execucao (?:da |de )?pena|execucao penal|medidas? alternativas?|livramento condicional|unificacao de penas|progressao de regime/', 'EXEC_PENAL'],
        ['/ato infracional|infancia|juventude|adocao|destituicao do poder familiar|medidas? de protecao|entrega voluntaria|acolhimento institucional|infracao administrativa/', 'INFANCIA'],
        ['/(?:^| )(?:penal|criminal|crime|crimes|inquerito|habeas corpus|liberdade provisoria|prisao|flagrante|queixa|calunia|injuria|difamacao|antitoxicos|entorpecentes|drogas|restituicao de coisas apreendidas|insanidade|sursis|recurso em sentido estrito|revisao criminal|nao persecucao)(?: |$)/', 'CRIMINAL'],
        ['/fazenda publica|execucao fiscal|executivo fiscal|desapropria|improbidade|acao popular|precatorio|requisicao de pequeno valor|tributari|acao civil publica|mandado de seguranca/', 'FAZENDA'],
        ['/trabalhista|agravo de peticao|homologacao da transacao extrajudicial|acao de cumprimento(?: |$)/', 'TRABALHO'],
        ['/juizado especial|recurso inominado/', 'JEC'],
        ['/acidente de trabalho|acidentari/', 'ACIDENTES'],
        ['/falencia|recuperacao judicial|recuperacao extrajudicial|insolvencia/', 'FALENCIA'],
        ['/registro civil|registros? publicos?|retificacao de registro|retificacao ou suprimento|restauracao de registro|(?:^| )duvida(?: |$)/', 'REGISTROS'],
        ['/alimentos|divorcio|separacao|uniao estavel|guarda|paternidade|maternidade|inventario|arrolamento|partilha|alvara judicial|interdicao|curatela|tutela(?! antecipada| cautelar| de urgencia| provisoria| de evidencia)|visitas|familia|sucess|testamento|heranca|casamento|alienacao parental|(?:^| )ausencia(?: |$)/', 'FAMILIA'],
    ];

    /** Siglas da importação antiga ("3jfz — Cascavel"); vf, vat, cdc e o número sozinho dependem do segmento. */
    private const LEGACY = [
        'fp' => ['V', 'FAZENDA'], 'vfp' => ['V', 'FAZENDA'], 'pfp' => ['J', 'FAZENDA'], 'jfz' => ['J', 'FAZENDA'], 'jefp' => ['J', 'FAZENDA'],
        'jfp' => ['J', 'FAZENDA'], 'jec' => ['J', 'CIVEL'], 'je' => ['J', 'CIVEL'], 'jc' => ['J', 'CIVEL'], 'jecrim' => ['J', 'CRIMINAL'],
        'jcr' => ['J', 'CRIMINAL'], 'jcrim' => ['J', 'CRIMINAL'], 'vc' => ['V', 'CIVEL'], 'vciv' => ['V', 'CIVEL'], 'vr' => ['V', 'CRIMINAL'],
        'vcr' => ['V', 'CRIMINAL'], 'vcrim' => ['V', 'CRIMINAL'], 'vdf' => ['J', 'VIOLENCIA'], 'vd' => ['J', 'VIOLENCIA'], 'jvd' => ['J', 'VIOLENCIA'],
        'fa' => ['V', 'FAMILIA'], 'vfs' => ['V', 'FAMILIA'], 'fs' => ['V', 'FAMILIA'], 'vfam' => ['V', 'FAMILIA'], 'cij' => ['V', 'INFANCIA'],
        'vij' => ['V', 'INFANCIA'], 'vep' => ['V', 'EXEC_PENAL'], 'vrp' => ['V', 'REGISTROS'], 'vef' => ['V', 'EXEC_FISCAL'],
        'vtr' => ['V', 'TRABALHO'], 'vt' => ['V', 'TRABALHO'],
    ];

    /**
     * Normaliza um nome de juízo recebido de busca, cadastro ou importação. Vazio volta vazio.
     *
     * @param  Context  $context
     */
    public static function normalize(?string $value, array $context = []): string
    {
        return $value !== null && trim($value) !== '' ? self::analyze($value, $context)['text'] : '';
    }

    /**
     * Juízo do processo entre os campos que o trazem (courtDivision, courtBranch, courtForum ou o que vier da busca): cada um
     * é normalizado; o que repete outro sai e fica o mais completo; depois vence o do grau da instância, com competência única
     * no nome recebido, confirmada pela classe, com cidade, e por último o primeiro campo. As siglas da importação antiga
     * perdem para um nome completo dos tribunais.
     *
     * @param  iterable<string|null>  $values
     * @param  Context  $context
     */
    public static function normalizeMatter(iterable $values, array $context = []): ?string
    {
        // Pedaços não concorrem: o ordinal sozinho ("1ª") começa o campo seguinte, e foro ou cidade sozinhos completam o
        // anterior ("2ª Vara Cível" + "Foro Central").
        $merged = [];
        $ordinalPrefix = '';
        foreach ($values as $value) {
            $text = (string) preg_replace('/^\s+|\s+$/u', '', (string) $value);
            if ($text === '') {
                continue;
            }
            if (preg_match('/^\d{1,3}\s*[ºª°oa.]?$/iu', $text)) {
                $ordinalPrefix = $ordinalPrefix !== '' ? $ordinalPrefix.' '.$text : $text;

                continue;
            }
            $full = $ordinalPrefix !== '' ? $ordinalPrefix.' '.$text : $text;
            $ordinalPrefix = '';
            if ($merged !== [] && self::placeOnly($full)) {
                $merged[count($merged) - 1] .= ' - '.$full;
            } else {
                $merged[] = $full;
            }
        }
        if ($ordinalPrefix !== '') {
            $merged[] = $ordinalPrefix;
        }
        /** @var array<string, Analysis> $found */
        $found = [];
        foreach ($merged as $value) {
            $analysis = self::analyze($value, $context);
            if ($analysis['text'] !== '' && ! isset($found[$analysis['text']])) {
                $found[$analysis['text']] = $analysis;
            }
        }
        // Sai o que repete outro com menos palavras; um nome com várias competências não engole o de uma só.
        $list = array_values($found);
        $words = array_map(static fn (array $a) => self::courtWords($a['text']), $list);
        $kept = [];
        foreach ($list as $i => $a) {
            $drop = false;
            foreach ($list as $j => $b) {
                if ($j !== $i && ! $b['compound'] && array_diff_key($words[$i], $words[$j]) === [] && (count($words[$i]) < count($words[$j]) || $j < $i)) {
                    $drop = true;
                    break;
                }
            }
            if (! $drop) {
                $kept[] = $a;
            }
        }
        $wanted = in_array($context['instance'] ?? '', ['SECOND', 'SUPERIOR', 'SUPREME'], true) ? 'SECOND' : 'FIRST';
        $best = null;
        $bestScore = -1;
        foreach ($kept as $a) {
            $score = ($a['grade'] === null ? 50 : ($a['grade'] === $wanted ? 100 : 0)) + ($a['single'] ? 30 : 0) + ($a['direct'] ? 20 : 0)
                + ($a['city'] ? 5 : 0) + ($a['recognized'] ? 2 : 0) - ($a['legacy'] ? 3 : 0);
            if ($score > $bestScore) {
                $best = $a;
                $bestScore = $score;
            }
        }

        return $best['text'] ?? null;
    }

    /**
     * UF do processo: pelo número CNJ (segmento, tribunal e origem) e, sem ele, pela sigla do tribunal.
     *
     * @param  Context  $context
     */
    public static function courtUf(array $context): ?string
    {
        $digits = (string) preg_replace('/\D/', '', (string) ($context['cnjNumber'] ?? ''));
        if (strlen($digits) === 20) {
            $tr = substr($digits, 14, 2);
            $found = match ($digits[13]) {
                '8', '6' => self::STATE_CODES[(int) $tr - 1] ?? null,
                '5' => self::LABOR_UF[$tr] ?? null,
                '4' => self::FEDERAL_UF[substr($digits, 16, 2)] ?? null,
                '9' => self::MILITARY_UF[$tr] ?? null,
                default => null,
            };
            if ($found !== null) {
                return $found;
            }
        }
        $code = (string) preg_replace('/[^A-Z0-9]/', '', strtoupper((string) ($context['courtCode'] ?? '')));
        if ($code === 'TJDFT') {
            return 'DF';
        }
        if (preg_match('/^TRT(\d{1,2})$/', $code, $m)) {
            return self::LABOR_UF[str_pad($m[1], 2, '0', STR_PAD_LEFT)] ?? null;
        }
        if (preg_match('/^(?:TJM?|JF|TRE)([A-Z]{2})$/', $code, $m)) {
            return in_array($m[1], self::UFS, true) ? $m[1] : null;
        }

        return null;
    }

    /** Sem caixa e sem acentos; o "º" e o "ª" ficam. */
    private static function key(string $value): string
    {
        return mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($value, Normalizer::FORM_D)), 'UTF-8');
    }

    /** @param  list<string>  $tokens */
    private static function join(array $tokens): string
    {
        return str_replace(' , ', ', ', implode(' ', $tokens));
    }

    private static function isUf(string $value): bool
    {
        return preg_match('/^[A-Za-z]{2}$/', $value) === 1 && in_array(strtoupper($value), self::UFS, true);
    }

    /**
     * Palavras do juízo sem caixa, acentos, pontuação e sinal do ordinal (como `Matters::dedupeCourtParts`).
     *
     * @return array<string, true>
     */
    private static function courtWords(string $value): array
    {
        $words = [];
        foreach (preg_split('/[^a-z0-9]+/', str_replace(['º', '°', 'ª'], '', self::key($value))) ?: [] as $word) {
            if ($word !== '') {
                $words[$word] = true;
            }
        }

        return $words;
    }

    /** @param  Context  $context */
    private static function courtSegment(array $context): ?string
    {
        $digits = (string) preg_replace('/\D/', '', (string) ($context['cnjNumber'] ?? ''));
        $segment = strlen($digits) === 20 ? $digits[13] : '';
        if ($segment === '8') {
            return 'STATE';
        }
        if ($segment === '5') {
            return 'LABOR';
        }
        if ($segment === '4') {
            return 'FEDERAL';
        }
        $code = strtoupper((string) ($context['courtCode'] ?? ''));

        return str_starts_with($code, 'TRT') ? 'LABOR' : (preg_match('/^(?:TRF|JF)/', $code) ? 'FEDERAL' : (str_starts_with($code, 'TJ') ? 'STATE' : null));
    }

    /** Família da classe processual, para escolher a competência do órgão misto. */
    private static function classFamily(?string $actionType): ?string
    {
        $k = trim((string) preg_replace('/\s+/u', ' ', (string) preg_replace('/\(\d+\)/', ' ', self::key($actionType ?? ''))));
        if ($k === '') {
            return null;
        }
        foreach (self::CLASS_FAMILIES as [$pattern, $family]) {
            if (preg_match($pattern, $k)) {
                return $family;
            }
        }

        return 'CIVEL';
    }

    /**
     * Se a classe processual é criminal: null sem a classe, quando não se conhece a matéria dela ("Carta Precatória") ou quando
     * serve às duas ("Mandado de Segurança"). O nome que diz "Cível" não é criminal, como em "Habeas Corpus Cível".
     */
    public static function isCriminalClass(?string $actionType): ?bool
    {
        $family = self::classFamily($actionType);
        if ($family === null) {
            return null;
        }
        $k = self::key((string) $actionType);
        if (preg_match('/\b(?:cive(?:l|is)|civil)\b/', $k)) {
            return false;
        }
        if (in_array($family, self::CRIMINAL_FAMILIES, true)) {
            return true;
        }

        return $family === 'CIVEL' || str_contains($k, 'mandado de seguranca') ? null : false;
    }

    /** "Primeira Letra" para cidades e órgãos escritos todos em maiúsculas; caixa mista fica como veio. */
    private static function titleCase(string $value): string
    {
        if ($value !== mb_strtoupper($value, 'UTF-8') && $value !== mb_strtolower($value, 'UTF-8')) {
            return $value;
        }
        $first = true;

        return (string) preg_replace_callback('/([^\s\'’-]+)([\s\'’-]*)/u', static function (array $m) use (&$first): string {
            $word = $m[1];
            $upper = mb_strtoupper($word, 'UTF-8');
            $keep = ! $first && in_array(self::key($word), self::PARTICLES, true) ? $word
                : (in_array($upper, self::KEEP_UPPER, true) ? $upper : mb_substr($upper, 0, 1, 'UTF-8').mb_substr($word, 1, null, 'UTF-8'));
            $first = false;

            return $keep.$m[2];
        }, mb_strtolower($value, 'UTF-8'));
    }

    /**
     * Trecho de cidade: até sete palavras, só letras, sem palavra de órgão ou de competência.
     *
     * @param  list<string>  $tokens
     */
    private static function isCityLike(array $tokens): bool
    {
        $k = (string) preg_replace('/\/[a-z]{2}$/', '', self::key(self::join($tokens)));
        if ($k === '' || count($tokens) > 7 || ! preg_match('/^[a-z][a-z\'’ -]*$/u', $k)) {
            return false;
        }
        if (preg_match('/fazenda publica|regiao metropolitana|distrito federal/', $k)) {
            return false;
        }
        foreach (explode(' ', $k) as $word) {
            if (preg_match(self::LEGAL, $word)) {
                return false;
            }
        }

        return true;
    }

    /**
     * Espaços, pontuação, "Juízo da", "Comarca de", ordinais e abreviações; vírgulas viram palavras soltas.
     *
     * @return list<string>
     */
    private static function tokenize(string $value): array
    {
        $text = trim((string) preg_replace('/\s+/u', ' ', (string) Normalizer::normalize($value, Normalizer::FORM_C)));
        $text = (string) preg_replace('/^[\s,;:.\-–—]+/u', '', $text);
        $text = (string) preg_replace('/[\s,;:\-–—]+$/u', '', $text);
        $text = (string) preg_replace('/(\d)\s*°/u', '$1º', $text);
        $text = (string) preg_replace('/(^|\s)0+(\d+\s*[ºª])/u', '$1$2', $text);
        $text = (string) preg_replace('/^ju[ií]zo\s+(?:(?:de\s+direito|substitut[oa]|federal|titular|estadual)\s+)?d[aeo]s?\s+/iu', '', $text);
        $text = (string) preg_replace('/^(?:secretaria|cart[óo]rio)\s+d[aeo]s?\s+(?=\d|vara\s|juizado\s)/iu', '', $text);
        $text = (string) preg_replace('/\s+da\s+comarca\s+(d[aeo]s?)\s+/iu', ' $1 ', $text);
        $text = (string) preg_replace('/\s*,\s*/u', ' , ', $text);
        $raw = array_values(array_filter(explode(' ', $text), static fn ($token) => $token !== ''));
        $tokens = [];
        $count = count($raw);
        for ($i = 0; $i < $count; $i++) {
            $k = self::key($raw[$i]);
            $next = self::key($raw[$i + 1] ?? '');
            $after = self::key($raw[$i + 2] ?? '');
            if ($k === 'jui' && preg_match('/^esp\.?$/', $next)) {
                array_push($tokens, 'Juizado', 'Especial');
                $i++;
            } elseif ($k === 'v' && $next === 'dos' && $after === 'feitos') {
                $tokens[] = 'Vara';
            } elseif ($k === 'rel' && $next === 'de' && $after === 'cons') {
                array_push($tokens, 'Relações', 'de', 'Consumo');
                $i += 2;
            } elseif (isset(self::SHORT[$k])) {
                array_push($tokens, ...explode(' ', self::SHORT[$k]));
            } else {
                $tokens[] = $raw[$i];
            }
        }
        // Gênero do ordinal pelo órgão: "1º Vice-Presidência" → "1ª", "1ª Juizado" → "1º".
        foreach ($tokens as $i => $token) {
            if (preg_match('/^(\d{1,3})[ºª]$/u', $token, $m)) {
                $next = (string) preg_replace('/[^a-z-]/', '', self::key($tokens[$i + 1] ?? ''));
                $tokens[$i] = in_array($next, self::FEMININE, true) ? $m[1].'ª' : (in_array($next, self::MASCULINE, true) ? $m[1].'º' : $token);
            }
        }

        return $tokens;
    }

    /**
     * Ordinal em algarismos ("1ª", "01ª", "2", "1o") ou por extenso ("Primeira", "Décima Segunda"): [valor, palavras].
     *
     * @param  list<string>  $tokens
     * @return array{int, int}|null
     */
    private static function ordinal(array $tokens, int $at): ?array
    {
        $token = $tokens[$at] ?? '';
        if (preg_match('/^(\d{1,3})(?:[ºª°]|[oa]|\.)?$/iu', $token, $m)) {
            $n = (int) $m[1];
            if ($n <= 0) {
                return null;
            }

            return preg_match('/^[ºª°]$/u', $tokens[$at + 1] ?? '') ? [$n, 2] : [$n, 1];
        }
        $units = ['primeir', 'segund', 'terceir', 'quart', 'quint', 'sext', 'setim', 'oitav', 'non'];
        $tens = ['decim', 'vigesim', 'trigesim', 'quadragesim', 'quinquagesim'];
        $value = 0;
        $read = 0;
        if (preg_match('/^([a-z]+)[ao]$/', self::key($token), $ten) && in_array($ten[1], $tens, true)) {
            $value = ((int) array_search($ten[1], $tens, true) + 1) * 10;
            $read = 1;
        }
        if (preg_match('/^([a-z]+)[ao]$/', self::key($tokens[$at + $read] ?? ''), $unit) && in_array($unit[1], $units, true)) {
            $value += (int) array_search($unit[1], $units, true) + 1;
            $read++;
        }

        return $read > 0 ? [$value, $read] : null;
    }

    /**
     * @param  list<string>  $keys
     * @return Head|null
     */
    private static function headAt(array $keys, int $at): ?array
    {
        $text = implode(' ', array_slice($keys, $at));
        foreach (self::HEADS as [$pattern, $kind]) {
            if (preg_match($pattern, $text, $m)) {
                $feminine = in_array($kind, ['VARA', 'UNICA', 'JUDICIAL'], true);

                return ['kind' => $kind, 'size' => count(explode(' ', $m[0])), 'federal' => str_contains($m[0], 'federa'), 'grade' => 'FIRST', 'gender' => $feminine ? 'ª' : 'º', 'city' => true];
            }
        }
        foreach (self::GENERIC as [$pattern, $grade, $city]) {
            if (preg_match($pattern, $text, $m)) {
                $word = (string) preg_replace('/[^a-z-]/', '', $keys[$at] ?? '');

                return ['kind' => 'GENERIC', 'size' => count(explode(' ', $m[0])), 'federal' => false, 'grade' => $grade, 'gender' => in_array($word, self::FEMININE, true) ? 'ª' : 'º', 'city' => $city];
            }
        }

        return null;
    }

    /**
     * Cidade (ou só a UF) depois de "de", "da", "do": "Cascavel", "São Miguel do Iguaçu/PR", "DF", "Paraná".
     *
     * @param  list<string>  $tokens
     * @return Place|null
     */
    private static function placeOf(array $tokens, string $prep): ?array
    {
        $text = self::join($tokens);
        if (self::isUf($text)) {
            return ['city' => null, 'prep' => $prep, 'uf' => strtoupper($text), 'label' => strtoupper($text)];
        }
        $state = self::STATE_NAMES[self::key($text)] ?? null;
        if ($state !== null) {
            return ['city' => null, 'prep' => $prep, 'uf' => $state, 'label' => $text];
        }
        if (! self::isCityLike($tokens)) {
            return null;
        }
        $slash = preg_match('/^(.*\S)\/([A-Za-z]{2})$/u', $text, $m) === 1;

        return ['city' => $slash ? $m[1] : $text, 'prep' => $prep, 'uf' => $slash && self::isUf($m[2]) ? strtoupper($m[2]) : null, 'label' => null];
    }

    /** @return array{string, ?string, int}|null */
    private static function competenceAt(string $rest): ?array
    {
        $p = '(?:d[aeo]s? )?';
        $e = '(?= |$)';
        if (preg_match("/^{$p}familia( , orfaos)?(?: (?:,|e) {$p}(sucessoes))?{$e}/", $rest, $m)) {
            return ['FAMILIA', 'de Família'.(($m[1] ?? '') !== '' ? ', Órfãos' : '').(($m[2] ?? '') !== '' ? ' e Sucessões' : ''), strlen($m[0])];
        }
        if (preg_match("/^{$p}orfaos (?:,|e) {$p}sucessoes{$e}/", $rest, $m)) {
            return ['FAMILIA', 'de Órfãos e Sucessões', strlen($m[0])];
        }
        if (preg_match("/^{$p}sucessoes{$e}/", $rest, $m)) {
            return ['FAMILIA', 'de Sucessões', strlen($m[0])];
        }
        if (preg_match("/^{$p}infancia (?:,|e) {$p}juventude{$e}/", $rest, $m)) {
            return ['INFANCIA', null, strlen($m[0])];
        }
        if (preg_match("/^{$p}crimes contra criancas , adolescentes e idosos{$e}/", $rest, $m)) {
            return ['VULNERAVEIS', null, strlen($m[0])];
        }
        if (preg_match("/^{$p}execuc(?:ao|oes) pena(?:l|is){$e}/", $rest, $m)) {
            return ['EXEC_PENAL', null, strlen($m[0])];
        }
        if (preg_match("/^{$p}execuc(?:ao|oes) fisca(?:l|is)(?: (estadua|municipa|federa)(?:l|is))?{$e}/", $rest, $m)) {
            $scope = match ($m[1] ?? '') {
                'estadua' => ' Estaduais',
                'municipa' => ' Municipais',
                'federa' => ' Federais',
                default => '',
            };

            return ['EXEC_FISCAL', $scope !== '' ? 'de Execuções Fiscais'.$scope : null, strlen($m[0])];
        }
        if (preg_match("/^{$p}fazenda publica(?: (estadual|municipal))?{$e}/", $rest, $m)) {
            return ['FAZENDA', ($m[1] ?? '') !== '' ? 'da Fazenda Pública '.($m[1] === 'estadual' ? 'Estadual' : 'Municipal') : null, strlen($m[0])];
        }
        $plain = [
            ["registros? publicos{$e}", 'REGISTROS', true],
            ["acidentes? d[eo] trabalho{$e}", 'ACIDENTES', true],
            ["(?:falencias?(?: e recuperac(?:ao|oes) judicia(?:l|is))?|recuperac(?:ao|oes) judicia(?:l|is)(?: e falencias?)?){$e}", 'FALENCIA', true],
            ["(?:tribunal d[eo] )?juri{$e}", 'JURI', true],
            ["relac(?:ao|oes) de consumo{$e}", 'CONSUMO', true],
            ["previdenciari[ao]s?{$e}", 'PREVIDENCIARIA', false],
            ["(?:civel|civeis){$e}", 'CIVEL', true],
            ["(?:criminal|criminais|crime){$e}", 'CRIMINAL', true],
            ["comercia(?:l|is){$e}", 'COMERCIAL', true],
            ["empresaria(?:l|is){$e}", 'EMPRESARIAL', true],
            ["ambienta(?:l|is){$e}", 'AMBIENTAL', true],
            ["trabalho{$e}", 'TRABALHO', true],
        ];
        foreach ($plain as [$pattern, $competence, $withPrep]) {
            if (preg_match('/^'.($withPrep ? $p : '').$pattern.'/', $rest, $m)) {
                return [$competence, null, strlen($m[0])];
            }
        }

        return null;
    }

    /**
     * @return Unit
     */
    private static function unit(string $organ, ?string $competence, bool $federal = false, ?string $special = null, ?string $text = null): array
    {
        $unit = ['organ' => $organ, 'competence' => $competence];
        if ($text !== null) {
            $unit['text'] = $text;
        }
        if ($federal) {
            $unit['federal'] = true;
        }
        if ($special !== null) {
            $unit['special'] = $special;
        }

        return $unit;
    }

    /**
     * Vara, juizado e competências do nome, na ordem em que aparecem; `null` se sobrar palavra desconhecida.
     *
     * @param  Head  $head
     * @return list<Unit>|null
     */
    private static function parseUnits(array $head, string $body): ?array
    {
        $units = [];
        $organ = in_array($head['kind'], ['JUIZADO', 'VIOLENCIA'], true) ? 'J' : 'V';
        $federal = $head['federal'];
        $special = in_array($head['kind'], ['UNICA', 'JUDICIAL', 'UNICO'], true) ? $head['kind'] : null;
        $pending = $head['kind'] !== 'VIOLENCIA';
        if ($head['kind'] === 'VIOLENCIA') {
            $units[] = self::unit('J', 'VIOLENCIA');
        }
        // "Juízo Único" e o que é "do Juízo Único" (secretaria ou vara dele) ficam como Juízo Único.
        $unico = $head['kind'] === 'UNICO';
        $rest = $body;
        while ($rest !== '') {
            $rest = (string) preg_replace('/^(?:,|e)(?: |$)/', '', $rest);
            if ($rest === '') {
                break;
            }
            $next = self::headAt(explode(' ', $rest), 0);
            if ($next !== null && ! in_array($next['kind'], ['GENERIC', 'SECRETARIA', 'UNICO'], true)) {
                if ($pending) {
                    $units[] = self::unit($organ, null, $federal, $special);
                }
                $organ = in_array($next['kind'], ['JUIZADO', 'VIOLENCIA'], true) ? 'J' : 'V';
                $federal = $next['federal'];
                $pending = $next['kind'] !== 'VIOLENCIA';
                if ($next['kind'] === 'VIOLENCIA') {
                    $units[] = self::unit('J', 'VIOLENCIA');
                }
                $rest = implode(' ', array_slice(explode(' ', $rest), $next['size']));

                continue;
            }
            if (preg_match(self::IGNORABLE, $rest, $m)) {
                $unico = $unico || $m[0] === 'do juizo unico';
                $rest = ltrim(substr($rest, strlen($m[0])));

                continue;
            }
            $found = self::competenceAt($rest);
            if ($found === null) {
                return null;
            }
            $units[] = self::unit($organ, $found[0], $federal, null, $found[1]);
            $pending = false;
            $rest = ltrim(substr($rest, $found[2]));
        }
        if ($unico) {
            return [self::unit('V', null, false, 'UNICO')];
        }
        if ($pending) {
            $units[] = self::unit($organ, null, $federal, $special);
        }

        return $units;
    }

    /** @param  Unit  $unit */
    private static function unitId(array $unit): string
    {
        return $unit['organ'].':'.($unit['competence'] ?? '');
    }

    /** @param  Unit  $unit */
    private static function matches(?string $family, array $unit): bool
    {
        return $family !== null && ($unit['competence'] ?? null) !== null && in_array($unit['competence'], self::MATCHES[$family], true);
    }

    private static function bareCompetence(string $organ, string $family): string
    {
        if (in_array($family, self::CRIMINAL_FAMILIES, true)) {
            return 'CRIMINAL';
        }
        if ($organ === 'J' && ($family === 'FAZENDA' || $family === 'JEFP')) {
            return 'FAZENDA';
        }
        if ($organ === 'V' && $family === 'TRABALHO') {
            return 'TRABALHO';
        }

        return 'CIVEL';
    }

    /**
     * Uma competência pela classe; `units` com mais de uma = o nome fica com todas.
     *
     * @param  list<Unit>  $units
     * @return array{units: list<Unit>, single: bool, direct: bool}|null
     */
    private static function resolve(string $kind, array $units, ?string $family): ?array
    {
        $options = $units;
        if ($kind === 'SECRETARIA') {
            $options = [];
            foreach ($units as $unit) {
                if (in_array($unit['competence'] ?? null, ['CIVEL', 'CRIMINAL', 'FAZENDA'], true)) {
                    $options[] = ['organ' => 'V'] + $unit;
                    $options[] = ['organ' => 'J'] + $unit;
                } else {
                    $options[] = $unit;
                }
            }
        }
        if (count($options) === 1) {
            $unit = $options[0];
            // Juízo Único, Vara Única e Vara Judicial respondem por todas as competências: ficam com o nome, seja qual for a classe.
            if (! empty($unit['special'])) {
                return ['units' => [$unit], 'single' => true, 'direct' => $family !== null];
            }
            if (($unit['competence'] ?? null) !== null || ! empty($unit['federal']) || ! empty($unit['text']) || $family === null) {
                return ['units' => [$unit], 'single' => true, 'direct' => self::matches($family, $unit)];
            }

            return ['units' => [['competence' => self::bareCompetence($unit['organ'], $family)] + $unit], 'single' => false, 'direct' => true];
        }
        if ($family === null) {
            return $kind === 'SECRETARIA' ? null : ['units' => $units, 'single' => false, 'direct' => false];
        }
        foreach (self::TIERS[$family] as $tier) {
            $found = array_values(array_filter($options, static fn (array $unit) => in_array(self::unitId($unit), $tier, true)));
            if (count($found) === 1) {
                return ['units' => [$found[0]], 'single' => false, 'direct' => self::matches($family, $found[0])];
            }
            if (count($found) > 1) {
                return ['units' => $units, 'single' => false, 'direct' => true];
            }
        }
        $chosen = null;
        if (in_array($family, self::JUIZADO_FAMILIES, true)) {
            foreach ($options as $unit) {
                if ($unit['organ'] === 'J') {
                    $chosen = $unit;
                    break;
                }
            }
        }
        $chosen ??= $options[0];
        $chosen = ($chosen['competence'] ?? null) !== null ? $chosen : ['competence' => self::bareCompetence($chosen['organ'], $family)] + $chosen;

        return ['units' => [$chosen], 'single' => false, 'direct' => false];
    }

    /** @param  Unit  $unit */
    private static function competenceText(array $unit): string
    {
        if (! empty($unit['text'])) {
            return $unit['text'];
        }
        if (($unit['competence'] ?? null) === null) {
            return '';
        }

        return $unit['competence'] === 'PREVIDENCIARIA' && $unit['organ'] === 'J' ? 'Previdenciário' : self::COMPETENCE_TEXT[$unit['competence']];
    }

    /** @param  Unit  $unit */
    private static function unitText(array $unit): string
    {
        $special = $unit['special'] ?? null;
        if ($special === 'UNICA') {
            return 'Vara Única';
        }
        if ($special === 'JUDICIAL') {
            return 'Vara Judicial';
        }
        if ($special === 'UNICO') {
            return 'Juízo Único';
        }
        if (($unit['competence'] ?? null) === 'VIOLENCIA') {
            return 'Juizado de Violência Doméstica e Familiar contra a Mulher';
        }
        $competence = self::competenceText($unit);

        return ($unit['organ'] === 'V' ? 'Vara' : 'Juizado Especial').(! empty($unit['federal']) ? ' Federal' : '').($competence !== '' ? ' '.$competence : '');
    }

    /**
     * Nome com todas as competências: "Juizado Especial Cível, Criminal e da Fazenda Pública".
     *
     * @param  list<Unit>  $units
     */
    private static function compoundText(array $units): string
    {
        $pieces = [];
        foreach ($units as $i => $unit) {
            $prev = $units[$i - 1] ?? null;
            $same = $prev !== null && $prev['organ'] === $unit['organ'] && empty($prev['federal']) === empty($unit['federal'])
                && empty($prev['special']) && empty($unit['special']) && ($prev['competence'] ?? null) !== 'VIOLENCIA'
                && ($unit['competence'] ?? null) !== 'VIOLENCIA' && ($unit['competence'] ?? null) !== null;
            $pieces[] = $same ? self::competenceText($unit) : self::unitText($unit);
        }

        return count($pieces) > 1 ? implode(', ', array_slice($pieces, 0, -1)).' e '.$pieces[count($pieces) - 1] : $pieces[0];
    }

    /** " de Cascavel/PR", " do Rio de Janeiro/RJ"; a capital no lugar de "Capital". */
    private static function placeText(string $city, string $prep, ?string $uf): string
    {
        $name = self::titleCase($city);
        $preposition = $prep;
        if (preg_match('/^capital(?: |$)/', self::key($name)) && $uf !== null && isset(self::CAPITALS[$uf])) {
            [$preposition, $name] = self::CAPITALS[$uf];
        }

        return ' '.$preposition.' '.$name.($uf !== null ? '/'.$uf : '');
    }

    /**
     * @param  list<string>  $tokens
     * @param  Context  $context
     * @return Analysis|null
     */
    private static function legacy(array $tokens, ?string $family, array $context): ?array
    {
        if (count($tokens) < 3 || $tokens[1] !== '—') {
            return null;
        }
        if (! preg_match('/^(\d{0,3})([A-Za-z]{0,6})$/', $tokens[0], $m) || ($m[1] === '' && $m[2] === '')) {
            return null;
        }
        $cityTokens = array_slice($tokens, 2);
        if (! self::isCityLike($cityTokens)) {
            return null;
        }
        $number = $m[1] !== '' ? (int) $m[1] : null;
        $code = strtolower($m[2]);
        $segment = self::courtSegment($context);
        if ($code === 'cdc') {
            return ['text' => ($number ? $number.'ª ' : '').'Câmara de Direito Civil', 'grade' => 'SECOND', 'single' => true, 'direct' => false, 'compound' => false, 'city' => false, 'legacy' => true, 'recognized' => true];
        }
        if ($code === '') {
            $unit = match (true) {
                $segment === 'FEDERAL' => self::unit('V', null, true),
                $segment === 'LABOR' => self::unit('V', 'TRABALHO'),
                $family !== null => self::unit('J', self::bareCompetence('J', $family)),
                default => null,
            };
        } elseif ($code === 'vf') {
            $unit = $segment === 'FEDERAL' ? self::unit('V', null, true) : null;
        } elseif ($code === 'vat') {
            $unit = self::unit('V', $segment === 'LABOR' ? 'TRABALHO' : 'ACIDENTES');
        } else {
            $unit = isset(self::LEGACY[$code]) ? self::unit(self::LEGACY[$code][0], self::LEGACY[$code][1]) : null;
        }
        if ($unit === null) {
            return null;
        }
        $text = self::join($cityTokens);
        $slash = preg_match('/^(.*\S)\/([A-Za-z]{2})$/u', $text, $s) === 1;
        $uf = $slash && self::isUf($s[2]) ? strtoupper($s[2]) : self::courtUf($context);
        $ord = $number ? $number.($unit['organ'] === 'V' ? 'ª' : 'º').' ' : '';
        $city = $slash ? $s[1] : $text;

        return [
            'text' => $ord.self::unitText($unit).self::placeText($city, self::CITY_PREPS[self::key($city)] ?? 'de', $uf),
            'grade' => 'FIRST', 'single' => $code !== '', 'direct' => self::matches($family, $unit), 'compound' => false, 'city' => true, 'legacy' => true, 'recognized' => true,
        ];
    }

    /**
     * @param  list<string>  $tokens
     * @param  Context  $context
     * @return Analysis|null
     */
    private static function structured(array $tokens, ?string $family, array $context): ?array
    {
        $parts = [[]];
        foreach ($tokens as $token) {
            if (preg_match('/^[-–—\/]$/u', $token)) {
                $parts[] = [];
            } else {
                $parts[count($parts) - 1][] = $token;
            }
        }
        $organ = null;
        $city = null;
        $uf = null;
        $ufLabel = null;
        $forum = null;
        foreach ($parts as $part) {
            if ($part === []) {
                continue;
            }
            $text = self::join($part);
            $k = self::key($text);
            $keys = array_map(self::key(...), $part);
            if (self::isUf($text) || isset(self::STATE_NAMES[$k])) {
                $uf = self::isUf($text) ? strtoupper($text) : self::STATE_NAMES[$k];
                $ufLabel = self::isUf($text) ? strtoupper($text) : $text;

                continue;
            }
            // Sigla do tribunal ou nome do sistema ("TJPR", "PROJUDI", "eproc").
            if (preg_match('/^(?:tj[a-z]{2}|tjdft|trf\d|trt\d{1,2}|tre[a-z]{2}|stj|stf|tst|tse|stm|jf[a-z]{2}|projudi|eproc|pje|e-?saj|saj|themis|tucujuris)$/', $k)) {
                continue;
            }
            if (preg_match('/^secao (?:civel|criminal|infracional)$/', $k) || preg_match('/^anexos?(?: |$)/', $k) || preg_match('/^gab(?:inete)?\.? ?\d+$/', $k)
                || preg_match('/^processamento(?: |$)/', $k) || preg_match('/^(?:cap|sdcr)$/', $k) || preg_match('/^[bcdfghjklmnpqrstvwxz]{3,6}$/', $k)
                || (preg_match('/\d/', $k) && preg_match('/(?:^| )(?:andar|sala|rua|avenida|av\.?|praca|pateo|patio|bloco|edificio|predio|cep|km)(?: |$)/', $k))
                || preg_match('/ , \d/', $k)) {
                continue;
            }
            if ($keys[0] === 'foro' || $keys[0] === 'forum') {
                // "Foro Central Cível" é a capital; "Foro Central de Joinville", a cidade.
                $central = -1;
                if (($keys[1] ?? '') === 'central') {
                    foreach ($keys as $i => $word) {
                        if ($i > 1 && in_array($word, self::PREPS, true)) {
                            $central = $i;
                            break;
                        }
                    }
                }
                if (($keys[1] ?? '') === 'central' && $central < 0) {
                    $city ??= ['city' => 'Capital', 'prep' => 'de', 'uf' => null, 'label' => 'capital'];

                    continue;
                }
                if ($central > 0) {
                    $place = self::placeOf(array_slice($part, $central + 1), $keys[$central]);
                    if (($place['city'] ?? null) === null) {
                        return null;
                    }
                    $city ??= $place;

                    continue;
                }
                if (($keys[1] ?? '') === 'regional' && preg_match('/^(?:[ivxl]+|\d+)$/', $keys[2] ?? '') && count($part) === 3) {
                    $city ??= ['city' => 'Capital', 'prep' => 'de', 'uf' => null, 'label' => 'capital'];
                    $forum = $text;

                    continue;
                }
                $at = in_array($keys[1] ?? '', ['distrital', 'regional'], true) ? 2 : 1;
                $place = in_array($keys[$at] ?? '', self::PREPS, true) ? self::placeOf(array_slice($part, $at + 1), $keys[$at]) : null;
                if (($place['city'] ?? null) !== null) {
                    $city ??= $place;

                    continue;
                }

                return null;
            }
            if ($forum !== null && ! str_contains($forum, ' - ') && self::isCityLike($part)) {
                $forum = $forum.' - '.$text;

                continue;
            }
            if ($keys[0] === 'comarca' && in_array($keys[1] ?? '', self::PREPS, true)) {
                $place = self::placeOf(array_slice($part, 2), $keys[1]);
                if (($place['city'] ?? null) === null) {
                    return null;
                }
                $city ??= $place;

                continue;
            }
            if (self::isCityLike($part)) {
                $place = self::placeOf($part, self::CITY_PREPS[(string) preg_replace('/\/[a-z]{2}$/', '', $k)] ?? 'de');
                if (($place['city'] ?? null) !== null) {
                    $city ??= $place;

                    continue;
                }
            }
            if ($organ !== null) {
                return null;
            }
            $organ = $part;
        }
        if ($organ === null) {
            return null;
        }

        $keys = array_map(self::key(...), $organ);
        $head = null;
        $number = null;
        $at = 0;
        $prefixEnd = 0;
        $size = count($organ);
        for ($i = 0; $i < $size && $head === null; $i++) {
            $ord = self::ordinal($organ, $i);
            $head = self::headAt($keys, $ord !== null ? $i + $ord[1] : $i);
            if ($head !== null) {
                $number = $ord !== null ? $ord[0] : null;
                $at = $ord !== null ? $i + $ord[1] : $i;
                $prefixEnd = $i;
            }
        }
        if ($head === null) {
            return null;
        }
        $prefix = array_slice($organ, 0, $prefixEnd);
        if ($prefix !== [] && ! self::isCityLike($prefix)) {
            return null;
        }
        $rest = array_slice($organ, $at + $head['size']);
        $body = $rest;
        $suffix = null;
        if ($head['city']) {
            foreach ($rest as $j => $token) {
                if (! in_array(self::key($token), self::PREPS, true)) {
                    continue;
                }
                $place = self::placeOf(array_slice($rest, $j + 1), self::key($token));
                if ($place !== null) {
                    $suffix = $place;
                    $body = array_slice($rest, 0, $j);
                    break;
                }
            }
        }
        $place = ($suffix['city'] ?? null) !== null ? $suffix
            : ($prefix !== [] ? self::placeOf($prefix, self::CITY_PREPS[self::key(self::join($prefix))] ?? 'de') : $city);
        $stateUf = $suffix['uf'] ?? $place['uf'] ?? $uf ?? self::courtUf($context);
        // "Foro Central" sem UF conhecida: o nome fica como veio, sem "de Capital".
        if (($place['label'] ?? null) === 'capital' && ($stateUf === null || ! isset(self::CAPITALS[$stateUf]))) {
            return null;
        }
        $where = ($place['city'] ?? null) !== null ? self::placeText($place['city'], $place['prep'], $stateUf)
            : ($suffix !== null ? ' '.$suffix['prep'].' '.$suffix['label'] : ($ufLabel !== null ? ' - '.$ufLabel : ''));
        $tail = $forum !== null ? ' ('.self::titleCase($forum).')' : '';
        $ord = $number ? $number.$head['gender'].' ' : '';

        if ($head['kind'] === 'GENERIC') {
            if (! $head['city'] && (($place['city'] ?? null) !== null || $ufLabel !== null)) {
                return null;
            }
            $text = self::titleCase(self::join(array_slice($organ, $at, $head['size'] + count($body))));
            $text = (string) preg_replace('/^(C[âa]maras?) (Direito )/iu', '$1 de $2', $text);

            return ['text' => $ord.$text.$where.$tail, 'grade' => $head['grade'], 'single' => true, 'direct' => false, 'compound' => false, 'city' => ($place['city'] ?? null) !== null, 'legacy' => false, 'recognized' => true];
        }

        $units = self::parseUnits($head, implode(' ', array_map(self::key(...), $body)));
        if ($units === null) {
            // Competência desconhecida, mas única ("Vara de Inquéritos Policiais"): o texto fica como veio.
            $joined = array_filter($body, static fn (string $token) => $token === ',' || self::key($token) === 'e');
            if ($body === [] || count($body) > 10 || $joined !== [] || ! in_array($head['kind'], ['VARA', 'JUIZADO'], true)) {
                return null;
            }
            $units = [self::unit($head['kind'] === 'JUIZADO' ? 'J' : 'V', null, $head['federal'], null, self::titleCase(self::join($body)))];
        }
        $pick = self::resolve($head['kind'], $units, $family);
        if ($pick === null) {
            return null;
        }
        $chosen = $pick['units'];
        $first = $chosen[0];
        $n = $number && $first['organ'] === $units[0]['organ'] && empty($first['special']) ? $number.($first['organ'] === 'V' ? 'ª' : 'º').' ' : '';
        $text = count($chosen) === 1 ? self::unitText($first) : self::compoundText($chosen);

        return ['text' => $n.$text.$where.$tail, 'grade' => 'FIRST', 'single' => $pick['single'], 'direct' => $pick['direct'], 'compound' => count($chosen) > 1, 'city' => ($place['city'] ?? null) !== null, 'legacy' => false, 'recognized' => true];
    }

    /** Foro, comarca, cidade ou UF sozinhos ("Foro Central", "Comarca de Cascavel", "Cascavel"), sem órgão. */
    private static function placeOnly(string $value): bool
    {
        $parts = [[]];
        foreach (self::tokenize($value) as $token) {
            if (preg_match('/^[-–—\/]$/u', $token)) {
                $parts[] = [];
            } else {
                $parts[count($parts) - 1][] = $token;
            }
        }
        $filled = array_values(array_filter($parts, static fn (array $part) => $part !== []));
        if ($filled === []) {
            return false;
        }
        foreach ($filled as $part) {
            $keys = array_map(self::key(...), $part);
            $text = self::join($part);
            $place = $keys[0] === 'foro' || $keys[0] === 'forum' || ($keys[0] === 'comarca' && in_array($keys[1] ?? '', self::PREPS, true))
                || self::isUf($text) || isset(self::STATE_NAMES[self::key($text)]) || self::isCityLike($part);
            if (! $place) {
                return false;
            }
        }

        return true;
    }

    /**
     * @param  Context  $context
     * @return Analysis
     */
    private static function analyze(string $value, array $context): array
    {
        $tokens = self::tokenize($value);
        $family = self::classFamily($context['actionType'] ?? null);

        return self::legacy($tokens, $family, $context)
            ?? self::structured($tokens, $family, $context)
            ?? ['text' => self::join($tokens), 'grade' => null, 'single' => false, 'direct' => false, 'compound' => false, 'city' => false, 'legacy' => false, 'recognized' => false];
    }
}
