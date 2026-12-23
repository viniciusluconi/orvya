<?php

namespace App\Modules\Portal;

use App\Core\Context\Ctx;
use App\Core\Services\FeatureAccess;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Membership;
use Closure;

/** Quem vê o quê no Portal do Cliente: a regra do processo do cliente, usada pelo portal e pelas telas do escritório. */
final class PortalVisibility
{
    /**
     * Processos dos contatos no portal: aqueles em que o contato é parte marcada como cliente e, se o próprio cadastro é
     * de cliente (`$clientIds`), também aqueles em que é parte e nenhuma parte está marcada como cliente (processos
     * importados ou vindos da busca por OAB sem o cliente marcado, que o app já mostra no contato). Processo com outro
     * cliente marcado não entra.
     *
     * @param  list<string>  $contactIds
     * @param  list<string>  $clientIds
     */
    public static function matterWhere(array $contactIds, array $clientIds): Closure
    {
        return static fn ($q) => $q->whereNull('deletedAt')->where(static function ($w) use ($contactIds, $clientIds) {
            $w->whereHas('parties', static fn ($p) => $p->whereIn('contactId', $contactIds)->where('isClient', true));
            if ($clientIds !== []) {
                $w->orWhere(static fn ($o) => $o->whereHas('parties', static fn ($p) => $p->whereIn('contactId', $clientIds))
                    ->whereDoesntHave('parties', static fn ($p) => $p->where('isClient', true)));
            }
        });
    }

    /**
     * Dos documentos compartilhados, os que algum cliente com acesso ativo ao portal vê: pelo contato do documento ou
     * pelo processo dele. Os demais estão marcados, mas ninguém os vê.
     *
     * @param  list<Document>  $documents
     * @return array<string, true> ids
     */
    public static function visibleDocuments(array $documents): array
    {
        $shared = array_filter($documents, static fn (Document $d) => $d->shareWithClient);
        if ($shared === [] || ! FeatureAccess::enabled('customerPortal', Ctx::tenantId())) {
            return [];
        }
        $contacts = Contact::query()->whereNull('deletedAt')
            ->whereIn('id', Membership::query()->where('isCustomerPortal', true)->where('status', 'ACTIVE')->whereNotNull('contactId')->select('contactId'))
            ->pluck('isClient', 'id');
        if ($contacts->isEmpty()) {
            return [];
        }
        $matterIds = array_values(array_unique(array_filter(array_map(static fn (Document $d) => $d->matterId, $shared))));
        $matters = $matterIds === [] ? collect() : Matter::query()->whereIn('id', $matterIds)
            ->where(self::matterWhere($contacts->keys()->all(), $contacts->filter()->keys()->all()))->pluck('id')->flip();

        $visible = [];
        foreach ($shared as $d) {
            if (($d->contactId && $contacts->has($d->contactId)) || ($d->matterId && $matters->has($d->matterId))) {
                $visible[$d->id] = true;
            }
        }

        return $visible;
    }
}
