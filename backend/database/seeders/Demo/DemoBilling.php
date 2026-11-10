<?php

namespace Database\Seeders\Demo;

use App\Models\Expense;
use App\Models\Honorary;
use App\Modules\Billing\BillingUtil as U;

/** seed/demo/billing.ts: honorários (fixos, mensais e % no êxito), despesas e adiantamentos por cliente. */
final class DemoBilling
{
    private const HON_DESC = ['Honorários iniciais', 'Parcela de honorários contratuais', 'Honorários de acompanhamento', 'Honorários de consultoria'];

    private const EXP_DESC = ['Custas iniciais', 'Diligência do oficial de justiça', 'Cópias e autenticações', 'Deslocamento para audiência', 'Taxa de perícia'];

    public static function seed(DemoContext $c): void
    {
        $today = U::todayIsoSP();
        $lawyers = array_column($c->lawyers(), 'id');
        $parties = DemoDocuments::clientParties($c);
        // Um vínculo (processo + cliente) por cliente, até 8 clientes por unidade de escala.
        $links = [];
        $has = static function (string $id) use (&$links) {
            foreach ($links as $l) {
                if ($l['clientId'] === $id) {
                    return true;
                }
            }

            return false;
        };
        foreach ($parties as $p) {
            if (! $has($p['contactId']) && count($links) < 8 * $c->scale) {
                $links[] = ['matterId' => $p['matterId'], 'clientId' => $p['contactId']];
            }
        }
        foreach ($c->clientIds as $id) {
            if (! $has($id) && count($links) < 8 * $c->scale) {
                $links[] = ['matterId' => null, 'clientId' => $id];
            }
        }

        foreach ($links as $i => $l) {
            $responsibleId = $c->pick($lawyers ?: [$c->ownerId]);
            $consultationId = $l['matterId'] ? null : ($c->consultationIds[$i % max(1, count($c->consultationIds))] ?? null);
            if (! $l['matterId'] && ! $consultationId) {
                continue;
            }
            $base = ['tenantId' => $c->tenantId, 'matterId' => $l['matterId'], 'consultationId' => $consultationId, 'clientId' => $l['clientId'], 'responsibleId' => $responsibleId];
            // 2 honorários fixos (um vencido/recente e um futuro)
            for ($k = 0; $k < 2; $k++) {
                $value = DemoContext::fixed(1500 + DemoContext::round($c->rand() * 30) * 100);
                Honorary::query()->create($base + ['kind' => 'FIXED', 'description' => $c->pick(self::HON_DESC).($k ? ' — 2ª parcela' : ''), 'dueDate' => U::dateOf(U::addMonthsIso($today, $k === 0 ? -1 - ($i % 3) : 1)), 'value' => $value, 'status' => 'TO_BILL']);
            }
            // honorário mensal (6 parcelas) para os 2 primeiros clientes
            if ($i < 2) {
                for ($m = 0; $m < 6; $m++) {
                    Honorary::query()->create($base + ['kind' => 'FIXED', 'description' => 'Honorários mensais ('.($m + 1).'/6)', 'dueDate' => U::dateOf(U::addMonthsIso(substr($today, 0, 8).'10', $m - 2)), 'value' => '1200.00', 'recurringMonthly' => true, 'status' => 'TO_BILL']);
                }
            }
            if ($i % 3 === 0 && $l['matterId']) {
                Honorary::query()->create($base + ['kind' => 'SUCCESS_PERCENTAGE', 'description' => 'Honorários de êxito (20% do proveito econômico)', 'successPct' => '20', 'alertOnClose' => true, 'status' => 'PENDING_SUCCESS']);
            }
            // despesas e adiantamento
            $nExp = 1 + (int) floor($c->rand() * 3);
            for ($k = 0; $k < $nExp; $k++) {
                $date = U::dateOf(U::addMonthsIso($today, -(int) floor($c->rand() * 4)));
                $value = DemoContext::fixed(80 + DemoContext::round($c->rand() * 400));
                Expense::query()->create($base + ['kind' => 'CLIENT_EXPENSE', 'date' => $date, 'value' => $value, 'description' => $c->pick(self::EXP_DESC), 'attachmentKeys' => [], 'status' => 'TO_REIMBURSE']);
            }
            if ($i % 2 === 0) {
                Expense::query()->create($base + ['kind' => 'ADVANCE', 'date' => U::dateOf(U::addMonthsIso($today, -3)), 'value' => '1000.00', 'description' => 'Adiantamento para custas processuais', 'attachmentKeys' => [], 'status' => 'ADVANCED']);
            }
        }
    }
}
