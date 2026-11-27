<?php

namespace App\Modules\AiAnalysis;

use App\Core\Services\StorageService;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\AiAnalysis;
use App\Models\Court;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Documents\DocumentEngine;
use App\Modules\Publications\PublicationRules;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Entrada de cada análise: os dados do item em texto (publicação, processo com andamentos e publicações, andamento,
 * pedido da minuta, pergunta de jurisprudência) e os documentos (PDF, Word convertido em PDF pelo engine, ou texto),
 * com os cortes de tamanho avisados no resultado.
 *
 * Roda no job, no contexto do escritório e sem o vínculo de quem pediu: o pedido já conferiu que a pessoa vê o item. O
 * processo de uma publicação ou de um documento só entra quando a análise foi gravada com ele (a pessoa também o via).
 * O bloqueio da fase 4 (segredo de justiça, cliente que não quer IA) é conferido de novo aqui.
 */
class AiAnalysisContext
{
    public const MAX_PUBLICATION_CHARS = 60000;

    public const MAX_MOVEMENT_CHARS = 20000;

    public const MAX_SUMMARY_MOVEMENTS = 200;

    public const MAX_SUMMARY_MOVEMENT_CHARS = 4000;

    public const MAX_SUMMARY_CHARS = 120000;

    public const MAX_SUMMARY_PUBLICATIONS = 20;

    public const MAX_SUMMARY_PUBLICATION_CHARS = 30000;

    public const MAX_TEXT_DOCUMENT_CHARS = 300000;

    /** Minuta: andamentos e publicações recentes (o detalhe vem dos documentos escolhidos). */
    public const MAX_DRAFT_MOVEMENTS = 60;

    public const MAX_DRAFT_MOVEMENT_CHARS = 1500;

    public const MAX_DRAFT_CHARS = 40000;

    public const MAX_DRAFT_PUBLICATIONS = 10;

    public const MAX_DRAFT_DOCUMENTS = 5;

    public const MAX_TEMPLATE_CHARS = 20000;

    /** Soma dos documentos de uma minuta, abaixo do limite de 32 MB da requisição. */
    public const MAX_DRAFT_BYTES = 28 * 1024 * 1024;

    public const PDF = 'application/pdf';

