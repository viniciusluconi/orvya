<?php

namespace App\Modules\Captain\Knowledge;

use App\Core\Errors\Errors;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Models\CaptainDocument;
use App\Modules\Captain\Office\OfficeChatAttachments;
use DOMDocument;
use DOMNode;
use DOMText;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * De onde vem o conteúdo de um documento da base: a página da web (URL), o arquivo guardado (UPLOAD) ou o texto colado
 * (TEXT).
 *
 * O Chatwoot roda um crawler próprio (`SinglePageFetcher` com Firecrawl ou o rastreador simples) e espera texto para
 * gerar as FAQs. Aqui o equivalente da stack é mais curto: página da web vira texto com o DOM que já vem no PHP, e
 * **PDF vai direto ao Claude como anexo**, do mesmo jeito que o chat do Assistente já manda PDF (
 * {@see OfficeChatAttachments}). Isso evita um extrator de PDF só para esta etapa e lê
 * também o PDF digitalizado, que extrator de texto não lê.
 */
class DocumentSource
{
    /** Teto do texto guardado, como o `content` do Chatwoot. */
    public const MAX_CONTENT = 200_000;

    public const UPLOAD_TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/xml', 'application/xml'];

    public const UPLOAD_PDF_TYPE = 'application/pdf';

    public const MAX_UPLOAD = 10 * 1024 * 1024;

    /** Tempo de espera da página e teto do corpo baixado. */
    private const FETCH_TIMEOUT = 20;

    private const MAX_DOWNLOAD = 5 * 1024 * 1024;

    /** Tags cujo texto não é conteúdo da página. */
    private const DROP_TAGS = ['script', 'style', 'noscript', 'nav', 'header', 'footer', 'aside', 'form', 'svg', 'iframe', 'template'];

    /** Tags que terminam um parágrafo no texto extraído. */
    private const BLOCK_TAGS = ['p', 'div', 'section', 'article', 'br', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'td', 'th'];

    public function __construct(private StorageService $storage) {}

    /**
     * O conteúdo do documento para a geração das FAQs: o texto e, quando for PDF, o anexo que vai ao modelo.
     *
     * @return array{text: string, attachments: list<array{name: string, mime: string, bytes: string}>}
     */
    public function read(CaptainDocument $d): array
    {
        return match ($d->kind) {
            'TEXT' => ['text' => $d->content, 'attachments' => []],
            'URL' => ['text' => $this->fetchUrl((string) $d->sourceUrl), 'attachments' => []],
            'UPLOAD' => $this->readUpload($d),
            default => throw Errors::rule('CAPTAIN_DOCUMENT_KIND', 'Tipo de documento desconhecido.'),
        };
    }

    /**
     * @return array{text: string, attachments: list<array{name: string, mime: string, bytes: string}>}
     */
    private function readUpload(CaptainDocument $d): array
    {
        $key = (string) $d->storageKey;
        try {
            $bytes = Crypto::decryptBuffer($this->storage->getBuffer($key));
        } catch (Throwable $e) {
            Log::warning('Assistente: o arquivo do documento não pôde ser lido', ['documento' => $d->id, 'mensagem' => $e->getMessage()]);
            throw Errors::upstream('Não foi possível ler o arquivo do documento. Envie-o de novo.');
        }
        if ($d->mimeType === self::UPLOAD_PDF_TYPE) {
            // O PDF vai inteiro ao modelo; o texto guardado é só o nome, para a tela.
            return ['text' => '', 'attachments' => [['name' => $d->title, 'mime' => self::UPLOAD_PDF_TYPE, 'bytes' => $bytes]]];
        }

        return ['text' => self::cut(mb_convert_encoding($bytes, 'UTF-8', 'UTF-8')), 'attachments' => []];
    }

