<?php

namespace App\Modules\Office;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Core\Support\MemberIdentity;
use App\Models\Activity;
use App\Models\DigitalCertificate;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use Collator;
use Throwable;

/** Equipes (Admin › Equipe) e Certificados digitais A1 (Admin › Certificado Digital). */
class TeamsService
{
    public function __construct(private AuditService $audit, private StorageService $storage) {}

    /** @param list<string> $userIds @return array<string, string> */
    private function names(array $userIds): array
    {
        if ($userIds === []) {
            return [];
        }
        $names = User::admin()->whereIn('id', $userIds)->pluck('name', 'id')->all();
        // Convidado aparece com o nome digitado aqui, nunca com o da identidade global.
        $unaccepted = Membership::query()->whereIn('userId', $userIds)->where(MemberIdentity::unaccepted())->get(['userId', 'inviteName']);
        foreach ($unaccepted as $m) {
            $names[$m->userId] = $m->inviteName ?? 'Convidado';
        }

        return $names;
    }

    /** @return list<array{id: string, name: string, createdAt: mixed, members: list<array{userId: string, name: string}>}> */
    public function list(): array
    {
        $teams = Team::query()->with('members')->orderBy('name')->get();
        $names = $this->names(array_values(array_unique($teams->flatMap(static fn ($t) => $t->members->pluck('userId'))->all())));
        $collator = new Collator('pt_BR');

        return $teams->map(static function ($t) use ($names, $collator) {
            $members = $t->members->map(static fn ($m) => ['userId' => $m->userId, 'name' => $names[$m->userId] ?? '—'])->all();
            usort($members, static fn ($a, $b) => $collator->compare($a['name'], $b['name']));

            return ['id' => $t->id, 'name' => $t->name, 'createdAt' => $t->createdAt, 'members' => $members];
        })->all();
    }

    public function get(string $id): array
    {
        foreach ($this->list() as $team) {
            if ($team['id'] === $id) {
                return $team;
            }
        }
        throw Errors::notFound('Equipe não encontrada.');
    }

    /** @return list<string> */
    private function validate(array $input, ?string $exceptId = null): array
    {
        $dup = Team::query()->where('name', 'ilike', Db::likeEscape($input['name']));
        if ($exceptId) {
            $dup->where('id', '!=', $exceptId);
        }
        if ($dup->first()) {
            throw Errors::field('name', 'Já existe uma equipe com este nome.');
        }
        $ids = array_values(array_unique($input['memberIds']));
        $valid = Membership::query()->whereIn('userId', $ids)->where('isCustomerPortal', false)->whereIn('status', ['ACTIVE', 'INVITED'])->count();
        if ($valid !== count($ids)) {
            throw Errors::field('memberIds', 'Selecione apenas usuários do escritório.');
        }

        return $ids;
    }

    public function create(array $input): array
    {
        $ids = $this->validate($input);
        $tenantId = Ctx::tenantId();
        $team = Db::tx(function () use ($tenantId, $input, $ids) {
            $t = Team::query()->create(['tenantId' => $tenantId, 'name' => $input['name']]);
            TeamMember::insertRows(array_map(static fn ($userId) => ['tenantId' => $tenantId, 'teamId' => $t->id, 'userId' => $userId], $ids));
            $this->audit->log(['action' => 'team.create', 'entity' => 'Team', 'entityId' => $t->id, 'after' => ['name' => $input['name'], 'memberIds' => $ids]], 'pgsql');

            return $t;
        });

        return $this->get($team->id);
    }

    public function update(string $id, array $input): array
    {
        $before = $this->get($id);
        $ids = $this->validate($input, $id);
        $tenantId = Ctx::tenantId();
        Db::tx(function () use ($id, $tenantId, $input, $ids, $before) {
            Team::query()->where('id', $id)->firstOrFail()->update(['name' => $input['name']]);
            TeamMember::query()->where('tenantId', $tenantId)->where('teamId', $id)->delete();
            TeamMember::insertRows(array_map(static fn ($userId) => ['tenantId' => $tenantId, 'teamId' => $id, 'userId' => $userId], $ids));
            $this->audit->log(['action' => 'team.update', 'entity' => 'Team', 'entityId' => $id, 'before' => $before, 'after' => ['name' => $input['name'], 'memberIds' => $ids]], 'pgsql');
        });

        return $this->get($id);
    }

