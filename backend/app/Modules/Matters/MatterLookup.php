<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\Court;
use App\Models\StakeholderRole;

/** Consulta da capa do processo no tribunal, para preencher o rascunho de cadastro. */
class MatterLookup
{
    public function __construct(
        private AuditService $audit,
        private CourtDataProvider $court,
    ) {}

    /** Consulta a capa para preencher um rascunho, sem cadastrar partes ou ativar monitoramento. */
    public function lookup(array $input): array
    {
        if (! $this->featureOn('lawsuitSearch', Ctx::tenantId())) {
            throw Errors::forbidden('A busca automática de processos está desativada para o seu escritório.', 'FEATURE_DISABLED');
        }
        $courtId = Js::truthy($input['courtId'] ?? null) ? $input['courtId'] : null;
        $selectedCourt = $courtId ? Court::admin()->find($courtId) : null;
        if ($courtId && ! $selectedCourt) {
            throw Errors::field('courtId', 'Tribunal não encontrado.');
        }
        $found = $this->court->searchByCnj($input['cnjNumber'], $selectedCourt?->code);
        if (! $found) {
            throw Errors::notFound('Nenhum processo encontrado para este número.');
        }
        if (Validators::onlyDigits($found['cnjNumber'] ?? '') !== $input['cnjNumber']) {
            throw Errors::upstream('A consulta retornou dados de outro número de processo. Tente novamente.');
        }
        $court = CourtLink::resolveResultCourt($found['courtCode'] ?? null, $selectedCourt?->id);
        $parties = array_values(array_filter($found['parties'] ?? [], static fn ($party) => Js::trim((string) ($party['name'] ?? '')) !== ''));
        $contacts = Contact::query()->whereNull('deletedAt')
            ->whereRaw('lower("name") = ANY(SELECT lower(x) FROM unnest(?::text[]) AS x)', [Db::arrayParam(array_map(static fn ($party) => Js::trim($party['name']), $parties))])
            ->orderBy('id')->get(['id', 'name', 'isClient']);
        $tenantId = Ctx::tenantId();
        $roles = StakeholderRole::query()->where(static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId))
            ->whereRaw('lower("name") = ANY(SELECT lower(x) FROM unnest(?::text[]) AS x)', [Db::arrayParam(array_map(static fn ($party) => (string) ($party['role'] ?? ''), $parties))])
            ->orderBy('id')->get(['id', 'name']);
        // Juízo no formato do app ("3º Juizado Especial Cível de Cascavel/PR"), com a competência pela classe.
        $courtDivision = (string) CourtNames::normalizeMatter([$found['courtDivision'] ?? null, $found['courtBranch'] ?? null, $found['courtForum'] ?? null], [
            'actionType' => $found['actionType'] ?? null,
            'cnjNumber' => $input['cnjNumber'],
            'courtCode' => $court?->code ?? ($found['courtCode'] ?? null),
            'instance' => $found['instance'] ?? null,
        ]);
        $actionType = Js::trim((string) ($found['actionType'] ?? ''));
        $subject = Js::trim((string) ($found['subject'] ?? ''));
        $result = [
            'cnjNumber' => $input['cnjNumber'],
            'court' => $court ? ['id' => $court->id, 'code' => $court->code, 'name' => $court->name] : null,
            'instance' => in_array($found['instance'] ?? null, Enums::INSTANCES, true) ? $found['instance'] : null,
            'courtDivision' => $courtDivision !== '' ? $courtDivision : null,
            'actionType' => $actionType !== '' ? $actionType : null,
            'subject' => $subject !== '' ? $subject : null,
            'claimValue' => self::decimalFixed2($found['claimValue'] ?? null),
            'distributedAt' => Dates::isValidISODate($found['distributedAt'] ?? null) ? $found['distributedAt'] : null,
            'parties' => array_map(static function (array $party) use ($contacts, $roles) {
                $name = Js::trim($party['name']);
                $contact = $contacts->first(static fn ($c) => mb_strtolower($c->name, 'UTF-8') === mb_strtolower($name, 'UTF-8'));
                $roleName = Js::trim((string) ($party['role'] ?? ''));
                $role = $roles->first(static fn ($r) => mb_strtolower($r->name, 'UTF-8') === mb_strtolower($roleName, 'UTF-8'));

                $pole = in_array($party['pole'] ?? null, Schemas::PARTY_POLES, true) ? $party['pole'] : Matters::matterPartyPole($roleName);

                return ['contactId' => $contact?->id, 'contactName' => $name, 'roleId' => $role?->id, 'roleName' => $roleName !== '' ? $roleName : null, 'pole' => $pole, 'isClient' => $contact?->isClient ?? false];
            }, $parties),
        ];
        $this->audit->log(['action' => 'matter.lookup', 'entity' => 'Matter', 'after' => ['cnjNumber' => $input['cnjNumber']]]);

        return $result;
    }

    /** Disponibilidade do módulo no plano do escritório. */
    private function featureOn(string $key, string $tenantId): bool
    {
        return FeatureAccess::enabled($key, $tenantId);
    }

    /** Valor da capa com duas casas, como `new Prisma.Decimal(v).toFixed(2)`. Valores inválidos da fonte não são preenchidos. */
    private static function decimalFixed2(mixed $value): ?string
    {
        if (! Js::truthy($value)) {
            return null;
        }
        $text = (string) $value;
        if (! preg_match('/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/D', $text)) {
            return null;
        }
        if (stripos($text, 'e') !== false) {
            return number_format((float) $text, 2, '.', '');
        }
        $negative = $text[0] === '-';
        $abs = ltrim($text, '+-');
        $rounded = bcadd($abs, '0.005', 2);

        return ($negative && bccomp($abs, '0', 30) !== 0 ? '-' : '').$rounded;
    }
}
