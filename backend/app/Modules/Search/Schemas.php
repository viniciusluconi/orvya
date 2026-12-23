<?php

namespace App\Modules\Search;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação da busca global e das sugestões (search.controller.ts, suggest.controller.ts). */
final class Schemas
{
    public static function searchQuery(): Schema
    {
        return Z::object([
            'q' => Z::string()->default(''),
            'type' => Z::enum(['all', ...SearchService::SEARCH_TYPES])->default('all'),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(20),
            // `totals=1`: objeto `{ items, nextCursor, total, totals }` em vez da lista de antes.
            'totals' => Z::enum(['1'])->optional(),
            'cursor' => Z::string()->optional(),
        ]);
    }

    public static function suggestQuery(): Schema
    {
        return Z::object([
            'type' => Z::enum(['contact', 'client', 'matter', 'lawsuit', 'consultation', 'matter-or-consultation', 'user', 'team', 'responsible', 'stakeholder-role', 'court', 'folder', 'action-type'])->default('contact'),
            'q' => Z::string()->max(200)->default(''),
            'limit' => Z::coerceNumber()->int()->min(1)->max(50)->default(10),
        ]);
    }

    public static function createRole(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->min(2)->max(60),
            'oppositeName' => Z::string()->trim()->max(60)->optional(),
        ]);
    }
}
