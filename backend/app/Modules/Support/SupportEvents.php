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

    /** Ações que entram na linha do tempo, com o texto de cada uma (fase 2 acrescenta identidade, ações e lembrete). */
    public const ACTIONS = [
        'support.takeover', 'support.handback', 'support.handoff', 'support.contact', 'support.closed', 'support.reopened',
        'support.rating', 'support.ratingRequested', 'support.verified', 'support.identityCode', 'support.passwordLink',
        'support.nudge', 'support.note', 'support.actionPrepared', 'support.actionExecuted', 'support.actionCanceled',
        'support.requestRegistered', 'support.optout', 'support.invoiceEmailed',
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
        $detail = isset($d['detalhe']) && is_string($d['detalhe']) ? $d['detalhe'] : null;

        return match ($l->action) {
            'support.takeover' => ($who ?? 'A equipe').' assumiu a conversa',
            'support.handback' => ($who ? "{$who} devolveu a conversa" : 'A conversa voltou para o atendimento automático').($why ? " ({$why})" : ''),
            'support.handoff' => 'A conversa passou para a equipe'.($why ? ": {$why}" : ''),
            'support.contact' => isset($d['nome']) && is_string($d['nome']) && $d['nome'] !== '' ? ($who ?? 'A equipe').' salvou o contato como “'.$d['nome'].'”' : ($who ?? 'A equipe').' tirou o nome salvo do contato',
            'support.closed' => 'Atendimento encerrado'.match ($why) {
                'equipe' => $who ? " por {$who}" : ' pela equipe',
                'sem resposta' => ' (sem resposta da pessoa)',
                default => '',
            },
            'support.reopened' => 'Novo atendimento',
            'support.rating' => 'Nota do atendimento: '.($d['nota'] ?? '?').' de 5'.(! empty($d['comentario']) && is_string($d['comentario']) ? ' · “'.$d['comentario'].'”' : ''),
            'support.ratingRequested' => 'Pedido da nota do atendimento enviado',
            'support.verified' => 'Identidade confirmada pelo código no e-mail'.($detail ? ": {$detail}" : ''),
            'support.identityCode' => 'Código de confirmação de identidade enviado por e-mail'.($detail ? " ({$detail})" : ''),
            'support.passwordLink' => 'Link para criar nova senha pedido'.($detail ? " ({$detail})" : ''),
            'support.nudge' => 'Lembrete enviado (a pessoa não respondia)',
            'support.note' => 'Registro: '.($detail ?? ''),
            'support.actionPrepared' => 'Ação preparada para a pessoa confirmar'.($detail ? ": {$detail}" : ''),
            'support.actionExecuted' => 'Ação executada pela confirmação da pessoa'.($detail ? ": {$detail}" : ''),
            'support.actionCanceled' => 'A pessoa cancelou a ação'.($detail ? ": {$detail}" : ''),
            'support.requestRegistered' => 'Pedido registrado para a equipe'.($detail ? ": {$detail}" : ''),
            'support.optout' => ($d['escopo'] ?? null) === 'MARKETING' ? 'A pessoa pediu para não receber mais novidades e ofertas' : 'A pessoa pediu para não receber mais os avisos automáticos',
            'support.invoiceEmailed' => 'Fatura do aviso automático reenviada aos e-mails de cobrança do escritório',
            default => $l->action,
        };
    }
}
