<?php

namespace App\Modules\Contacts;

use App\Core\Database\Db;
use App\Core\Services\MailService;
use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\ContactNotification;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\Tenant;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Envio dos avisos ao cliente cadastrados na aba Notificações do contato. Uma rodada por dia (7h30 de Brasília), com
 * um e-mail por cadastro quando há novidade desde o último envio:
 *
 * - Andamentos dos processos: nos processos ativos em que o contato é cliente, os andamentos novos dos tribunais e os
 *   manuais compartilhados com o cliente desde então, mesmo criados antes. Fica de fora a carga histórica de um processo recém-importado (o
 *   andamento do tribunal precisa ter ocorrido até 15 dias antes do início da janela), as publicações do DJEN e as
 *   anotações internas.
 * - Audiências agendadas: audiências em aberto e ainda por vir nesses processos. No primeiro envio, todas as próximas;
 *   depois, as novas e as que mudaram de data ou de local. O que já foi avisado fica em `sentHearings`.
 * - Faturas emitidas: faturas em aberto (ou vencidas) emitidas em nome do contato.
 *
 * A janela vai do último envio (`lastSentAt`) até o início da rodada; enquanto nada foi enviado, olha 48 horas para
 * trás, e o histórico anterior nunca sai. Só escritórios em dia (ativos ou em teste dentro do prazo) enviam. O e-mail
 * e o novo `lastSentAt` são gravados juntos; no envio, `MailService` confere de novo se o cadastro continua ativo.
 */
final class ContactNotifications
{
    public const CRON = 'contacts.notifications';

    public const CRON_PATTERN = '30 7 * * *';

    public const TEMPLATE = 'contact.notification';

    private const FIRST_WINDOW_HOURS = 48;

    private const COURT_LOOKBACK_DAYS = 15;

    /** Linhas lidas por e-mail; o total entra na conta do "mais N" sem carregar tudo. */
    private const MAX_ROWS = 200;

    public function __construct(private MailService $mail) {}

