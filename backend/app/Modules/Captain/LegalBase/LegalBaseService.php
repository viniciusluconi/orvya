<?php

namespace App\Modules\Captain\LegalBase;

use App\Models\LegalKnowledgeSection;
use App\Models\LegalKnowledgeVersion;
use App\Modules\Captain\Office\OfficeLlmClient;
use App\Modules\Captain\Office\OfficePolicy;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * A base jurídica do assistente no prompt do Assistente: o núcleo fixo, os trechos de cada pergunta e a hierarquia.
 *
 * Como o prompt fica ({@see compose()}):
 *
 * 1. Parte fixa, com cache de 1 hora: as regras do Orvya (de quem chama), a ordem de prevalência, como a base se aplica
 *    no Orvya e o núcleo da base (Partes 0 e 1, seção 5.7 e Anexo D). Não tem nada de escritório, para o cache valer
 *    para todos.
 * 2. Na análise profunda com "base inteira" ligada no Super Admin, o resto da base, também com cache de 1 hora.
 * 3. Parte que muda: a data da versão da base, os dados do escritório (bloco 0.1 preenchido), os trechos achados pela
 *    busca textual para a pergunta (com os dados do escritório já trocados) e o que quem chama acrescenta (data de
 *    hoje, quem pergunta, as orientações do escritório).
 *
 * A busca é a textual do PostgreSQL (português, sem acento, título com peso maior), até o orçamento de tokens da
 * rota ({@see OfficePolicy::legalBase()}). A Anthropic não tem embeddings.
 */
class LegalBaseService
{
    public const STANDARD = 'standard';

    public const DEEP = 'deep';

    public const TRIAGE = 'triage';

    /** Tokens devolvidos por buscar_base_juridica a cada chamada: cabe o maior trecho da base (7.1, ~7,2 mil). */
    public const TOOL_BUDGET = 8000;

    /** Palavras ignoradas na busca. */
    private const STOPWORDS = ['a', 'o', 'as', 'os', 'e', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'com', 'para', 'por', 'ao', 'aos', 'um', 'uma', 'uns', 'umas', 'que', 'qual', 'quais', 'como', 'se', 'ou', 'ser', 'mais', 'meu', 'minha', 'seu', 'sua', 'isso', 'esse', 'essa', 'este', 'esta', 'sobre', 'pra', 'pro', 'faca', 'fazer', 'quero', 'preciso', 'pode', 'voce', 'me', 'nao', 'sim', 'ja', 'tem', 'ter', 'foi', 'era', 'sao', 'estao', 'quando', 'onde', 'cliente', 'escritorio', 'captain'];

    private const HIERARCHY = <<<'TXT'
        # Base jurídica do assistente

        ## Ordem de prevalência (da mais forte para a mais fraca)
        1. A mensagem atual da pessoa. Vale para aquela tarefa; só vira regra permanente se o escritório a registrar nas orientações do assistente.
        2. As instruções, diretrizes, limites e situações que o escritório escreveu para o assistente («Orientações do escritório», mais adiante) e as respostas aprovadas da base de conhecimento do escritório, quando ela existir. Nunca as ignore: em conflito, prevalecem sobre a base jurídica.
        3. A base jurídica do assistente, comum a todos os escritórios: o núcleo abaixo, os trechos que acompanham cada pergunta e o que buscar_base_juridica devolver.
        4. Os modelos de documento do escritório e os modelos-base da base jurídica.
        Onde a base fala em "preferências e correções registradas pelo escritório (Parte 14)", entenda as orientações do escritório (item 2). As regras do Orvya sobre dados, ferramentas, permissões, confirmações e segredo de justiça valem sempre.

