<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Dates;
use App\Models\Holiday;
use Illuminate\Support\Carbon;

/** Feriados: nacionais (globais + calculados) e do escritório (forense/municipal/estadual) (holidays.service.ts). */
class HolidaysService
{
    public function __construct(private AuditService $audit) {}

    private static function yearStart(int $year): Carbon
    {
        return Carbon::create($year, 1, 1, 0, 0, 0, 'UTC');
    }

    private static function yearEnd(int $year): Carbon
    {
        return Carbon::create($year, 12, 31, 0, 0, 0, 'UTC');
    }

    private static function globalOrOwn($query, string $tenantId): void
    {
        $query->where(static fn ($w) => $w->whereNull('tenantId')->orWhere('tenantId', $tenantId));
    }

    public function list(int $year): array
    {
        $tenantId = Ctx::tenantId();
        $rows = Holiday::query()->whereBetween('date', [self::yearStart($year), self::yearEnd($year)])->tap(static fn ($q) => self::globalOrOwn($q, $tenantId))->orderBy('date')->get();
        $items = $rows->map(static fn (Holiday $h) => ['id' => $h->id, 'date' => Dates::toISODate($h->date), 'name' => $h->name, 'scope' => $h->scope, 'uf' => $h->uf, 'city' => $h->city, 'isNational' => $h->tenantId === null])->all();
        if (! array_filter($items, static fn (array $i) => $i['isNational'])) {
            foreach (Dates::nationalHolidays($year) as $h) {
                $items[] = ['id' => "nat-{$h['date']}", 'date' => $h['date'], 'name' => $h['name'], 'scope' => 'NACIONAL', 'uf' => null, 'city' => null, 'isNational' => true];
            }
        }
        usort($items, static fn (array $a, array $b) => strcmp($a['date'], $b['date']));

        return $items;
    }

    /** @param array{date: string, name: string, scope: string, uf?: ?string, city?: ?string} $b */
    public function create(array $b): array
    {
        $tenantId = Ctx::tenantId();
        $h = Holiday::query()->create(['tenantId' => $tenantId, 'date' => Dates::parseISODate($b['date']), 'name' => $b['name'], 'scope' => $b['scope'], 'uf' => $b['uf'] ?? null, 'city' => $b['city'] ?? null]);
        $this->audit->log(['action' => 'holiday.create', 'entity' => 'Holiday', 'entityId' => $h->id, 'after' => $h]);

        return array_merge($h->toArray(), ['date' => Dates::toISODate($h->date)]);
    }

    public function remove(string $id): void
    {
        $tenantId = Ctx::tenantId();
        $h = Holiday::query()->where('id', $id)->where('tenantId', $tenantId)->first();
        if (! $h) {
            throw Errors::notFound();
        }
        Holiday::query()->where('id', $id)->where('tenantId', $tenantId)->delete();
        $this->audit->log(['action' => 'holiday.delete', 'entity' => 'Holiday', 'entityId' => $id, 'before' => $h]);
    }

    /**
     * Datas 'YYYY-MM-DD' não úteis (feriados) para os anos informados, como conjunto indexado por data.
     *
     * @param  list<int>  $years
     * @return array<string, true>
     */
    public function holidaySet(array $years, ?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $years = array_values(array_unique($years));
        $set = [];
        foreach ($years as $year) {
            foreach (Dates::nationalHolidays($year) as $h) {
                $set[$h['date']] = true;
            }
        }
        $min = min($years);
        $max = max($years);
        $dates = Ctx::runAsTenant($tenantId, static fn () => Holiday::query()->whereBetween('date', [self::yearStart($min), self::yearEnd($max)])->tap(static fn ($q) => self::globalOrOwn($q, $tenantId))->get(['date']));
        foreach ($dates as $row) {
            $set[Dates::toISODate($row->date)] = true;
        }

        return $set;
    }

    /**
     * Calcula as datas dos passos de um workflow (dias úteis consideram feriados nacionais + do escritório).
     *
     * @param  iterable<array{offsetSign: int, offsetDays: int, businessDays: bool, baseDate: string}>  $steps
     * @return list<string>
     */
    public function computeDates(iterable $steps, ?string $activityDate, ?string $today = null): array
    {
        $today ??= ActivityUtils::spToday();
        $base = $activityDate ?? $today;
        $years = [(int) substr($base, 0, 4), (int) substr($today, 0, 4)];
        $list = [];
        foreach ($steps as $s) {
            $list[] = is_array($s) ? $s : ['offsetSign' => $s->offsetSign, 'offsetDays' => $s->offsetDays, 'businessDays' => $s->businessDays, 'baseDate' => $s->baseDate];
        }
        $maxDays = max([0, ...array_column($list, 'offsetDays')]);
        $span = (int) ceil(($maxDays * 1.6) / 365) + 1;
        $all = [];
        foreach ($years as $y) {
            for ($i = -$span; $i <= $span; $i++) {
                $all[] = $y + $i;
            }
        }
        $set = $this->holidaySet($all);

        return array_map(static function (array $s) use ($today, $base, $set) {
            $start = Dates::parseISODate($s['baseDate'] === 'CREATION_DATE' ? $today : $base);

            return Dates::toISODate(Dates::addBusinessDays($start, $s['offsetSign'] * $s['offsetDays'], $set, $s['businessDays']));
        }, $list);
    }
}
