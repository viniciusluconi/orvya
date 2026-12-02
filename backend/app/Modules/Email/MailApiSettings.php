<?php

namespace App\Modules\Email;

use App\Core\Services\SettingsService;

/**
 * Configuração do envio pela Mail API da Hostinger (GlobalSetting `mail.api`): token (cifrado), caixa que envia,
 * nome do remetente, webhook de mensagens recebidas (id e segredo cifrado) e se o envio pela API está ligado. Com a API
 * desligada ou incompleta, os e-mails saem pelo SMTP (`mail.smtp`), que também fica de reserva quando a API recusa
 * antes de aceitar a mensagem.
 */
final class MailApiSettings
{
    public const KEY = 'mail.api';

    /** Estado da sincronização da caixa (último UID visto, última execução e o último webhook recebido). */
    public const INBOX_KEY = 'mail.api.inbox';

    public function __construct(private SettingsService $settings) {}

    /** @return array<string, mixed> */
    public function raw(): array
    {
        $v = $this->settings->get(self::KEY);

        return is_array($v) ? $v : [];
    }

    public function token(): ?string
    {
        $enc = $this->raw()['tokenEnc'] ?? null;

        return is_string($enc) && $enc !== '' ? $this->settings->dec($enc) : null;
    }

    public function mailboxId(): ?string
    {
        $id = $this->raw()['mailboxId'] ?? null;

        return is_string($id) && $id !== '' ? $id : null;
    }

    public function address(): ?string
    {
        $a = $this->raw()['address'] ?? null;

        return is_string($a) && $a !== '' ? $a : null;
    }

    public function fromName(): string
    {
        $n = $this->raw()['fromName'] ?? null;

        return is_string($n) && trim($n) !== '' ? trim($n) : 'Orvya';
    }

    /** Token e caixa definidos (dá para ler a caixa e criar o webhook, mesmo com o envio desligado). */
    public function connected(): bool
    {
        return $this->token() !== null && $this->mailboxId() !== null;
    }

    /** Os e-mails da plataforma saem pela API. */
    public function sendingEnabled(): bool
    {
        return $this->connected() && ($this->raw()['enabled'] ?? false) === true;
    }

    public function client(): ?HostingerMailClient
    {
        $token = $this->token();

        return $token ? new HostingerMailClient($token) : null;
    }

    public function webhookSecret(): ?string
    {
        $enc = $this->raw()['webhookSecretEnc'] ?? null;

        return is_string($enc) && $enc !== '' ? $this->settings->dec($enc) : null;
    }

    /** @param array<string, mixed> $changes */
    public function update(array $changes, ?string $userId = null): void
    {
        $next = array_merge($this->raw(), $changes);
        $this->settings->set(self::KEY, array_filter($next, static fn ($v) => $v !== null), $userId);
    }

    public function clear(): void
    {
        $this->settings->remove(self::KEY);
        $this->settings->remove(self::INBOX_KEY);
    }

    public function enc(string $value): string
    {
        return $this->settings->enc($value);
    }

    /** @return array<string, mixed> */
    public function inbox(): array
    {
        $v = $this->settings->get(self::INBOX_KEY);

        return is_array($v) ? $v : [];
    }

    /** @param array<string, mixed> $changes */
    public function updateInbox(array $changes): void
    {
        $this->settings->set(self::INBOX_KEY, array_merge($this->inbox(), $changes));
    }
}
