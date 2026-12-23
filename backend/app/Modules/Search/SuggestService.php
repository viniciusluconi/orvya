<?php

namespace App\Modules\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Shared\CourtCodes;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\MemberIdentity;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Folder;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use Collator;

/** Autocompletes (`GET /suggest`) e listas de membros e equipes. */
class SuggestService
{
    private static function like(string $term): string
    {
        return '%'.Db::likeEscape($term).'%';
    }

    /** @return list<array<string, mixed>> */
    public function suggest(string $type, string $q, int $limit, array $extra = []): array
    {
        $term = Js::trim($q);
        switch ($type) {
            case 'contact':
            case 'client':
                $query = Contact::query()->whereNull('deletedAt');
                if ($type === 'client') {
                    $query->where('isClient', true);
                }
                if ($term !== '') {
                    $like = self::like($term);
                    // CPF ou CNPJ, como na busca de contatos: há campos que pedem "Nome, CPF ou CNPJ".
                    $document = Validators::documentTerm($term);
                    $query->where(static fn ($o) => $o->where('name', 'ilike', $like)->orWhere('nickname', 'ilike', $like)
                        ->when(strlen($document) >= 5, static fn ($d) => $d->orWhereRaw("documents->>'cpf' LIKE ?", ["%$document%"])->orWhereRaw("documents->>'cnpj' LIKE ?", ["%$document%"])));
                }

                return $query->orderBy('name')->limit($limit)->get()
                    ->map(static fn (Contact $c) => ['id' => $c->id, 'label' => $c->name, 'sublabel' => $c->isClient ? 'Cliente' : $c->nickname, 'kind' => $c->kind, 'isClient' => $c->isClient])->all();

            case 'matter':
            case 'lawsuit':
                $query = Matter::query()->where(ActivityUtils::visibleMatterWhere(Ctx::member()));
                if ($type === 'lawsuit') {
                    $query->where('type', 'LAWSUIT');
                }
                if ($term !== '') {
                    $recordNumber = Matters::parseMatterRecordNumber($term);
                    $like = self::like($term);
                    $digits = (string) preg_replace('/[^0-9]/', '', $term);
                    $cnj = '%'.Db::likeEscape($digits !== '' ? $digits : $term).'%';
                    $query->where(static function ($o) use ($like, $cnj, $recordNumber) {
                        $o->where('title', 'ilike', $like)->orWhere('cnjNumber', 'like', $cnj);
                        if ($recordNumber !== null) {
                            $o->orWhere('recordNumber', $recordNumber);
                        }
                    });
                }

                return $query->orderByDesc('updatedAt')->limit($limit)->get()->map(static fn (Matter $m) => [
                    'id' => $m->id,
                    'label' => $m->title,
                    'sublabel' => implode(' · ', ['Ficha '.Matters::formatMatterRecordNumber($m->recordNumber), Js::truthy($m->cnjNumber) ? Validators::formatCnj($m->cnjNumber) : Enums::MATTER_TYPE_LABEL[$m->type]]),
                    'kind' => 'MATTER',
                    'matterType' => $m->type,
                ])->all();

            case 'consultation':
                $query = Consultation::query()->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere(Ctx::member()));
                if ($term !== '') {
                    $query->where('subject', 'ilike', self::like($term));
                }

                return $query->orderByDesc('updatedAt')->limit($limit)->get()
                    ->map(static fn (Consultation $c) => ['id' => $c->id, 'label' => $c->subject, 'sublabel' => 'Atendimento', 'kind' => 'CONSULTATION'])->all();

            case 'matter-or-consultation':
                $matters = $this->suggest('matter', $term, $limit, $extra);
                $consultations = $this->suggest('consultation', $term, (int) ceil($limit / 2), $extra);

                return array_slice([...$matters, ...$consultations], 0, $limit);

            case 'user':
                $query = Membership::admin()->where('tenantId', Ctx::tenantId())->where('status', 'ACTIVE')->where('isCustomerPortal', false);
                if ($term !== '') {
                    $like = self::like($term);
                    $query->whereHas('user', static fn ($u) => $u->where('name', 'ilike', $like));
                }

                return $query->with('user:id,name,email')
                    ->orderBy(User::query()->select('name')->whereColumn('User.id', 'Membership.userId'))
                    ->limit($limit)->get()
                    ->map(static fn (Membership $m) => ['id' => $m->userId, 'label' => $m->user->name, 'sublabel' => $m->user->email])->all();

            case 'responsible':
                // Responsável de atividade: usuários e equipes com membros (as equipes trazem `kind: 'TEAM'`).
                $users = $this->suggest('user', $term, $limit, $extra);
                $query = Team::query()->whereHas('members')->withCount('members as membersCount');
                if ($term !== '') {
                    $query->where('name', 'ilike', self::like($term));
                }
                $teams = $query->orderBy('name')->limit($limit)->get();

                return [
                    ...array_map(static fn ($u) => $u + ['kind' => 'USER'], $users),
                    ...$teams->map(static fn (Team $t) => ['id' => $t->id, 'label' => $t->name, 'sublabel' => 'Equipe · '.$t->membersCount.' '.((int) $t->membersCount === 1 ? 'membro' : 'membros'), 'kind' => 'TEAM'])->all(),
                ];

            case 'team':
                $query = Team::query();
                if ($term !== '') {
                    $query->where('name', 'ilike', self::like($term));
                }

                return $query->orderBy('name')->limit($limit)->get()->map(static fn (Team $t) => ['id' => $t->id, 'label' => $t->name])->all();

            case 'stakeholder-role':
                $query = StakeholderRole::query();
                if ($term !== '') {
                    $query->where('name', 'ilike', self::like($term));
                }

                return $query->orderBy('name')->limit($limit)->get()->map(static fn (StakeholderRole $r) => ['id' => $r->id, 'label' => $r->name, 'oppositeId' => $r->oppositeId])->all();

            case 'court':
                $query = Court::admin();
                if ($term !== '') {
                    $like = self::like($term);
                    // "TRF4" e "trf 4" acham o "TRF-4" do catálogo.
                    $code = self::like((string) CourtCodes::normalize($term));
                    $query->where(static fn ($o) => $o->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like)->orWhere('code', 'ilike', $code));
                }

