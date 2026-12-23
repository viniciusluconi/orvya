<?php

namespace App\Modules\Marketing;

use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Shared\Origin;
use App\Models\TenantAttribution;
use Illuminate\Support\Carbon;
use InvalidArgumentException;
use stdClass;
use Throwable;

/**
 * Origem e marcos do funil de cada escritório ("TenantAttribution"). A origem é gravada uma vez, na provisão do
 * escritório; os marcos (teste, processos importados, primeira publicação tratada, primeiro pagamento) só são
 * preenchidos na primeira vez. Nenhuma falha aqui interrompe o cadastro, a importação, o tratamento ou o pagamento.
 */
class AttributionService
{
    public const MILESTONES = ['trialStartedAt', 'importedAt', 'firstTreatedAt', 'firstPaidAt'];

    /**
     * Grava a origem do escritório recém-criado, dentro da transação do cadastro, num ponto de salvamento: se falhar,
     * o cadastro segue sem a origem.
     *
     * @param  array<string, mixed>  $origin  origem crua (será saneada)
     */
    public function recordSignup(string $tenantId, ?string $userId, array $origin, string $channel, bool $trial): void
    {
        $clean = Origin::sanitize($origin);
        $now = Carbon::now();
        try {
            Db::admin()->transaction(static function () use ($tenantId, $userId, $clean, $channel, $trial, $now) {
                TenantAttribution::admin()->create(Origin::columns($clean) + [
                    'id' => Cuid::generate(), 'tenantId' => $tenantId, 'userId' => $userId, 'channel' => in_array($channel, ['GOOGLE', 'APPLE'], true) ? $channel : 'EMAIL',
                    'signupAt' => $now, 'trialStartedAt' => $trial ? $now : null,
                ]);
            });
        } catch (Throwable $e) {
            report($e);
        }
    }

    /**
     * Preenche um marco do funil só se ainda estiver vazio (a primeira vez vale). Escritório sem registro de origem
     * (criado antes da medição, pelo Super Admin ou pela instalação) ganha um registro sem origem.
     *
     * @param  array<string, mixed>  $extra  colunas que acompanham o marco (ex.: importedMatters, firstPaidCents)
     */
    public function milestone(string $tenantId, string $field, Carbon $at, array $extra = []): bool
    {
        if (! in_array($field, self::MILESTONES, true)) {
            throw new InvalidArgumentException("Marco desconhecido: $field");
        }
        try {
            return Db::admin()->transaction(static function () use ($tenantId, $field, $at, $extra) {
                $row = TenantAttribution::admin()->where('tenantId', $tenantId)->lockForUpdate()->first();
                if (! $row) {
                    TenantAttribution::admin()->create(['id' => Cuid::generate(), 'tenantId' => $tenantId, 'channel' => 'EMAIL', 'signupAt' => $at, $field => $at] + $extra);

                    return true;
                }
                if ($row->{$field} !== null) {
                    return false;
                }
                TenantAttribution::admin()->where('id', $row->id)->where('tenantId', $tenantId)->update([$field => $at, 'updatedAt' => Carbon::now()] + $extra);

                return true;
            });
        } catch (Throwable $e) {
            report($e);

            return false;
        }
    }

    /** @return array<string, mixed>|null */
    public function forTenant(string $tenantId): ?array
    {
        $row = TenantAttribution::admin()->where('tenantId', $tenantId)->first();
        if (! $row) {
            return null;
        }
        $iso = static fn ($d) => $d ? Carbon::parse($d)->utc()->format('Y-m-d\TH:i:s.v\Z') : null;
        $origin = [];
        foreach (Origin::COLUMNS as $key => $column) {
            if ($row->{$column} !== null) {
                $origin[$key] = $column === 'arrivedAt' ? $iso($row->{$column}) : $row->{$column};
            }
        }

        return [
            'origin' => $origin === [] ? new stdClass : $origin,
            'channel' => $row->channel,
            'clickType' => Origin::clickType($origin),
            'signupAt' => $iso($row->signupAt), 'trialStartedAt' => $iso($row->trialStartedAt), 'importedAt' => $iso($row->importedAt),
            'importedMatters' => $row->importedMatters, 'firstTreatedAt' => $iso($row->firstTreatedAt), 'firstPaidAt' => $iso($row->firstPaidAt),
            'firstPaidCents' => $row->firstPaidCents === null ? null : (int) $row->firstPaidCents,
        ];
    }
}