    /**
     * Uma rodada. Com `$dryRun`, só monta os e-mails e devolve a prévia, sem gravar nem enviar nada.
     *
     * @return array{sent: int, empty: int, failed: int, preview: list<array{tenantId: string, notificationId: string, type: string, to: string, subject: string, count: int, html: string}>}
     */
    public function run(?Carbon $now = null, ?string $onlyTenant = null, bool $dryRun = false): array
    {
        $now = ($now ?? Carbon::now())->copy()->utc();
        $result = ['sent' => 0, 'empty' => 0, 'failed' => 0, 'preview' => []];
        $tenants = Tenant::admin()->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])
            ->when($onlyTenant, static fn ($q) => $q->where('id', $onlyTenant))
            ->get(['id', 'name', 'email', 'phone', 'status', 'trialEndsAt']);
        foreach ($tenants as $tenant) {
            // Teste vencido não envia, como os avisos de andamento da equipe.
            if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt($now)) {
                continue;
            }
            try {
                $this->runTenant($tenant, $now, $dryRun, $result);
            } catch (Throwable $e) {
                $result['failed']++;
                Log::error(self::CRON.": falha no escritório {$tenant->id}: ".$e->getMessage());
            }
        }

        return $result;
    }

    /** O cadastro do aviso ou, se ele saiu na mescla de contatos, o igual que ficou no lugar dele. */
    public static function current(string $notificationId): ?ContactNotification
    {
        return ContactNotification::admin()->where('id', $notificationId)->first()
            ?? ContactNotification::admin()->whereRaw('? = ANY("mergedIds")', [$notificationId])->first();
    }

    /** Ainda vale enviar? O cadastro pode ter sido removido ou descadastrado depois de o e-mail entrar na fila. */
    public static function stillActive(string $notificationId): bool
    {
        $n = self::current($notificationId);

        return $n !== null && $n->isActive && Contact::admin()->where('id', $n->contactId)->where('tenantId', $n->tenantId)->whereNull('deletedAt')->exists();
    }

    /** @param array{sent: int, empty: int, failed: int, preview: list<array<string, mixed>>} $result */
    private function runTenant(Tenant $tenant, Carbon $now, bool $dryRun, array &$result): void
    {
        $notifications = ContactNotification::admin()->where('tenantId', $tenant->id)->where('isActive', true)->orderBy('createdAt')->get();
        if ($notifications->isEmpty()) {
            return;
        }
        $contacts = Contact::admin()->where('tenantId', $tenant->id)->whereIn('id', $notifications->pluck('contactId')->unique()->values()->all())
            ->whereNull('deletedAt')->get(['id', 'name'])->keyBy('id');
        $office = ['name' => (string) $tenant->name, 'email' => $tenant->email, 'phone' => $tenant->phone];
        $matters = [];
        foreach ($notifications as $n) {
            $contact = $contacts->get($n->contactId);
            if (! $contact) {
                continue;
            }
            try {
                $from = $n->lastSentAt ? $n->lastSentAt->copy()->utc() : $now->copy()->subHours(self::FIRST_WINDOW_HOURS);
                $matters[$contact->id] ??= $this->clientMatters($tenant->id, $contact->id);
                $person = ['name' => (string) $contact->name];
                $mail = match ($n->type) {
                    'MOVEMENTS' => $this->movements($tenant->id, $matters[$contact->id], $from, $now, $office, $person),
                    'HEARINGS' => $this->hearings($tenant->id, $matters[$contact->id], $n, $now, $dryRun, $office, $person),
                    'BILLS' => $this->bills($tenant->id, $contact->id, $from, $now, $office, $person),
                    default => null,
                };
                if ($mail === null) {
                    $result['empty']++;

                    continue;
                }
                if ($dryRun) {
                    $result['preview'][] = ['tenantId' => $tenant->id, 'notificationId' => $n->id, 'type' => $n->type, 'to' => $n->email, 'subject' => $mail['subject'], 'count' => $mail['count'], 'html' => $mail['html']];

                    continue;
                }
                $this->send($tenant->id, $n, $mail, $from, $now);
                $result['sent']++;
            } catch (Throwable $e) {
                $result['failed']++;
                Log::error(self::CRON.": falha no aviso {$n->id} do escritório {$tenant->id}: ".$e->getMessage());
            }
        }
    }

    /** E-mail e marca do último envio no mesmo commit; a fila só depois. @param array{subject: string, html: string, sentHearings?: array<string, array{when: string, where: string}>} $mail */
    private function send(string $tenantId, ContactNotification $n, array $mail, Carbon $from, Carbon $now): void
    {
        $out = Db::adminTx(function () use ($tenantId, $n, $mail, $from, $now) {
            $out = $this->mail->persist([
                'tenantId' => $tenantId,
                'to' => $n->email,
                'template' => self::TEMPLATE,
                'subject' => $mail['subject'],
                'html' => $mail['html'],
                'contactNotificationId' => $n->id,
                'unsubscribeUrl' => ContactUnsubscribe::url($n->id),
            ], 'admin', 'contact-notification:'.$n->id.':'.$from->getTimestampMs());
            ContactNotification::admin()->where('id', $n->id)->where('tenantId', $tenantId)->first()
                ?->update(['lastSentAt' => $now] + (isset($mail['sentHearings']) ? ['sentHearings' => $mail['sentHearings']] : []));

            return $out;
        });
        $this->mail->enqueuePersisted($out);
    }

    /** Processos ativos, não excluídos, em que o contato é cliente. @return Collection<string, Matter> */
    private function clientMatters(string $tenantId, string $contactId): Collection
    {
        $ids = MatterParty::admin()->where('tenantId', $tenantId)->where('contactId', $contactId)->where('isClient', true)->pluck('matterId')->unique()->values()->all();
        if ($ids === []) {
            return collect();
        }

        return Matter::admin()->where('tenantId', $tenantId)->whereIn('id', $ids)->whereNull('deletedAt')->where('status', 'ACTIVE')
            ->get(['id', 'title', 'cnjNumber'])->keyBy('id');
    }

    /** @return array{title: string, cnj: string|null} */
    private static function matterInfo(Matter $m): array
    {
        return ['title' => (string) $m->title, 'cnj' => $m->cnjNumber ? Validators::formatCnj($m->cnjNumber) : null];
    }

    /**
     * @param  Collection<string, Matter>  $matters
     * @param  array<string, mixed>  $office
     * @param  array{name: string}  $person
     * @return array{subject: string, html: string, count: int}|null
     */
    private function movements(string $tenantId, Collection $matters, Carbon $from, Carbon $now, array $office, array $person): ?array
    {
        if ($matters->isEmpty()) {
            return null;
        }
        $courtFrom = $from->copy()->subDays(self::COURT_LOOKBACK_DAYS);
        $query = static fn () => Movement::admin()->where('tenantId', $tenantId)->whereIn('matterId', $matters->keys()->all())
            ->where(static fn ($q) => $q
                ->where(static fn ($w) => $w->where('source', 'AUTOMATIC')->where('occurredAt', '>=', $courtFrom)->where('createdAt', '>', $from)->where('createdAt', '<=', $now))
                // O manual vale desde que foi compartilhado, que pode ser depois de criado.
                ->orWhere(static fn ($w) => $w->where('source', 'MANUAL')->where('shareWithClient', true)
                    ->whereRaw('coalesce("sharedAt", "createdAt") > ? AND coalesce("sharedAt", "createdAt") <= ?', [$from, $now])));
        $total = $query()->count();
        if ($total === 0) {
            return null;
        }
        $rows = $query()->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')->limit(self::MAX_ROWS)
            ->get(['id', 'matterId', 'instanceId', 'occurredAt', 'contentHtml']);
        $instanceIds = $rows->pluck('instanceId')->filter()->unique()->values()->all();
        $instances = $instanceIds !== [] ? MatterInstance::admin()->where('tenantId', $tenantId)->whereIn('id', $instanceIds)->get(['id', 'kind', 'instance'])->keyBy('id') : collect();
        $groups = [];
        foreach ($rows as $m) {
            $matter = $matters->get($m->matterId);
            if (! $matter) {
                continue;
            }
            $instance = $m->instanceId ? $instances->get($m->instanceId) : null;
            $groups[$m->matterId] ??= ['matter' => self::matterInfo($matter), 'movements' => []];
            $groups[$m->matterId]['movements'][] = [
                'occurredAt' => $m->occurredAt,
                'contentHtml' => (string) $m->contentHtml,
                // Como o filtro de instâncias da ficha: "Recurso · 2º Grau".
                'instance' => $instance ? ($instance->kind === 'APPEAL' ? 'Recurso' : 'Desdobramento').' · '.(Enums::INSTANCE_LABEL[$instance->instance] ?? $instance->instance) : null,
            ];
        }

        return ContactNotificationMail::movements($office, $person, array_values($groups), $total) + ['count' => $total];
    }

    /**
     * @param  Collection<string, Matter>  $matters
     * @param  array<string, mixed>  $office
     * @param  array{name: string}  $person
     * @return array{subject: string, html: string, count: int, sentHearings: array<string, array{when: string, where: string}>}|null
     */
    private function hearings(string $tenantId, Collection $matters, ContactNotification $n, Carbon $now, bool $dryRun, array $office, array $person): ?array
    {
        if ($matters->isEmpty()) {
            return null;
        }
        $today = Carbon::parse($now->copy()->setTimezone('America/Sao_Paulo')->format('Y-m-d').'T00:00:00Z');
        $rows = Activity::admin()->where('tenantId', $tenantId)->whereIn('matterId', $matters->keys()->all())
            ->where('type', 'HEARING')->whereNull('deletedAt')->where('createdAt', '<=', $now)
            ->where(static fn ($q) => $q->where('startAt', '>=', $now)->orWhere(static fn ($w) => $w->whereNull('startAt')->where('dueDate', '>=', $today)))
            ->orderByRaw('"startAt" ASC NULLS LAST')->orderBy('dueDate')->orderBy('id')->limit(500)
            ->get(['id', 'matterId', 'title', 'startAt', 'dueDate', 'allDay', 'location', 'modality', 'meetingUrl', 'createdAt', 'status']);
        // Cadastro que já enviava antes de `sentHearings`: as criadas até o último envio já foram avisadas como estão.
        $legacy = $n->sentHearings === null && $n->lastSentAt !== null;
        $before = $legacy ? $rows->where('createdAt', '<=', $n->lastSentAt)->mapWithKeys(static fn (Activity $a) => [$a->id => self::hearingState($a)])->all() : [];
        $rows = $rows->where('status', 'OPEN');
        $current = $rows->mapWithKeys(static fn (Activity $a) => [$a->id => self::hearingState($a)])->all();
        // A que hoje não está na lista (concluída por engano, cliente desmarcado) segue lembrada até a data dela passar: se
        // voltar igual, não é novidade.
        $known = $legacy ? $before : array_filter((array) $n->sentHearings,
            static fn (array $sent, string $id) => isset($current[$id]) || substr($sent['when'], 0, 10) >= $today->format('Y-m-d'), ARRAY_FILTER_USE_BOTH);
        $rows = $rows->filter(static fn (Activity $a) => ($known[$a->id] ?? null) != $current[$a->id])->take(50)->values();
        if ($rows->isEmpty()) {
            if ($legacy && ! $dryRun) {
                $n->update(['sentHearings' => Js::obj($known)]);
            }

            return null;
        }
        $list = $rows->map(static fn (Activity $a) => [
            'title' => (string) $a->title,
            'startAt' => $a->startAt,
            'dueDate' => $a->dueDate,
            'allDay' => (bool) $a->allDay,
            'location' => $a->location,
            'modality' => $a->modality,
            'meetingUrl' => $a->meetingUrl,
            'matter' => ($matter = $matters->get($a->matterId)) ? self::matterInfo($matter) : null,
            'change' => isset($known[$a->id]) ? ($known[$a->id]['when'] === $current[$a->id]['when'] ? 'UPDATED' : 'RESCHEDULED') : null,
        ])->all();

        return ContactNotificationMail::hearings($office, $person, $list)
            + ['count' => count($list), 'sentHearings' => array_merge($known, array_intersect_key($current, $rows->keyBy('id')->all()))];
    }

    /** O que o cliente precisa saber de novo quando muda. @return array{when: string, where: string} */
    private static function hearingState(Activity $a): array
    {
        return [
            'when' => ($a->startAt?->copy()->utc()->format('Y-m-d\TH:i') ?? $a->dueDate?->format('Y-m-d') ?? '').($a->allDay ? ' dia inteiro' : ''),
            'where' => implode(' | ', [trim((string) $a->location), (string) $a->modality, trim((string) $a->meetingUrl)]),
        ];
    }

    /**
     * @param  array<string, mixed>  $office
     * @param  array{name: string}  $person
     * @return array{subject: string, html: string, count: int}|null
     */
    private function bills(string $tenantId, string $contactId, Carbon $from, Carbon $now, array $office, array $person): ?array
    {
        $rows = Bill::admin()->where('tenantId', $tenantId)->where('clientId', $contactId)->whereIn('status', ['OPEN', 'OVERDUE'])
            ->where('createdAt', '>', $from)->where('createdAt', '<=', $now)->orderBy('dueDate')->orderBy('number')->limit(50)
            ->get(['id', 'number', 'issueDate', 'dueDate', 'netValue', 'chargeUrl', 'boletoUrl', 'pixPayload', 'identificationField']);
        if ($rows->isEmpty()) {
            return null;
        }
        $list = $rows->map(static fn (Bill $b) => [
            'number' => $b->number,
            'issueDate' => $b->issueDate,
            'dueDate' => $b->dueDate,
            'netValue' => $b->netValue,
            'chargeUrl' => $b->chargeUrl,
            'boletoUrl' => $b->boletoUrl,
            'pixPayload' => $b->pixPayload,
            'identificationField' => $b->identificationField,
        ])->all();

        return ContactNotificationMail::bills($office, $person, $list) + ['count' => count($list)];
    }
}
