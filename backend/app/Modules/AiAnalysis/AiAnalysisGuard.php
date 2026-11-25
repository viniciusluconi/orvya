<?php

namespace App\Modules\AiAnalysis;

use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;

/**
 * Itens em que a análise com IA não roda (fase 4, docs/modulos/analise-ia.md): processo em segredo de justiça e dados de
 * cliente que pediu para não usar IA. Vale no pedido (a tela mostra o motivo no lugar do botão) e de novo no job, para
 * a marcação feita depois do pedido.
 *
 * A regra olha o processo mesmo quando quem pede não o vê (publicação de processo privado): a proteção é do cliente,
 * não da tela.
 */
final class AiAnalysisGuard
{
    /** Motivo do bloqueio (null: liberado) de um item ligado a um processo e/ou a um contato. */
    public static function reason(?string $matterId, ?string $contactId = null): ?string
    {
        if (Js::truthy($matterId)) {
            $m = Matter::query()->where('id', $matterId)->first(['id', 'judicialSecrecy']);
            if ($m?->judicialSecrecy) {
                return 'Processo em segredo de justiça: a análise com IA fica desligada para ele e para as publicações, andamentos e documentos dele.';
            }
            $clientIds = MatterParty::query()->where('matterId', $matterId)->where('isClient', true)->pluck('contactId')->all();
            $name = $clientIds !== [] ? Contact::query()->whereIn('id', $clientIds)->where('aiOptOut', true)->value('name') : null;
            if ($name !== null) {
                return "O cliente {$name} pediu para não usar IA nos dados dele: a análise fica desligada neste processo.";
            }
        }
        if (Js::truthy($contactId)) {
            $name = Contact::query()->where('id', $contactId)->where('aiOptOut', true)->value('name');
            if ($name !== null) {
                return "O cliente {$name} pediu para não usar IA nos dados dele.";
            }
        }

        return null;
    }
}
