<?php

namespace App\Modules\Support;

use App\Core\Errors\AppError;
use Illuminate\Contracts\Container\Container;

/**
 * Canais do atendimento, registrados pelos módulos de canal (o WhatsApp registra o seu em WhatsAppModule). O núcleo
 * só conhece a interface SupportChannel.
 */
class SupportChannels
{
    /** @var array<string, class-string<SupportChannel>> */
    private array $classes = [];

    public function __construct(private Container $app) {}

    /** @param  class-string<SupportChannel>  $class */
    public function register(string $key, string $class): void
    {
        $this->classes[$key] = $class;
    }

    public function has(string $key): bool
    {
        return isset($this->classes[$key]);
    }

    public function get(string $key): SupportChannel
    {
        $class = $this->classes[$key] ?? throw new AppError(503, 'SUPPORT_CHANNEL_UNAVAILABLE', 'Canal de atendimento indisponível.');

        return $this->app->make($class);
    }

    /** @return list<string> */
    public function keys(): array
    {
        return array_keys($this->classes);
    }
}
