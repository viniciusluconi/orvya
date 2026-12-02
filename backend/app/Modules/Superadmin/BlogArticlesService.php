<?php

namespace App\Modules\Superadmin;

use App\Core\Errors\Errors;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Artigos do blog do site da marca (`brand.links.site`) para as Novidades do Super Admin: a lista sai das páginas do
 * blog (/blog/, /blog/page/2/…), com título, resumo e categoria; a imagem e a data saem da página do artigo escolhido.
 * Só lê o site da marca, nunca um endereço vindo de fora.
 */
class BlogArticlesService
{
    /** Páginas do blog lidas para a lista (9 artigos por página). */
    private const PAGES = 6;

    private const TTL = 900;

    /** @return list<array{url: string, title: string, excerpt: string, category: string}> */
    public function list(): array
    {
        return Cache::remember('sa:blog:articles', self::TTL, function () {
            $site = $this->site();
            $articles = [];
            for ($page = 1; $page <= self::PAGES; $page++) {
                $html = $this->fetch($site.($page === 1 ? '/blog/' : "/blog/page/$page/"));
                $found = $html === null ? [] : $this->parseIndex($html, $site);
                if (! $found) {
                    break;
                }
                foreach ($found as $article) {
                    $articles[$article['url']] ??= $article;
                }
            }

            return array_values($articles);
        });
    }

    /** @return array{url: string, title: string, excerpt: string, imageUrl: string, publishedAt: string|null} */
    public function article(string $url): array
    {
        $site = $this->site();
        $path = $this->blogPath($url, $site);
        $html = $this->fetch($site.$path);
        if ($html === null) {
            throw Errors::notFound('Artigo não encontrado no blog.');
        }
        $xpath = $this->xpath($html);
        $meta = fn (string $query) => trim((string) ($xpath->query($query)->item(0)?->nodeValue ?? ''));
        $title = trim((string) ($xpath->query('//h1')->item(0)?->textContent ?? ''));
        if ($title === '') {
            $title = (string) preg_replace('/\s*\|\s*Orvya$/u', '', $meta('//meta[@property="og:title"]/@content'));
        }

        return [
            'url' => $site.$path,
            'title' => $this->squash($title),
            'excerpt' => $this->squash($meta('//meta[@name="description"]/@content')),
            'imageUrl' => $this->cover($xpath, $site) ?? $this->absolute($meta('//meta[@property="og:image"]/@content'), $site) ?? '',
            'publishedAt' => $meta('//meta[@property="article:published_time"]/@content') ?: null,
        ];
    }

    /** Primeira imagem horizontal do texto do artigo (ícones, SVG e retratos, como telas de celular, ficam de fora). */
    private function cover(\DOMXPath $xpath, string $site): ?string
    {
        foreach ($xpath->query('//article//img') as $img) {
            /** @var \DOMElement $img */
            $src = trim($img->getAttribute('src'));
            if ($src === '' || str_starts_with($src, 'data:') || preg_match('/\.svg(\?|$)/i', $src)) {
                continue;
            }
            $width = (int) $img->getAttribute('width');
            $height = (int) $img->getAttribute('height');
            if ($width && $height && $width < $height) {
                continue;
            }

            return $this->absolute($src, $site);
        }

        return null;
    }

    /** @return list<array{url: string, title: string, excerpt: string, category: string}> */
    private function parseIndex(string $html, string $site): array
    {
        $xpath = $this->xpath($html);
        $out = [];
        foreach ($xpath->query('//a[starts-with(@href, "/blog/")][.//h3]') as $link) {
            /** @var \DOMElement $link */
            $path = $link->getAttribute('href');
            if (! preg_match('#^/blog/[a-z0-9-]+/$#', $path) || preg_match('#^/blog/(category|page)/#', $path)) {
                continue;
            }
            $text = fn (string $query) => $this->squash((string) ($xpath->query($query, $link)->item(0)?->textContent ?? ''));
            $title = $text('.//h3');
            if ($title === '') {
                continue;
            }
            $out[] = ['url' => $site.$path, 'title' => $title, 'excerpt' => $text('.//p'), 'category' => $text('.//*[contains(@class, "meta-label")]')];
        }

        return $out;
    }

    /** Caminho "/blog/<artigo>/" de um endereço do blog do site; qualquer outro endereço é recusado. */
    private function blogPath(string $url, string $site): string
    {
        $parts = parse_url(trim($url));
        $host = parse_url($site, PHP_URL_HOST);
        $path = rtrim((string) ($parts['path'] ?? ''), '/').'/';
        if (! is_array($parts) || strcasecmp((string) ($parts['host'] ?? $host), (string) $host) !== 0
            || ! preg_match('#^/blog/[a-z0-9-]+/$#', $path) || preg_match('#^/blog/(category|page)/#', $path)) {
            throw Errors::field('url', 'Escolha um artigo do blog do site.');
        }

        return $path;
    }

    private function site(): string
    {
        return rtrim((string) config('brand.links.site'), '/');
    }

    private function fetch(string $url): ?string
    {
        try {
            $response = Http::timeout(8)->withHeaders(['User-Agent' => 'OrvyaBot/1.0', 'Accept' => 'text/html'])->get($url);
        } catch (\Throwable) {
            return null;
        }

        return $response->successful() ? $response->body() : null;
    }

    private function xpath(string $html): \DOMXPath
    {
        $doc = new \DOMDocument;
        $previous = libxml_use_internal_errors(true);
        $doc->loadHTML('<?xml encoding="utf-8"?>'.$html, LIBXML_NONET | LIBXML_NOWARNING | LIBXML_NOERROR);
        libxml_clear_errors();
        libxml_use_internal_errors($previous);

        return new \DOMXPath($doc);
    }

    private function absolute(string $src, string $site): ?string
    {
        if ($src === '') {
            return null;
        }
        if (preg_match('#^https://#i', $src)) {
            return $src;
        }

        return str_starts_with($src, '/') && ! str_starts_with($src, '//') ? $site.$src : null;
    }

    private function squash(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', html_entity_decode($text, ENT_QUOTES | ENT_HTML5, 'UTF-8')));
    }
}
