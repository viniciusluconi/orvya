<?php

namespace App\Modules\AiAnalysis;

use App\Core\Services\StorageService;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\AiAnalysis;
use App\Models\Court;
use App\Models\Document;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Modules\Documents\DocumentEngine;
use App\Modules\Publications\PublicationRules;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Entrada de cada análise: os dados do item em texto (publicação, processo com andamentos e publicações, andamento) ou
 * o documento (PDF, Word convertido em PDF pelo engine, ou texto), com os cortes de tamanho avisados no resultado.
 *
 * Roda no job, no contexto do escritório e sem o vínculo de quem pediu: o pedido já conferiu que a pessoa vê o item. O
 * processo de uma publicação só entra quando a análise foi gravada com ele (a pessoa também o via).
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
     * Formato em que o documento seria lido (pdf, docx ou text), ou null quando não dá para ler.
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
        return match ($a->kind) {
            'PUBLICATION' => $this->publication($a),
            'MATTER_SUMMARY' => $this->matterSummary($a),
            'MOVEMENT_CLIENT' => $this->movement($a),
            'DOCUMENT' => $this->document($a),
        };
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
     * Linhas do cadastro do processo; com $names, as partes vão com o nome (o resumo do processo); sem, só o papel do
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
        $court = implode(', ', array_filter([$m->courtDivision, $m->courtForum, $m->courtBranch, $courtRow?->name], Js::truthy(...)));
        $lines = array_values(array_filter([
            'Título: '.$m->title,
            'Tipo: '.($m->type === 'CASE' ? 'caso (sem processo judicial)' : 'processo judicial').'; situação: '.($m->status === 'CLOSED' ? 'encerrado' : 'ativo'),
            Js::truthy($m->cnjNumber) ? 'Número CNJ: '.Validators::formatCnj((string) $m->cnjNumber) : null,
            Js::truthy($m->actionType) ? 'Ação: '.$m->actionType : null,
            Js::truthy($m->subject) ? 'Assunto: '.$m->subject : null,
            $court !== '' ? 'Juízo: '.$court : null,
            Js::truthy($m->instance) ? 'Instância: '.$m->instance : null,
            $names && $m->distributedAt ? 'Distribuído em: '.self::date($m->distributedAt) : null,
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

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function matterSummary(AiAnalysis $a): array
    {
        $m = Matter::query()->where('id', $a->matterId)->whereNull('deletedAt')->first();
        if (! $m) {
            throw new AiAnalysisException('O processo foi excluído antes da análise.');
        }
        $notes = [];
        $total = Movement::query()->where('matterId', $m->id)->count();
        $movements = Movement::query()->where('matterId', $m->id)->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')
            ->limit(self::MAX_SUMMARY_MOVEMENTS)->get(['id', 'occurredAt', 'contentHtml', 'source']);
        $used = 0;
        $sent = 0;
        $items = [];
        foreach ($movements as $mv) {
            $text = PublicationRules::stripHtml($mv->contentHtml);
            if (mb_strlen($text) > self::MAX_SUMMARY_MOVEMENT_CHARS) {
                $text = mb_substr($text, 0, self::MAX_SUMMARY_MOVEMENT_CHARS).' [cortado]';
            }
            if ($used + mb_strlen($text) > self::MAX_SUMMARY_CHARS) {
                break;
            }
            $used += mb_strlen($text);
            $sent++;
            $origin = match ($mv->source) {
                'AUTOMATIC' => 'tribunal', 'PUBLICATION' => 'publicação', default => 'escritório',
            };
            $items[] = '['.self::date($mv->occurredAt)."] ($origin) $text";
        }
        if ($sent < $total) {
            $notes[] = "O processo tem $total andamentos: a análise considerou os $sent mais recentes.";
        }
        $pubTotal = Publication::query()->where('matterId', $m->id)->where('status', '!=', 'EXCLUDED')->count();
        $publications = Publication::query()->where('matterId', $m->id)->where('status', '!=', 'EXCLUDED')->orderByDesc('publishedAt')
            ->limit(self::MAX_SUMMARY_PUBLICATIONS)->get(['id', 'publishedAt', 'content', 'journal']);
        $pubUsed = 0;
        $pubSent = 0;
        $pubs = [];
        foreach ($publications as $p) {
            $text = PublicationRules::stripHtml($p->content);
            $text = mb_strlen($text) > 3000 ? mb_substr($text, 0, 3000).' [cortado]' : $text;
            if ($pubUsed + mb_strlen($text) > self::MAX_SUMMARY_PUBLICATION_CHARS) {
                break;
            }
            $pubUsed += mb_strlen($text);
            $pubSent++;
            $pubs[] = '['.self::date($p->publishedAt).'] '.($p->journal ? "({$p->journal}) " : '').$text;
        }
        if ($pubSent < $pubTotal) {
            $notes[] = "O processo tem $pubTotal publicações: a análise considerou as $pubSent mais recentes.";
        }
        $lines = [
            self::today(),
            '<processo>', ...$this->matterLines($m, true), '</processo>',
            "<andamentos total=\"$total\" enviados=\"$sent\">", ...($items ?: ['Nenhum andamento cadastrado.']), '</andamentos>',
            "<publicacoes total=\"$pubTotal\" enviadas=\"$pubSent\">", ...($pubs ?: ['Nenhuma publicação vinculada.']), '</publicacoes>',
        ];

        return ['content' => [['type' => 'text', 'text' => implode("\n", $lines)]], 'meta' => ['notes' => $notes, 'movements' => $total, 'movementsSent' => $sent]];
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

    /** @return array{content: list<array<string, mixed>>, meta: array<string, mixed>} */
    private function document(AiAnalysis $a): array
    {
        $d = Document::query()->where('id', $a->documentId)->whereNull('deletedAt')->first();
        if (! $d) {
            throw new AiAnalysisException('O documento foi excluído antes da análise.');
        }
        $format = self::documentFormat($d);
        $limits = $this->settings->get();
        $maxBytes = $limits['maxDocumentMb'] * 1024 * 1024;
        $notes = [];
        $title = mb_substr($d->description ?: ($d->fileName ?: 'Documento'), 0, 200);
        if ($format === 'standard') {
            $text = self::clip(PublicationRules::stripHtml((string) $d->contentHtml), self::MAX_TEXT_DOCUMENT_CHARS, 'o documento', $notes);
            $source = ['type' => 'text', 'mediaType' => 'text/plain', 'data' => $text !== '' ? $text : '(documento vazio)'];
        } elseif ($format !== null) {
            if ((int) ($d->sizeBytes ?? 0) > $maxBytes) {
                throw new AiAnalysisException("O documento tem mais de {$limits['maxDocumentMb']} MB, o limite da leitura com IA.");
            }
            try {
                $bytes = $this->storage->getBuffer((string) $d->storageKey);
            } catch (Throwable) {
                throw new AiAnalysisException('O arquivo do documento não foi encontrado no armazenamento.');
            }
            if ($format === 'docx') {
                try {
                    $bytes = $this->engine->docxToPdf($bytes);
                } catch (Throwable) {
                    throw new AiAnalysisException('Não foi possível converter o documento Word para PDF agora. Tente de novo em alguns minutos.');
                }
                $format = 'pdf';
            }
            if ($format === 'pdf') {
                if (strlen($bytes) > $maxBytes) {
                    throw new AiAnalysisException("O documento tem mais de {$limits['maxDocumentMb']} MB, o limite da leitura com IA.");
                }
                $pages = self::pdfPages($bytes);
                if ($pages !== null && $pages > $limits['maxDocumentPages']) {
                    throw new AiAnalysisException("O documento tem $pages páginas; a leitura com IA aceita até {$limits['maxDocumentPages']}.");
                }
                $source = ['type' => 'base64', 'mediaType' => self::PDF, 'data' => base64_encode($bytes)];
            } else {
                $raw = mb_convert_encoding($bytes, 'UTF-8', mb_check_encoding($bytes, 'UTF-8') ? 'UTF-8' : 'Windows-1252');
                $text = str_contains(strtolower((string) $d->mimeType), 'html') || preg_match('/\.html?$/i', (string) $d->fileName) ? PublicationRules::stripHtml($raw) : trim($raw);
                $text = self::clip($text, self::MAX_TEXT_DOCUMENT_CHARS, 'o documento', $notes);
                $source = ['type' => 'text', 'mediaType' => 'text/plain', 'data' => $text !== '' ? $text : '(documento vazio)'];
            }
        } else {
            throw new AiAnalysisException('A leitura com IA aceita PDF, Word (DOCX), texto e documentos criados no Orvya.');
        }

        return [
            'content' => [
                ['type' => 'document', 'source' => $source, 'title' => $title, 'citations' => ['enabled' => true]],
                ['type' => 'text', 'text' => self::today()." Leia o documento \"$title\" e responda com as seções pedidas."],
            ],
            'meta' => ['notes' => $notes, 'format' => $source['type'] === 'base64' ? 'pdf' : 'text'],
        ];
    }

    /** Número de páginas de um PDF pelo dicionário raiz (/Type /Pages … /Count N); null quando não dá para saber. */
    public static function pdfPages(string $bytes): ?int
    {
        if (! preg_match_all('/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/s', $bytes, $m)) {
            return null;
        }
        $counts = array_map('intval', array_filter([...$m[1], ...$m[2]], static fn ($v) => $v !== ''));

        return $counts ? max($counts) : null;
    }
}
