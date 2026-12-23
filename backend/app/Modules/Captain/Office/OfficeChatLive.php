<?php

namespace App\Modules\Captain\Office;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * A resposta do chat em curso, guardada em cache enquanto o Assistente trabalha. A resposta não depende da página aberta:
 * fechar o chat, trocar de conversa ou perder a conexão não a interrompe, e quem volta à conversa vê até onde ela chegou
 * ({@see OfficeChat::get}). Só um pedido de parar ({@see self::stop}) a interrompe.
 *
 * O registro expira sozinho pouco depois do tempo máximo de uma requisição (`request_terminate_timeout`, 310 s): se o
 * processo morrer no meio, a conversa não fica presa "respondendo".
 */
final class OfficeChatLive
{
    private const TTL = 330;

    /** Intervalos, em segundos, entre gravações do texto que chega e entre leituras do pedido de parar. */
    private const SAVE_EVERY = 0.7;

    private const CHECK_EVERY = 0.5;

    /** Intervalo, em segundos, entre os pontos guardados no banco enquanto o texto (ou a peça) chega. */
    private const STORE_EVERY = 5.0;

    /** Parar e guardar até onde chegou. */
    public const STOP = 'stop';

    /** Parar e descartar: a pergunta está sendo refeita ou a conversa foi excluída. */
    public const DISCARD = 'discard';

    private float $savedAt = 0.0;

    private float $checkedAt = 0.0;

    private float $storedAt = 0.0;

    /** A mensagem desta resposta já foi gravada: se sumir, foi excluída. */
    public bool $stored = false;

    /** Chaves dos arquivos que já estão na mensagem gravada: quem a apagar cuida deles. @var list<string> */
    public array $kept = [];

    private ?string $reason = null;

    private bool $ended = false;

    private function __construct(public readonly string $chatId, public readonly string $messageId, private string $run, public readonly Carbon $startedAt) {}

    /**
     * Começa a resposta de `$messageId` (o id que a mensagem terá, ou a que continua depois de uma confirmação).
     *
     * @param  array{parts: list<array<string, mixed>>, text: string, proposals: list<array<string, mixed>>}  $state
     */
    public static function start(string $chatId, string $messageId, array $state): self
    {
        $live = new self($chatId, $messageId, bin2hex(random_bytes(8)), Carbon::now());
        $live->save($state, true);

        return $live;
    }

    private static function key(string $chatId): string
    {
        return 'captain:chat-live:'.$chatId;
    }

    private static function stopKey(string $run): string
    {
        return 'captain:chat-stop:'.$run;
    }

    /** @param array{parts: list<array<string, mixed>>, text: string, proposals: list<array<string, mixed>>} $state */
    public function save(array $state, bool $now = false): void
    {
        $at = microtime(true);
        if ($this->ended || (! $now && $at - $this->savedAt < self::SAVE_EVERY)) {
            return;
        }
        // Outra resposta começou nesta conversa: o registro é dela.
        if ($this->savedAt > 0.0 && $this->superseded()) {
            return;
        }
        $this->savedAt = $at;
        Cache::put(self::key($this->chatId), ['run' => $this->run, 'messageId' => $this->messageId, 'startedAt' => $this->startedAt->toIso8601String(), 'state' => $state], self::TTL);
    }

    /** É hora de guardar um ponto no banco (`$now`, sem esperar o intervalo)? */
    public function due(bool $now): bool
    {
        $at = microtime(true);
        if ($this->ended || (! $now && $at - $this->storedAt < self::STORE_EVERY)) {
            return false;
        }
        $this->storedAt = $at;

        return true;
    }

    public function superseded(): bool
    {
        $current = Cache::get(self::key($this->chatId));

        return is_array($current) && ($current['run'] ?? null) !== $this->run;
    }

    /** O pedido de parar, se houver (`$fresh` lê agora, sem esperar o intervalo). */
    public function stopReason(bool $fresh = false): ?string
    {
        $at = microtime(true);
        if ($fresh || ($this->reason === null && $at - $this->checkedAt >= self::CHECK_EVERY)) {
            $this->checkedAt = $at;
            $reason = Cache::get(self::stopKey($this->run));
            $this->reason = is_string($reason) ? $reason : $this->reason;
        }

        return $this->reason;
    }

    public function end(): void
    {
        if ($this->ended) {
            return;
        }
        $this->ended = true;
        if (! $this->superseded()) {
            Cache::forget(self::key($this->chatId));
        }
        Cache::forget(self::stopKey($this->run));
    }

    /**
     * A resposta em curso na conversa, ou nula.
     *
     * @return array{messageId: string, startedAt: string, stopping: bool, state: array{parts: list<array<string, mixed>>, text: string, proposals: list<array<string, mixed>>}}|null
     */
    public static function current(string $chatId): ?array
    {
        $live = Cache::get(self::key($chatId));
        if (! is_array($live)) {
            return null;
        }

        return ['messageId' => $live['messageId'], 'startedAt' => $live['startedAt'], 'stopping' => Cache::has(self::stopKey($live['run'])), 'state' => $live['state']];
    }

    /** Pede para parar a resposta em curso na conversa; sem nenhuma, não faz nada. */
    public static function stop(string $chatId, string $reason = self::STOP): void
    {
        $live = Cache::get(self::key($chatId));
        if (is_array($live)) {
            Cache::put(self::stopKey($live['run']), $reason, self::TTL);
        }
    }
}
