<?php

namespace App\Modules\Subscription;

use App\Core\Errors\AppError;
use App\Core\Shared\Money;
use App\Core\Shared\PlanPricing;
use App\Core\Support\Js;
use DateTimeInterface;
use Illuminate\Support\Carbon;
use Throwable;

/** Regras puras de cobrança da plataforma (subscription/billing.util.ts; doc 06 §A.4, §A.5.2, §A.10). */
final class BillingUtil
{
    public const PAID_STATUSES = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];

    public const OPEN_STATUSES = ['PENDING', 'AWAITING_RISK_ANALYSIS', 'OVERDUE'];

    public const KNOWN_INVOICE_STATUSES = [
        'PENDING', 'AWAITING_RISK_ANALYSIS', 'CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH', 'OVERDUE', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS',
        'REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL', 'CANCELED',
    ];

    /** Pagamento contestado: volta a pago se a disputa for ganha, o que a precedência sozinha não distingue de um aviso atrasado. */
    public const DISPUTED_STATUSES = ['CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'];

    /** Precedência para a guarda de ordem (doc 06 §A.6.4). */
    public const PRECEDENCE = [
        'PENDING' => 0,
        'OVERDUE' => 1,
        'AWAITING_RISK_ANALYSIS' => 1,
        'CONFIRMED' => 2,
        'RECEIVED_IN_CASH' => 2,
        'RECEIVED' => 3,
        'REFUND_REQUESTED' => 4,
        'REFUND_IN_PROGRESS' => 4,
        'CHARGEBACK_REQUESTED' => 4,
        'CHARGEBACK_DISPUTE' => 4,
        'AWAITING_CHARGEBACK_REVERSAL' => 4,
        'REFUNDED' => 5,
    ];

    public const CYCLE_LABEL = ['MONTHLY' => 'mensal', 'YEARLY' => 'anual'];

    private const DAY = 86400000;

    public static function isPaid(?string $status): bool
    {
        return in_array($status, self::PAID_STATUSES, true);
    }

    public static function isOpen(?string $status): bool
    {
        return in_array($status, self::OPEN_STATUSES, true);
    }

    /** Status remoto do Asaas → status local da PlatformInvoice. */
    public static function mapRemoteStatus(?string $s): ?string
    {
        if ($s === 'DUNNING_REQUESTED' || $s === 'DUNNING_RECEIVED') {
            return $s === 'DUNNING_RECEIVED' ? 'RECEIVED' : 'OVERDUE';
        }

        return in_array($s, self::KNOWN_INVOICE_STATUSES, true) ? $s : null;
    }

    /**
     * Valor da fatura na cobrança do provedor: paga com juros, multa ou desconto, ela passa a mostrar em `value` o valor pago
     * e guarda o da fatura em `originalValue`.
     *
     * @param  array<string, mixed>  $p
     */
    public static function invoiceValue(array $p): mixed
    {
        return $p['originalValue'] ?? $p['value'] ?? null;
    }

    /** Evento sintético que leva uma fatura ao status remoto (conciliação). */
    public static function eventForStatus(?string $status): string
    {
        return match ($status) {
            'RECEIVED', 'RECEIVED_IN_CASH' => 'PAYMENT_RECEIVED',
            'CONFIRMED' => 'PAYMENT_CONFIRMED',
            'OVERDUE' => 'PAYMENT_OVERDUE',
            'REFUNDED' => 'PAYMENT_REFUNDED',
            'REFUND_IN_PROGRESS' => 'PAYMENT_REFUND_IN_PROGRESS',
            'CANCELED' => 'PAYMENT_DELETED',
            'AWAITING_RISK_ANALYSIS' => 'PAYMENT_AWAITING_RISK_ANALYSIS',
            'CHARGEBACK_REQUESTED' => 'PAYMENT_CHARGEBACK_REQUESTED',
            'CHARGEBACK_DISPUTE' => 'PAYMENT_CHARGEBACK_DISPUTE',
            'AWAITING_CHARGEBACK_REVERSAL' => 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL',
            default => 'PAYMENT_UPDATED',
        };
    }

    public static function round2(int|float $n): float
    {
        return Money::round(((float) $n + PHP_FLOAT_EPSILON) * 100) / 100;
    }

    /** Arredondamento "half-even" em 2 casas (pro-rata, doc 06 §A.5.2). */
    public static function roundHalfEven(int|float $n): float
    {
        $x = (float) $n * 100;
        $f = floor($x);
        $diff = $x - $f;
        if (abs($diff - 0.5) < 1e-9) {
            $r = fmod($f, 2) == 0 ? $f : $f + 1;
        } else {
            $r = Money::round($x);
        }

        return $r / 100;
    }

    /** Leitura de campo em Model, objeto ou array (os registros chegam das três formas). */
    public static function g(mixed $row, string $key): mixed
    {
        if (is_array($row)) {
            return $row[$key] ?? null;
        }

        return is_object($row) ? ($row->{$key} ?? null) : null;
    }

    /** @return list<mixed> */
    private static function prices(mixed $plan): array
    {
        $prices = self::g($plan, 'prices');
        if ($prices instanceof \Traversable) {
            return iterator_to_array($prices, false);
        }

        return is_array($prices) ? array_values($prices) : [];
    }

    private static function priceOf(array $prices, string $cycle): mixed
    {
        foreach ($prices as $p) {
            if (self::g($p, 'cycle') === $cycle) {
                return $p;
            }
        }

        return null;
    }

    /** Preço do plano no ciclo (promoção vigente ou tabela); null quando o ciclo não existe. */
    public static function planPrice(mixed $plan, ?string $cycle): ?float
    {
        $p = self::priceOf(self::prices($plan), (string) $cycle);
        if ($p === null) {
            return null;
        }

        return (float) Js::number(PlanPricing::effectivePlanPromo(['promoValue' => self::g($p, 'promoValue'), 'promoEndsAt' => self::g($p, 'promoEndsAt')]) ?? self::g($p, 'value'));
    }

    /**
     * Plano ativo com mensalidade permanente de R$ 0,00 (sem promoção acima de zero): o único aceito como
     * oferta gratuita após a avaliação. `prices` substitui os preços gravados (validação antes de salvar).
     *
     * @param  list<mixed>|null  $prices
     */
    public static function isPermanentlyFreePlan(mixed $plan, ?array $prices = null): bool
    {
        if ($plan === null) {
            return false;
        }
        $monthly = self::priceOf($prices ?? self::prices($plan), 'MONTHLY');
        if (! Js::truthy(self::g($plan, 'isActive')) || $monthly === null) {
            return false;
        }
        $promo = self::g($monthly, 'promoValue');

        return (float) Js::number(self::g($monthly, 'value')) == 0.0 && ($promo === null || (float) Js::number($promo) == 0.0);
    }

    /** Valor da assinatura no ciclo (preço customizado, contratado ou do plano). */
    public static function subscriptionValue(mixed $sub, mixed $plan): float
    {
        $custom = self::g($sub, 'customPrice');
        if ($custom !== null) {
            return (float) Js::number($custom);
        }
        $contracted = self::g($sub, 'contractedPrice');
        if ($contracted !== null) {
            return (float) Js::number($contracted);
        }

        return self::planPrice($plan, self::g($sub, 'cycle')) ?? 0.0;
    }

    /** Valor em centavos inteiros: os cálculos de valores devidos não usam ponto flutuante. */
    public static function cents(mixed $value): int
    {
        return Money::toCents($value);
    }

    /** Divisão exata arredondada em metade-para-par (centavos). */
    private static function divHalfEven(int $num, int $den): int
    {
        $abs = abs($num);
        $q = intdiv($abs, $den);
        $twice = ($abs % $den) * 2;
        if ($twice > $den || ($twice === $den && $q % 2 === 1)) {
            $q++;
        }

        return $num < 0 ? -$q : $q;
    }

    /** Divisão exata arredondada como `Math.round` (metade para cima, inclusive em negativos). */
    private static function divHalfUp(int $num, int $den): int
    {
        $n = 2 * $num + $den;
        $d = 2 * $den;
        $q = intdiv($n, $d);

        return ($n % $d !== 0 && $n < 0) ? $q - 1 : $q;
    }

    /** Valor mensal normalizado (MRR): anual / 12. */
    public static function monthlyValue(mixed $sub, mixed $plan): float
    {
        $v = self::subscriptionValue($sub, $plan);

        return self::g($sub, 'cycle') === 'YEARLY' ? self::divHalfUp(self::cents($v), 12) / 100 : self::round2($v);
    }

    /** prorata = (novoPreço − preçoAtual) × diasRestantes / diasPeriodo, em centavos e metade-para-par. */
    public static function proration(int|float|string $newPrice, int|float|string $currentPrice, int $daysRemaining, int $daysPeriod): float
    {
        if ($daysPeriod <= 0 || $daysRemaining <= 0) {
            return 0.0;
        }

        return self::divHalfEven((self::cents($newPrice) - self::cents($currentPrice)) * $daysRemaining, $daysPeriod) / 100;
    }

    /** Passagem de mensal para anual: preço anual menos o crédito proporcional do período corrente. */
    public static function yearlyUpgradeCharge(int|float|string $newPrice, int|float|string $currentPrice, int $daysRemaining, int $daysPeriod): float
    {
        return self::divHalfUp(self::cents($newPrice) * $daysPeriod - self::cents($currentPrice) * $daysRemaining, $daysPeriod) / 100;
    }

    public static function daysBetween(DateTimeInterface $a, DateTimeInterface $b): int
    {
        return (int) max(0, Money::round((self::ms($b) - self::ms($a)) / self::DAY));
    }

    public static function ms(DateTimeInterface $d): int
    {
        return Carbon::instance($d)->getTimestampMs();
    }

    /** Data (YYYY-MM-DD) de hoje em America/Sao_Paulo (UTC−3 fixo, DECISOES D-14). */
    public static function todaySP(): string
    {
        return substr(Js::isoFromMs(Js::now() - 3 * 3600000), 0, 10);
    }

    public static function addDaysIso(string $iso, int|float $n): string
    {
        return substr(Js::isoFromMs(Carbon::parse("{$iso}T12:00:00Z")->getTimestampMs() + (int) ($n * self::DAY)), 0, 10);
    }

    public static function isoOf(mixed $d): ?string
    {
        if (! Js::truthy($d)) {
            return null;
        }

        return ($d instanceof DateTimeInterface ? Carbon::instance($d) : Carbon::parse((string) $d))->utc()->format('Y-m-d');
    }

    public static function dateOf(string $iso): Carbon
    {
        return Carbon::parse("{$iso}T00:00:00Z")->utc();
    }

    /** Data de um filtro vindo do endereço; texto ou dia inexistente vale como filtro ausente. */
    public static function filterDate(?string $iso): ?Carbon
    {
        return $iso !== null && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $iso, $m) && checkdate((int) $m[2], (int) $m[3], (int) $m[1]) ? self::dateOf($iso) : null;
    }

    public static function addCycle(DateTimeInterface $d, ?string $cycle): Carbon
    {
        $x = Carbon::instance($d)->utc()->copy();
        $day = $x->day;
        $year = $x->year + ($cycle === 'YEARLY' ? 1 : 0);
        $month = $x->month + ($cycle === 'YEARLY' ? 0 : 1);
        if ($month > 12) {
            $month = 1;
            $year++;
        }
        $x->setDate($year, $month, 1);

        return $x->setDate($year, $month, min($day, $x->daysInMonth));
    }

    /** Cartão é informado na invoiceUrl. A recorrência aberta não exige tokenização. */
    public static function hostedBillingType(?string $billingType): string
    {
        return ! Js::truthy($billingType) || $billingType === 'CREDIT_CARD' ? 'UNDEFINED' : $billingType;
    }

    public static function money2(mixed $n): ?string
    {
        return $n === null ? null : self::fixed2(Js::number($n));
    }

    /** `Number(x).toFixed(2)`. */
    public static function fixed2(mixed $n): string
    {
        $v = (float) (is_int($n) || is_float($n) ? $n : Js::number($n));

        return is_nan($v) ? 'NaN' : number_format($v, 2, '.', '');
    }

    /** Data local `dd/mm/aaaa` a partir de um instante (parte da data em UTC, como no original). */
    public static function brDate(mixed $d): string
    {
        $iso = self::isoOf($d);

        return $iso === null ? '' : implode('/', array_reverse(explode('-', $iso)));
    }

    /**
     * Cobrança ou assinatura remota como array associativo, qualquer que seja a forma entregue pelo gateway.
     *
     * @return array<string, mixed>|null
     */
    public static function arr(mixed $value): ?array
    {
        if ($value === null) {
            return null;
        }
        if (is_array($value)) {
            return $value;
        }
        $decoded = json_decode((string) json_encode($value), true);

        return is_array($decoded) ? $decoded : null;
    }

    /** @return list<array<string, mixed>> */
    public static function arrList(mixed $list): array
    {
        $out = [];
        foreach ((is_iterable($list) ? $list : []) as $item) {
            $row = self::arr($item);
            if ($row !== null) {
                $out[] = $row;
            }
        }

        return $out;
    }

    /**
     * Falha de rede ou resposta inconclusiva do provedor (`e.network || e.ambiguous` no original): a emissão pode
     * ter acontecido e precisa de consulta por externalReference, nunca de um novo POST.
     */
    public static function uncertain(Throwable $e): bool
    {
        foreach (['network', 'ambiguous'] as $flag) {
            if (Js::truthy($e->{$flag} ?? null)) {
                return true;
            }
            if ($e instanceof AppError && Js::truthy($e->details[$flag] ?? null)) {
                return true;
            }
        }

        return false;
    }
}
