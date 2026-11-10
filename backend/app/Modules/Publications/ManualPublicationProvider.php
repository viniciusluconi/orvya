<?php

namespace App\Modules\Publications;

use Illuminate\Support\Carbon;

/** Só aceita importação (CSV/JSON): não captura nada automaticamente. */
class ManualPublicationProvider implements PublicationProvider
{
    public string $name = 'manual';

    public bool $automatic = false;

    public function fetchNew(array $search, ?Carbon $since): array
    {
        return [];
    }
}
