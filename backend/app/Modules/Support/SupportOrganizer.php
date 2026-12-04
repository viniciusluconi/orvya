<?php

namespace App\Modules\Support;

use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Models\PushDevice;
use App\Models\SupportConversation;
use App\Models\SupportConversationLabel;
use App\Models\SupportLabel;
use App\Models\SupportNote;
use App\Models\User;
use App\Modules\Alerts\ApnsClient;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Organização das conversas do Atendimento no método do app do Chatwoot (03/12/2026):
 *
 * - Etiquetas: a lista da equipe (nome e cor) e as de cada conversa, com o filtro da lista. Mudar as etiquetas de uma
 *   conversa vira um evento (`support.labels`) na linha do tempo e em Atividades.
 * - Notas internas: texto só para a equipe, na linha do tempo da conversa; nunca vai para a pessoa nem mexe na última
 *   mensagem, nas não lidas ou na janela. Quem é @mencionado (pelo nome) recebe push no app do iPhone e e-mail.
 * - Adiar: a conversa sai da fila e do contador até a hora marcada (`snoozedUntil`); volta sozinha nessa hora, ou antes
 *   se a pessoa escrever (`wake`).
 */
class SupportOrganizer
{
    public const MAX_LABELS = 50;

    public const MAX_SNOOZE_DAYS = 90;

    public const JOB_MENTION = 'support.mention';

    public function __construct(private SupportEvents $events, private JobsService $jobs) {}

    // ---------------------------------------------------------------- etiquetas

    /** @return list<array{id: string, name: string, color: string, count: int}> */
    public function labels(): array
    {
        $counts = SupportConversationLabel::admin()->selectRaw('"labelId", count(*) AS n')->groupBy('labelId')->pluck('n', 'labelId');

        return SupportLabel::admin()->orderBy('position')->orderBy('name')->get()
            ->map(static fn (SupportLabel $l) => ['id' => $l->id, 'name' => $l->name, 'color' => $l->color, 'count' => (int) ($counts[$l->id] ?? 0)])
            ->values()->all();
    }

    /**
     * Salva a lista inteira: com `id` atualiza, sem `id` cria, e a etiqueta que sumiu da lista é apagada (sai também
     * das conversas). Nomes repetidos (sem diferenciar maiúsculas) não passam.
     *
     * @param  list<array{id?: string|null, name: string, color: string}>  $input
     * @return list<array{id: string, name: string, color: string, count: int}>
     */
    public function saveLabels(array $input): array
    {
        $seen = [];
        foreach ($input as $i => $label) {
            $key = mb_strtolower(trim($label['name']));
            if (isset($seen[$key])) {
                throw Errors::field("labels.$i.name", 'Já existe uma etiqueta com esse nome.');
            }
            $seen[$key] = true;
        }
        $existing = SupportLabel::admin()->get()->keyBy('id');
        $keep = [];
        foreach (array_values($input) as $position => $label) {
            $data = ['name' => trim($label['name']), 'color' => strtolower($label['color']), 'position' => $position];
            $id = $label['id'] ?? null;
            if ($id && $existing->has($id)) {
                SupportLabel::admin()->where('id', $id)->update($data + ['updatedAt' => Carbon::now()]);
                $keep[] = $id;
            } else {
                $keep[] = SupportLabel::admin()->create($data)->id;
            }
        }
        $removed = $existing->keys()->diff($keep)->values()->all();
        if ($removed) {
            SupportLabel::admin()->whereIn('id', $removed)->delete();
        }
        app(AuditService::class)->log(['action' => 'support.labelsSaved', 'entity' => 'SupportLabel', 'entityId' => null, 'tenantId' => null, 'after' => ['etiquetas' => array_map(static fn ($l) => $l['name'], $input)]]);

        return $this->labels();
    }

    /**
     * Etiquetas de cada conversa da página, de uma vez.
     *
     * @param  list<string>  $conversationIds
     * @return Collection<string, list<array{id: string, name: string, color: string}>>
     */
    public function labelsFor(array $conversationIds): Collection
    {
        if (! $conversationIds) {
            return collect();
        }
        $labels = SupportLabel::admin()->get()->keyBy('id');

        return SupportConversationLabel::admin()->whereIn('conversationId', $conversationIds)->get()
            ->groupBy('conversationId')
            ->map(static fn (Collection $rows) => $rows->map(static fn (SupportConversationLabel $r) => $labels->get($r->labelId))->filter()
                ->sortBy([['position', 'asc'], ['name', 'asc']])
                ->map(static fn (SupportLabel $l) => ['id' => $l->id, 'name' => $l->name, 'color' => $l->color])->values()->all());
    }

