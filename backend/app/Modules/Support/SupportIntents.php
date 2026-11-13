<?php

namespace App\Modules\Support;

use Illuminate\Support\Str;

/**
 * Intenções reconhecidas sem IA, para funcionarem mesmo com o assistente desligado ou fora do ar:
 *
 * - `handoff`: a pessoa pede atendimento humano ("atendente", "falar com alguém", "humano", "pessoa") ou toca no botão
 *   "Falar com a equipe" (id TEAM_BUTTON).
 * - `rating`: nota de 1 a 5 do atendimento ("5", "nota 4", "4/5", "5 estrelas", as estrelas ou a linha da lista).
 * - `text`: o resto.
 *
 * Os ids dos botões e da lista são curtos e opacos; o servidor confere cada um antes de agir.
 */
final class SupportIntents
{
    public const TEAM_BUTTON = 'sup:team';

    public const RATE_PREFIX = 'sup:rate:';

    /** Botões da ação preparada pelo assistente: `sup:act:<id da ação>:ok` ou `:no` (o servidor confere a ação). */
    public const ACTION_PREFIX = 'sup:act:';

    /** Tipos que não pedem resposta: entram na linha do tempo, em silêncio. */
    public const SILENT = ['reaction', 'system', 'unsupported', 'ephemeral', 'request_welcome', 'unknown'];

    public static function silent(string $type): bool
    {
        return in_array($type, self::SILENT, true);
    }

    /** Pedido claro de atendimento humano, em mensagem curta (uma frase longa citando "pessoa" não conta). */
    public static function isHandoff(?string $text, ?string $replyId = null): bool
    {
        if ($replyId === self::TEAM_BUTTON) {
            return true;
        }
        $t = trim((string) preg_replace('/\s+/', ' ', Str::lower(Str::ascii((string) $text))));
        $t = trim((string) preg_replace('/[!?.,;:]+/', ' ', $t));
        if ($t === '' || mb_strlen($t) > 80) {
            return false;
        }
        if (preg_match('/^(uma? )?(pessoa|humano|humana|atendente|atendimento humano|suporte humano)( por favor| pfv| pf)?$/', $t)) {
            return true;
        }

        return (bool) preg_match('/\b(atendente|atendimento humano|ser humano|um humano|uma humana|pessoa de verdade|pessoa real)\b/', $t)
            || (bool) preg_match('/\b(falar|conversar|falo|fala|chamar|chama|passa para|passar para|me passa)\b.{0,25}\b(alguem|uma pessoa|pessoa|humano|humana|a equipe|equipe|gente)\b/', $t)
            || (bool) preg_match('/\b(quero|preciso de)\b.{0,10}\b(uma pessoa|um humano|uma humana|alguem)\b/', $t);
    }

    /** Nota de 1 a 5 escrita pela pessoa: "5", "nota 4", "4/5", "5 estrelas" ou só as estrelas (⭐⭐⭐). */
    public static function parseRating(?string $text, ?string $replyId = null): ?int
    {
        if ($replyId !== null && str_starts_with($replyId, self::RATE_PREFIX)) {
            $n = (int) substr($replyId, strlen(self::RATE_PREFIX));

            return $n >= 1 && $n <= 5 ? $n : null;
        }
        $t = trim((string) $text);
        $stars = preg_match_all('/[⭐★]/u', $t);
        if ($stars >= 1 && $stars <= 5 && trim((string) preg_replace('/[⭐★\x{FE0F}\s]+/u', '', $t)) === '') {
            return $stars;
        }
        $t = trim((string) preg_replace('/[!.,]+$/', '', mb_strtolower(Str::ascii($t))));

        return preg_match('/^(nota\s*)?([1-5])(\s*(\/|de)\s*5)?(\s*estrelas?)?$/', $t, $m) ? (int) $m[2] : null;
    }

    /** Lista de 1 a 5 do pedido de nota (até 10 linhas na lista do WhatsApp). @return list<array{id: string, title: string, description?: string}> */
    public static function ratingRows(): array
    {
        $labels = [5 => 'Ótimo', 4 => 'Bom', 3 => 'Regular', 2 => 'Ruim', 1 => 'Péssimo'];
        $rows = [];
        foreach ($labels as $n => $label) {
            $rows[] = ['id' => self::RATE_PREFIX.$n, 'title' => str_repeat('⭐', $n), 'description' => "{$n} · {$label}"];
        }

        return $rows;
    }

    /** @return array{0: string, 1: bool}|null id da ação e se a pessoa confirmou */
    public static function parseAction(?string $replyId): ?array
    {
        if ($replyId === null || ! preg_match('/^'.preg_quote(self::ACTION_PREFIX, '/').'([a-z0-9]{10,40}):(ok|no)$/D', $replyId, $m)) {
            return null;
        }

        return [$m[1], $m[2] === 'ok'];
    }

    private static function short(?string $text): ?string
    {
        $t = trim((string) preg_replace('/[\s!.,;:]+/u', ' ', Str::lower(Str::ascii((string) $text))));

        return $t !== '' && mb_strlen($t) <= 40 ? $t : null;
    }

    /** "Sim" curto para confirmar a ação pendente (conferido pelo servidor, sem o modelo). */
    public static function isYes(?string $text): bool
    {
        $t = self::short($text);

        return $t !== null && (bool) preg_match('/^(sim|s|ss|pode|pode sim|pode mandar|pode enviar|pode fazer|pode registrar|confirmo|confirmar|confirma|confirmado|isso|isso mesmo|ok|okay|claro|manda|faz|faca|quero|yes|👍)( por favor| pfv| pf| obrigad[oa])?$/u', $t);
    }

    /** "Não" curto para cancelar a ação pendente. */
    public static function isNo(?string $text): bool
    {
        $t = self::short($text);

        return $t !== null && (bool) preg_match('/^(nao|n|nao quero|nao precisa|cancela|cancelar|cancele|deixa|deixa pra la|esquece|melhor nao|no)( obrigad[oa])?$/u', $t);
    }
}