        ## Como a base se aplica no Orvya
        - A base retrata o direito até a data da versão, informada adiante. Antes de citar lei, súmula, tema ou precedente, reconfirme na fonte oficial: com web_search e web_fetch, quando estiverem disponíveis; sem elas, use só o que tiver redação conhecida e diga no chat o que a pessoa deve conferir. O que não for confirmado não entra na peça (Partes 1.5 e 10). Itens marcados "(verificar)" exigem essa conferência.
        - Prazos: siga a Parte 4 e faça a contagem com calcular_prazo, que usa os feriados do escritório.
        - Minutas e peças (Parte 11): entregue sempre como arquivo, com gerar_documento, que é o gerador da Parte 11 no Orvya. Escreva a peça na marcação da Parte 11.3 (@ENDERECAMENTO, @AUTOS, @PREAMBULO, @TITULO, # e ## nos tópicos, > na citação em bloco, @SEMRECUO, @CENTRO, @RECUO, tabelas, @QUEBRA, @ENCERRAMENTO e as configurações @FECHO, @DATA, @CIDADE, @LOCALDATA e @ASSINATURA). O Orvya aplica o timbrado do escritório (o modelo Word de timbrado, Parte 11.7), o padrão visual da 11.2, o fecho, a cidade, a data por extenso e as assinaturas dos signatários: não os escreva à mão. Formato: o que a pessoa pedir (PDF ou DOCX); sem pedido, PDF e DOCX (11.1). O título é o nome do arquivo (11.6). O arquivo fica no chat: vai para os documentos do Orvya só quando a pessoa pedir, com salvar_documento. Quando o escritório tiver modelo para a peça (listar_modelos), ele vale sobre o modelo-base: entregue o próprio modelo (modeloId) ou use o texto dele (ver_modelo) como base. Análises, resumos, explicações e mensagens a clientes ficam no chat, sem arquivo.
        - Documento limpo (Partes 1.2 e 11.4): o Orvya bloqueia a exportação de documento com colchetes de pendência, ${...}, {{...}}, "XX", "mov. XX", "R$ 0,00 (zero)", parágrafos que começam com NOTA: ou OBS: e "MINUTA", "RASCUNHO" ou "NÃO PROTOCOLAR". Falta de dado essencial se resolve perguntando no chat antes de redigir (até 3 perguntas objetivas); dado acessório, redija sem ele e avise. Só deixe campos em branco quando a pessoa pedir expressamente um modelo em branco; aí use gerar_documento com modeloEmBranco=true.
        - "Registre isso" (Parte 14): você não grava regras permanentes. Mostre o texto exato da regra e oriente a pessoa a incluí-la nas orientações do assistente do escritório.
        - A base não traz dados de clientes. Dados de processos, pessoas e do escritório vêm só das ferramentas do Orvya e do bloco «Dados do escritório», sempre do escritório de quem pergunta.

        ## Núcleo da base (Partes 0 e 1, seção 5.7 e Anexo D)
        TXT;

    /** Muda quando o texto acima muda, para o cache da parte fixa não servir o texto antigo. */
    private const HIERARCHY_REVISION = 'r3-salvar-documento';

    /** O bloco YAML vazio da seção 0.1 é trocado, no núcleo, por esta indicação (os dados vêm na parte que muda). */
    private const OFFICE_POINTER = '(Os dados deste escritório estão no bloco «Dados do escritório», mais adiante. Campo vazio ali significa perguntar no chat.)';

    private LegalKnowledgeVersion|false|null $active = false;

    public function __construct(private OfficePolicy $policy) {}

    /** A versão ativa, lida uma vez por pedido. */
    public function active(): ?LegalKnowledgeVersion
    {
        if ($this->active !== false) {
            return $this->active;
        }

        return $this->active = LegalKnowledgeVersion::query()->where('isActive', true)
            ->first(['id', 'version', 'label', 'baseDate', 'isActive', 'sectionCount', 'verifyCount', 'verifySections', 'tokens', 'coreTokens', 'activatedAt', 'createdAt']);
    }

    /** Limpa a versão lida (o Super Admin trocou a ativa). */
    public function forget(): void
    {
        $this->active = false;
    }

    /** Data da versão em dd/mm/aaaa. */
    public static function dateOf(LegalKnowledgeVersion $v): string
    {
        return Carbon::parse($v->baseDate)->format('d/m/Y');
    }

    /** @return list<array{number: string, title: string, content: string, tokens: int, partNumber: string}> */
    private static function rows(string $versionId, bool $core): array
    {
        return LegalKnowledgeSection::query()->where('versionId', $versionId)->where('isCore', $core)->orderBy('position')
            ->get(['number', 'title', 'content', 'tokens', 'partNumber'])
            ->map(static fn (LegalKnowledgeSection $s) => ['number' => $s->number, 'title' => $s->title, 'content' => $s->content, 'tokens' => $s->tokens, 'partNumber' => $s->partNumber])
            ->all();
    }

    /** O texto fixo: hierarquia, adaptação ao Orvya e núcleo. Guardado em cache por versão. */
    public function stable(): string
    {
        $v = $this->active();
        if ($v === null) {
            return '';
        }

        return Cache::rememberForever('captain:legal-base:stable:'.self::HIERARCHY_REVISION.':'.$v->id, function () use ($v) {
            $core = array_map(static fn (array $s) => self::withoutOfficeTemplate($s['content']), self::rows($v->id, true));

            return self::HIERARCHY."\n\n".implode("\n\n", $core);
        });
    }

    /** Todo o resto da base (o que não é núcleo), para a análise profunda com a base inteira. */
    public function rest(): string
    {
        $v = $this->active();
        if ($v === null) {
            return '';
        }

        return Cache::rememberForever('captain:legal-base:rest:'.$v->id, static function () use ($v) {
            return "## Restante da base jurídica (versão completa)\n\n".implode("\n\n", array_column(self::rows($v->id, false), 'content'));
        });
    }

    /** Troca o YAML vazio da seção 0.1 pela indicação do bloco do escritório. */
    private static function withoutOfficeTemplate(string $content): string
    {
        return (string) preg_replace('/```yaml\n(?=escritorio:)[\s\S]*?```/u', self::OFFICE_POINTER, $content, 1);
    }

    /**
     * Palavras da busca: sem acento, minúsculas, sem palavras vazias, até 24.
     *
     * @return list<string>
     */
    public static function terms(string $query): array
    {
        $words = preg_split('/[^a-z0-9]+/', Str::lower(Str::ascii($query))) ?: [];
        $out = [];
        foreach ($words as $w) {
            if ((mb_strlen($w) < 3 && ! ctype_digit($w)) || $w === '' || in_array($w, self::STOPWORDS, true)) {
                continue;
            }
            $out[$w] = true;
            if (count($out) >= 24) {
                break;
            }
        }

        return array_keys($out);
    }

    /**
     * Trechos (fora do núcleo) para a pergunta, até o orçamento de tokens: primeiro os fixados (por número de seção),
     * depois os da busca textual, do mais relevante para o menos. Um trecho que não cabe é pulado; os menores seguem.
     *
     * @param  list<string>  $pinned  números de seção que entram primeiro ("4.1", "Anexo A")
     * @param  list<string>  $exclude  números de seção que já foram mandados
     * @return list<array{number: string, title: string, content: string, tokens: int}>
     */
    public function search(string $query, int $budget, array $pinned = [], array $exclude = []): array
    {
        $v = $this->active();
        if ($v === null || $budget <= 0) {
            return [];
        }
        $candidates = [];
        if ($pinned !== []) {
            $rows = LegalKnowledgeSection::query()->where('versionId', $v->id)->where('isCore', false)->whereIn('number', $pinned)->get(['number', 'title', 'content', 'tokens']);
            $byNumber = [];
            foreach ($rows as $r) {
                $byNumber[$r->number] = ['number' => $r->number, 'title' => $r->title, 'content' => $r->content, 'tokens' => $r->tokens];
            }
            foreach ($pinned as $n) {
                if (isset($byNumber[$n])) {
                    $candidates[] = $byNumber[$n];
                }
            }
        }
        $terms = self::terms($query);
        if ($terms !== []) {
            $tsquery = implode(' | ', $terms);
            $rows = DB::select(<<<'SQL'
                SELECT "number", "title", "content", "tokens", ts_rank("search", q, 1) AS rank
                FROM "LegalKnowledgeSection", to_tsquery('portuguese'::regconfig, ?) q
                WHERE "versionId" = ? AND NOT "isCore" AND "search" @@ q
                ORDER BY rank DESC, "position"
                LIMIT 30
                SQL, [$tsquery, $v->id]);
            foreach ($rows as $r) {
                $candidates[] = ['number' => (string) $r->number, 'title' => (string) $r->title, 'content' => (string) $r->content, 'tokens' => (int) $r->tokens];
            }
        }
        $out = [];
        $seen = array_fill_keys($exclude, true);
        $left = $budget;
        foreach ($candidates as $c) {
            $key = $c['number'] !== '' ? $c['number'] : $c['title'];
            if (isset($seen[$key]) || $c['tokens'] > $left) {
                continue;
            }
            $seen[$key] = true;
            $out[] = $c;
            $left -= $c['tokens'];
            if ($left < 150) {
                break;
            }
        }

        return $out;
    }

    /**
     * Orçamento de tokens dos trechos por modo, do Super Admin.
     *
     * @return array{budget: int, full: bool}
     */
    public function budgetFor(string $mode): array
    {
        $cfg = $this->policy->legalBase();

        return match ($mode) {
            self::DEEP => ['budget' => $cfg['deepBudget'], 'full' => $cfg['deepFull']],
            self::TRIAGE => ['budget' => $cfg['triageBudget'], 'full' => false],
            default => ['budget' => $cfg['budget'], 'full' => false],
        };
    }

    /**
     * O prompt com a base: `$stable` (regras fixas de quem chama) + núcleo, com cache; `$dynamic` (o que muda) vai no
     * fim, depois dos dados do escritório e dos trechos da pergunta. Sem versão ativa, só junta os dois.
     *
     * @param  list<string>  $pinned
     */
    public function compose(string $stable, string $dynamic, string $query, string $mode = self::STANDARD, array $pinned = []): string
    {
        $base = $this->stable();
        $v = $this->active();
        if ($v === null || $base === '') {
            return $stable.OfficeLlmClient::CACHE_BREAK.$dynamic;
        }
        $parts = [$stable."\n\n".$base];
        $cfg = $this->budgetFor($mode);
        $full = $cfg['full'];
        if ($full) {
            $parts[] = $this->rest();
        }
        $values = OfficeProfile::current();
        $lines = [
            '# Base jurídica: data e dados desta pergunta',
            'A base jurídica em uso é a versão '.$v->version.($v->label !== null && $v->label !== '' ? ' ('.$v->label.')' : '').', de '.self::dateOf($v).': ela retrata a legislação e a jurisprudência conferidas até essa data. Reconfirme na fonte oficial toda lei, súmula, tema ou precedente antes de citar.',
            '',
            OfficeProfile::promptBlock($values),
        ];
        if (! $full) {
            $found = $this->search($query, $cfg['budget'], $pinned);
            if ($found !== []) {
                $lines[] = '';
                $lines[] = '## Trechos da base jurídica para esta pergunta';
                $lines[] = 'Escolhidos pela busca entre as partes da base fora do núcleo. Para outro assunto, use buscar_base_juridica.';
                foreach ($found as $s) {
                    $lines[] = '';
                    $lines[] = OfficeProfile::substitute($s['content'], $values);
                }
            }
        }
        $parts[] = implode("\n", $lines)."\n\n".$dynamic;

        return implode(OfficeLlmClient::CACHE_BREAK, $parts);
    }

    /**
     * Resultado de buscar_base_juridica: os trechos para a consulta, com os dados do escritório trocados.
     *
     * @return array<string, mixed>
     */
    public function toolResult(string $query): array
    {
        $v = $this->active();
        if ($v === null) {
            return ['encontrado' => false, 'aviso' => 'A base jurídica do assistente não está disponível agora.'];
        }
        $found = $this->search($query, self::TOOL_BUDGET);
        if ($found === []) {
            return ['encontrado' => false, 'aviso' => 'Nada na base jurídica para esses termos. Tente outras palavras (instituto, peça, artigo).'];
        }
        $values = OfficeProfile::current();

        return [
            'encontrado' => true,
            'versao' => $v->version,
            'dataDaBase' => self::dateOf($v),
            'trechos' => array_map(static fn (array $s) => ['secao' => $s['number'], 'titulo' => $s['title'], 'texto' => OfficeProfile::substitute($s['content'], $values)], $found),
        ];
    }
}
