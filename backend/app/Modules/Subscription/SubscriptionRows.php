<?php

namespace App\Modules\Subscription;

use App\Core\Http\Controller;
use App\Core\Support\Js;
use App\Models\Subscription;
use App\Modules\Subscription\BillingUtil as B;
use ArrayObject;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Utilidades sem estado da assinatura, extraídas de SubscriptionService sem alteração de comportamento: gravação da
 * linha pelo model, incremento atômico de `planVersion`, limpeza do agendamento pendente, data em ISO, token das
 * prévias, descrição da cobrança e liberação da fila de e-mails depois do commit.
 */
class SubscriptionRows
{
    public const PENDING_CLEAR = ['pendingPlanId' => null, 'pendingCycle' => null, 'pendingChangeAt' => null, 'pendingPrice' => null, 'pendingCustomPrice' => null];

    public static function iso(?Carbon $d): ?string
    {
        return $d ? Js::isoFromMs($d->getTimestampMs()) : null;
    }

    /**
     * Dia em que a mudança agendada passa a valer. Com a renovação vencida, a data gravada já passou, e quem aplica é a
     * rotina da madrugada seguinte.
     */
    public static function effectiveOn(Carbon $at): Carbon
    {
        return strcmp((string) B::isoOf($at), B::todaySP()) > 0 ? $at : B::dateOf(B::addDaysIso(B::todaySP(), 1));
    }

    /** Marca `planVersion: { increment: 1 }` nos dados de `saveSub`. */
    public static function planVersionUp(): mixed
    {
        return Database::raw('"planVersion" + 1');
    }

    /**
     * `subscription.update` do original: grava pelo model (casts de JSON, decimais e datas) e aplica o incremento
     * atômico de `planVersion` quando pedido. Chamar dentro de `Db::adminTx` quando o original usa a transação.
     *
     * @param  array<string, mixed>  $data
     */
    public static function saveSub(string $id, array $data): void
    {
        $bump = array_key_exists('planVersion', $data);
        unset($data['planVersion']);
        Subscription::admin()->findOrFail($id)->update($data);
        if ($bump) {
            Subscription::admin()->where('id', $id)->increment('planVersion');
        }
    }

    public static function description(mixed $plan, ?string $cycle): string
    {
        return 'Orvya — Plano '.B::g($plan, 'name').' ('.(B::CYCLE_LABEL[$cycle] ?? '').')';
    }

    /** @param array<string, mixed> $payload */
    public static function token(array $payload): string
    {
        return hash('sha256', json_encode($payload, Controller::JSON_FLAGS | JSON_PRESERVE_ZERO_FRACTION));
    }

    /** Enfileira, depois do commit, os e-mails gravados na transação. @param ArrayObject<int, callable> $afterCommit */
    public static function flush(ArrayObject $afterCommit, string $label = 'E-mail na fila durável'): void
    {
        foreach ($afterCommit as $enqueue) {
            try {
                $enqueue();
            } catch (Throwable $e) {
                Log::warning("$label: ".$e->getMessage());
            }
        }
    }
}