    public function remove(string $id): void
    {
        $before = $this->get($id);
        $tenantId = Ctx::tenantId();
        $open = Activity::query()->where('responsibleTeamId', $id)->where('status', 'OPEN')->whereNull('deletedAt')->count();
        if ($open) {
            throw Errors::rule('TEAM_HAS_OPEN_ACTIVITIES', 'A equipe é responsável por '.($open === 1 ? '1 atividade em aberto' : "$open atividades em aberto").'. Transfira-as para outro responsável antes de excluir a equipe.');
        }
        Db::tx(function () use ($id, $tenantId, $before) {
            Matter::query()->where('tenantId', $tenantId)->where('teamId', $id)->update(['teamId' => null]);
            // Concluídas, canceladas e as da lixeira passam para quem as criou.
            Db::app()->update('UPDATE "Activity" SET "responsibleId" = "createdById", "responsibleTeamId" = NULL WHERE "tenantId" = ? AND "responsibleTeamId" = ?', [$tenantId, $id]);
            Team::query()->where('id', $id)->delete();
            $this->audit->log(['action' => 'team.delete', 'entity' => 'Team', 'entityId' => $id, 'before' => $before], 'pgsql');
        });
    }

    // ---------------- Certificados ----------------

    public function certificates(): array
    {
        // Senha e arquivo nunca são retornados.
        return DigitalCertificate::query()->orderByDesc('createdAt')->get()->map(static fn ($row) => self::certificateView($row))->all();
    }

    private static function certificateView(DigitalCertificate $row): array
    {
        $view = $row->toArray();
        unset($view['passwordEnc'], $view['storageKey']);

        return $view;
    }

    public function addCertificate(array $input, ?UploadFile $file): array
    {
        if (! $file) {
            throw Errors::field('file', 'Selecione o arquivo do certificado (.pfx ou .p12).');
        }
        if (! preg_match('/\.(pfx|p12)$/iD', $file->originalname)) {
            throw Errors::field('file', 'Formato inválido. Envie um arquivo .pfx ou .p12.');
        }
        if ($file->size > 1024 * 1024) {
            throw Errors::field('file', 'O arquivo deve ter no máximo 1 MB.');
        }
        $tenantId = Ctx::tenantId();
        $key = $this->storage->key($tenantId, 'certificates', $file->originalname.'.enc');
        $this->storage->put($key, Crypto::encryptBuffer($file->buffer), 'application/octet-stream');
        $row = Db::tx(function () use ($tenantId, $input, $key) {
            $created = DigitalCertificate::query()->create([
                'tenantId' => $tenantId, 'label' => $input['label'], 'storageKey' => $key, 'passwordEnc' => Crypto::encrypt($input['password']),
                'oabUf' => $input['oabUf'] ?? null, 'oabNumber' => $input['oabNumber'] ?? null,
            ]);
            $this->audit->log(['action' => 'certificate.create', 'entity' => 'DigitalCertificate', 'entityId' => $created->id, 'after' => ['label' => $created->label, 'oabUf' => $created->oabUf, 'oabNumber' => $created->oabNumber]], 'pgsql');

            return $created;
        });

        return self::certificateView($row);
    }

    public function removeCertificate(string $id): void
    {
        $row = DigitalCertificate::query()->where('id', $id)->first();
        if (! $row) {
            throw Errors::notFound('Certificado não encontrado.');
        }
        Db::tx(function () use ($id, $row) {
            DigitalCertificate::query()->where('id', $id)->delete();
            $this->audit->log(['action' => 'certificate.delete', 'entity' => 'DigitalCertificate', 'entityId' => $id, 'before' => ['label' => $row->label]], 'pgsql');
        });
        try {
            $this->storage->remove($row->storageKey);
        } catch (Throwable) {
            // Objeto órfão não impede a exclusão.
        }
    }
}