    /** @param  list<string>  $labelIds */
    public function setConversationLabels(SupportConversation $c, array $labelIds): void
    {
        $valid = SupportLabel::admin()->whereIn('id', array_values(array_unique($labelIds)))->get()->keyBy('id');
        $current = SupportConversationLabel::admin()->where('conversationId', $c->id)->pluck('labelId')->all();
        $next = $valid->keys()->all();
        $add = array_values(array_diff($next, $current));
        $remove = array_values(array_diff($current, $next));
        if (! $add && ! $remove) {
            return;
        }
        if ($remove) {
            SupportConversationLabel::admin()->where('conversationId', $c->id)->whereIn('labelId', $remove)->delete();
        }
        $now = Carbon::now();
        foreach ($add as $labelId) {
            SupportConversationLabel::admin()->insert(['conversationId' => $c->id, 'labelId' => $labelId, 'createdAt' => $now]);
        }
        $names = SupportLabel::admin()->whereIn('id', array_merge($add, $remove))->pluck('name', 'id');
        $this->events->log($c, 'support.labels', array_filter([
            'adicionadas' => array_values(array_map(static fn ($id) => $names[$id] ?? '?', $add)),
            'removidas' => array_values(array_map(static fn ($id) => $names[$id] ?? '?', $remove)),
        ]));
    }

    // ---------------------------------------------------------------- notas internas

    /** Quem atende e pode ser @mencionado. @return list<array{id: string, name: string}> */
    public function team(): array
    {
        return array_map(static fn (User $u) => ['id' => (string) $u->id, 'name' => (string) $u->name], SupportNotifier::team());
    }

    public function addNote(SupportConversation $c, User $by, string $text): SupportNote
    {
        $text = trim($text);
        $mentions = [];
        $lower = mb_strtolower($text);
        foreach (SupportNotifier::team() as $member) {
            $name = trim((string) $member->name);
            if ($member->id === $by->id || $name === '') {
                continue;
            }
            // "@Nome Completo" (o que a tela insere) ou "@Primeiro" seguido de algo que não é letra.
            $first = (string) (preg_split('/\s+/u', $name)[0] ?? '');
            $full = str_contains($lower, '@'.mb_strtolower($name));
            $short = $first !== '' && preg_match('/@'.preg_quote(mb_strtolower($first), '/').'(?![\p{L}\p{N}])/u', $lower) === 1;
            if ($full || $short) {
                $mentions[] = (string) $member->id;
            }
        }
        $note = SupportNote::admin()->create(['conversationId' => $c->id, 'authorId' => $by->id, 'body' => $text, 'mentions' => $mentions ?: null]);
        if ($mentions) {
            try {
                $this->jobs->enqueue(self::JOB_MENTION, ['noteId' => $note->id], [
                    'jobId' => 'support-mention-'.$note->id,
                    'attempts' => 3,
                    'backoff' => ['type' => 'exponential', 'delay' => 10_000],
                    'removeOnComplete' => ['age' => 3600],
                    'removeOnFail' => ['age' => 86400],
                ]);
            } catch (Throwable $e) {
                Log::warning('Atendimento: aviso de menção não enfileirado: '.$e->getMessage());
            }
        }

        return $note;
    }

