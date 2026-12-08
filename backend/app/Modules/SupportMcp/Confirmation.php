<?php

namespace App\Modules\SupportMcp;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Segunda etapa das ações de dinheiro e plano. A prévia fica guardada aqui, por pessoa, escritório e ação, e vale uma vez: o
 * Chatwoot não devolve ao assistente, na mensagem seguinte, o que as ferramentas responderam.
 */
final class Confirmation
{
    private const TTL_SECONDS = 1800;

    /** Uma confirmação mais rápida que isto vem do assistente sem esperar a resposta da pessoa. */
    public const MIN_SECONDS = 8;

    /**
     * @param  array<string, mixed>  $action  o que a pessoa vai confirmar
     * @param  array<string, mixed>  $preview  o que ela precisa ler antes
     * @return array<string, mixed>
     */
    public static function ask(SupportPerson $person, array $action, array $preview): array
    {
        $key = self::key($person, $action);
        $asked = Cache::get($key);
        // A mesma prévia consultada de novo não apaga a que a pessoa já leu
        if (! is_array($asked) || $asked['preview'] !== $preview) {
            Cache::put($key, ['preview' => $preview, 'at' => Carbon::now()->getTimestamp()], self::TTL_SECONDS);
        }

        return [
            'feito' => false,
            'previa' => $preview,
            'proximo_passo' => 'Nada foi alterado ainda. Se a pessoa ainda não leu esta prévia, explique, pergunte se ela confirma e encerre a sua mensagem. Depois que ela responder que confirma, chame de novo com os mesmos dados e confirmado = sim.',
        ];
    }

    /** @param array<string, mixed> $action */
    public static function take(SupportPerson $person, array $action): void
    {
        $key = self::key($person, $action);
        $asked = Cache::get($key);
        if (! is_array($asked)) {
            throw new SupportToolDenied('Não há prévia desta ação, ou ela venceu. Chame sem confirmado, mostre a prévia à pessoa e espere a resposta dela.');
        }
        if (Carbon::now()->getTimestamp() - $asked['at'] < self::MIN_SECONDS) {
            throw new SupportToolDenied('A pessoa ainda não respondeu. Mostre a prévia a ela e espere a confirmação na próxima mensagem. A prévia continua valendo.');
        }
        if (Cache::pull($key) === null) {
            throw new SupportToolDenied('Esta ação já foi confirmada em outra chamada.');
        }
    }

    /** @param array<string, mixed> $action */
    private static function key(SupportPerson $person, array $action): string
    {
        return 'support-mcp:confirm:'.hash('sha256', $person->user->id.'|'.$person->member()->tenantId.'|'.json_encode($action));
    }
}
