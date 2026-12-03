<?php

namespace App\Modules\Captain;

use App\Models\CaptainDocument;
use App\Models\CaptainResponse;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Base de conhecimento do Captain: os FAQs aprovados e os documentos prontos do assistente, com a busca de texto do
 * PostgreSQL em português (índices GIN da migration). Faz o papel do `faq_lookup` do Chatwoot, que lá usa embeddings;
 * aqui a busca é por termos (qualquer termo, ordenado pela relevância), sem serviço de vetores.
 */
class CaptainKnowledge
{
    public const MAX_RESULTS = 5;

    public const SNIPPET_CHARS = 1200;

    public const MAX_DOCUMENT_CHARS = 200_000;

    /** Termos da pergunta para o to_tsquery (só letras e números, sem operadores). */
    public static function tsquery(string $q): ?string
    {
        preg_match_all('/[\p{L}\p{N}]{2,}/u', mb_strtolower($q), $m);
        $terms = array_slice(array_values(array_unique($m[0])), 0, 12);

        return $terms ? implode(' | ', array_map(static fn ($t) => $t.':*', $terms)) : null;
    }

    /**
     * @return list<array{type: 'faq'|'document', id: string, title: string, text: string, url: string|null}>
     */
    public function search(string $assistantId, string $query, int $limit = self::MAX_RESULTS): array
    {
        $ts = self::tsquery($query);
        if ($ts === null) {
            return [];
        }
        $out = [];
        try {
            $faqs = CaptainResponse::admin()->where('assistantId', $assistantId)->where('status', 'approved')
                ->whereRaw("to_tsvector('portuguese', \"question\" || ' ' || \"answer\") @@ to_tsquery('portuguese', ?)", [$ts])
                ->orderByRaw("ts_rank(to_tsvector('portuguese', \"question\" || ' ' || \"answer\"), to_tsquery('portuguese', ?)) DESC", [$ts])
                ->limit($limit)->get(['id', 'question', 'answer']);
            foreach ($faqs as $f) {
                $out[] = ['type' => 'faq', 'id' => $f->id, 'title' => $f->question, 'text' => mb_substr($f->answer, 0, self::SNIPPET_CHARS), 'url' => null];
            }
            $docs = DB::connection('admin')->select(
                "SELECT \"id\", \"title\", \"sourceUrl\", ts_headline('portuguese', \"content\", to_tsquery('portuguese', ?), 'MaxFragments=3, MaxWords=60, MinWords=20, FragmentDelimiter=\" … \"') AS snippet
                   FROM \"CaptainDocument\"
                  WHERE \"assistantId\" = ? AND \"status\" = 'ready' AND to_tsvector('portuguese', \"title\" || ' ' || \"content\") @@ to_tsquery('portuguese', ?)
                  ORDER BY ts_rank(to_tsvector('portuguese', \"title\" || ' ' || \"content\"), to_tsquery('portuguese', ?)) DESC
                  LIMIT ?",
                [$ts, $assistantId, $ts, $ts, max(1, $limit - count($out))],
            );
            foreach ($docs as $d) {
                $out[] = ['type' => 'document', 'id' => $d->id, 'title' => $d->title, 'text' => mb_substr(strip_tags((string) $d->snippet), 0, self::SNIPPET_CHARS), 'url' => $d->sourceUrl];
            }
        } catch (Throwable) {
            return [];
        }

        return array_slice($out, 0, $limit);
    }

    /** Texto da ferramenta `faq_lookup` para o agente. */
    public function lookupText(string $assistantId, string $query): string
    {
        $hits = $this->search($assistantId, $query);
        if ($hits === []) {
            return 'No relevant information found for: '.mb_substr($query, 0, 200);
        }
        $parts = [];
        foreach ($hits as $i => $h) {
            $parts[] = '['.($i + 1).'] '.($h['type'] === 'faq' ? 'Question: '.$h['title']."\nAnswer: " : 'Document: '.$h['title']."\nExcerpt: ").$h['text'];
        }

        return implode("\n\n", $parts);
    }

    /** Texto de uma página HTML (sem scripts, estilos e navegação), até MAX_DOCUMENT_CHARS. */
    public static function htmlToText(string $html): array
    {
        $title = preg_match('/<title[^>]*>(.*?)<\/title>/is', $html, $m) ? trim(html_entity_decode(strip_tags($m[1]), ENT_QUOTES | ENT_HTML5)) : '';
        $html = (string) preg_replace('/<(script|style|noscript|svg|nav|footer|header|form)\b[^>]*>.*?<\/\1>/is', ' ', $html);
        $html = (string) preg_replace('/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/i', "\n", $html);
        $text = html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5);
        $text = trim((string) preg_replace(["/[ \t\x{00A0}]+/u", "/\n\s*\n+/"], [' ', "\n\n"], $text));

        return [mb_substr($title, 0, 200), mb_substr($text, 0, self::MAX_DOCUMENT_CHARS)];
    }

    /** Job `captain.document`: baixa a página do documento cadastrado por URL. */
    public function fetchJob(string $documentId): string
    {
        $doc = CaptainDocument::admin()->where('id', $documentId)->first();
        if (! $doc || ! $doc->sourceUrl) {
            return 'SKIPPED';
        }
        try {
            $res = OutboundUrl::client($doc->sourceUrl, 20)->get($doc->sourceUrl);
            if (! $res->successful()) {
                throw new \RuntimeException('A página respondeu '.$res->status().'.');
            }
            $body = substr($res->body(), 0, OutboundUrl::MAX_BYTES);
            $type = strtolower((string) $res->header('Content-Type'));
            [$title, $text] = str_contains($type, 'html') ? self::htmlToText($body) : ['', mb_substr(trim($body), 0, self::MAX_DOCUMENT_CHARS)];
            if ($text === '') {
                throw new \RuntimeException('A página não tem texto.');
            }
            $doc->update(['content' => $text, 'title' => $doc->title !== '' && $doc->title !== $doc->sourceUrl ? $doc->title : ($title ?: $doc->sourceUrl), 'status' => 'ready', 'error' => null]);

            return 'READY';
        } catch (Throwable $e) {
            $doc->update(['status' => 'failed', 'error' => mb_substr($e->getMessage(), 0, 300)]);

            return 'FAILED';
        }
    }
}
