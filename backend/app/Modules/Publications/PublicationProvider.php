<?php

namespace App\Modules\Publications;

use Illuminate\Support\Carbon;

/**
 * Provedor de publicações: captura em diários oficiais e intimações eletrônicas.
 *
 * `PublicationSearchRef`: array com id, kind, name, oabNumber, oabUf, scope, states, courtCodes e personKind?.
 * `RawPublication`: array com publishedAt (Carbon), journal, content, cnjNumber e externalId?.
 */
interface PublicationProvider
{
    public string $name { get; }

    /** Captura automática habilitada? (false = somente importação manual). */
    public bool $automatic { get; }

    /** @param array<string, mixed> $search @return list<array<string, mixed>> */
    public function fetchNew(array $search, ?Carbon $since): array;
}
