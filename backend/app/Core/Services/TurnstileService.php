<?php

namespace App\Core\Services;

use App\Core\Errors\Errors;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Confirmação de humano do Cloudflare (Turnstile) no cadastro (17/12/2026). Só vale com a chave do site e o segredo no
 * ambiente (TURNSTILE_SITE_KEY e TURNSTILE_SECRET_KEY); sem eles, nada muda. O token vem no cabeçalho
 * X-Turnstile-Token e é conferido no siteverify do Cloudflare, uma vez só (o token não se reaproveita).
 */
class TurnstileService
{
    private const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

    public function enabled(): bool
    {
        return $this->siteKey() !== null && $this->secret() !== '';
    }

    /** Chave pública do widget, para as telas de acesso (`GET /public/settings`); null com o Turnstile desligado. */
    public function siteKey(): ?string
    {
        $key = trim((string) config('orvya.turnstile.site_key', ''));

        return $key !== '' && $this->secret() !== '' ? $key : null;
    }

    private function secret(): string
    {
        return trim((string) config('orvya.turnstile.secret', ''));
    }

    /** Recusa o pedido sem o token ou com token recusado pelo Cloudflare. Falha de rede do Cloudflare deixa passar. */
    public function assert(Request $request): void
    {
        if (! $this->enabled()) {
            return;
        }
        $token = trim((string) $request->headers->get('X-Turnstile-Token', ''));
        if ($token === '' || strlen($token) > 2048) {
            throw Errors::field('turnstile', 'Confirme que você é humano.');
        }
        try {
            $response = Http::asForm()->timeout(8)->post(self::VERIFY_URL, [
                'secret' => $this->secret(),
                'response' => $token,
                'remoteip' => $request->ip(),
            ]);
        } catch (Throwable $error) {
            Log::warning('Turnstile: siteverify sem resposta; o cadastro segue.', ['error' => $error->getMessage()]);

            return;
        }
        if (! $response->successful()) {
            Log::warning('Turnstile: siteverify respondeu '.$response->status().'; o cadastro segue.');

            return;
        }
        if ($response->json('success') !== true) {
            Log::info('Turnstile: verificação recusada.', ['codes' => $response->json('error-codes')]);
            throw Errors::field('turnstile', 'Não foi possível confirmar que você é humano. Tente de novo.');
        }
    }
}
