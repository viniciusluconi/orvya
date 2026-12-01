<?php

namespace App\Modules\Support;

use App\Core\Services\AuditService;
use App\Models\AuditLog;
use App\Models\SupportConversation;

/**
 * Eventos da conversa (assumiu, devolveu, passou para a equipe, contato salvo, encerrado, reaberto, nota…): cada um é
 * um registro no AuditLog (`entity` SupportConversation, ações `support.*`, sem segredos), que aparece em Super Admin ›
 * Atividades e entra na linha do tempo junto com as mensagens.
 */
class SupportEvents
{
    public const ENTITY = 'SupportConversation';

    /**
     * Ações que entram na linha do tempo, com o texto de cada uma. Os eventos do assistente de IA (removido em 12/2026)
     * ficam no AuditLog e em Atividades, fora da linha do tempo.
     */
    public const ACTIONS = [
        'support.takeover', 'support.handback', 'support.handoff', 'support.contact', 'support.closed', 'support.reopened',
        'support.rating', 'support.ratingRequested', 'support.optout', 'support.invoiceEmailed',
    ];

    public function __construct(private AuditService $audit) {}

    /** @param  array<string, mixed>  $details */
    public function log(SupportConversation $c, string $action, array $details = []): AuditLog
    {
        return $this->audit->log(['action' => $action, 'entity' => self::ENTITY, 'entityId' => $c->id, 'tenantId' => null, 'after' => $details ?: null]);
    }

    /** Texto do evento na linha do tempo. */
    public static function text(AuditLog $l, ?string $who): string
    {
        $d = is_array($l->after) ? $l->after : [];
        $why = isset($d['motivo']) && is_string($d['motivo']) ? $d['motivo'] : null;

        return match ($l->action) {
            'support.takeover' => ($who ?? 'A equipe').' assumiu a conversa',
            'support.handback' => ($who ? "{$who} devolveu a conversa" : 'A conversa voltou para o atendimento automático').($why ? " ({$why})" : ''),
            'support.handoff' => 'A conversa passou para a equipe'.($why ? ": {$why}" : ''),
            'support.contact' => isset($d['nome']) && is_string($d['nome']) && $d['nome'] !== '' ? ($who ?? 'A equipe').' salvou o contato como “'.$d['nome'].'”' : ($who ?? 'A equipe').' tirou o nome salvo do contato',
            'support.closed' => 'Atendimento encerrado'.($why === 'equipe' ? ($who ? " por {$who}" : ' pela equipe') : ''),
            'support.reopened' => 'Novo atendimento',
            'support.rating' => 'Nota do atendimento: '.($d['nota'] ?? '?').' de 5'.(! empty($d['comentario']) && is_string($d['comentario']) ? ' · “'.$d['comentario'].'”' : ''),
            'support.ratingRequested' => 'Pedido da nota do atendimento enviado',
            'support.optout' => ($d['escopo'] ?? null) === 'MARKETING' ? 'A pessoa pediu para não receber mais novidades e ofertas' : 'A pessoa pediu para não receber mais os avisos automáticos',
            'support.invoiceEmailed' => 'Fatura do aviso automático reenviada aos e-mails de cobrança do escritório',
            default => $l->action,
        };
    }
}
