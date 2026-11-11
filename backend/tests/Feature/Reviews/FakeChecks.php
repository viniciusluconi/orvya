<?php

namespace Tests\Feature\Reviews;

use App\Modules\Reviews\Review\CheckRunner;

/** Verificações roteirizadas: cada nome falha nas primeiras N execuções e depois passa. Nunca chama o contêiner. */
class FakeChecks extends CheckRunner
{
    /** @var array<string, int> */
    public array $failures = [];

    /** @var list<string> */
    public array $ran = [];

    public function run(string $check, ?string $filter = null, ?callable $beat = null, ?callable $stop = null): array
    {
        $this->ran[] = $check.($filter ? ":{$filter}" : '');
        if ($beat) {
            $beat();
        }
        if (($this->failures[$check] ?? 0) > 0) {
            $this->failures[$check]--;

            return ['ok' => false, 'output' => "{$check}: 1 falha", 'seconds' => 1];
        }

        return ['ok' => true, 'output' => "{$check}: ok", 'seconds' => 1];
    }

    public function available(): bool
    {
        return true;
    }
}
