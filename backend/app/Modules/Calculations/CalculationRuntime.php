<?php

namespace App\Modules\Calculations;

use App\Core\Database\Db;
use Closure;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Estado da rotina de sincronização em andamento (runtime.ts). O `client` do original é sempre a conexão administrativa,
 * e o `AsyncLocalStorage` vira uma propriedade estática restaurada ao sair, já que cada processo PHP roda uma rotina por vez.
 */
final class CalculationRuntime
{
    /** @var array{signal?: ?CalculationCancellation, assert?: ?Closure}|null */
    private static ?array $current = null;

    /** @param array{signal?: ?CalculationCancellation, assert?: ?Closure} $runtime @template T @param Closure(): T $fn @return T */
    public static function withCalculationRuntime(array $runtime, Closure $fn): mixed
    {
        $previous = self::$current;
        self::$current = $runtime;
        try {
            return $fn();
        } finally {
            self::$current = $previous;
        }
    }

    public static function routineSignal(): ?CalculationCancellation
    {
        return self::$current['signal'] ?? null;
    }

    public static function assertRoutineOwnership(): void
    {
        if (self::routineSignal()?->aborted) {
            throw new RuntimeException('Sincronização interrompida');
        }
        if (self::$current === null) {
            throw new RuntimeException('Calculation runtime missing');
        }
        if (isset(self::$current['assert'])) {
            (self::$current['assert'])();
        }
    }

    /**
     * @template T
     *
     * @param  Closure(): T  $fn
     * @return T
     */
    public static function routineWrite(Closure $fn): mixed
    {
        return Db::adminTx(static function () use ($fn) {
            self::assertRoutineOwnership();

            return $fn();
        });
    }

    public static function logServerFailure(string $scope, Throwable $error): void
    {
        Log::error("CalculationIndices $scope: ".($error->getMessage() !== '' ? $error->getMessage() : 'Erro na sincronização'));
    }
}
