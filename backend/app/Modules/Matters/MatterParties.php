<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Shared\Matters;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\MatterParty;
use App\Models\StakeholderRole;

/** Partes do processo: resolve contatos e qualificações, grava as linhas e mantém o cliente principal. */
class MatterParties
{
    public function __construct(
        private MatterAccess $access,
        private MatterDetail $details,
        private MatterHistory $history,
    ) {}

    public function roleExists(string $roleId): bool
    {
        $tenantId = Ctx::tenantId();

        return StakeholderRole::query()->where('id', $roleId)->where(static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId))->exists();
    }

    /**
     * Partes gravadas, no formato da validação da ficha (`Schemas::matter`).
     *
     * @return list<array<string, mixed>>
     */
    public static function stored(string $matterId): array
    {
        return MatterParty::query()->where('matterId', $matterId)->get(['contactId', 'roleId', 'isClient', 'isMainClient'])->toArray();
    }

    /**
     * Resolve contatos/qualificações "creatable" e grava as partes do processo. Chame dentro de uma transação.
     * O polo vem do cadastro; sem ele (clientes antigos da API, edição pelo detalhe), segue a qualificação e, se ela não
     * tiver polo conhecido, mantém `$keepPole` (o polo anterior da parte editada).
     */
    public function writeParties(string $matterId, array $parties, ?string $retainedId = null, ?string $keepPole = null): void
    {
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $rows = array_values(array_filter($parties, static fn ($p) => Js::truthy($p['contactId'] ?? null) || Js::truthy($p['contactName'] ?? null)));
        $hasMain = false;
        foreach ($rows as $p) {
            $hasMain = $hasMain || ($p['isClient'] && $p['isMainClient']);
        }
        $data = [];
        foreach ($rows as $p) {
            $contactId = Js::truthy($p['contactId'] ?? null) ? $p['contactId'] : null;
            if ($contactId === null) {
                $contactId = Contact::query()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $p['contactName'], 'isClient' => $p['isClient'], 'createdById' => $userId])->id;
            } elseif ($p['isClient']) {
                Contact::query()->where('id', $contactId)->where('isClient', false)->update(['isClient' => true]);
            }
            $roleId = Js::truthy($p['roleId'] ?? null) ? $p['roleId'] : null;
            if ($roleId === null && Js::truthy($p['roleName'] ?? null)) {
                $existing = StakeholderRole::query()->whereRaw('"name" ILIKE ?', [Db::likeEscape($p['roleName'])])->where(static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId))->first();
                $roleId = $existing?->id ?? StakeholderRole::query()->create(['tenantId' => $tenantId, 'name' => $p['roleName']])->id;
            }
            $pole = $p['pole'] ?? null;
            if (! in_array($pole, Schemas::PARTY_POLES, true)) {
                $roleName = $roleId !== null ? StakeholderRole::query()->where('id', $roleId)->value('name') : ($p['roleName'] ?? null);
                $pole = Matters::matterPartyPole($roleName) ?? $keepPole;
            }
            $isMainClient = $p['isClient'] && $p['isMainClient'];
            if ($p['isClient'] && ! $hasMain) {
                $isMainClient = true;
                $hasMain = true;
            }
            $data[] = ($retainedId ? ['id' => $retainedId] : []) + ['tenantId' => $tenantId, 'matterId' => $matterId, 'contactId' => $contactId, 'roleId' => $roleId, 'pole' => $pole, 'isClient' => $p['isClient'], 'isMainClient' => $isMainClient];
        }
        if ($data !== []) {
            MatterParty::insertRows($data);
        }
    }

    public function listParties(string $id): array
    {
        return $this->details->get($id)['parties'];
    }

    public function addParty(string $id, array $p): array
    {
        $this->access->getEditable($id);
        if (Js::truthy($p['contactId'] ?? null) && ! Contact::query()->where('id', $p['contactId'])->whereNull('deletedAt')->exists()) {
            throw Errors::field('contactId', 'Contato não encontrado');
        }
        if (Js::truthy($p['roleId'] ?? null) && ! $this->roleExists($p['roleId'])) {
            throw Errors::field('roleId', 'Qualificação inválida');
        }
        $this->history->record($id, function () use ($id, $p) {
            if ($p['isClient'] && $p['isMainClient']) {
                MatterParty::query()->where('matterId', $id)->update(['isMainClient' => false]);
            }
            $hasMain = MatterParty::query()->where('matterId', $id)->where('isMainClient', true)->count() > 0;
            $this->writeParties($id, [['isMainClient' => $p['isClient'] && ($p['isMainClient'] || ! $hasMain)] + $p]);
            MatterRows::updateMatter($id, ['version' => MatterRows::bumpVersion()]);
        });

        return $this->listParties($id);
    }

    public function updateParty(string $id, string $partyId, array $p): array
    {
        $this->access->getEditable($id);
        $existing = MatterParty::query()->where('id', $partyId)->where('matterId', $id)->first();
        if (! $existing) {
            throw Errors::notFound('Parte não encontrada.');
        }
        // Mesma regra de addParty: trocar a parte para um contato excluído recriaria o vínculo com ele.
        if (Js::truthy($p['contactId'] ?? null) && $p['contactId'] !== $existing->contactId && ! Contact::query()->where('id', $p['contactId'])->whereNull('deletedAt')->exists()) {
            throw Errors::field('contactId', 'Contato não encontrado');
        }
        if (Js::truthy($p['roleId'] ?? null) && ! $this->roleExists($p['roleId'])) {
            throw Errors::field('roleId', 'Qualificação inválida');
        }
        $this->history->record($id, function () use ($id, $partyId, $p, $existing) {
            MatterParty::query()->where('id', $partyId)->delete();
            if ($p['isClient'] && $p['isMainClient']) {
                MatterParty::query()->where('matterId', $id)->update(['isMainClient' => false]);
            }
            $this->writeParties($id, [$p], $partyId, $existing->pole);
            $this->ensureClient($id);
            MatterRows::updateMatter($id, ['version' => MatterRows::bumpVersion()]);
        });

        return $this->listParties($id);
    }

    public function removeParty(string $id, string $partyId): array
    {
        $this->access->getEditable($id);
        $existing = MatterParty::query()->where('id', $partyId)->where('matterId', $id)->first();
        if (! $existing) {
            throw Errors::notFound('Parte não encontrada.');
        }
        if ($existing->isClient && MatterParty::query()->where('matterId', $id)->where('isClient', true)->count() <= 1) {
            throw Errors::rule('MATTER_NEEDS_CLIENT', 'O processo precisa ter ao menos um cliente.');
        }
        $this->history->record($id, function () use ($id, $partyId) {
            MatterParty::query()->where('id', $partyId)->delete();
            $this->ensureClient($id);
            MatterRows::updateMatter($id, ['version' => MatterRows::bumpVersion()]);
        });

        return $this->listParties($id);
    }

    private function ensureClient(string $matterId): void
    {
        $clients = MatterParty::query()->where('matterId', $matterId)->where('isClient', true)->get();
        if ($clients->isNotEmpty() && ! $clients->contains('isMainClient', true)) {
            MatterParty::query()->where('id', $clients[0]->id)->update(['isMainClient' => true]);
        }
    }
}
