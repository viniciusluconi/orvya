<?php

namespace App\Modules\Billing;

use App\Core\Shared\Money;
use DateTimeInterface;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/** Datas puras (@db.Date) e dinheiro em centavos usados por faturamento e financeiro (billing/util.ts). */
final class BillingUtil
{
    /**
     * Fração líquida da fatura após as retenções (`taxes.taxableBase` e `taxes.totalRetained`), em centavos.
     * Sem base tributável, o honorário é recebido integralmente.
     */
    public static function netRatio(mixed $taxes): float
    {
        $taxes = is_array($taxes) ? $taxes : [];
        $taxable = Money::toCents($taxes['taxableBase'] ?? null);
        $retained = Money::toCents($taxes['totalRetained'] ?? null);

        return $taxable > 0 ? ($taxable - $retained) / $taxable : 1;
    }

    /**
     * Parte de cada honorário no líquido da fatura, em centavos: a sobra do arredondamento vai para os maiores restos, e a
     * soma é exatamente o líquido. A ordem de `$values` (id do honorário => valor) desempata.
     *
     * @param  array<string, int>  $values
     * @return array<string, int>
     */
    public static function netShares(array $values, mixed $taxes): array
    {
        $ratio = self::netRatio($taxes);
        $shares = array_map(static fn (int $cents) => (int) floor($cents * $ratio), $values);
        $rest = array_map(static fn (int $cents) => $cents * $ratio - floor($cents * $ratio), $values);
        arsort($rest);
        $left = (int) Money::round(array_sum($values) * $ratio) - array_sum($shares);
        foreach (array_slice(array_keys($rest), 0, max(0, $left)) as $id) {
            $shares[$id]++;
        }

        return $shares;
    }

    /** Valor recebido de um honorário da fatura paga: mesma regra na baixa manual e no webhook do provedor. */
    public static function receivedValue(mixed $value, float $ratio): string
    {
        return Money::fromCents((int) Money::round(Money::toCents($value) * $ratio));
    }

    /** "aaaa-mm-dd" → meia-noite UTC (formato das colunas @db.Date). */
    public static function dateOf(string $iso): Carbon
    {
        return Carbon::parse(substr($iso, 0, 10).'T00:00:00.000Z')->utc();
    }

    /** Date (@db.Date) → "aaaa-mm-dd". */
    public static function isoOf(DateTimeInterface|string $d): string
    {
        return is_string($d) ? substr($d, 0, 10) : Carbon::instance($d)->utc()->format('Y-m-d');
    }

    /** Hoje no fuso do escritório (America/Sao_Paulo) em "aaaa-mm-dd". */
    public static function todayIsoSP(?DateTimeInterface $now = null): string
    {
        return Carbon::instance($now ?? Carbon::now())->setTimezone('America/Sao_Paulo')->format('Y-m-d');
    }

    /** Soma meses mantendo o dia (limitado ao último dia do mês). */
    public static function addMonthsIso(string $iso, int $n): string
    {
        [$y, $m, $d] = array_map('intval', explode('-', substr($iso, 0, 10)));
        $total = $y * 12 + ($m - 1) + $n;
        $ny = (int) floor($total / 12);
        $nm = ($total % 12) + 1;
        $last = (int) gmdate('t', gmmktime(12, 0, 0, $nm, 1, $ny));

        return sprintf('%04d-%02d-%02d', $ny, $nm, min($d, $last));
    }

    /** Nome original gravado no fim da chave de um anexo (`decodeURIComponent(key.split('/').pop())`). */
    public static function attachmentName(string $key): string
    {
        $parts = explode('/', $key);

        return rawurldecode((string) end($parts));
    }

    /**
     * O editor de .docx troca o arquivo do anexo a cada gravação, e a identidade muda junto. O visualizador aberto guarda
     * a antiga: aqui fica por onde ele segue até o arquivo novo, por mais tempo do que uma tela costuma ficar aberta.
     */
    public static function rememberAttachmentReplaced(string $tenantId, string $oldId, string $newId): void
    {
        Cache::put("attachment:replaced:$tenantId:$oldId", $newId, 7 * 86400);
    }

    /** Identidade do anexo depois das gravações do editor; sem gravação, a própria. Só o editor muda o destino. */
    public static function latestAttachmentId(string $tenantId, string $id): string
    {
        while (is_string($next = Cache::get("attachment:replaced:$tenantId:$id"))) {
            $id = $next;
        }

        return $id;
    }

    public static function cents(mixed $v): int
    {
        return Money::toCents($v);
    }

    public static function fromCents(int $c): string
    {
        return Money::fromCents($c);
    }

    /** Primeiro dia do mês e primeiro dia do mês seguinte para "aaaa-mm". @return array{gte: Carbon, lt: Carbon} */
    public static function monthRange(string $ym): array
    {
        [$y, $m] = array_map('intval', explode('-', $ym));
        $start = Carbon::create($y, $m, 1, 0, 0, 0, 'UTC');

        return ['gte' => $start, 'lt' => $start->copy()->addMonth()];
    }
}