    /** Baixa a página e devolve o texto. */
    public function fetchUrl(string $url): string
    {
        self::assertPublicHttpUrl($url);
        try {
            $r = Http::timeout(self::FETCH_TIMEOUT)
                ->withHeaders(['Accept' => 'text/html,text/plain;q=0.9', 'User-Agent' => 'Orvya-Captain/1.0'])
                ->withOptions(['allow_redirects' => ['max' => 3, 'strict' => true, 'referer' => false, 'protocols' => ['http', 'https']]])
                ->get($url);
        } catch (Throwable $e) {
            Log::warning('Assistente: a página da base de conhecimento não abriu', ['endereco' => $url, 'mensagem' => $e->getMessage()]);
            throw Errors::upstream('Não foi possível abrir o endereço. Confira se a página está no ar e tente de novo.');
        }
        if (! $r->successful()) {
            throw Errors::upstream(match (true) {
                in_array($r->status(), [404, 410], true) => 'A página não existe mais nesse endereço. Confira o endereço.',
                in_array($r->status(), [401, 403], true) => 'A página não permite a leitura por outros sistemas. Cole o texto dela.',
                default => 'A página não abriu agora. Tente de novo mais tarde.',
            });
        }
        $body = $r->body();
        if (strlen($body) > self::MAX_DOWNLOAD) {
            $body = substr($body, 0, self::MAX_DOWNLOAD);
        }
        $type = strtolower((string) $r->header('Content-Type'));
        $text = str_contains($type, 'text/html') || str_contains($type, 'application/xhtml')
            ? self::htmlToText($body)
            : trim(mb_convert_encoding($body, 'UTF-8', 'UTF-8'));
        if ($text === '') {
            throw Errors::rule('CAPTAIN_DOCUMENT_EMPTY', 'Não foi encontrado texto nesse endereço. Confira o endereço ou cole o texto.');
        }

        return self::cut($text);
    }

    /**
     * O endereço precisa ser http(s), com nome de domínio e resolver para um IP público.
     *
     * Quem digita o endereço é o escritório e quem busca é o servidor: sem esta conferência o campo viraria uma forma
     * de ler o que só a rede interna alcança (o metadata da nuvem, o Redis, o próprio Orvya). Por isso o nome é
     * resolvido aqui e os endereços reservados são recusados.
     */
    public static function assertPublicHttpUrl(string $url): void
    {
        $parts = parse_url($url);
        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $host = strtolower((string) ($parts['host'] ?? ''));
        if (! in_array($scheme, ['http', 'https'], true) || $host === '') {
            throw Errors::field('sourceUrl', 'Informe um endereço começando por http:// ou https://.');
        }
        if (filter_var($host, FILTER_VALIDATE_IP) !== false || ! str_contains($host, '.')) {
            throw Errors::field('sourceUrl', 'Informe o endereço público de uma página da web.');
        }
        $addresses = array_merge(gethostbynamel($host) ?: [], self::ipv6Of($host));
        if ($addresses === []) {
            throw Errors::field('sourceUrl', 'Não foi possível encontrar esse endereço na internet.');
        }
        foreach ($addresses as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
                throw Errors::field('sourceUrl', 'Informe o endereço público de uma página da web.');
            }
        }
    }

    /** @return list<string> */
    private static function ipv6Of(string $host): array
    {
        $records = @dns_get_record($host, DNS_AAAA) ?: [];

        return array_values(array_filter(array_map(static fn (array $r) => (string) ($r['ipv6'] ?? ''), $records)));
    }

    /** Texto de uma página HTML, sem menu, script nem rodapé. */
    public static function htmlToText(string $html): string
    {
        $doc = new DOMDocument;
        $previous = libxml_use_internal_errors(true);
        $loaded = $doc->loadHTML('<?xml encoding="UTF-8">'.$html, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
        libxml_clear_errors();
        libxml_use_internal_errors($previous);
        if (! $loaded) {
            return '';
        }
        $pieces = [];
        self::walk($doc, $pieces);
        $text = implode('', $pieces);
        $text = preg_replace('/[ \t\x{00A0}]+/u', ' ', $text) ?? $text;
        $text = preg_replace('/ ?\n ?/', "\n", $text) ?? $text;
        $text = preg_replace('/\n{3,}/', "\n\n", $text) ?? $text;

        return trim($text);
    }

    /** @param list<string> $pieces */
    private static function walk(DOMNode $node, array &$pieces): void
    {
        $name = strtolower($node->nodeName);
        if (in_array($name, self::DROP_TAGS, true)) {
            return;
        }
        if ($node instanceof DOMText) {
            $pieces[] = $node->nodeValue ?? '';

            return;
        }
        foreach ($node->childNodes as $child) {
            self::walk($child, $pieces);
        }
        if (in_array($name, self::BLOCK_TAGS, true)) {
            $pieces[] = "\n";
        }
    }

    public static function cut(string $text): string
    {
        $text = trim($text);

        return mb_strlen($text) > self::MAX_CONTENT ? mb_substr($text, 0, self::MAX_CONTENT) : $text;
    }
}
