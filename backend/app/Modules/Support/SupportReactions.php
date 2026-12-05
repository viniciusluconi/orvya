<?php

namespace App\Modules\Support;

use App\Core\Errors\Errors;
use App\Models\SupportMessage;
use App\Modules\Support\Inbox\WidgetEvents;

/**
 * Reações nas mensagens (05/12/2026): um emoji por lado — `visitor` (quem escreve pelo chat do site) e `team` (a equipe
 * no Super Admin). Reagir de novo com o mesmo emoji, ou com `null`, tira a reação.
 */
final class SupportReactions
{
    public const SIDES = ['visitor', 'team'];

    /** @return array{visitor?: string, team?: string}|null */
    public static function of(SupportMessage $m): ?array
    {
        $r = is_array($m->reactions) ? $m->reactions : [];
        $out = [];
        foreach (self::SIDES as $side) {
            if (is_string($r[$side] ?? null) && $r[$side] !== '') {
                $out[$side] = $r[$side];
            }
        }

        return $out === [] ? null : $out;
    }

    /** Um só emoji (com modificadores e sequências ZWJ), sem texto. */
    public static function valid(?string $emoji): ?string
    {
        if ($emoji === null || $emoji === '') {
            return null;
        }
        if (mb_strlen($emoji) > 16 || preg_match('/[\p{L}\p{N}\s]/u', $emoji) || ! preg_match('/\p{So}|\p{Sk}|[\x{1F000}-\x{1FAFF}]|[\x{2600}-\x{27BF}]/u', $emoji)) {
            throw Errors::field('emoji', 'Escolha um emoji.');
        }

        return $emoji;
    }

    /** @return array{visitor?: string, team?: string}|null */
    public static function set(SupportMessage $m, string $side, ?string $emoji): ?array
    {
        $emoji = self::valid($emoji);
        $r = self::of($m) ?? [];
        if ($emoji === null || ($r[$side] ?? null) === $emoji) {
            unset($r[$side]);
        } else {
            $r[$side] = $emoji;
        }
        $m->reactions = $r === [] ? null : $r;
        $m->save(); // atualiza o updatedAt: o atendimento recebe a mudança em `updates`
        if ($side === 'team' && $m->conversation) {
            WidgetEvents::publish($m->conversation, 'message.updated', ['id' => $m->id]);
        }

        return self::of($m);
    }
}