    /**
     * Job `support.mention`: e-mail e push no app do iPhone para cada pessoa @mencionada na nota.
     *
     * @param  array{noteId: string}  $data
     * @return array{emails: int, pushes: int}
     */
    public function mentionJob(array $data): array
    {
        $result = ['emails' => 0, 'pushes' => 0];
        $note = SupportNote::admin()->where('id', (string) $data['noteId'])->first();
        $ids = $note && is_array($note->mentions) ? array_values(array_filter($note->mentions, 'is_string')) : [];
        if (! $note || ! $ids) {
            return $result;
        }
        $c = SupportConversation::admin()->with('contact')->where('id', $note->conversationId)->first();
        if (! $c) {
            return $result;
        }
        $author = $note->authorId ? (string) User::admin()->where('id', $note->authorId)->value('name') : 'Alguém da equipe';
        $title = $c->contact ? SupportContactsService::title($c->contact, null) : 'Contato';
        $url = rtrim((string) config('orvya.app_url'), '/').'/superadmin/support?conversation='.$c->id;
        $body = mb_strimwidth(trim((string) preg_replace('/\s+/u', ' ', $note->body)), 0, 180, '…');
        $users = User::admin()->whereIn('id', $ids)->where('isActive', true)->get(['id', 'name', 'email']);
        $mail = app(MailService::class);
        $html = MailTemplates::mailTemplate('support.mention', 'Você foi mencionado no Atendimento',
            '<p>'.MailTemplates::escapeHtml($author).' mencionou você numa nota interna da conversa com '.MailTemplates::escapeHtml($title).'.</p>'
            .MailTemplates::mailDetails([['Nota', mb_strimwidth($note->body, 0, 500, '…')]]),
            ['label' => 'Abrir a conversa', 'url' => $url]);
        foreach ($users as $u) {
            try {
                $mail->send(['to' => (string) $u->email, 'subject' => "Atendimento: {$author} mencionou você", 'template' => 'support.mention', 'html' => $html]);
                $result['emails']++;
            } catch (Throwable $e) {
                Log::warning('Atendimento: e-mail de menção não enviado', ['note' => $note->id, 'error' => $e->getMessage()]);
            }
        }
        $apns = app(ApnsClient::class);
        if ($apns->configured()) {
            $devices = PushDevice::admin()->whereIn('userId', $users->pluck('id')->all())->where('platform', 'IOS')
                ->whereHas('session', static fn ($s) => $s->whereNull('revokedAt')->whereNull('impersonatedBy')->where('absoluteExpiresAt', '>', Carbon::now()))
                ->get(['id', 'token', 'environment']);
            $payload = [
                'aps' => ['alert' => ['title' => mb_strimwidth($title, 0, 120, '…'), 'subtitle' => "{$author} mencionou você", 'body' => $body], 'sound' => 'default', 'thread-id' => 'support-'.$c->id],
                'link' => '/superadmin/support?conversation='.$c->id,
                'supportConversationId' => $c->id,
            ];
            foreach ($devices as $device) {
                $response = $apns->send($device->environment, $device->token, $payload, 'note-'.$note->id);
                if ($response['status'] === 200) {
                    $result['pushes']++;
                } elseif ($response['status'] === 410 || ($response['status'] === 400 && in_array($response['reason'], ['BadDeviceToken', 'DeviceTokenNotForTopic'], true))) {
                    PushDevice::admin()->where('id', $device->id)->where('token', $device->token)->delete();
                }
            }
        }

        return $result;
    }

    // ---------------------------------------------------------------- adiar

    /** Adia até `until` (no futuro, até 90 dias) ou reativa com null. */
    public function snooze(SupportConversation $c, ?string $until): SupportConversation
    {
        if ($until === null) {
            if ($c->snoozedUntil) {
                SupportConversation::admin()->where('id', $c->id)->update(['snoozedUntil' => null]);
                $this->events->log($c, 'support.unsnoozed');
            }

            return $c->refresh();
        }
        $at = Carbon::parse($until)->utc();
        if ($at->lte(Carbon::now()->addMinute())) {
            throw Errors::field('until', 'Escolha uma hora no futuro.');
        }
        if ($at->gt(Carbon::now()->addDays(self::MAX_SNOOZE_DAYS))) {
            throw Errors::field('until', 'Adie por até 90 dias.');
        }
        SupportConversation::admin()->where('id', $c->id)->update(['snoozedUntil' => $at]);
        $this->events->log($c, 'support.snoozed', ['ate' => $at->toIso8601ZuluString()]);

        return $c->refresh();
    }

    /** A pessoa escreveu: a conversa adiada volta para a fila na hora. */
    public function wake(SupportConversation $c): void
    {
        if ($c->snoozedUntil && $c->snoozedUntil->isFuture()) {
            SupportConversation::admin()->where('id', $c->id)->update(['snoozedUntil' => null]);
            $this->events->log($c, 'support.unsnoozed', ['motivo' => 'a pessoa escreveu']);
        }
    }

    /** Conversa adiada agora (a hora ainda não chegou). */
    public static function snoozed(SupportConversation $c): bool
    {
        return (bool) $c->snoozedUntil?->isFuture();
    }
}
