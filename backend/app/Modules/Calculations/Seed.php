<?php

namespace App\Modules\Calculations;

use App\Models\MonetaryIndexValue;
use App\Modules\Calculations\Connectors\BcbSgs;

/** Carga única do IPCA-E de 01/1992 a 04/2000 pela SGS 10764 (seed.ts); de 05/2000 em diante o IPCA-E é derivado do IPCA-15. */
final class Seed
{
    private const IPCA_E_SEED_FROM = '1992-01-01';

    private const IPCA_E_SEED_TO = '2000-04-30';

    /** A carga única ainda não foi feita (nenhum valor do IPCA-E antes de 05/2000). */
    public static function isIpcaESeedPending(): bool
    {
        return MonetaryIndexValue::admin()->where('indexCode', 'IPCA_E')->where('refDate', '<', Sync::IPCA_E_DERIVED_START)->count() === 0;
    }

    public static function seedIpcaE(): bool
    {
        return Sync::loadSeedSeries(
            'IPCA_E',
            static fn () => BcbSgs::fetchSgs(10764, self::IPCA_E_SEED_FROM, self::IPCA_E_SEED_TO, ['daily' => false]),
            ['from' => self::IPCA_E_SEED_FROM, 'toExclusive' => Sync::IPCA_E_DERIVED_START],
        );
    }
}
