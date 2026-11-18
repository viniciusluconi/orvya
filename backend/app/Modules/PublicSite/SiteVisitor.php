<?php

namespace App\Modules\PublicSite;

use Illuminate\Http\Request;

/**
 * Visitante do site externo. Nas rotas /public/site/* o servidor do site repassa o IP e o navegador de quem está na
 * página (`X-Visitor-Ip` e `X-Visitor-Agent`), aceitos só depois da chave conferida pelo {@see SiteKey}. Fora dessas
 * rotas, vale a própria requisição.
 */
final class SiteVisitor
{
    public const IP = 'site.visitor.ip';

    public const AGENT = 'site.visitor.agent';

    private const AGENT_MAX = 500;

    public function __construct(public readonly string $ip, public readonly string $agent) {}

    public static function of(Request $request): self
    {
        $ip = $request->attributes->get(self::IP);
        $agent = $request->attributes->get(self::AGENT);

        return new self(
            is_string($ip) ? $ip : (string) $request->ip(),
            is_string($agent) ? $agent : (string) $request->userAgent(),
        );
    }

    /** Lê os cabeçalhos do servidor do site: IP só se for válido (senão o da conexão) e navegador com até 500 caracteres. */
    public static function capture(Request $request): void
    {
        $ip = trim((string) $request->headers->get('X-Visitor-Ip', ''));
        $ip = filter_var($ip, FILTER_VALIDATE_IP) !== false ? $ip : (string) $request->ip();
        $agent = mb_substr(trim((string) $request->headers->get('X-Visitor-Agent', '')), 0, self::AGENT_MAX);
        $request->attributes->set(self::IP, $ip);
        $request->attributes->set(self::AGENT, $agent);
    }
}
