<?php

namespace App\Modules\Comments;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\RecordFollower;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Matters\MatterAccess;
use Illuminate\Database\UniqueConstraintViolationException;

/**
 * Comentários da equipe no processo, no atendimento e no contato, com @menção, e o "Seguir" do processo e do atendimento.
 *
 * - Quem vê o registro vê e escreve os comentários; quem não vê recebe 404.
 * - A menção avisa o colega (preferência "Comentários e menções"), só se ele vê o registro: o aviso leva o processo ou o
 *   atendimento como escopo, e o `AlertsService` confere o acesso de cada um.
 * - O comentário avisa também o responsável e quem segue o registro (no contato, só as menções).
 */
class CommentsService
{
    public const PREF_KEY = 'comments';

    /** Comentários devolvidos por registro (os mais recentes). */
    public const MAX_LIST = 500;

    private const COLUMN = ['MATTER' => 'matterId', 'CONSULTATION' => 'consultationId', 'CONTACT' => 'contactId'];

    public function __construct(private AuditService $audit, private AlertsService $alerts, private MatterAccess $matters) {}

    /** @return list<array<string, mixed>> */
    public function list(string $entity, string $id): array
    {
        $this->record($entity, $id);
        // Os mais recentes, em ordem cronológica: acima do limite, somem os mais antigos, nunca os novos.
        $rows = Comment::query()->where(self::COLUMN[$entity], $id)->where('kind', 'MANUAL')->orderByDesc('createdAt')->orderByDesc('id')->limit(self::MAX_LIST)->get();

        return $this->present(array_reverse($rows->all()));
    }

    /** @param array{entity: string, id: string, text: string, mentions: list<string>} $b */
    public function create(array $b): array
    {
        $record = $this->record($b['entity'], $b['id']);
        $me = Ctx::userId();
        // Só colegas ativos do escritório (fora do portal); o autor não se menciona.
        $mentions = array_values(array_diff(array_unique($b['mentions']), [$me]));
        $mentions = $mentions === [] ? [] : Membership::query()->whereIn('userId', $mentions)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->pluck('userId')->all();
        $comment = Comment::query()->create([
            'tenantId' => Ctx::tenantId(), self::COLUMN[$b['entity']] => $b['id'], 'authorId' => $me, 'kind' => 'MANUAL',
            'text' => $b['text'], 'mentions' => $mentions,
        ]);
        $this->audit->log(['action' => 'comment.create', 'entity' => 'Comment', 'entityId' => $comment->id, 'after' => ['entity' => $b['entity'], 'recordId' => $b['id'], 'mentions' => $mentions]]);
        $this->notify($b['entity'], $record, $comment, $mentions);

        return $this->present([$comment])[0];
    }

