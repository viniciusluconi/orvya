<?php

namespace App\Core\Shared\Calc\Engine;

/**
 * Acesso às séries (engine/provider.ts). Todos os dados usados por calculate() precisam estar em memória antes da chamada
 * (em produção: LoadProvider). Percentuais como publicados (0.56 = 0,56%).
 */
interface IndexProvider
{
    /** Início e último dia coberto da série. Lança exceção se a série não foi carregada. @return array{firstDate: string, coveredThrough: string} */
    public function coverage(string $code): array;

    /** % da competência (índices mensais e TAXA_LEGAL); null se não publicado. */
    public function monthlyPct(string $code, int $competence): ?Dec;

    /** Dias publicados (dias úteis) em [from, toExclusive), em ordem crescente, % ao dia. @return list<array{date: string, pct: Dec}> */
    public function dailyPct(string $code, string $from, string $toExclusive): array;

    /** Meta SELIC vigente na data (% a.a.); null se desconhecida. */
    public function selicTargetAt(string $date): ?Dec;
}
