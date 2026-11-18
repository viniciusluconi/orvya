<?php

namespace App\Modules\Marketing;

use App\Core\Database\Db;
use App\Core\Services\RateLimitService;
use App\Core\Shared\Origin;
use Illuminate\Support\Carbon;

/**
 * Visitas e cliques nos botões do site, somados por dia (fuso de Brasília). Nada identifica a pessoa: não há IP,
 * navegador nem identificador gravados; o IP só entra, por alguns minutos, no contador do limite de taxa (Redis).
 * Robôs e prévias de link (buscadores, redes sociais, monitores) são descartados antes de contar.
 */
class SiteHitsService
{
    /** Navegadores automatizados, prévias de link e clientes HTTP. */
    private const BOT_RE = '/bot\b|bot\/|crawl|spider|slurp|mediapartners|adsbot|bingpreview|facebookexternalhit|facebot|meta-externalagent|whatsapp|telegrambot|slackbot|discordbot|linkedinbot|embedly|preview|headless|phantom|lighthouse|pagespeed|pingdom|uptime|monitor|statuscake|curl|wget|python|httpclient|okhttp|axios|node-fetch|go-http|java\/|libwww|scrapy|gptbot|chatgpt-user|claudebot|perplexity|ccbot|bytespider|amazonbot|applebot|yandex|baidu|duckduckbot|semrush|ahrefs|mj12|dotbot|petalbot/i';

    /** Áreas que não são o site público (o uso do app não é visita do site). */
    private const NOT_SITE = '#^/(app|portal|superadmin|api|horizon|install|dev)(/|$)#';

    public function __construct(private RateLimitService $rate) {}

    public static function isBot(?string $userAgent): bool
    {
        $ua = trim((string) $userAgent);

        return $ua === '' || strlen($ua) < 20 || preg_match(self::BOT_RE, $ua) === 1;
    }

    /**
     * Soma a visita ou o clique. Devolve se contou (robô, área do app ou excesso do mesmo IP não contam). O IP e o
     * navegador são os do visitante: os da requisição em `/public/hits` e os repassados pelo site em `/public/site/hits`.
     *
     * @param  array{kind: string, path: string, button?: string, utm_source?: string, utm_medium?: string, utm_campaign?: string, click?: string, ref?: string}  $hit
     */
    public function record(string $ip, ?string $userAgent, array $hit, ?Carbon $now = null): bool
    {
        if (self::isBot($userAgent) || preg_match(self::NOT_SITE, $hit['path']) === 1) {
            return false;
        }
        // Limite por IP só em memória (Redis, alguns minutos); acima dele a contagem é ignorada, sem erro para o navegador.
        try {
            $this->rate->hit('site-hits:ip:'.$ip, 240, 600);
        } catch (\Throwable) {
            return false;
        }
        $path = $hit['path'] === '/' ? '/' : rtrim($hit['path'], '/');
        $row = [
            'day' => ($now ?? Carbon::now())->copy()->setTimezone((string) config('orvya.commercial_timezone'))->format('Y-m-d'),
            'kind' => $hit['kind'],
            'path' => mb_substr($path, 0, 300),
            'button' => $hit['kind'] === 'cta' ? ($hit['button'] ?? '') : '',
            'utmSource' => Origin::sanitizeValue('utm_source', $hit['utm_source'] ?? null) ?? '',
            'utmMedium' => Origin::sanitizeValue('utm_medium', $hit['utm_medium'] ?? null) ?? '',
            'utmCampaign' => Origin::sanitizeValue('utm_campaign', $hit['utm_campaign'] ?? null) ?? '',
            'clickType' => $hit['click'] ?? '',
            'referrerDomain' => Origin::sanitizeValue('src', $hit['ref'] ?? null) ?? '',
        ];
        Db::admin()->insert(
            'INSERT INTO "SiteHitDaily" ("day", "kind", "path", "button", "utmSource", "utmMedium", "utmCampaign", "clickType", "referrerDomain", "count")
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
             ON CONFLICT ON CONSTRAINT "SiteHitDaily_pkey" DO UPDATE SET "count" = "SiteHitDaily"."count" + 1',
            array_values($row),
        );

        return true;
    }
}
