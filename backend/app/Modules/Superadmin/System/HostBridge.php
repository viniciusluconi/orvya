<?php

namespace App\Modules\Superadmin\System;

/**
 * Pasta compartilhada entre a aplicação (contêiner sem privilégios) e os agentes que rodam no servidor como root,
 * disparados pelo systemd quando um pedido aparece (scripts/install-host-agents.sh):
 *
 * - deploy/: troca de versão (scripts/deploy-agent.sh);
 * - host/: nome do host e servidores DNS (scripts/host-agent.sh).
 *
 * A aplicação só grava pedidos e lê situação e log; o agente valida de novo e nunca executa o conteúdo do pedido.
 */
class HostBridge
{
    public function __construct(protected ?string $baseDir = null) {}

    public function dir(string $sub = ''): string
    {
        $base = $this->baseDir ?? (config('orvya.host_bridge_dir') ?: storage_path('app/host-bridge'));

        return rtrim($base, '/').($sub !== '' ? '/'.ltrim($sub, '/') : '');
    }
}
