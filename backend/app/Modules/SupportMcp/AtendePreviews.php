<?php

namespace App\Modules\SupportMcp;

use App\Core\Support\Crypto;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * A última prévia de cada conversa. Vale por 30 minutos e uma vez, só para a pessoa, o escritório e a conversa em que foi
 * mostrada, e só depois de uma mensagem nova dela: a mensagem respondida vem do servidor do Libredesk, que o modelo não altera.
 */
final class AtendePreviews
{
    public const TTL_SECONDS = 1800;

    /** Uma confirmação mais rápida que isto é de uma mensagem que a pessoa mandou antes de ler a prévia. */
    public const MIN_SECONDS = 8;

    /** @param array<string, string> $input */
    public static function remember(string $conversation, string $message, SupportPerson $person, string $tool, array $input, AtendeStep $step): void
    {
        Cache::put(self::key($conversation), [
            'id' => Crypto::token(16), 'userId' => $person->user->id, 'tenantId' => $person->membership?->tenantId, 'tool' => $tool,
            'input' => $input, 'message' => $message, 'fingerprint' => $step->fingerprint(), 'at' => Carbon::now()->getTimestamp(),
        ], self::TTL_SECONDS);
    }

    /** @return array{tool: string, input: array<string, string>, tenantId: ?string, fingerprint: string} */
    public static function take(string $conversation, string $message, string $userId): array
    {
        $pending = Cache::get(self::key($conversation));
        if (! is_array($pending) || $pending['userId'] !== $userId) {
            throw new SupportToolDenied('Não há prévia esperando confirmação nesta conversa, ou ela venceu. Chame de novo a ferramenta da ação e mostre a prévia à pessoa.');
        }
        if ($message === '' || $pending['message'] === '' || $message === $pending['message'] || Carbon::now()->getTimestamp() - $pending['at'] < self::MIN_SECONDS) {
            throw new SupportToolDenied('A pessoa ainda não respondeu a esta prévia. Mostre a prévia, pergunte se pode fazer e encerre a mensagem: a confirmação só vale na resposta dela.');
        }
        // O `add` é atômico: de duas confirmações ao mesmo tempo, só uma executa.
        if (! Cache::add('atende:preview-used:'.$pending['id'], 1, self::TTL_SECONDS)) {
            throw new SupportToolDenied('Esta ação já foi confirmada em outra chamada. Consulte a situação antes de tentar de novo.');
        }
        self::forget($conversation);

        return ['tool' => $pending['tool'], 'input' => $pending['input'], 'tenantId' => $pending['tenantId'], 'fingerprint' => $pending['fingerprint']];
    }

    public static function forget(string $conversation): void
    {
        Cache::forget(self::key($conversation));
    }

    private static function key(string $conversation): string
    {
        return 'atende:preview:'.hash('sha256', $conversation);
    }
}