    public const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    /** Tipos de texto lidos como texto (citação pelo trecho). */
    public const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'text/html', 'application/rtf'];

    private const TZ = 'America/Sao_Paulo';

    public function __construct(private StorageService $storage, private DocumentEngine $engine, private AiAnalysisSettings $settings) {}

    /** Impressão digital da entrada, sem ler arquivos: muda quando o item muda. */
    public static function hash(string $kind, string ...$parts): string
    {
        return hash('sha256', $kind."\n".implode("\n", $parts));
    }

    /**
     * Formato em que o documento seria lido (pdf, docx, text ou standard), ou null quando não dá para ler.
     */
    public static function documentFormat(Document $d): ?string
    {
        if ($d->kind === 'LINK') {
            return null;
        }
        if ($d->kind === 'STANDARD' && ! Js::truthy($d->storageKey)) {
            return 'standard';
        }
        $mime = strtolower(trim(explode(';', (string) $d->mimeType)[0]));
        $ext = strtolower(pathinfo((string) $d->fileName, PATHINFO_EXTENSION));
        if ($mime === self::PDF || $ext === 'pdf') {
            return 'pdf';
        }
        if ($mime === self::DOCX || $ext === 'docx') {
            return 'docx';
        }
        if (in_array($mime, self::TEXT_TYPES, true) || in_array($ext, ['txt', 'md', 'csv', 'html', 'htm'], true)) {
            return 'text';
        }

        return null;
    }

    private static function date(?Carbon $d): string
    {
        return $d ? $d->copy()->setTimezone(self::TZ)->format('d/m/Y') : 'sem data';
    }

    /**
     * Texto limpo e cortado, com o aviso quando corta.
     *
     * @param  list<string>  $notes
     */
    private static function clip(string $text, int $max, string $what, array &$notes): string
    {
        if (mb_strlen($text) <= $max) {
            return $text;
        }
        $notes[] = "O texto d{$what} passou de ".number_format($max, 0, ',', '.').' caracteres e foi cortado: a análise considerou só o começo.';

        return mb_substr($text, 0, $max)."\n[texto cortado]";
    }

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    public function build(AiAnalysis $a): array
    {
        $blocked = $this->blockReason($a);
        if ($blocked !== null) {
            throw new AiAnalysisException($blocked);
        }

        return match ($a->kind) {
            'PUBLICATION' => $this->publication($a),
            'MATTER_SUMMARY' => $this->matterSummary($a),
            'MOVEMENT_CLIENT' => $this->movement($a),
            'DOCUMENT' => $this->document($a, false),
            'DOCUMENT_REVIEW' => $this->document($a, true),
            'DRAFT' => $this->draft($a),
            'CASE_LAW' => $this->caseLaw($a),
        };
    }

    /** O item foi marcado depois do pedido (segredo de justiça, cliente que não quer IA)? */
    private function blockReason(AiAnalysis $a): ?string
    {
        if (in_array($a->kind, ['DOCUMENT', 'DOCUMENT_REVIEW'], true)) {
            $d = Document::query()->where('id', $a->documentId)->first(['id', 'matterId', 'contactId']);

            return $d ? AiAnalysisGuard::reason($d->matterId, $d->contactId) : null;
        }
        if ($a->kind === 'PUBLICATION') {
            return AiAnalysisGuard::reason(Publication::query()->where('id', $a->publicationId)->value('matterId'));
        }

        return AiAnalysisGuard::reason($a->matterId);
    }

    private static function today(): string
    {
        return 'Hoje é '.Carbon::now(self::TZ)->format('d/m/Y').'.';
    }

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function publication(AiAnalysis $a): array
    {
        $p = Publication::query()->where('id', $a->publicationId)->where('status', '!=', 'EXCLUDED')->first();
        if (! $p) {
            throw new AiAnalysisException('A publicação foi excluída antes da análise.');
        }
        $notes = [];
        $text = self::clip(PublicationRules::stripHtml($p->content), self::MAX_PUBLICATION_CHARS, 'a publicação', $notes);
        $fromPublication = $p->source !== 'DJEN';
        $lines = [
            self::today(),
            '<publicacao>',
            'Data: '.self::date($p->publishedAt).($fromPublication ? ' (data da publicação, informada na importação)' : ' (data de disponibilização no DJEN; a publicação é o 1º dia útil seguinte)'),
            'Diário ou tribunal: '.($p->journal ?: 'não informado'),
            'Número do processo: '.(Js::truthy($p->cnjNumber) ? Validators::formatCnj((string) $p->cnjNumber) : 'não informado'),
            'Texto:',
            $text,
            '</publicacao>',
        ];
        if ($a->matterId) {
            $m = Matter::query()->where('id', $a->matterId)->whereNull('deletedAt')->first();
            if ($m) {
                $lines = [...$lines, '<processo>', ...$this->matterLines($m, false), '</processo>'];
            }
        }
        $suspension = Tenant::admin()->where('id', $a->tenantId)->value('deadlineRecessSuspension') ?? true;

        return [
            'content' => [['type' => 'text', 'text' => implode("\n", $lines)]],
            'meta' => ['notes' => $notes, 'publishedAt' => $p->publishedAt->toIso8601String(), 'fromPublication' => $fromPublication, 'suspension' => (bool) $suspension],
        ];
    }

    /**
     * Linhas do cadastro do processo; com $names, as partes vão com o nome (resumo, minuta, revisão); sem, só o papel do
     * cliente do escritório.
     *
     * @return list<string>
     */
    private function matterLines(Matter $m, bool $names): array
    {
        $parties = MatterParty::query()->where('matterId', $m->id)->with('contact:id,name')->get();
        $roleIds = $parties->pluck('roleId')->filter(Js::truthy(...))->values()->all();
        $roles = $roleIds !== [] ? StakeholderRole::query()->whereIn('id', $roleIds)->get()->keyBy('id') : collect();
        $courtRow = Js::truthy($m->courtId) ? Court::admin()->find($m->courtId) : null;
        $pole = static fn (?string $p) => match ($p) {
            'ACTIVE' => 'polo ativo', 'PASSIVE' => 'polo passivo', 'THIRD' => 'terceiro', default => 'polo não informado',
        };
        $court = implode(', ', array_filter([$m->courtDivision, $m->courtForum, $m->courtBranch, $courtRow?->code], Js::truthy(...)));
        $lines = array_values(array_filter([
            'Título: '.$m->title,
            'Tipo: '.($m->type === 'CASE' ? 'caso (sem processo judicial)' : 'processo judicial').'; situação: '.($m->status === 'CLOSED' ? 'encerrado' : 'ativo'),
            Js::truthy($m->cnjNumber) ? 'Número CNJ: '.Validators::formatCnj((string) $m->cnjNumber) : null,
            Js::truthy($m->actionType) ? 'Ação: '.$m->actionType : null,
            Js::truthy($m->subject) ? 'Assunto: '.$m->subject : null,
            $court !== '' ? 'Juízo: '.$court : null,
            Js::truthy($m->instance) ? 'Instância: '.$m->instance : null,
            $names && $m->distributedAt ? 'Distribuído em: '.self::date($m->distributedAt) : null,
            $names && $m->claimValue !== null ? 'Valor da causa: R$ '.number_format((float) $m->claimValue, 2, ',', '.') : null,
        ]));
        $people = [];
        foreach ($parties as $p) {
            /** @var MatterParty $p */
            $role = Js::truthy($p->roleId) ? $roles->get($p->roleId) : null;
            $side = $pole($p->pole ?? Matters::matterPartyPole($role?->name));
            if ($names) {
                $people[] = '- '.($p->contact?->name ?? 'Parte').' ('.implode(', ', array_filter([$role?->name, $side, $p->isClient ? 'cliente do escritório' : null])).')';
            } elseif ($p->isClient) {
                $people[] = '- Cliente do escritório: '.implode(', ', array_filter([$role?->name, $side]));
            }
        }
        if ($people !== []) {
            $lines = [...$lines, $names ? 'Partes:' : 'Papel do cliente:', ...$people];
        }

        return $lines;
    }

    private function activeMatter(?string $id, string $gone = 'O processo foi excluído antes da análise.'): Matter
    {
        $m = $id ? Matter::query()->where('id', $id)->whereNull('deletedAt')->first() : null;
        if (! $m) {
            throw new AiAnalysisException($gone);
        }

        return $m;
    }

    /**
     * Andamentos do mais recente ao mais antigo, até o limite de itens e de caracteres, com o aviso quando sobra.
     *
     * @param  list<string>  $notes
     * @return list<string>
     */
    private function movementLines(Matter $m, int $limit, int $itemChars, int $totalChars, array &$notes): array
    {
        $total = Movement::query()->where('matterId', $m->id)->count();
        $rows = Movement::query()->where('matterId', $m->id)->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')
            ->limit($limit)->get(['id', 'occurredAt', 'contentHtml', 'source']);
        $used = 0;
        $items = [];
        foreach ($rows as $mv) {
            $text = PublicationRules::stripHtml($mv->contentHtml);
            if (mb_strlen($text) > $itemChars) {
                $text = mb_substr($text, 0, $itemChars).' [cortado]';
            }
            if ($used + mb_strlen($text) > $totalChars) {
                break;
            }
            $used += mb_strlen($text);
            $origin = match ($mv->source) {
                'AUTOMATIC' => 'tribunal', 'PUBLICATION' => 'publicação', default => 'escritório',
            };
            $items[] = '['.self::date($mv->occurredAt)."] ($origin) $text";
        }
        if (count($items) < $total) {
            $notes[] = "O processo tem $total andamentos: a análise considerou os ".count($items).' mais recentes.';
        }

        return ["<andamentos total=\"$total\" enviados=\"".count($items).'">', ...($items ?: ['Nenhum andamento cadastrado.']), '</andamentos>'];
    }

    /**
     * Publicações vinculadas ao processo, das mais recentes, até o limite de itens e de caracteres.
     *
     * @param  list<string>  $notes
     * @return list<string>
     */
    private function publicationLines(Matter $m, int $limit, int $itemChars, int $totalChars, array &$notes): array
    {
        $total = Publication::query()->where('matterId', $m->id)->where('status', '!=', 'EXCLUDED')->count();
        $rows = Publication::query()->where('matterId', $m->id)->where('status', '!=', 'EXCLUDED')->orderByDesc('publishedAt')
            ->limit($limit)->get(['id', 'publishedAt', 'content', 'journal']);
        $used = 0;
        $items = [];
        foreach ($rows as $p) {
            $text = PublicationRules::stripHtml($p->content);
            $text = mb_strlen($text) > $itemChars ? mb_substr($text, 0, $itemChars).' [cortado]' : $text;
            if ($used + mb_strlen($text) > $totalChars) {
                break;
            }
            $used += mb_strlen($text);
            $items[] = '['.self::date($p->publishedAt).'] '.($p->journal ? "({$p->journal}) " : '').$text;
        }
        if (count($items) < $total) {
            $notes[] = "O processo tem $total publicações: a análise considerou as ".count($items).' mais recentes.';
        }

        return ["<publicacoes total=\"$total\" enviadas=\"".count($items).'">', ...($items ?: ['Nenhuma publicação vinculada.']), '</publicacoes>'];
    }

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function matterSummary(AiAnalysis $a): array
    {
        $m = $this->activeMatter($a->matterId);
        $notes = [];
        $lines = [
            self::today(),
            '<processo>', ...$this->matterLines($m, true), '</processo>',
            ...$this->movementLines($m, self::MAX_SUMMARY_MOVEMENTS, self::MAX_SUMMARY_MOVEMENT_CHARS, self::MAX_SUMMARY_CHARS, $notes),
            ...$this->publicationLines($m, self::MAX_SUMMARY_PUBLICATIONS, 3000, self::MAX_SUMMARY_PUBLICATION_CHARS, $notes),
        ];

        return ['content' => [['type' => 'text', 'text' => implode("\n", $lines)]], 'meta' => ['notes' => $notes]];
    }

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function movement(AiAnalysis $a): array
    {
        $mv = Movement::query()->where('id', $a->movementId)->first();
        $m = $mv ? Matter::query()->where('id', $mv->matterId)->whereNull('deletedAt')->first() : null;
        if (! $mv || ! $m) {
            throw new AiAnalysisException('O andamento foi excluído antes da análise.');
        }
        $notes = [];
        $text = self::clip(PublicationRules::stripHtml($mv->contentHtml), self::MAX_MOVEMENT_CHARS, 'o andamento', $notes);
        $lines = [
            self::today(),
            '<andamento>', 'Data: '.self::date($mv->occurredAt), 'Texto:', $text, '</andamento>',
            '<processo>', ...array_values(array_filter($this->matterLines($m, false), static fn (string $l) => ! str_starts_with($l, 'Título: '))), '</processo>',
        ];

        return ['content' => [['type' => 'text', 'text' => implode("\n", $lines)]], 'meta' => ['notes' => $notes]];
    }

    /**
     * Bloco de documento para a API: PDF (o Word passa a PDF pelo engine) ou texto, com as citações quando pedidas.
     *
     * As páginas (lidas do PDF ou estimadas no texto, {@see self::TEXT_PAGE_CHARS} caracteres por página) entram no
     * débito de créditos das tarefas cobradas por página.
     *
     * @param  list<string>  $notes
     * @return array{block: array<string, mixed>, bytes: int, pages: int}
     */
    private function documentBlock(Document $d, bool $citations, array &$notes): array
    {
        $format = self::documentFormat($d);
        $limits = $this->settings->get();
        $maxBytes = $limits['maxDocumentMb'] * 1024 * 1024;
        $title = mb_substr($d->description ?: ($d->fileName ?: 'Documento'), 0, 200);
        if ($format === null) {
            throw new AiAnalysisException("\"$title\": a IA lê PDF, Word (DOCX), texto e documentos criados no Orvya.");
        }
        if ($format === 'standard') {
            $text = self::clip(PublicationRules::stripHtml((string) $d->contentHtml), self::MAX_TEXT_DOCUMENT_CHARS, 'o documento', $notes);
            $source = ['type' => 'text', 'mediaType' => 'text/plain', 'data' => $text !== '' ? $text : '(documento vazio)'];
            $bytes = strlen($source['data']);
            $pages = self::textPages($source['data']);
        } else {
            if ((int) ($d->sizeBytes ?? 0) > $maxBytes) {
                throw new AiAnalysisException("\"$title\" tem mais de {$limits['maxDocumentMb']} MB, o limite da leitura com IA.");
            }
            try {
                $raw = $this->storage->getBuffer((string) $d->storageKey);
            } catch (Throwable) {
                throw new AiAnalysisException("O arquivo de \"$title\" não foi encontrado no armazenamento.");
            }
            if ($format === 'docx') {
                try {
                    $raw = $this->engine->docxToPdf($raw);
                } catch (Throwable) {
                    throw new AiAnalysisException("Não foi possível converter \"$title\" de Word para PDF agora. Tente de novo em alguns minutos.");
                }
                $format = 'pdf';
            }
            if ($format === 'pdf') {
                if (strlen($raw) > $maxBytes) {
                    throw new AiAnalysisException("\"$title\" tem mais de {$limits['maxDocumentMb']} MB, o limite da leitura com IA.");
                }
                $pages = self::pdfPages($raw);
                if ($pages !== null && $pages > $limits['maxDocumentPages']) {
                    throw new AiAnalysisException("\"$title\" tem $pages páginas; a leitura com IA aceita até {$limits['maxDocumentPages']}.");
                }
                $source = ['type' => 'base64', 'mediaType' => self::PDF, 'data' => base64_encode($raw)];
                $bytes = strlen($raw);
                // Sem a contagem no arquivo, estima pelo tamanho (cerca de 100 KB por página).
                $pages = $pages ?? max(1, (int) ceil($bytes / 102400));
            } else {
                $decoded = mb_convert_encoding($raw, 'UTF-8', mb_check_encoding($raw, 'UTF-8') ? 'UTF-8' : 'Windows-1252');
                $text = str_contains(strtolower((string) $d->mimeType), 'html') || preg_match('/\.html?$/i', (string) $d->fileName) ? PublicationRules::stripHtml($decoded) : trim($decoded);
                $text = self::clip($text, self::MAX_TEXT_DOCUMENT_CHARS, 'o documento', $notes);
                $source = ['type' => 'text', 'mediaType' => 'text/plain', 'data' => $text !== '' ? $text : '(documento vazio)'];
                $bytes = strlen($source['data']);
                $pages = self::textPages($source['data']);
            }
        }

        return ['block' => ['type' => 'document', 'source' => $source, 'title' => $title] + ($citations ? ['citations' => ['enabled' => true]] : []), 'bytes' => $bytes, 'pages' => $pages];
    }

    /** Leitura ($review = false) ou revisão de peça, com o trecho citado. @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function document(AiAnalysis $a, bool $review): array
    {
        $d = Document::query()->where('id', $a->documentId)->whereNull('deletedAt')->first();
        if (! $d) {
            throw new AiAnalysisException('O documento foi excluído antes da análise.');
        }
        $notes = [];
        $doc = $this->documentBlock($d, true, $notes);
        $title = $doc['block']['title'];
        $ask = [self::today().($review ? " Revise o documento \"$title\" e responda com as seções pedidas." : " Leia o documento \"$title\" e responda com as seções pedidas.")];
        if ($review && $a->matterId) {
            $m = Matter::query()->where('id', $a->matterId)->whereNull('deletedAt')->first();
            if ($m) {
                $ask = [...$ask, 'Dados do processo do documento, para conferir datas, valores e partes:', '<processo>', ...$this->matterLines($m, true), '</processo>'];
            }
        }

        return [
            'content' => [$doc['block'], ['type' => 'text', 'text' => implode("\n", $ask)]],
            'meta' => ['notes' => $notes, 'format' => $doc['block']['source']['type'] === 'base64' ? 'pdf' : 'text', 'pages' => $doc['pages']],
        ];
    }

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function draft(AiAnalysis $a): array
    {
        $m = $this->activeMatter($a->matterId);
        $o = is_array($a->options) ? $a->options : [];
        $type = (string) ($o['type'] ?? 'OUTRO');
        $label = AiPrompts::DRAFT_TYPES[$type] ?? AiPrompts::DRAFT_TYPES['OUTRO'];
        $notes = [];
        $blocks = [];
        $bytes = 0;
        $skipped = [];
        foreach (array_slice(array_values(array_filter((array) ($o['documentIds'] ?? []), 'is_string')), 0, self::MAX_DRAFT_DOCUMENTS) as $id) {
            $d = Document::query()->where('id', $id)->whereNull('deletedAt')->first();
            if (! $d) {
                continue;
            }
            $doc = $this->documentBlock($d, false, $notes);
            if ($bytes + $doc['bytes'] > self::MAX_DRAFT_BYTES) {
                $skipped[] = $doc['block']['title'];

                continue;
            }
            $bytes += $doc['bytes'];
            $blocks[] = $doc['block'];
        }
        if ($skipped !== []) {
            $notes[] = 'Os documentos passaram do tamanho total aceito; ficaram de fora: '.implode(', ', $skipped).'.';
        }
        $office = Tenant::admin()->where('id', $a->tenantId)->first(['name', 'oabNumber']);
        $lawyer = $a->requestedById ? User::admin()->where('id', $a->requestedById)->value('name') : null;
        $lines = [
            self::today(),
            '<pedido>',
            "Tipo de documento: $label",
            'Orientações do advogado:',
            trim((string) ($o['instructions'] ?? '')) !== '' ? trim((string) $o['instructions']) : '(sem orientações: siga o tipo de documento e os dados do processo)',
            '</pedido>',
            '<escritorio>',
            'Escritório: '.($office?->name ?? 'não informado').(Js::truthy($office?->oabNumber) ? ' (OAB '.$office->oabNumber.')' : ''),
            'Advogado que pediu a minuta: '.($lawyer ?? 'não informado').' (OAB do advogado: [preencher])',
            '</escritorio>',
            '<processo>', ...$this->matterLines($m, true), '</processo>',
            ...$this->movementLines($m, self::MAX_DRAFT_MOVEMENTS, self::MAX_DRAFT_MOVEMENT_CHARS, self::MAX_DRAFT_CHARS, $notes),
            ...$this->publicationLines($m, self::MAX_DRAFT_PUBLICATIONS, 2000, 15000, $notes),
        ];
        $templateId = $o['templateId'] ?? null;
        if (is_string($templateId) && $templateId !== '') {
            $t = DocumentTemplate::query()->where('id', $templateId)->first(['id', 'title', 'contentHtml']);
            $text = $t ? PublicationRules::stripHtml((string) $t->contentHtml) : '';
            if ($text !== '') {
                $lines = [...$lines, "<modelo_do_escritorio titulo=\"{$t->title}\">", self::clip($text, self::MAX_TEMPLATE_CHARS, 'o modelo', $notes), '</modelo_do_escritorio>'];
            } elseif ($t) {
                $notes[] = "O modelo \"{$t->title}\" é um arquivo Word sem texto no Orvya: a minuta seguiu a estrutura usual do tipo de documento.";
            }
        }
        if ($blocks !== []) {
            $lines[] = 'Os documentos anexados acima são do processo: use os fatos e os precedentes que estiverem neles.';
        }

        return ['content' => [...$blocks, ['type' => 'text', 'text' => implode("\n", $lines)]], 'meta' => ['notes' => $notes, 'typeLabel' => $label]];
    }

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function caseLaw(AiAnalysis $a): array
    {
        $m = $this->activeMatter($a->matterId);
        $o = is_array($a->options) ? $a->options : [];
        // Só o tema do processo: título (com as partes), número e nomes ficam fora, porque viram termos de busca.
        $context = array_values(array_filter($this->matterLines($m, false), static fn (string $l) => ! str_starts_with($l, 'Título: ') && ! str_starts_with($l, 'Número CNJ: ')));
        $lines = [
            self::today(),
            '<pergunta>', trim((string) ($o['question'] ?? '')), '</pergunta>',
            '<tema_do_processo>', ...$context, '</tema_do_processo>',
        ];

        return ['content' => [['type' => 'text', 'text' => implode("\n", $lines)]], 'meta' => ['notes' => []]];
    }

    /** Número de páginas de um PDF pelo dicionário raiz (/Type /Pages … /Count N); null quando não dá para saber. */
    /** Caracteres de uma página de texto, para estimar as páginas de um documento sem PDF. */
    public const TEXT_PAGE_CHARS = 3000;

    public static function textPages(string $text): int
    {
        return max(1, (int) ceil(mb_strlen($text) / self::TEXT_PAGE_CHARS));
    }

    public static function pdfPages(string $bytes): ?int
    {
        if (! preg_match_all('/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/s', $bytes, $m)) {
            return null;
        }
        $counts = array_map('intval', array_filter([...$m[1], ...$m[2]], static fn ($v) => $v !== ''));

        return $counts ? max($counts) : null;
    }
}
