<?php

namespace App\Modules\Matters;

use Illuminate\Support\Carbon;

/**
 * Provedor de dados judiciais: busca automática por CNJ/OAB e andamentos.
 *
 * `CourtLawsuit`: array com cnjNumber, courtCode, instance, title, actionType, courtBranch, courtForum, subject, claimValue,
 * distributedAt (AAAA-MM-DD), provenance?, movements? e parties (name, role, pole: ACTIVE|PASSIVE|THIRD).
 * `CourtMovement`: array com sourceKey?, source?, provisional?, loadedAt?, occurredAt (ISO UTC) e text.
 *
 * Opções de busca (`CourtSearchOptions`): idempotencyKey, selectedSource, parameters, modalityId, resumeSearchId e os callbacks
 * onAccepted(searchId), onResults(lawsuits), onGaps({ incomplete, withoutParties }: busca por OAB que terminou com algo de fora)
 * e assertActive(). Opções de coleta (`CourtCollectionOptions`): selectedSource, modalityId,
 * parameters, grade (G1|G2|TR|SUP), idempotencyKey (as leituras da mesma coleta), automatic e onSnapshot(lawsuit).
 *
 * Produção: {@see EngineCourtDataProvider}. Testes e seed: {@see MockCourtDataProvider}.
 */
interface CourtDataProvider
{
    public string $name { get; }

    /** @param array<string, mixed>|null $options @return array<string, mixed>|null */
    public function searchByCnj(string $cnjNumber, ?string $courtCode = null, ?array $options = null): ?array;

    /**
     * `$since`: só processos com comunicações a partir dessa data (releitura incremental).
     *
     * @param  array<string, mixed>|null  $options
     * @return list<array<string, mixed>>
     */
    public function searchByOab(string $oabNumber, string $oabUf, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array;

    /** @param array<string, mixed>|null $options @return list<array<string, mixed>> */
    public function fetchMovements(string $cnjNumber, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array;
}