    public function remove(string $id): void
    {
        $c = Comment::query()->where('id', $id)->where('kind', 'MANUAL')->first();
        $entity = $c ? array_search(true, array_map(static fn ($col) => $c->{$col} !== null, self::COLUMN), true) : false;
        if (! $c || ! is_string($entity)) {
            throw Errors::notFound('Comentário não encontrado.');
        }
        $this->record($entity, (string) $c->{self::COLUMN[$entity]});
        if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $c->authorId])) {
            throw Errors::forbidden('Só quem escreveu (ou um coordenador) exclui o comentário.');
        }
        $c->delete();
        $this->audit->log(['action' => 'comment.delete', 'entity' => 'Comment', 'entityId' => $id, 'before' => ['entity' => $entity, 'text' => mb_substr((string) $c->text, 0, 500)]]);
    }

    /** @return array{following: bool, followers: int} */
    public function followState(string $entity, string $id): array
    {
        $this->record($entity, $id);
        $q = RecordFollower::query()->where(self::COLUMN[$entity], $id);

        return ['following' => (clone $q)->where('userId', Ctx::userId())->exists(), 'followers' => $q->count()];
    }

    /** @return array{following: bool, followers: int} */
    public function follow(string $entity, string $id, bool $on): array
    {
        $this->record($entity, $id);
        $column = self::COLUMN[$entity];
        if ($on) {
            try {
                RecordFollower::query()->firstOrCreate(['tenantId' => Ctx::tenantId(), 'userId' => Ctx::userId(), $column => $id]);
            } catch (UniqueConstraintViolationException) {
                // Dois cliques ao mesmo tempo: já segue.
            }
        } else {
            RecordFollower::query()->where('userId', Ctx::userId())->where($column, $id)->delete();
        }

        return $this->followState($entity, $id);
    }

    /** Registro que a pessoa vê (outro escritório, excluído ou sem acesso → 404). */
    private function record(string $entity, string $id): Matter|Consultation|Contact
    {
        if ($entity === 'MATTER') {
            return $this->matters->getVisible($id);
        }
        $record = $entity === 'CONSULTATION'
            ? Consultation::query()->where('id', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))->first()
            : Contact::query()->where('id', $id)->whereNull('deletedAt')->first();
        if (! $record) {
            throw Errors::notFound($entity === 'CONSULTATION' ? 'Atendimento não encontrado.' : 'Contato não encontrado.');
        }

        return $record;
    }

    /** @param list<string> $mentions */
    private function notify(string $entity, Matter|Consultation|Contact $record, Comment $comment, array $mentions): void
    {
        $me = Ctx::userId();
        $author = Ctx::get()->userName ?? 'Um colega';
        [$label, $link, $scope] = match ($entity) {
            'MATTER' => ["no processo {$record->title}", "/app/matters/{$record->id}?tab=comments", ['matterId' => $record->id]],
            'CONSULTATION' => ["no atendimento {$record->subject}", "/app/consultations/{$record->id}#comentarios", ['consultationId' => $record->id]],
            default => ["no contato {$record->name}", "/app/contacts/{$record->id}/comments", []],
        };
        $body = mb_substr(preg_replace('/\s+/u', ' ', (string) $comment->text) ?? '', 0, 300);
        $base = ['category' => 'OTHER', 'prefKey' => self::PREF_KEY, 'body' => $body, 'link' => $link, 'email' => true] + $scope;
        if ($mentions !== []) {
            $this->alerts->notify($mentions, $base + ['title' => mb_substr("$author mencionou você $label", 0, 200)]);
        }
        // Responsável e quem segue: o mesmo aviso do comentário, sem repetir para quem já foi mencionado.
        $watchers = match ($entity) {
            'MATTER' => [...ActivityUtils::responsibleUserIds($record->responsibleId, $record->responsibleTeamId), ...Followers::ofMatter($record->tenantId, $record->id)],
            'CONSULTATION' => [...ActivityUtils::responsibleUserIds($record->responsibleId), ...Followers::ofConsultation($record->tenantId, $record->id)],
            default => [],
        };
        $watchers = array_values(array_diff(array_unique($watchers), [$me], $mentions));
        if ($watchers !== []) {
            $this->alerts->notify($watchers, $base + ['title' => mb_substr("Novo comentário de $author $label", 0, 200)]);
        }
    }

    /** @param list<Comment> $rows @return list<array<string, mixed>> */
    private function present(array $rows): array
    {
        $ids = [];
        foreach ($rows as $r) {
            $ids[] = $r->authorId;
            array_push($ids, ...(array) $r->mentions);
        }
        $ids = array_values(array_unique(array_filter($ids)));
        $names = $ids === [] ? collect() : User::admin()->whereIn('id', $ids)->pluck('name', 'id');
        $member = Ctx::member();

        return array_map(static fn (Comment $r) => [
            'id' => $r->id,
            'text' => $r->text,
            'createdAt' => $r->createdAt?->toIso8601String(),
            'authorId' => $r->authorId,
            'authorName' => $r->authorId ? ($names[$r->authorId] ?? null) : null,
            'mentions' => array_map(static fn ($u) => ['id' => $u, 'name' => $names[$u] ?? null], (array) $r->mentions),
            'canDelete' => Permissions::canDeleteRecord($member, ['createdById' => $r->authorId]),
        ], $rows);
    }
}
