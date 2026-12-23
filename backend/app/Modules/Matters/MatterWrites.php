<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Team;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Publications\PublicationLink;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Throwable;

/** Cadastro e edição do processo: valida referências, monta as colunas e trata situação, destaque e banner. */
class MatterWrites
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private MatterAccess $access,
        private MatterDetail $details,
        private MatterParties $parties,
        private MatterAlerts $alerts,
    ) {}

    /**
     * Referências do formulário. Na edição (`$current`), só as que mudam: a tela manda o cadastro inteiro de volta, e o
     * responsável que saiu do escritório, a equipe sem membros ou a parte na lixeira, já gravados no processo, não
     * impedem corrigir o resto.
     */
    private function validateRefs(array $b, ?Matter $current = null): void
    {
        $tenantId = Ctx::tenantId();
        $kept = static fn (string $field) => $current !== null && ($b[$field] ?? null) === $current->{$field};
        $stored = $current ? MatterParties::stored($current->id) : [];
        [$contacts, $roles] = [array_column($stored, 'contactId'), array_column($stored, 'roleId')];
        $sameResponsible = $kept('responsibleId') && $kept('responsibleTeamId');
        if (! $sameResponsible && Js::truthy($b['responsibleId'] ?? null)) {
            $membership = Membership::admin()->where('tenantId', $tenantId)->where('userId', $b['responsibleId'])->first();
            if (! $membership || $membership->status !== 'ACTIVE' || $membership->isCustomerPortal) {
                throw Errors::field('responsibleId', 'Responsável inválido');
            }
        } elseif (! $sameResponsible && ! Team::query()->where('id', $b['responsibleTeamId'] ?? '')->whereHas('members')->exists()) {
            throw Errors::field('responsibleId', 'Equipe responsável inválida ou sem membros');
        }
        if (! $kept('teamId') && Js::truthy($b['teamId'] ?? null) && ! Team::query()->where('id', $b['teamId'])->exists()) {
            throw Errors::field('teamId', 'Equipe inválida');
        }
        if (! $kept('courtId') && Js::truthy($b['courtId'] ?? null) && ! Court::admin()->where('id', $b['courtId'])->exists()) {
            throw Errors::field('courtId', 'Tribunal inválido');
        }
        foreach ($b['parties'] as $i => $p) {
            if (Js::truthy($p['contactId'] ?? null) && ! in_array($p['contactId'], $contacts, true) && ! Contact::query()->where('id', $p['contactId'])->whereNull('deletedAt')->exists()) {
                throw Errors::field("parties[$i].contactId", 'Contato não encontrado');
            }
            if (Js::truthy($p['roleId'] ?? null) && ! in_array($p['roleId'], $roles, true) && ! $this->parties->roleExists($p['roleId'])) {
                throw Errors::field("parties[$i].roleId", 'Qualificação inválida');
            }
        }
    }

    /**
     * Colunas gravadas no processo. Valor monetário ausente na edição não altera a coluna, como `undefined` no Prisma.
     * O juízo fica num campo só, no formato do app (`CourtNames`), com a competência pela classe processual.
     */
    private function columns(array $b): array
    {
        $isCase = $b['type'] === 'CASE';
        $courtDivision = $isCase ? '' : self::courtDivision($b);
        $columns = [
            'title' => $b['title'],
            'instance' => $isCase ? null : ($b['instance'] ?? 'FIRST'),
            'cnjNumber' => $isCase ? null : $b['cnjNumber'],
            'courtId' => $isCase ? null : $b['courtId'],
            'courtDivision' => $isCase || $courtDivision === '' ? null : $courtDivision,
            'courtBranch' => null,
            'courtForum' => null,
            'actionType' => $isCase ? null : $b['actionType'],
            'tribunalUrl' => $isCase ? null : $b['tribunalUrl'],
            'subject' => $b['subject'],
            'notes' => $b['notes'],
            'distributedAt' => $isCase || ! Js::truthy($b['distributedAt'] ?? null) ? null : MattersUtil::pureDate($b['distributedAt']),
            'responsibleId' => Js::truthy($b['responsibleId'] ?? null) ? $b['responsibleId'] : null,
            'responsibleTeamId' => Js::truthy($b['responsibleId'] ?? null) ? null : ($b['responsibleTeamId'] ?? null),
            'visibility' => $b['visibility'],
            'teamId' => $b['visibility'] === 'TEAM' ? $b['teamId'] : null,
        ];
        foreach (['claimValue', 'convictionValue'] as $field) {
            if ($isCase || array_key_exists($field, $b)) {
                $columns[$field] = $isCase ? null : $b[$field];
            }
        }
        if (array_key_exists('judicialSecrecy', $b)) {
            $columns['judicialSecrecy'] = (bool) $b['judicialSecrecy'];
        }

        return $columns;
    }

    /** O juízo como fica gravado. @param array<string, mixed> $b */
    public static function courtDivision(array $b): string
    {
        return (string) CourtNames::normalizeMatter([$b['courtDivision'] ?? null, $b['courtBranch'] ?? null, $b['courtForum'] ?? null], [
            'actionType' => $b['actionType'] ?? null,
            'cnjNumber' => $b['cnjNumber'] ?? null,
            'courtCode' => Js::truthy($b['courtId'] ?? null) ? Court::admin()->where('id', $b['courtId'])->value('code') : null,
            'instance' => $b['instance'] ?? null,
        ]);
    }

    /** O processo ligado a um tribunal não troca de número nem de tribunal. @param array<string, mixed> $b */
    public static function requireUnlinked(Matter $current, array $b): void
    {
        if ($current->isMonitored && ($current->cnjNumber !== $b['cnjNumber'] || $current->courtId !== $b['courtId'])) {
            throw Errors::field($current->cnjNumber !== $b['cnjNumber'] ? 'cnjNumber' : 'courtId', 'Desvincule o processo do tribunal antes de alterar o número CNJ ou o tribunal.');
        }
    }

    public function create(array $b): array
    {
        $this->validateRefs($b);
        $tenantId = Ctx::tenantId();
        $consultation = null;
        if (Js::truthy($b['fromConsultationId'] ?? null)) {
            $found = Consultation::query()->where('id', $b['fromConsultationId'])->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))
                ->first(['id', 'createdById', 'responsibleId', 'matterId', 'restrictedMatterId']);
            if (! $found) {
                throw Errors::field('fromConsultationId', 'Atendimento não encontrado');
            }
            // Vincular move o atendimento (e o que depende dele) para a visibilidade do novo processo: exige edição e
            // atendimento ainda sem processo, senão quem só o vê o tiraria de um processo restrito (AUTZ-07).
            if (! Permissions::canEditRecord(Ctx::member(), $found)) {
                throw Errors::forbidden();
            }
            // Solto de processo público (em segredo de justiça), o atendimento não tem visibilidade a proteger: pode mudar.
            $restricted = $found->restrictedMatterId && Matter::query()->where('id', $found->restrictedMatterId)->where('visibility', '!=', 'PUBLIC')->exists();
            if ($found->matterId || $restricted) {
                throw Errors::field('fromConsultationId', 'Atendimento já vinculado a um processo');
            }
            $consultation = $found->id;
        }
        $id = Db::tx(function () use ($b, $tenantId, $consultation) {
            $m = Matter::query()->create(['tenantId' => $tenantId, 'type' => $b['type'], 'createdById' => Ctx::userId(), 'fromConsultationId' => $consultation] + $this->columns($b));
            $this->parties->writeParties($m->id, $b['parties']);
            if ($consultation) {
                $linked = Consultation::query()->where('id', $consultation)->whereNull('matterId')
                    ->where(static fn ($q) => $q->whereNull('restrictedMatterId')->orWhereHas('restrictedMatter', static fn ($r) => $r->where('visibility', 'PUBLIC')))->update(['matterId' => $m->id]);
                if ($linked !== 1) {
                    throw Errors::field('fromConsultationId', 'Atendimento já vinculado a um processo');
                }
            }

            return $m->id;
        });
        $saved = $this->details->get($id);
        $this->audit->log(['action' => 'matter.create', 'entity' => 'Matter', 'entityId' => $id, 'after' => ['title' => $saved['title'], 'type' => $b['type']]]);
        $this->linkPublications($saved['cnjNumber']);

        return $saved;
    }

    public function update(string $id, array $b, ?int $ifMatch): array
    {
        $current = $this->access->getEditable($id);
        if ($ifMatch !== null && $ifMatch !== $current->version) {
            throw MattersUtil::VERSION_CONFLICT();
        }
        if ($b['type'] !== $current->type && $b['type'] === 'CASE' && ($current->isMonitored || MatterInstance::query()->where('matterId', $id)->count() > 0)) {
            throw Errors::field('type', 'Processos com monitoramento, recursos ou desdobramentos devem permanecer como judiciais.');
        }
        self::requireUnlinked($current, $b);
        $this->validateRefs($b, $current);
        $before = MatterHistory::snapshot($id);
        Db::tx(function () use ($id, $b, $current) {
            $updated = Matter::query()->where('id', $id)->where('version', $current->version)->whereNull('deletedAt')
                ->update($this->columns($b) + ['type' => $b['type'], 'version' => MatterRows::bumpVersion()]);
            if ($updated === 0) {
                throw MattersUtil::VERSION_CONFLICT();
            }
            MatterParty::query()->where('matterId', $id)->delete();
            $this->parties->writeParties($id, $b['parties']);
        });
        $saved = $this->details->get($id);
        // Antes e depois de cada campo alterado, para o histórico da ficha.
        [$old, $new] = MatterHistory::changes($before, MatterHistory::snapshot($id));
        $this->audit->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $id, 'before' => $old + ['version' => $current->version], 'after' => $new]);
        if ($saved['cnjNumber'] !== $current->cnjNumber) {
            $this->linkPublications($saved['cnjNumber']);
        }

        return $saved;
    }

    /** Publicações recebidas antes do cadastro do número. Melhor esforço: a tela segue sugerindo o processo pelo CNJ. */
    private function linkPublications(?string $cnjNumber): void
    {
        if (! Js::truthy($cnjNumber)) {
            return;
        }
        try {
            PublicationLink::linkPublicationsToMatters(Ctx::tenantId());
        } catch (Throwable) {
            // O vínculo volta a ser tentado na próxima captura ou importação.
        }
    }

    public function setStatus(string $id, string $status): array
    {
        $m = $this->access->getEditable($id);
        if ($m->status === $status) {
            return $this->details->get($id);
        }
        Db::tx(function () use ($id, $status) {
            if ($status === 'CLOSED') {
                $this->limits->deactivateMonitoring($id);
            }
            MatterRows::updateMatter($id, ['status' => $status, 'closedAt' => $status === 'CLOSED' ? Carbon::now() : null, 'version' => MatterRows::bumpVersion()]);
        });
        $this->audit->log(['action' => $status === 'CLOSED' ? 'matter.close' : 'matter.reopen', 'entity' => 'Matter', 'entityId' => $id, 'before' => ['status' => $m->status], 'after' => ['status' => $status]]);
        // Honorários "% no êxito" com alerta ao encerrar: avisa o responsável, salvo se já faturado, recebido ou cancelado.
        if ($status === 'CLOSED' && FeatureAccess::enabled('billing', Ctx::tenantId())) {
            $honoraries = Honorary::query()->where('matterId', $id)->where('alertOnClose', true)->whereNotIn('status', ['BILLED', 'RECEIVED', 'CANCELED'])->whereNull('deletedAt')->get();
            if ($honoraries->isNotEmpty()) {
                $this->alerts->createAlerts(array_values(array_unique($honoraries->pluck('responsibleId')->all())), ['category' => 'FINANCIAL', 'title' => "Processo encerrado: {$m->title}", 'body' => 'Há honorário com % no êxito a ser cobrado.', 'link' => "/app/matters/$id", 'prefKey' => 'financial'], $m);
            }
        }

        return $this->details->get($id);
    }

    public function setImportant(string $id, bool $important): array
    {
        // A marca vale para o escritório inteiro: segue a mesma regra de edição do processo.
        $this->access->getEditable($id);
        MatterRows::updateMatter($id, ['isImportant' => $important]);

        return ['id' => $id, 'isImportant' => $important];
    }

    public function setHonoraryBanner(string $id, bool $dismissed): array
    {
        $this->access->getVisible($id);
        MatterRows::updateMatter($id, ['honoraryBannerDismissed' => $dismissed]);
        if ($dismissed) {
            $this->audit->log(['action' => 'matter.honorary_banner.dismiss', 'entity' => 'Matter', 'entityId' => $id]);
        }

        return ['id' => $id, 'honoraryBannerDismissed' => $dismissed];
    }
}
