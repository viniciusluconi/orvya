<?php

namespace Tests\Feature\Reviews;

use App\Modules\Reviews\Review\CheckRunner;

/**
 * Verificações roteirizadas: cada nome falha nas primeiras N execuções e depois passa; as de $infra falham por
 * infraestrutura. A correção de estilo devolve $styleFixes uma vez. Nunca chama o contêiner.
 */
class FakeChecks extends CheckRunner
{
    /** @var array<string, int> */
    public array $failures = [];

    /** @var list<string> */
    public array $infra = [];

    /** @var array<string, array{before: string, content: string}> */
    public array $styleFixes = [];

    /** @var list<string> */
    public array $ran = [];

    public function run(string $check, ?string $filter = null, ?callable $beat = null, ?callable $stop = null, ?string $from = null): array
    {
        $this->ran[] = $check.($filter ? ":{$filter}" : '');
        if ($beat) {
            $beat();
        }
        if (in_array($check, $this->infra, true)) {
            return ['ok' => false, 'infra' => true, 'output' => "{$check}: contêiner de verificações indisponível", 'seconds' => 0];
        }
        if (($this->failures[$check] ?? 0) > 0) {
            $this->failures[$check]--;

            return ['ok' => false, 'output' => "{$check}: 1 falha", 'seconds' => 1];
        }

        return ['ok' => true, 'output' => "{$check}: ok", 'seconds' => 1];
    }

    public function fixStyle(?callable $beat = null, ?callable $stop = null): array
    {
        $this->ran[] = 'fix-style';
        $files = $this->styleFixes;
        $this->styleFixes = [];

        return ['ok' => true, 'output' => 'pint: ok', 'seconds' => 0, 'files' => $files];
    }

    protected function sharedSnapshot(): ?string
    {
        return null;
    }

    public function available(): bool
    {
        return true;
    }
}