                return $query->orderBy('code')->limit($limit)->get()->map(static fn (Court $c) => ['id' => $c->id, 'label' => $c->code, 'sublabel' => $c->name, 'code' => $c->code])->all();

            case 'folder':
                $query = Folder::query();
                if ($term !== '') {
                    $like = self::like($term);
                    $query->where(static fn ($o) => $o->where('name', 'ilike', $like)->orWhere('number', 'ilike', $like));
                }

                return $query->orderBy('name')->limit($limit)->get()->map(static fn (Folder $f) => ['id' => $f->id, 'label' => Js::truthy($f->number) ? "{$f->number} — {$f->name}" : $f->name])->all();

            case 'action-type':
                $query = Matter::query()->where(ActivityUtils::visibleMatterWhere(Ctx::member()));
                if ($term !== '') {
                    $query->where('actionType', 'ilike', self::like($term));
                } else {
                    $query->whereNotNull('actionType');
                }

                return $query->distinct()->limit($limit)->pluck('actionType')->filter(Js::truthy(...))->map(static fn ($a) => ['id' => $a, 'label' => $a])->values()->all();

            default:
                return [];
        }
    }

    public function members(): array
    {
        $rows = Membership::admin()->where('tenantId', Ctx::tenantId())->where('isCustomerPortal', false)->with('user:id,name,email')->get()
            ->map(static fn (Membership $m) => ['userId' => $m->userId, 'name' => MemberIdentity::memberName($m, $m->user), 'email' => $m->user->email, 'profile' => $m->profile, 'isAdmin' => $m->isAdmin, 'status' => $m->status])->all();
        // Ordena pelo nome exibido: convidado não revela nome global nem a posição dele na lista.
        $collator = new Collator('pt_BR');
        usort($rows, static fn ($a, $b) => $collator->compare($a['name'], $b['name']));

        return $rows;
    }

    /** Equipes do escritório (responsável de atividade), com os membros. */
    public function teams(): array
    {
        return Team::query()->with('members:teamId,userId')->orderBy('name')->get()
            ->map(static fn (Team $t) => ['id' => $t->id, 'name' => $t->name, 'memberIds' => $t->members->pluck('userId')->all()])->all();
    }
}
