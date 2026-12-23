<?php

namespace App\Modules\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Models\StakeholderRole;

/** Autocompletes, listas auxiliares e qualificação "creatable" (suggest.controller.ts). */
class SuggestController extends Controller
{
    public function __construct(private SuggestService $svc) {}

    public function suggest()
    {
        $q = $this->query(Schemas::suggestQuery());

        return $this->svc->suggest($q['type'], $q['q'], $q['limit'], []);
    }

    public function members()
    {
        return $this->svc->members();
    }

    public function teams()
    {
        return $this->svc->teams();
    }

    /** Qualificação "creatable": cria o par (ex.: Autor ↔ Réu) no escritório. */
    public function createRole()
    {
        $b = $this->body(Schemas::createRole());
        $tenantId = Ctx::tenantId();
        if (StakeholderRole::query()->whereRaw('"name" ILIKE ?', [Db::likeEscape($b['name'])])->exists()) {
            throw Errors::field('name', 'Esta qualificação já existe.');
        }

        return Db::tx(static function () use ($b, $tenantId) {
            $role = StakeholderRole::query()->create(['tenantId' => $tenantId, 'name' => $b['name']]);
            if (isset($b['oppositeName']) && $b['oppositeName'] !== '') {
                $opposite = StakeholderRole::query()->create(['tenantId' => $tenantId, 'name' => $b['oppositeName'], 'oppositeId' => $role->id]);
                $role->update(['oppositeId' => $opposite->id]);
            }

            return $role;
        });
    }
}
