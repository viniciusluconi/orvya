<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\EventsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Core\Support\MatterAccess;
use App\Core\Support\Pagination;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Documents\DocumentEngine;
use App\Modules\Documents\DocumentsService;
use App\Modules\Documents\Files;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/**
 * Envelopes do ODSign no Orvya: espelho local da conta (lista com busca, filtros e pastas como no app do ODSign),
 * criação com documentos enviados ou já guardados no Orvya, envio, reenvio, anulação, exclusão e restauração (só no
 * Orvya: a API do ODSign não exclui), trilha de auditoria, downloads e os vínculos do Orvya (contato, processo e o
 * documento em que o PDF assinado foi arquivado).
 *
 * O espelho é atualizado pela abertura dos detalhes (sempre do ODSign), pelos webhooks e pela conferência periódica
 * (`GET /envelopes?from_date=...`), como recomenda o checklist de produção do ODSign.
 */
class OdsignEnvelopesService
{
    /** Páginas lidas de uma vez: incremental (a cada 30 min) e importação completa (na conexão) ou o resto dela, em fila. */
    private const SYNC_PAGES = 10;

    private const FULL_SYNC_PAGES = 100;

    /** Sobreposição da conferência incremental, para alterações gravadas no mesmo instante da anterior. */
    public const SYNC_OVERLAP_MINUTES = 10;

    /**
     * Início da regra de guardar todo documento assinado (17/12/2026, em São Paulo). O que terminou antes dela, ou antes de
     * o escritório conectar a conta, não entra sozinho.
     */
    private const ARCHIVE_SINCE = '2026-12-17T03:00:00Z';

    /** Documentos assinados que faltam, buscados a cada conferência. */
    private const ARCHIVE_PER_SYNC = 5;

    /** Situações avisadas a quem vê o envelope no escritório (preferência `odsign`), com o início do título do aviso. */
    private const STATUS_NOTICE = [
        'completed' => 'Envelope concluído', 'declined' => 'Envelope recusado', 'voided' => 'Envelope anulado', 'expired' => 'Envelope expirado',
    ];

    /** Avisos dos envelopes apontam para os detalhes; o contador do menu conta os não lidos com este início de link. */
    private const NOTICE_LINK = '/app/odsign/envelopes/';

    private const DOWNLOAD_SUFFIX = [
        'signed' => ['-assinado.pdf', Http::PDF], 'original' => ['-original.pdf', Http::PDF], 'final' => ['-final.pdf', Http::PDF],
        'certificate' => ['-certificado.pdf', Http::PDF], 'package' => ['-trilha-completa.zip', 'application/zip'],
        'timestamp' => ['-carimbo-do-tempo.tsr', 'application/timestamp-reply'],
    ];

    /** O Orvya dispensa o e-mail com WhatsApp ou SMS, mas a API v1 do ODSign recusa o envelope sem ele. */
    public const EMAIL_REQUIRED = 'O ODSign ainda exige o e-mail de todos os destinatários, mesmo com envio por WhatsApp ou SMS.';

    public function __construct(
        private OdsignConnectionService $connections,
        private AuditService $audit,
        private StorageService $storage,
    ) {}

    // ---------- Datas e normalização ----------

    private static function date(mixed $value): ?Carbon
    {
        if (! is_string($value) || $value === '') {
            return null;
        }
        try {
            return Carbon::parse($value)->utc();
        } catch (Throwable) {
            return null;
        }
    }

    private static function iso(mixed $value): ?string
    {
        $date = $value instanceof Carbon ? $value : self::date($value);

        return $date?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z');
    }

    /** Nome de arquivo a partir do assunto, como o app do ODSign (assunto + sufixo do tipo). */
    private static function fileBase(string $subject): string
    {
        $base = (string) preg_replace('/[\\\\\/:*?"<>|]+/u', ' ', $subject);
        $base = trim((string) preg_replace('/\s+/u', ' ', $base));
        $base = mb_substr($base, 0, 100);

        return $base !== '' ? $base : 'envelope';
    }

    /** Quem precisa agir: assinatura obrigatória ou presencial e apenas visualização. */
    private static function actsOn(array $recipient): bool
    {
        return in_array($recipient['type'] ?? 'signer', ['signer', 'in_person_signer', 'viewer'], true);
    }

    /**
     * Destinatários guardados no espelho (para "Para:", a busca por e-mail e o vínculo de contatos), sem o CPF/CNPJ
     * informado pelo signatário, que só aparece nos detalhes abertos direto do ODSign.
     *
     * @param  list<array<string, mixed>>  $recipients
     * @param  array<int, string>  $contactIds  contato do Orvya por posição (criação pelo Orvya)
     * @return list<array<string, mixed>>
     */
    private static function mirrorRecipients(array $recipients, array $contactIds = [], array $previous = []): array
    {
        $byId = [];
        foreach ($previous as $p) {
            if (isset($p['id'], $p['contactId'])) {
                $byId[$p['id']] = $p['contactId'];
            }
        }
        $out = [];
        foreach (array_values($recipients) as $i => $r) {
            if (! is_array($r)) {
                continue;
            }
            $out[] = [
                'id' => $r['id'] ?? null, 'type' => $r['type'] ?? 'signer', 'name' => (string) ($r['name'] ?? ''), 'email' => $r['email'] ?? null,
                'phone' => $r['phone'] ?? null, 'channel' => $r['channel'] ?? null, 'authMethod' => $r['auth_method'] ?? null,
                'status' => $r['status'] ?? null, 'routingOrder' => (int) ($r['routing_order'] ?? ($i + 1)),
                'signedAt' => $r['signed_at'] ?? null, 'declinedAt' => $r['declined_at'] ?? null,
                'contactId' => $contactIds[$i] ?? (isset($r['id']) ? ($byId[$r['id']] ?? null) : null),
            ];
        }

        return $out;
    }

    /** @param array<string, mixed> $d detalhe (`GET /envelopes/{id}`) @return array<string, mixed> */
    private static function detailColumns(array $d, array $contactIds = [], array $previous = []): array
    {
        $recipients = array_values(array_filter((array) ($d['recipients'] ?? []), 'is_array'));
        $actors = array_values(array_filter($recipients, self::actsOn(...)));
        $done = array_filter($actors, static fn ($r) => in_array($r['status'] ?? null, ['signed', 'completed'], true));
        $status = (string) ($d['status'] ?? 'created');
        $senderEmail = is_array($d['sender'] ?? null) ? strtolower((string) ($d['sender']['email'] ?? '')) : '';
        $waiting = null;
        if (in_array($status, ['sent', 'delivered'], true)) {
            $current = (int) ($d['current_routing_order'] ?? 1);
            $signingOrder = (bool) ($d['signing_order_enabled'] ?? false);
            foreach ($actors as $r) {
                $pending = in_array($r['status'] ?? null, ['created', 'sent', 'delivered'], true);
                if ($pending && (! $signingOrder || (int) ($r['routing_order'] ?? 1) === $current)) {
                    $waiting = $senderEmail !== '' && strtolower((string) ($r['email'] ?? '')) === $senderEmail ? 'me' : (string) ($r['name'] ?? '');
                    break;
                }
            }
        }

        return [
            'subject' => (string) ($d['subject'] ?? ''),
            'status' => $status,
            'statusLabel' => $d['status_label'] ?? null,
            'senderName' => is_array($d['sender'] ?? null) ? ($d['sender']['name'] ?? null) : null,
            'recipients' => self::mirrorRecipients($recipients, $contactIds, $previous),
            'recipientsText' => implode(', ', array_map(static fn ($r) => (string) ($r['name'] ?? ''), $recipients)),
            'progress' => $status === 'completed' ? 100 : ($actors ? (int) round(count($done) * 100 / count($actors)) : 0),
            'waitingFor' => $waiting,
            'originalSha256' => $d['original_sha256'] ?? null,
            'finalSha256' => $d['final_sha256'] ?? null,
            'sentAt' => self::date($d['sent_at'] ?? null),
            'completedAt' => self::date($d['completed_at'] ?? null),
            'voidedAt' => self::date($d['voided_at'] ?? null),
            'declinedAt' => self::date($d['declined_at'] ?? null),
            'expiresAt' => self::date($d['expires_at'] ?? null),
            'odsignUpdatedAt' => self::date($d['updated_at'] ?? null),
            'detail' => $d,
            'lastSyncedAt' => Carbon::now(),
        ];
    }

    /** @param array<string, mixed> $s item da listagem (`GET /envelopes`) @return array<string, mixed> */
    private static function summaryColumns(array $s): array
    {
        return [
            'subject' => (string) ($s['subject'] ?? ''),
            'status' => (string) ($s['status'] ?? 'created'),
            'statusLabel' => $s['status_label'] ?? null,
            'senderName' => is_string($s['sender'] ?? null) ? $s['sender'] : null,
            'recipientsText' => is_string($s['recipients'] ?? null) ? $s['recipients'] : '',
            'progress' => max(0, min(100, (int) ($s['progress'] ?? 0))),
            'waitingFor' => is_string($s['waiting_for'] ?? null) ? $s['waiting_for'] : null,
            'expiresAt' => self::date($s['expires_at'] ?? null),
            'odsignUpdatedAt' => self::date($s['updated_at'] ?? null),
        ];
    }

    // ---------- Espelho ----------

    /**
     * Grava o detalhe vindo do ODSign. Vínculos (`$links`) só entram na criação pelo Orvya; nas atualizações, os
     * vínculos já gravados continuam.
     *
     * @param  array<string, mixed>  $detail
     * @param  array<string, mixed>  $links  origin, createdById, contactId, matterId, autoArchive, recipientContactIds
     */
    public function upsertDetail(array $detail, array $links = []): OdsignEnvelope
    {
        $odsignId = (string) ($detail['id'] ?? '');
        if ($odsignId === '') {
            throw OdsignClient::unavailable();
        }
        $existing = OdsignEnvelope::query()->where('odsignId', $odsignId)->first();
        $columns = self::detailColumns($detail, $links['recipientContactIds'] ?? [], $existing ? (array) $existing->recipients : []);
        if ($existing) {
            $update = $columns + (self::revived($existing, $columns['status'], $columns['odsignUpdatedAt']) ? ['deletedAt' => null, 'deletedById' => null] : []);
            foreach (['contactId', 'matterId', 'autoArchive', 'origin', 'createdById'] as $key) {
                if (array_key_exists($key, $links) && ($existing->{$key} === null || $key === 'origin')) {
                    $update[$key] = $links[$key];
                }
            }
            $viewed = self::newlyViewed((array) $existing->recipients, $columns['recipients']);
            $existing->update($update);
            if ($viewed !== []) {
                $this->noticeViewed($existing, $viewed);
            }

            return $existing;
        }

        $id = Cuid::generate();
        $envelope = OdsignEnvelope::upsertOne(
            ['tenantId' => Ctx::tenantId(), 'odsignId' => $odsignId],
            $columns + [
                'id' => $id,
                'origin' => $links['origin'] ?? 'ODSIGN', 'createdById' => $links['createdById'] ?? null, 'contactId' => $links['contactId'] ?? null,
                'matterId' => $links['matterId'] ?? null, 'autoArchive' => $links['autoArchive'] ?? null,
            ],
        );

        // A criação e o evento do ODSign chegam juntos: quem perde a corrida atualiza a linha do outro, com os vínculos.
        return $envelope->id === $id ? $envelope : $this->upsertDetail($detail, $links);
    }

    /**
     * Envelope excluído do Orvya que mudou de situação no ODSign depois da exclusão (um rascunho enviado pelo app do
     * ODSign, por exemplo) volta para as listas: alguém voltou a usá-lo. A comparação com a data da exclusão evita que
     * uma leitura feita antes de "Anular e excluir" traga de volta o envelope que acabou de sair.
     */
    private static function revived(OdsignEnvelope $existing, mixed $status, ?Carbon $updatedAt): bool
    {
        return $existing->deletedAt !== null && is_string($status) && $status !== $existing->status
            && ($updatedAt === null || $updatedAt->greaterThan($existing->deletedAt));
    }

    /** Item da listagem: não sobrescreve um detalhe mais novo, gravado por webhook ou pela abertura dos detalhes. */
    private function upsertSummary(array $summary, OdsignConnection $connection): ?string
    {
        $odsignId = (string) ($summary['id'] ?? '');
        if ($odsignId === '' || ! empty($summary['deleted'])) {
            return null;
        }
        $columns = self::summaryColumns($summary);
        $existing = OdsignEnvelope::query()->where('odsignId', $odsignId)->first(['id', 'odsignUpdatedAt', 'status', 'deletedAt']);
        if ($existing) {
            $incoming = $columns['odsignUpdatedAt'];
            if ($existing->odsignUpdatedAt && $incoming && $existing->odsignUpdatedAt->greaterThan($incoming)) {
                return 'kept';
            }
            $revive = self::revived($existing, $columns['status'], $incoming) ? ['deletedAt' => null, 'deletedById' => null] : [];
            OdsignEnvelope::query()->where('id', $existing->id)->update($columns + $revive + ['updatedAt' => Carbon::now()]);
            // Mudança vista só pela conferência (webhook perdido ou não configurado): avisa como o webhook avisaria.
            if ($columns['status'] !== $existing->status && ($fresh = OdsignEnvelope::query()->find($existing->id))) {
                if ($existing->status === 'created' || isset(self::STATUS_NOTICE[$columns['status']])) {
                    try {
                        // As datas (envio, conclusão, recusa, anulação) e o motivo só vêm no detalhe.
                        $fresh = $this->upsertDetail($this->connections->call($connection, static fn (OdsignClient $c) => $c->getEnvelope($odsignId)));
                    } catch (AppError) {
                        // Sem resposta, vale o resumo: o detalhe vem ao abrir o envelope.
                    }
                }
                $this->noticeStatusChange($fresh, $existing->status);
                $this->ensureArchived($fresh);
            }

            // A sobreposição da conferência traz de volta o que ela já viu: mesma data e mesma situação não é alteração.
            return $incoming && $existing->odsignUpdatedAt?->format('Uv') === $incoming->format('Uv') && $columns['status'] === $existing->status ? 'kept' : 'updated';
        }
        OdsignEnvelope::upsertOne(['tenantId' => Ctx::tenantId(), 'odsignId' => $odsignId], $columns + ['origin' => 'ODSIGN'], $columns);

        return 'imported';
    }

    /**
     * Conferência com o ODSign: `GET /envelopes?from_date=...` desde a última alteração já vista (ou tudo, na importação
     * completa), página a página, em ordem da alteração mais recente. Se parar no limite de páginas (`partial`), o resto
     * vai em fila (`$resume`), e só o fim da leitura grava até onde a lista está em dia.
     *
     * @param  ?array{page: int, from: ?string, newest: ?string, until: ?string}  $resume  de onde a leitura anterior parou
     * @return array{imported: int, updated: int, pages: int, partial: bool}
     */
    public function sync(bool $full = false, ?array $resume = null): array
    {
        $connection = $this->connections->require();
        $counts = ['imported' => 0, 'updated' => 0, 'pages' => 0, 'partial' => false];
        $until = self::iso($connection->syncedUntil);
        if ($resume !== null && $resume['until'] !== $until) {
            // Outra leitura chegou ao fim, ou o escritório foi limpo e o que ficou para trás não volta.
            return $counts;
        }
        $from = ! $full && $connection->syncedUntil ? $connection->syncedUntil->copy()->subMinutes(self::SYNC_OVERLAP_MINUTES)->utc()->format('Y-m-d\TH:i:sP') : null;
        $newest = $connection->syncedUntil;
        if ($resume !== null) {
            [$from, $newest] = [$resume['from'], self::date($resume['newest'])];
        }
        $first = $resume['page'] ?? 1;
        $last = $first + ($full || $resume !== null ? self::FULL_SYNC_PAGES : self::SYNC_PAGES) - 1;
        for ($page = $first; ; $page++) {
            $result = $this->connections->call($connection, static fn (OdsignClient $c) => $c->listEnvelopes(['per_page' => 100, 'page' => $page, 'from_date' => $from]));
            $counts['pages']++;
            foreach ($result['data'] as $item) {
                $outcome = $this->upsertSummary($item, $connection);
                if ($outcome === 'imported' || $outcome === 'updated') {
                    $counts[$outcome]++;
                }
                $updated = self::date($item['updated_at'] ?? null);
                if ($updated && (! $newest || $updated->greaterThan($newest))) {
                    $newest = $updated;
                }
            }
            if ($page >= (int) ($result['meta']['last_page'] ?? 1) || $result['data'] === []) {
                break;
            }
            if ($page >= $last) {
                $counts['partial'] = true;
                $this->continueSync(['page' => $page + 1, 'from' => $from, 'newest' => self::iso($newest), 'until' => $until]);
                break;
            }
        }
        OdsignConnection::query()->where('id', $connection->id)->update(['lastSyncAt' => Carbon::now()] + ($counts['partial'] ? [] : ['syncedUntil' => $newest]));
        $this->archiveMissing($connection);

        return $counts;
    }

    /** @param array{page: int, from: ?string, newest: ?string, until: ?string} $resume */
    private function continueSync(array $resume): void
    {
        try {
            app(JobsService::class)->enqueue('odsign.sync', ['resume' => $resume], [
                'jobId' => 'odsign-sync-rest-'.Ctx::tenantId().'-'.$resume['page'], 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 30000],
                'removeOnComplete' => true, 'removeOnFail' => true,
            ]);
        } catch (Throwable $e) {
            // A próxima conferência começa do mesmo ponto e tenta de novo.
            Log::warning('[ODSign] Continuação da leitura dos envelopes não enfileirada: '.$e->getMessage());
        }
    }

    /**
     * Concluídos cujo documento assinado ainda não foi guardado (o ODSign não respondeu na hora, por exemplo): a listagem
     * não os traz de novo, porque nada mudou neles. Quem falha outra vez vai para o fim da fila.
     */
    private function archiveMissing(OdsignConnection $connection): void
    {
        $since = Carbon::parse(self::ARCHIVE_SINCE)->max($connection->createdAt->copy()->subDay());
        $rows = OdsignEnvelope::query()->where('status', 'completed')->whereNull('deletedAt')->whereNull('signedDocumentId')
            ->whereRaw('COALESCE("completedAt", "odsignUpdatedAt") >= ?', [$since])->orderBy('updatedAt')->orderBy('id')->limit(self::ARCHIVE_PER_SYNC)->get();
        foreach ($rows as $e) {
            if ($this->archive($e, $connection, $since) === 'failed') {
                OdsignEnvelope::query()->where('id', $e->id)->update(['updatedAt' => Carbon::now()]);
            }
        }
    }

    /**
     * Guarda o documento assinado de um envelope concluído. Importado já concluído, a data só vem no detalhe, e pode ser
     * anterior a `$since`. Sem `$since`, vale também para o que terminou antes da regra (comando `orvya:odsign-arquivar`).
     */
    public function archive(OdsignEnvelope $e, OdsignConnection $connection, ?Carbon $since = null): string
    {
        try {
            if ($e->completedAt === null) {
                $e = $this->upsertDetail($this->connections->call($connection, static fn (OdsignClient $c) => $c->getEnvelope($e->odsignId)));
            }
        } catch (AppError) {
            return 'failed';
        }

        return $since && $e->completedAt?->lessThan($since) ? 'skipped' : $this->ensureArchived($e, $connection);
    }

    /**
     * Conferência de todos os escritórios conectados (cron), cada um no próprio contexto e sem travar os demais. A conta
     * parada no ODSign também entra, para perceber a volta; o plano é relido a cada hora.
     */
    public function syncAll(): void
    {
        foreach (OdsignConnection::admin()->whereIn('status', OdsignConnectionService::LIVE)->whereNotNull('refreshTokenEnc')->get(['tenantId']) as $row) {
            try {
                Ctx::runAsTenant($row->tenantId, function () {
                    $this->sync();
                    if ($connection = $this->connections->connection()) {
                        $this->connections->refreshAccount($connection, OdsignConnectionService::PLAN_SYNC_SECONDS);
                    }
                });
            } catch (Throwable $e) {
                Log::warning("[ODSign] Conferência do escritório {$row->tenantId} falhou: {$e->getMessage()}");
            }
        }
    }

    // ---------- Lista ----------

    /** Envelopes que a pessoa vê: como os documentos, seguem o processo. Nas rotinas, sem pessoa, usa-se o modelo direto. */
    private static function visible(): Builder
    {
        return OdsignEnvelope::query()->where(ActivityUtils::visibleEnvelopeWhere(Ctx::member()));
    }

    /** Envelope fora da pasta Excluídos: as ações (enviar, anular, vincular…) só valem para ele. */
    private function find(string $id): OdsignEnvelope
    {
        return self::visible()->where('id', $id)->whereNull('deletedAt')->first() ?? throw Errors::notFound('Envelope não encontrado.', 'ODSIGN_ENVELOPE_NOT_FOUND');
    }

    /** Também o excluído do Orvya: detalhes, histórico e downloads continuam disponíveis, como no app do ODSign. */
    private function findAny(string $id): OdsignEnvelope
    {
        return self::visible()->where('id', $id)->first() ?? throw Errors::notFound('Envelope não encontrado.', 'ODSIGN_ENVELOPE_NOT_FOUND');
    }

    /**
     * Data do período e da ordenação: a última alteração e, na pasta Excluídos, a da exclusão (o envelope antigo
     * excluído agora aparece no período padrão, os últimos 6 meses).
     *
     * @param  array<string, mixed>  $q
     */
    private static function dateColumn(array $q): string
    {
        return ($q['folder'] ?? 'all') === 'deleted' ? '"deletedAt"' : 'COALESCE("odsignUpdatedAt", "updatedAt")';
    }

    /** @param array<string, mixed> $q */
    private function filtered(array $q): Builder
    {
        $query = self::visible();
        ($q['folder'] ?? 'all') === 'deleted' ? $query->whereNotNull('deletedAt') : $query->whereNull('deletedAt');
        $now = Carbon::now();
        match ($q['folder'] ?? 'all') {
            'action' => $query->where('waitingFor', 'me')->whereIn('status', ['sent', 'delivered']),
            'drafts' => $query->where('status', 'created'),
            'progress' => $query->whereIn('status', OdsignCatalog::IN_PROGRESS),
            'completed' => $query->where('status', 'completed'),
            'expiring' => $query->whereIn('status', OdsignCatalog::IN_PROGRESS)->whereNotNull('expiresAt')->whereBetween('expiresAt', [$now, $now->copy()->addDays(7)]),
            'closed' => $query->whereIn('status', OdsignCatalog::CLOSED),
            default => null,
        };
        if (! empty($q['status'])) {
            $query->whereIn('status', $q['status']);
        }
        $since = match ($q['period'] ?? '6m') {
            '1d' => $now->copy()->subDay(), '7d' => $now->copy()->subDays(7), '30d' => $now->copy()->subDays(30),
            '6m' => $now->copy()->subMonths(6), '12m' => $now->copy()->subMonths(12), default => null,
        };
        if ($since) {
            $query->whereRaw(self::dateColumn($q).' >= ?', [$since]);
        }
        if (($q['sender'] ?? 'all') === 'mine') {
            $query->where('createdById', Ctx::userId());
        }
        if (Js::truthy($q['contactId'] ?? null)) {
            $contactId = $q['contactId'];
            $query->where(static fn ($w) => $w->where('contactId', $contactId)->orWhereRaw('"recipients" @> ?::jsonb', [json_encode([['contactId' => $contactId]])]));
        }
        if (Js::truthy($q['matterId'] ?? null)) {
            $query->where('matterId', $q['matterId']);
        }
        if (Js::truthy($q['q'] ?? null)) {
            $term = '%'.Db::likeEscape(trim((string) $q['q'])).'%';
            $exact = trim((string) $q['q']);
            $query->where(static fn ($w) => $w->whereRaw(Db::textLike('subject'), [$term])->orWhereRaw(Db::textLike('recipientsText'), [$term])
                // Só o que a tela mostra de cada destinatário: o JSON inteiro traria os nomes dos campos, as datas e os códigos.
                ->orWhereRaw('EXISTS (SELECT 1 FROM jsonb_array_elements("recipients") AS r WHERE f_unaccent(lower(concat_ws(chr(10), r->>\'name\', r->>\'email\', r->>\'phone\'))) LIKE f_unaccent(lower(?)))', [$term])
                ->orWhere('odsignId', $exact));
        }

        return $query;
    }

    /** @param array<string, mixed> $q @return array{items: list<array<string, mixed>>, nextCursor: ?string, total: int} */
    public function list(array $q): array
    {
        // O cursor da tela é o das outras listas; os aplicativos e o "Selecionar todos" devolvem o número de `nextCursor`.
        $cursor = (string) ($q['cursor'] ?? '');
        $offset = match (true) {
            $cursor === '' => (int) ($q['offset'] ?? 0),
            ctype_digit($cursor) => (int) $cursor,
            default => Pagination::decodeCursor($cursor),
        };
        $limit = (int) ($q['limit'] ?? 30);
        $query = $this->filtered($q);
        $total = (clone $query)->count();
        $dir = ($q['dir'] ?? 'desc') === 'asc' ? 'asc' : 'desc';
        match ($q['sort'] ?? 'updated') {
            'subject' => $query->orderByRaw('lower("subject") '.$dir),
            'status' => $query->orderBy('status', $dir),
            default => $query->orderByRaw(self::dateColumn($q).' '.$dir),
        };
        $rows = $query->orderBy('id')->offset($offset)->limit($limit)->get()->all();

        return ['items' => $this->decorate($rows), 'nextCursor' => $offset + $limit < $total ? (string) ($offset + $limit) : null, 'total' => $total];
    }

    /** Exportação da lista filtrada em CSV (como o Exportar CSV do app do ODSign), até 5.000 envelopes. */
    public function exportCsv(array $q): Response
    {
        $rows = $this->filtered($q)->orderByRaw(self::dateColumn($q).' DESC')->orderBy('id')->limit(5000)->get()->all();
        $out = fopen('php://temp', 'r+');
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, ['Assunto', 'Estado', 'Destinatários', 'Aguardando', 'Progresso (%)', 'Remetente', 'Contato', 'Processo', 'Última alteração', 'Concluído em', 'Expira em', 'Identificador ODSign'], ';', '"', '');
        foreach ($this->decorate($rows) as $r) {
            fputcsv($out, [
                $r['subject'], $r['statusLabel'], $r['recipientsText'], $r['waitingFor'] === 'me' ? 'Você' : (string) $r['waitingFor'], (string) $r['progress'],
                (string) $r['senderName'], $r['contact']['name'] ?? '', $r['matter']['title'] ?? '', self::brDate($r['updatedAt']), self::brDate($r['completedAt']),
                self::brDate($r['expiresAt']), $r['odsignId'],
            ], ';', '"', '');
        }
        rewind($out);
        $csv = (string) stream_get_contents($out);
        fclose($out);

        return Http::sendFile($csv, 'envelopes-odsign-'.Http::stamp().'.csv', Http::CSV);
    }

    private static function brDate(?string $iso): string
    {
        return $iso ? Carbon::parse($iso)->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i') : '';
    }

    /** Contadores das pastas (sem o filtro de período), como os números ao lado das pastas do app do ODSign. */
    public function counts(): array
    {
        $now = Carbon::now();
        $base = static fn () => self::visible()->whereNull('deletedAt');

        return [
            'all' => $base()->count(),
            'action' => $base()->where('waitingFor', 'me')->whereIn('status', ['sent', 'delivered'])->count(),
            'drafts' => $base()->where('status', 'created')->count(),
            'progress' => $base()->whereIn('status', OdsignCatalog::IN_PROGRESS)->count(),
            'completed' => $base()->where('status', 'completed')->count(),
            'expiring' => $base()->whereIn('status', OdsignCatalog::IN_PROGRESS)->whereNotNull('expiresAt')->whereBetween('expiresAt', [$now, $now->copy()->addDays(7)])->count(),
            'closed' => $base()->whereIn('status', OdsignCatalog::CLOSED)->count(),
            'deleted' => self::visible()->whereNotNull('deletedAt')->count(),
            // Contador do menu: avisos de envelopes (concluído, recusado…) que a pessoa ainda não abriu.
            'unseen' => Ctx::userId() ? Alert::query()->where('userId', Ctx::userId())->whereNull('readAt')->where('link', 'like', self::NOTICE_LINK.'%')
                ->whereIn(Database::raw('substr("link", '.(strlen(self::NOTICE_LINK) + 1).')'), self::visible()->select('id'))->count() : 0,
        ];
    }

    /** @param list<OdsignEnvelope> $rows @return list<array<string, mixed>> */
    private function decorate(array $rows): array
    {
        $ids = static fn (string $col) => array_values(array_unique(array_filter(array_map(static fn ($r) => $r->{$col}, $rows), Js::truthy(...))));
        $contacts = ($c = $ids('contactId')) ? Contact::query()->whereIn('id', $c)->get(['id', 'name'])->keyBy('id') : collect();
        $matters = ($m = $ids('matterId')) ? Matter::query()->whereIn('id', $m)->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->get(['id', 'title', 'cnjNumber'])->keyBy('id') : collect();
        $users = ($u = array_values(array_unique([...$ids('createdById'), ...$ids('deletedById')]))) ? User::query()->whereIn('id', $u)->get(['id', 'name'])->keyBy('id') : collect();
        // Documento assinado que alguém excluiu: o envelope guarda o id para não o trazer de volta, mas a tela não o mostra.
        $documents = ($d = $ids('signedDocumentId')) ? Document::query()->whereIn('id', $d)->whereNull('deletedAt')->pluck('id')->flip() : collect();

        return array_map(static function (OdsignEnvelope $e) use ($contacts, $matters, $users, $documents) {
            $contact = $e->contactId ? $contacts->get($e->contactId) : null;
            $matter = $e->matterId ? $matters->get($e->matterId) : null;

            return [
                'id' => $e->id,
                'odsignId' => $e->odsignId,
                'subject' => $e->subject,
                'status' => $e->status,
                'statusLabel' => OdsignCatalog::statusLabel($e->status, $e->statusLabel),
                'progress' => $e->progress,
                'waitingFor' => $e->waitingFor,
                'recipientsText' => $e->recipientsText,
                'senderName' => $e->senderName,
                'origin' => $e->origin,
                'createdBy' => $e->createdById ? ['id' => $e->createdById, 'name' => $users->get($e->createdById)?->name] : null,
                'contact' => $contact ? ['id' => $contact->id, 'name' => $contact->name] : null,
                'matter' => $matter ? ['id' => $matter->id, 'title' => $matter->title, 'cnjNumber' => $matter->cnjNumber] : null,
                'matterRestricted' => $e->matterId !== null && ! $matter,
                'signedDocumentId' => $documents->has($e->signedDocumentId) ? $e->signedDocumentId : null,
                'expiresAt' => self::iso($e->expiresAt),
                'completedAt' => self::iso($e->completedAt),
                'updatedAt' => self::iso($e->odsignUpdatedAt ?? $e->updatedAt),
                // Na pasta Excluídos: quando e por quem saiu do Orvya.
                'deletedAt' => self::iso($e->deletedAt),
                'deletedBy' => $e->deletedById ? ['id' => $e->deletedById, 'name' => $users->get($e->deletedById)?->name] : null,
            ];
        }, $rows);
    }

    // ---------- Detalhes ----------

    /**
     * Ações disponíveis, pelas mesmas regras do app do ODSign: só em curso para reenviar e anular; excluir fora de curso
     * ou, em curso, anulando antes (o que pede a conta conectada). Na pasta Excluídos, só restaurar e os downloads.
     */
    private static function actions(OdsignEnvelope $e, bool $connected): array
    {
        $active = $e->deletedAt === null;
        $inProgress = in_array($e->status, ['sent', 'delivered'], true);
        $voidable = in_array($e->status, OdsignCatalog::IN_PROGRESS, true);

        return [
            'send' => $active && $connected && $e->status === 'created',
            'resend' => $active && $connected && $inProgress,
            'void' => $active && $connected && $voidable,
            'download' => $connected && $e->status === 'completed',
            'sign' => $active && $inProgress && $e->waitingFor === 'me',
            'delete' => $active && ($connected || ! $voidable),
            'restore' => ! $active,
        ];
    }

    /**
     * @param  bool  $missing  o ODSign respondeu que o envelope não existe na conta conectada (eliminado lá ou de outra conta)
     * @return array<string, mixed>
     */
    private function view(OdsignEnvelope $e, bool $stale = false, ?string $staleReason = null, bool $missing = false): array
    {
        $d = is_array($e->detail) ? $e->detail : [];
        // Ações que chamam o ODSign só com a conexão viva (desconectada ou para reconectar, só a consulta).
        $live = $this->connections->connection();
        $connected = $live !== null && in_array($live->status, OdsignConnectionService::LIVE, true) && $live->refreshTokenEnc !== null;
        $base = $this->decorate([$e])[0];
        $document = $e->signedDocumentId ? Document::query()->where('id', $e->signedDocumentId)->whereNull('deletedAt')->first(['id', 'description', 'fileName']) : null;
        $mirror = [];
        foreach ((array) $e->recipients as $r) {
            if (isset($r['id'])) {
                $mirror[$r['id']] = $r;
            }
        }
        $contactIds = array_values(array_unique(array_filter(array_map(static fn ($r) => $r['contactId'] ?? null, (array) $e->recipients))));
        $contacts = $contactIds ? Contact::query()->whereIn('id', $contactIds)->get(['id', 'name'])->keyBy('id') : collect();
        $current = (int) ($d['current_routing_order'] ?? 1);
        $signingOrder = (bool) ($d['signing_order_enabled'] ?? false);
        $recipients = $d !== [] ? array_values(array_filter((array) ($d['recipients'] ?? []), 'is_array')) : array_map(static fn ($r) => [
            'id' => $r['id'] ?? null, 'type' => $r['type'] ?? 'signer', 'name' => $r['name'] ?? '', 'email' => $r['email'] ?? null, 'phone' => $r['phone'] ?? null,
            'channel' => $r['channel'] ?? null, 'auth_method' => $r['authMethod'] ?? null, 'status' => $r['status'] ?? null, 'routing_order' => $r['routingOrder'] ?? 1,
            'signed_at' => $r['signedAt'] ?? null, 'declined_at' => $r['declinedAt'] ?? null,
        ], (array) $e->recipients);
        $proof = static fn ($p) => is_array($p) ? [
            'status' => $p['status'] ?? null, 'issued' => (bool) ($p['issued'] ?? false), 'issuedAt' => $p['issued_at'] ?? null, 'lastError' => $p['last_error'] ?? null,
            'nextAttemptAt' => $p['next_attempt_at'] ?? null, 'authority' => $p['authority'] ?? null, 'issuerName' => $p['issuer_name'] ?? null, 'serial' => $p['serial'] ?? null,
        ] : null;

        return $base + [
            'message' => $d['message'] ?? null,
            'editable' => (bool) ($d['editable'] ?? $e->status === 'created'),
            'signingOrder' => $signingOrder,
            'currentRoutingOrder' => $current,
            'sender' => is_array($d['sender'] ?? null) ? ['name' => $d['sender']['name'] ?? null, 'email' => $d['sender']['email'] ?? null] : ['name' => $e->senderName, 'email' => null],
            'folder' => $d['folder'] ?? null,
            'voidReason' => $d['void_reason'] ?? null,
            'reminders' => ['enabled' => (bool) ($d['reminder_enabled'] ?? false), 'delayDays' => $d['reminder_delay_days'] ?? null, 'frequencyDays' => $d['reminder_frequency_days'] ?? null],
            'expiration' => ['enabled' => (bool) ($d['expire_enabled'] ?? false), 'afterDays' => $d['expire_after_days'] ?? null, 'warnDays' => $d['expire_warn_days'] ?? null],
            'originalSha256' => $e->originalSha256,
            'finalSha256' => $e->finalSha256,
            'hasFinal' => (bool) ($d['has_final'] ?? $e->status === 'completed'),
            'hasCertificate' => (bool) ($d['has_certificate'] ?? false),
            'proofs' => ['timestamp' => $proof($d['proofs']['timestamp'] ?? null), 'seal' => $proof($d['proofs']['seal'] ?? null), 'package' => (bool) ($d['proofs']['package'] ?? false)],
            'createdAt' => self::iso($d['created_at'] ?? $e->createdAt),
            'sentAt' => self::iso($e->sentAt),
            'voidedAt' => self::iso($e->voidedAt),
            'declinedAt' => self::iso($e->declinedAt),
            'documents' => array_values(array_map(static fn ($doc) => [
                'id' => $doc['id'] ?? null, 'name' => (string) ($doc['name'] ?? ''), 'order' => $doc['order'] ?? null, 'pages' => $doc['pages'] ?? null, 'size' => $doc['size'] ?? null,
            ], array_filter((array) ($d['documents'] ?? []), 'is_array'))),
            'recipients' => array_map(static function ($r) use ($mirror, $contacts, $current, $signingOrder, $e) {
                $status = $r['status'] ?? null;
                $type = $r['type'] ?? 'signer';
                $contactId = isset($r['id']) ? ($mirror[$r['id']]['contactId'] ?? null) : null;
                $contact = $contactId ? $contacts->get($contactId) : null;

                return [
                    'id' => $r['id'] ?? null, 'type' => $type, 'typeLabel' => $r['type_label'] ?? (OdsignCatalog::RECIPIENT_TYPE_LABEL[$type] ?? $type),
                    'roleName' => $r['role_name'] ?? null, 'name' => (string) ($r['name'] ?? ''), 'email' => $r['email'] ?? null, 'phone' => $r['phone'] ?? null,
                    'channel' => $r['channel'] ?? null, 'authMethod' => $r['auth_method'] ?? null,
                    // Todas as formas, quando há mais de uma (o ODSign só manda a lista nesse caso).
                    'authMethods' => array_values(array_intersect(OdsignCatalog::AUTH_ORDER, is_array($r['auth_methods'] ?? null) ? $r['auth_methods'] : [])),
                    'authLabel' => $r['auth_label'] ?? (isset($r['auth_method']) ? (OdsignCatalog::AUTH_METHOD_LABEL[$r['auth_method']] ?? $r['auth_method']) : null),
                    'requireTaxId' => $r['require_tax_id'] ?? null, 'taxId' => $r['tax_id'] ?? null, 'hasAccessCode' => (bool) ($r['has_access_code'] ?? false),
                    'whatsappAuth' => (bool) ($r['whatsapp_auth'] ?? false), 'smsAuth' => (bool) ($r['sms_auth'] ?? false), 'privateMessage' => $r['private_message'] ?? null,
                    'colorIndex' => $r['color_index'] ?? null, 'routingOrder' => (int) ($r['routing_order'] ?? 1),
                    'status' => $status, 'statusLabel' => $r['status_label'] ?? (OdsignCatalog::RECIPIENT_STATUS_LABEL[$status ?? ''] ?? $status),
                    'current' => in_array($e->status, ['sent', 'delivered'], true) && in_array($status, ['sent', 'delivered'], true) && (! $signingOrder || (int) ($r['routing_order'] ?? 1) === $current),
                    'sentAt' => $r['sent_at'] ?? null, 'deliveredAt' => $r['delivered_at'] ?? null, 'signedAt' => $r['signed_at'] ?? null,
                    'declinedAt' => $r['declined_at'] ?? null, 'declineReason' => $r['decline_reason'] ?? null,
                    // Papel na assinatura, rubrica e documentos pedidos, como o ODSign devolve no detalhe.
                    'signAs' => array_values(array_filter((array) ($r['sign_as'] ?? []), 'is_string')), 'signAsLabel' => $r['sign_as_label'] ?? null,
                    'signAsText' => $r['sign_as_text'] ?? null, 'initials' => (bool) ($r['initials'] ?? false), 'initialedAt' => $r['initialed_at'] ?? null,
                    'attachmentRequests' => array_values(array_map(static fn ($a) => ['name' => (string) ($a['name'] ?? ''), 'help' => $a['help'] ?? null, 'required' => (bool) ($a['required'] ?? true)], array_filter((array) ($r['attachment_requests'] ?? []), 'is_array'))),
                    'contact' => $contact ? ['id' => $contact->id, 'name' => $contact->name] : null,
                ];
            }, $recipients),
            'fields' => array_values(array_filter((array) ($d['fields'] ?? []), 'is_array')),
            'signedDocument' => $document ? ['id' => $document->id, 'description' => $document->description, 'fileName' => $document->fileName] : null,
            'autoArchive' => $e->autoArchive ?? ($this->connections->connection()?->autoArchive ?? true),
            'autoArchiveOverride' => $e->autoArchive,
            'actions' => self::actions($e, $connected),
            'appUrl' => OdsignConnectionService::appUrl($e->odsignId),
            'stale' => $stale,
            'staleReason' => $staleReason,
            'missing' => $missing,
            'lastSyncedAt' => self::iso($e->lastSyncedAt),
        ];
    }

    /**
     * Detalhes sempre conferidos no ODSign; sem resposta, mostra a última versão sincronizada, com o aviso. Vale também
     * para o envelope da pasta Excluídos, que mostra de onde restaurar.
     */
    public function get(string $id): array
    {
        $e = $this->findAny($id);
        $connection = $this->connections->connection();
        if (! $connection || $connection->status === 'DISCONNECTED') {
            $this->markSeen($e);

            return $this->view($e, true, 'A conta ODSign foi desconectada: estes são os dados da última sincronização.');
        }
        try {
            $e = $this->reread($e, $connection);
        } catch (AppError $error) {
            $missing = $error->errorCode === 'ODSIGN_NOT_FOUND';
            $reason = $missing ? 'O envelope não foi encontrado na conta ODSign conectada.' : $error->getMessage();
            $this->markSeen($e);

            return $this->view($e, true, $reason, $missing);
        }
        $this->markSeen($e);

        return $this->view($e);
    }

    /**
     * Lê o envelope no ODSign e grava. A situação final descoberta aqui (evento perdido) avisa e guarda o documento
     * assinado como a do evento: depois de gravada, a conferência já não vê mudança.
     */
    private function reread(OdsignEnvelope $e, OdsignConnection $connection): OdsignEnvelope
    {
        $before = $e->status;
        $e = $this->upsertDetail($this->connections->call($connection, static fn (OdsignClient $c) => $c->getEnvelope($e->odsignId)));
        $this->noticeStatusChange($e, $before);
        if ($this->ensureArchived($e, $connection) === 'stored') {
            $e->refresh();
        }

        return $e;
    }

    /**
     * Abrir os detalhes conta como ver os avisos do envelope: os não lidos de quem abriu viram lidos, e o contador do
     * menu e o sino se atualizam pelo evento em tempo real.
     */
    private function markSeen(OdsignEnvelope $e): void
    {
        $userId = Ctx::userId();
        if (! $userId) {
            return;
        }
        $read = Alert::query()->where('userId', $userId)->whereNull('readAt')->where('link', self::NOTICE_LINK.$e->id)->update(['readAt' => Carbon::now()]);
        if ($read > 0) {
            app(EventsService::class)->publish($userId, 'alert.read', []);
        }
    }

    // ---------- Criação ----------

    /** Confere contato e processo no escritório (processo visível para quem vincula). */
    private function assertLinks(?string $contactId, ?string $matterId): void
    {
        if ($contactId !== null && ! Contact::query()->where('id', $contactId)->whereNull('deletedAt')->exists()) {
            throw Errors::field('contactId', 'Contato não encontrado.');
        }
        if ($matterId !== null && ! Matter::query()->where('id', $matterId)->whereNull('deletedAt')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->exists()) {
            throw Errors::field('matterId', 'Processo não encontrado.');
        }
    }

    private static function extension(string $name): string
    {
        return strtolower(pathinfo($name, PATHINFO_EXTENSION));
    }

    /**
     * Arquivos do envelope na ordem da tela: `upload:<n>` (arquivo enviado agora) e `document:<id>` (documento do Orvya;
     * o documento padrão sai em PDF, como no download).
     *
     * @param  list<string>  $order
     * @param  list<UploadFile>  $uploads
     * @return list<array{contents: string, filename: string, mime: string}>
     */
    private function collectFiles(array $order, array $uploads): array
    {
        if ($order === []) {
            $order = array_map(static fn ($i) => "upload:$i", array_keys($uploads));
        }
        if (count($order) < 1 || count($order) > OdsignCatalog::FILES_MAX) {
            throw Errors::field('documents', 'Adicione de 1 a 10 documentos.');
        }
        $files = [];
        foreach ($order as $i => $ref) {
            if (preg_match('/^upload:(\d+)$/D', $ref, $m)) {
                $upload = $uploads[(int) $m[1]] ?? throw Errors::field("documents.$i", 'Arquivo não recebido. Carregue o arquivo de novo.');
                $name = Files::fixFileName($upload->originalname);
                $files[] = ['contents' => $upload->buffer, 'filename' => $name, 'mime' => Files::detectContentType($upload->buffer, $upload->mimetype, $name), 'size' => $upload->size, 'index' => $i];

                continue;
            }
            if (preg_match('/^odsign:([A-Za-z0-9_-]+)$/D', $ref, $m)) {
                $files[] = $this->envelopeOriginal($m[1], $i);

                continue;
            }
            if (! preg_match('/^document:([A-Za-z0-9_-]+)$/D', $ref, $m)) {
                throw Errors::field("documents.$i", 'Documento inválido.');
            }
            $files[] = $this->orvyaDocument($m[1], $i);
        }
        foreach ($files as $file) {
            if (! in_array(self::extension($file['filename']), OdsignCatalog::FILE_EXTENSIONS, true)) {
                throw Errors::field("documents.{$file['index']}", "\"{$file['filename']}\": envie PDF, imagem (JPG ou PNG), DOC ou DOCX.");
            }
            if ($file['size'] > OdsignCatalog::FILE_MAX_BYTES) {
                throw Errors::field("documents.{$file['index']}", "\"{$file['filename']}\" passa de 25 MB, o limite do ODSign por arquivo.");
            }
        }

        return array_map(static fn ($f) => ['contents' => $f['contents'], 'filename' => $f['filename'], 'mime' => $f['mime']], $files);
    }

    /** @return array{contents: string, filename: string, mime: string, size: int, index: int} */
    private function orvyaDocument(string $id, int $index): array
    {
        // Mesma visibilidade da lista de documentos (processos restritos incluídos).
        $doc = Document::query()->where('id', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere(Ctx::member()))->first();
        if (! $doc) {
            throw Errors::field("documents.$index", 'Documento do Orvya não encontrado.');
        }
        if ($doc->kind === 'LINK') {
            throw Errors::field("documents.$index", "\"{$doc->description}\" é um link: escolha um documento com arquivo.");
        }
        if ($doc->kind === 'STANDARD' && ! Js::truthy($doc->storageKey)) {
            $pdf = app(DocumentEngine::class)->htmlToPdf($doc->contentHtml ?? '', $doc->description);

            return ['contents' => $pdf, 'filename' => self::fileBase($doc->description).'.pdf', 'mime' => Http::PDF, 'size' => strlen($pdf), 'index' => $index];
        }
        try {
            $buffer = $this->storage->getBuffer((string) $doc->storageKey);
        } catch (Throwable) {
            throw Errors::field("documents.$index", "O arquivo de \"{$doc->description}\" não foi encontrado no armazenamento.");
        }
        $name = $doc->fileName ?: self::fileBase($doc->description);

        return ['contents' => $buffer, 'filename' => $name, 'mime' => $doc->mimeType ?: Files::detectContentType($buffer, null, $name), 'size' => strlen($buffer), 'index' => $index];
    }

    /**
     * Documento original de um envelope concluído, para copiar o envelope com os mesmos arquivos (antes da conclusão,
     * o ODSign não libera nenhum arquivo pela API).
     *
     * @return array{contents: string, filename: string, mime: string, size: int, index: int}
     */
    private function envelopeOriginal(string $id, int $index): array
    {
        $e = self::visible()->where('id', $id)->first();
        if (! $e) {
            throw Errors::field("documents.$index", 'Envelope não encontrado.');
        }
        if ($e->status !== 'completed') {
            // O espelho pode estar atrás do ODSign (conclusão ainda sem webhook): confere o estado antes de recusar.
            try {
                $e = $this->reread($e, $this->connections->require());
            } catch (AppError) {
                // Sem resposta do ODSign: vale o estado do espelho.
            }
        }
        if ($e->status !== 'completed') {
            throw Errors::field("documents.$index", 'O ODSign só libera o documento original de envelopes concluídos. Carregue o arquivo de novo.');
        }
        $file = $this->fetchFile($e, 'original');

        return ['contents' => $file['body'], 'filename' => self::fileBase($e->subject).'.pdf', 'mime' => Http::PDF, 'size' => strlen($file['body']), 'index' => $index];
    }

    /** Campos do multipart da API do ODSign (booleanos como `1`/`0`). @return list<array{name: string, contents: string}> */
    private static function multipartFields(array $input): array
    {
        $fields = [];
        $add = static function (string $name, mixed $value) use (&$fields): void {
            if ($value === null) {
                return;
            }
            $fields[] = ['name' => $name, 'contents' => is_bool($value) ? ($value ? '1' : '0') : (string) $value];
        };
        $add('subject', $input['subject']);
        $add('message', $input['message'] ?? null);
        $add('signing_order', (bool) $input['signingOrder']);
        foreach ($input['recipients'] as $i => $r) {
            $p = "recipients[$i]";
            $signs = in_array($r['type'], OdsignCatalog::SIGNER_TYPES, true);
            $add("{$p}[name]", $r['name']);
            $add("{$p}[email]", $r['email'] ?? null);
            $add("{$p}[type]", $r['type']);
            $add("{$p}[channel]", $r['channel']);
            $add("{$p}[phone]", Schemas::phoneNeeded($r) ? ($r['phone'] ?? null) : null);
            // "Adicionar aos contatos": quem ainda não está na agenda do ODSign entra nela no envio.
            if (! empty($r['saveContact'])) {
                $add("{$p}[save_contact]", true);
            }
            if ($input['signingOrder']) {
                $add("{$p}[routing_order]", $r['routingOrder'] ?? ($i + 1));
            }
            if ($signs) {
                $signAs = array_values($r['signAs'] ?? []);
                // Várias formas de autenticação por pessoa, na ordem das etapas do ODSign.
                foreach (array_values(array_intersect(OdsignCatalog::AUTH_ORDER, $r['authMethods'] ?? [])) as $method) {
                    $add("{$p}[auth_methods][]", $method);
                }
                // Testemunha sempre informa o CPF (regra do ODSign, que também a aplica).
                $add("{$p}[require_tax_id]", (bool) $r['requireTaxId'] || in_array('witness', $signAs, true));
                foreach ($signAs as $code) {
                    $add("{$p}[sign_as][]", $code);
                }
                $add("{$p}[sign_as_label]", in_array('other', $signAs, true) ? ($r['signAsLabel'] ?? null) : null);
                if (! empty($r['initials'])) {
                    $add("{$p}[initials]", true);
                }
                foreach (array_values($r['attachmentRequests'] ?? []) as $j => $a) {
                    $add("{$p}[attachment_requests][$j][name]", $a['name']);
                    $add("{$p}[attachment_requests][$j][help]", $a['help'] ?? null);
                    $add("{$p}[attachment_requests][$j][required]", (bool) ($a['required'] ?? true));
                }
            }
            if ($signs && $r['whatsappAuth']) {
                $add("{$p}[whatsapp_auth]", true);
            }
            if ($signs && $r['smsAuth']) {
                $add("{$p}[sms_auth]", true);
            }
        }
        foreach ($input['fields'] as $i => $f) {
            $p = "fields[$i]";
            $add("{$p}[recipient_index]", $f['recipientIndex']);
            $add("{$p}[document_index]", $f['documentIndex']);
            $add("{$p}[type]", $f['type']);
            $add("{$p}[page]", $f['page']);
            $add("{$p}[x]", $f['x']);
            $add("{$p}[y]", $f['y']);
            $add("{$p}[width]", $f['width'] ?? null);
            $add("{$p}[height]", $f['height'] ?? null);
            $add("{$p}[required]", (bool) $f['required']);
        }
        $add('send', (bool) $input['send']);

        return $fields;
    }

    /** Caminho do erro do ODSign no formulário do Orvya (`recipients.1.auth_method` → `recipients.1.authMethod`). */
    private static function formPath(string $path): string
    {
        $parts = explode('.', $path);
        if (($parts[0] ?? '') === 'files') {
            $parts[0] = 'documents';
        }

        return implode('.', array_map(static fn ($p) => lcfirst(str_replace(' ', '', ucwords(str_replace('_', ' ', $p)))), $parts));
    }

    /**
     * Cria o envelope no ODSign e grava o espelho com os vínculos do Orvya. Com envio e pendências, o ODSign responde
     * `422` e guarda o envelope como rascunho: o Orvya localiza esse rascunho (assunto igual, criado agora), grava os
     * vínculos e devolve `draftId` junto das pendências, para a pessoa corrigir sem duplicar.
     *
     * @param  array<string, mixed>  $input
     * @param  list<UploadFile>  $uploads
     */
    public function create(array $input, array $uploads): array
    {
        $connection = $this->connections->require();
        $contactId = $input['contactId'] ?? null;
        foreach ($input['recipients'] as $r) {
            $contactId ??= $r['contactId'] ?? null;
        }
        $this->assertLinks($contactId, $input['matterId'] ?? null);
        $recipientContacts = array_values(array_unique(array_filter(array_map(static fn ($r) => $r['contactId'] ?? null, $input['recipients']))));
        if ($recipientContacts && Contact::query()->whereIn('id', $recipientContacts)->whereNull('deletedAt')->count() !== count($recipientContacts)) {
            throw Errors::field('recipients', 'Um dos contatos escolhidos não foi encontrado.');
        }
        $files = $this->collectFiles($input['documents'] ?? [], $uploads);
        foreach ($input['fields'] as $i => $f) {
            if ($f['documentIndex'] >= count($files)) {
                throw Errors::field("fields.$i.documentIndex", 'Documento inexistente.');
            }
        }
        $links = [
            'origin' => 'ORVYA', 'createdById' => Ctx::userId(), 'contactId' => $contactId, 'matterId' => $input['matterId'] ?? null,
            'autoArchive' => $input['autoArchive'] ?? null,
            'recipientContactIds' => array_map(static fn ($r) => $r['contactId'] ?? null, $input['recipients']),
        ];
        $startedAt = Carbon::now()->subSeconds(5);
        try {
            $detail = $this->connections->call($connection, static fn (OdsignClient $c) => $c->createEnvelope(self::multipartFields($input), $files));
        } catch (AppError $error) {
            if ($error->errorCode !== 'ODSIGN_VALIDATION') {
                throw $error;
            }
            $message = $error->getMessage();
            $fieldErrors = [];
            foreach ((array) ($error->details['fieldErrors'] ?? []) as $f) {
                $path = self::formPath($f['path']);
                // O Orvya dispensa o e-mail com WhatsApp ou SMS, mas a API v1 do ODSign ainda o exige de todos: a recusa
                // (validação de formato, em inglês e sem rascunho) volta explicada no campo E-mail.
                if (preg_match('/^recipients\.(\d+)\.email$/D', $path, $m) === 1 && ($input['recipients'][(int) $m[1]]['email'] ?? null) === null) {
                    $f['message'] = 'Informe o e-mail: o ODSign ainda o exige, mesmo com envio por WhatsApp ou SMS.';
                    $message = self::EMAIL_REQUIRED;
                }
                $fieldErrors[] = ['path' => $path, 'message' => $f['message']];
            }
            $pending = (bool) array_filter($fieldErrors, static fn ($f) => $f['path'] === 'envelope');
            $draft = $input['send'] && $pending ? $this->adoptDraft($connection, $input['subject'], $startedAt, $links) : null;
            // Pendência do envio (limite do mês, forma fora do plano): o plano pode ter mudado desde a última leitura.
            if ($pending) {
                $this->connections->refreshAccount($connection, 0);
            }
            throw new AppError(422, 'ODSIGN_VALIDATION', $message, ['fieldErrors' => $fieldErrors, 'draftId' => $draft?->id]);
        }
        $envelope = $this->upsertDetail($detail, $links);
        $this->audit->log(['action' => 'odsign.envelope.create', 'entity' => 'OdsignEnvelope', 'entityId' => $envelope->id, 'after' => [
            'odsignId' => $envelope->odsignId, 'subject' => $envelope->subject, 'status' => $envelope->status, 'sent' => (bool) $input['send'],
            'recipients' => count($input['recipients']), 'documents' => count($files), 'contactId' => $envelope->contactId, 'matterId' => $envelope->matterId,
        ]]);

        return $this->view($envelope);
    }

    /** Rascunho que o ODSign guardou numa criação com pendências (o `422` não traz o identificador). */
    private function adoptDraft(OdsignConnection $connection, string $subject, Carbon $since, array $links): ?OdsignEnvelope
    {
        try {
            $page = $this->connections->call($connection, static fn (OdsignClient $c) => $c->listEnvelopes(['status' => 'created', 'per_page' => 20, 'from_date' => $since->copy()->utc()->format('Y-m-d\TH:i:sP')]));
            foreach ($page['data'] as $item) {
                if (($item['subject'] ?? null) === $subject && ! OdsignEnvelope::query()->where('odsignId', (string) ($item['id'] ?? ''))->exists()) {
                    $detail = $this->connections->call($connection, static fn (OdsignClient $c) => $c->getEnvelope((string) $item['id']));

                    return $this->upsertDetail($detail, $links);
                }
            }
        } catch (Throwable $e) {
            Log::info('[ODSign] Rascunho com pendências não localizado: '.$e->getMessage());
        }

        return null;
    }

    // ---------- Ações ----------

    public function send(string $id): array
    {
        $e = $this->find($id);
        $connection = $this->connections->require();
        $detail = $this->connections->call($connection, static fn (OdsignClient $c) => $c->send($e->odsignId));
        $e = $this->upsertDetail($detail);
        $this->audit->log(['action' => 'odsign.envelope.send', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id, 'after' => ['status' => $e->status]]);

        return $this->view($e);
    }

    public function resend(string $id): array
    {
        $e = $this->find($id);
        $connection = $this->connections->require();
        $message = $this->connections->call($connection, static fn (OdsignClient $c) => $c->resend($e->odsignId));
        $this->audit->log(['action' => 'odsign.envelope.resend', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id]);
        try {
            $e = $this->reread($e, $connection);
        } catch (AppError) {
            // O reenvio já saiu; a atualização do espelho fica para o próximo webhook.
        }

        return $this->view($e) + ['notice' => $message === 'Reenviado.' ? 'Envelope reenviado aos destinatários.' : $message];
    }

    public function void(string $id, string $reason): array
    {
        return $this->view($this->voidEnvelope($this->find($id), $reason));
    }

    /** Anula no ODSign (em curso ou a corrigir; o ODSign recusa os demais) e grava o envelope anulado. */
    private function voidEnvelope(OdsignEnvelope $e, string $reason): OdsignEnvelope
    {
        $connection = $this->connections->require();
        $detail = $this->connections->call($connection, static fn (OdsignClient $c) => $c->void($e->odsignId, $reason));
        $e = $this->upsertDetail($detail);
        $this->audit->log(['action' => 'odsign.envelope.void', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id, 'reason' => $reason]);

        return $e;
    }

    /**
     * Exclui o envelope do Orvya, com as regras do Eliminar do app do ODSign: rascunho, concluído, recusado, anulado ou
     * expirado saem direto; em curso ou a corrigir, o envelope é anulado antes no ODSign, com o motivo (sem ele, a
     * exclusão é recusada). A API do ODSign não exclui envelopes: lá ele continua como está. Aqui ele vai para a pasta
     * Excluídos (de onde pode ser restaurado), sai das demais pastas, dos contadores, do contato e do processo, os avisos
     * dele contam como lidos e a conferência não o importa de novo.
     *
     * @return array{ok: true, voided: bool, notice: ?string}
     */
    public function delete(string $id, ?string $reason = null): array
    {
        $e = $this->find($id);
        $voided = false;
        $notice = null;
        if (! OdsignCatalog::deletable($e->status)) {
            if ($reason === null) {
                throw Errors::rule('ODSIGN_DELETE_IN_PROGRESS', 'Envelopes em curso precisam ser anulados antes de sair do Orvya. Informe o motivo da anulação.');
            }
            try {
                $e = $this->voidEnvelope($e, $reason);
                $voided = true;
            } catch (AppError $error) {
                // Fora da conta conectada (eliminado lá ou de outra conta), não há o que anular: a cópia sai só do Orvya.
                if ($error->errorCode !== 'ODSIGN_NOT_FOUND') {
                    throw $error;
                }
                $notice = 'O envelope não foi encontrado na conta ODSign conectada e saiu só do Orvya, sem ser anulado.';
            }
        }
        $e->update(['deletedAt' => Carbon::now(), 'deletedById' => Ctx::userId()]);
        $this->markAllSeen($e);
        $this->audit->log(['action' => 'odsign.envelope.delete', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id, 'before' => ['subject' => $e->subject, 'status' => $e->status], 'after' => ['voided' => $voided]]);

        return ['ok' => true, 'voided' => $voided, 'notice' => $notice];
    }

    /** Volta da pasta Excluídos para as listas (o Restaurar e o Desfazer do aviso da exclusão); repetir não muda nada. */
    public function restore(string $id): array
    {
        $e = $this->findAny($id);
        if ($e->deletedAt !== null) {
            $e->update(['deletedAt' => null, 'deletedById' => null]);
            $this->audit->log(['action' => 'odsign.envelope.restore', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id, 'after' => ['subject' => $e->subject, 'status' => $e->status]]);
        }

        return $this->view($e);
    }

    /**
     * O envelope excluído deixa de ser novidade para o escritório: os avisos dele contam como lidos para todos, e o
     * contador do menu e o sino de cada um diminuem na hora.
     */
    private function markAllSeen(OdsignEnvelope $e): void
    {
        $unread = static fn () => Alert::query()->whereNull('readAt')->where('link', self::NOTICE_LINK.$e->id);
        $users = $unread()->distinct()->pluck('userId')->all();
        if ($users === []) {
            return;
        }
        $unread()->update(['readAt' => Carbon::now()]);
        foreach ($users as $userId) {
            app(EventsService::class)->publish((string) $userId, 'alert.read', []);
        }
    }

    /** Trilha de auditoria do ODSign, em ordem cronológica (também do envelope excluído do Orvya). */
    public function events(string $id): array
    {
        $e = $this->findAny($id);
        $connection = $this->connections->require();
        $events = $this->connections->call($connection, static fn (OdsignClient $c) => $c->auditEvents($e->odsignId));

        return ['items' => array_map(static fn ($ev) => [
            'id' => $ev['id'] ?? null, 'action' => $ev['action'] ?? null, 'actionLabel' => $ev['action_label'] ?? null, 'description' => $ev['description'] ?? null,
            'actorName' => $ev['actor_name'] ?? null, 'actorEmail' => $ev['actor_email'] ?? null, 'source' => $ev['source'] ?? null, 'ip' => $ev['ip'] ?? null,
            'envelopeStatus' => $ev['envelope_status'] ?? null, 'documentSha256' => $ev['document_sha256'] ?? null, 'createdAt' => $ev['created_at'] ?? null,
        ], $events)];
    }

    /** @return array{body: string, name: string, mime: string} */
    private function fetchFile(OdsignEnvelope $e, string $kind): array
    {
        $connection = $this->connections->require();
        $file = $this->connections->call($connection, static fn (OdsignClient $c) => $c->download($e->odsignId, $kind));
        [$suffix, $mime] = self::DOWNLOAD_SUFFIX[$kind];
        $name = $file['fileName'] ?? self::fileBase($e->subject).$suffix;
        // O tipo sai do `kind`, nunca da resposta: o arquivo é servido na origem do Orvya.
        if (self::extension($name) !== ltrim((string) strrchr($suffix, '.'), '.')) {
            $name = self::fileBase($e->subject).$suffix;
        }

        return ['body' => $file['body'], 'name' => $name, 'mime' => $mime];
    }

    /** Arquivo do envelope concluído (também do excluído do Orvya, como os downloads do envelope eliminado no ODSign). */
    public function download(string $id, string $kind): Response
    {
        $e = $this->findAny($id);
        $file = $this->fetchFile($e, $kind);
        $this->audit->log(['action' => 'odsign.envelope.download', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id, 'after' => ['kind' => $kind]]);

        return Http::sendFile($file['body'], $file['name'], $file['mime']);
    }

    /**
     * O mesmo arquivo de {@see download()}, em bytes, para o Assistente entregar no chat (com a mesma auditoria).
     *
     * @return array{body: string, name: string, mime: string, subject: string, contactId: ?string}
     */
    public function file(string $id, string $kind): array
    {
        $e = $this->findAny($id);
        $file = $this->fetchFile($e, $kind);
        $this->audit->log(['action' => 'odsign.envelope.download', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id, 'after' => ['kind' => $kind]]);

        return $file + ['subject' => (string) $e->subject, 'contactId' => $e->contactId];
    }

    /**
     * Vínculos do envelope. O documento assinado já guardado acompanha: é por eles que ele aparece no contato e no
     * processo e segue o acesso do processo.
     *
     * @param  array{contactId?: ?string, matterId?: ?string, autoArchive?: ?bool}  $input
     */
    public function link(string $id, array $input): array
    {
        $e = $this->find($id);
        // O vínculo que volta como estava não é uma troca: o contato que foi para a lixeira não impede mudar o processo.
        $input = array_filter($input, static fn ($value, $key) => ! in_array($key, ['contactId', 'matterId'], true) || $value !== $e->{$key}, ARRAY_FILTER_USE_BOTH);
        $this->assertLinks($input['contactId'] ?? null, $input['matterId'] ?? null);
        $update = array_intersect_key($input, array_flip(['contactId', 'matterId', 'autoArchive']));
        if ($update !== []) {
            $e = Db::tx(function () use ($e, $update) {
                // Com a linha travada, o arquivamento em andamento espera e guarda o documento já com o vínculo novo.
                $e = OdsignEnvelope::query()->lockForUpdate()->findOrFail($e->id);
                $before = ['contactId' => $e->contactId, 'matterId' => $e->matterId, 'autoArchive' => $e->autoArchive];
                $e->update($update);
                $this->audit->log(['action' => 'odsign.envelope.link', 'entity' => 'OdsignEnvelope', 'entityId' => $e->id, 'before' => $before, 'after' => $update], 'pgsql');
                $this->linkSigned($e, $before, $update);
                // Os avisos já dados também seguem o processo do envelope.
                Alert::query()->where('link', self::NOTICE_LINK.$e->id)->update(['matterId' => $e->matterId]);

                return $e;
            });
        }

        return $this->view($e);
    }

    /**
     * Leva ao documento assinado o vínculo que mudou no envelope. Só onde ele ainda tem o que o envelope tinha: quem o
     * mudou em Documentos fica com a escolha. O excluído não muda.
     *
     * @param  array<string, mixed>  $before
     * @param  array<string, mixed>  $after
     */
    public function linkSigned(OdsignEnvelope $e, array $before, array $after): void
    {
        $document = $e->signedDocumentId ? Document::query()->where('id', $e->signedDocumentId)->whereNull('deletedAt')->lockForUpdate()->first() : null;
        if (! $document) {
            return;
        }
        // A exclusão do processo solta o documento dele, mas não o envelope.
        if ($document->matterId === null && $before['matterId'] !== null && Matter::query()->where('id', $before['matterId'])->whereNotNull('deletedAt')->exists()) {
            $before['matterId'] = null;
        }
        $changes = array_filter(
            array_intersect_key($after, ['contactId' => true, 'matterId' => true]),
            static fn ($value, $key) => $document->{$key} === $before[$key] && $value !== $before[$key],
            ARRAY_FILTER_USE_BOTH,
        );
        if ($changes === []) {
            return;
        }
        if (array_key_exists('matterId', $changes) && isset($after['restrictedMatterId'])) {
            $changes['restrictedMatterId'] = $after['restrictedMatterId'];
        }
        $old = array_intersect_key($document->only(['contactId', 'matterId', 'restrictedMatterId']), $changes);
        $document->update($changes);
        $this->audit->log(['action' => 'document.update', 'entity' => 'Document', 'entityId' => $document->id, 'before' => $old, 'after' => $changes], 'pgsql');
    }

    /**
     * O que falta levar do envelope ao documento assinado já guardado. O documento nasce com os vínculos do envelope: se
     * ainda tem o que o envelope tinha antes do primeiro vínculo seguinte (na auditoria), ninguém o mudou e ele acompanha.
     *
     * @return array{0: array<string, ?string>, 1: array<string, ?string>, 2: bool} de, para, e se há vínculo mudado à mão
     */
    public static function signedGap(OdsignEnvelope $e): array
    {
        $document = Document::query()->where('id', $e->signedDocumentId)->whereNull('deletedAt')->first();
        $before = ['contactId' => $document?->contactId, 'matterId' => $document?->matterId];
        $target = self::documentLinks($e);
        // Guardado preso a processo que já estava na lixeira: ninguém o abre até se soltar.
        $stuck = $before['matterId'] !== null && $before['matterId'] === $e->matterId && $target['matterId'] === null;
        $after = $stuck ? array_intersect_key($target, ['matterId' => true, 'restrictedMatterId' => true]) : [];
        $fields = $document ? array_filter(array_keys($before), static fn ($field) => $before[$field] !== $e->{$field}) : [];
        // Processo na lixeira: a exclusão soltou o documento, e a restauração o traz de volta.
        if (in_array('matterId', $fields, true) && $e->matterId && Matter::query()->where('id', $e->matterId)->whereNotNull('deletedAt')->exists()) {
            $fields = array_diff($fields, ['matterId']);
        }
        if ($fields === []) {
            return [$before, $after, false];
        }
        $missing = 0;
        $links = AuditLog::query()->where('entity', 'OdsignEnvelope')->where('entityId', $e->id)->where('action', 'odsign.envelope.link')
            ->where('createdAt', '>=', $document->createdAt)->orderBy('createdAt')->get(['before', 'after']);
        foreach ($fields as $field) {
            $first = $links->first(static fn ($log) => array_key_exists($field, (array) $log->after));
            if ($first && ($first->before[$field] ?? null) === $before[$field]) {
                $after[$field] = $e->{$field};
            } else {
                $missing++;
            }
        }

        return [$before, $after, $missing > 0];
    }

    /**
     * Vínculos do envelope como o documento assinado os recebe: com o processo na lixeira, solto e, se o processo não é
     * aberto a todos, com a marca dele, como a exclusão deixa os documentos (MatterRemoval).
     *
     * @return array{contactId: ?string, matterId: ?string, restrictedMatterId: ?string}
     */
    private static function documentLinks(OdsignEnvelope $e): array
    {
        $trashed = $e->matterId ? Matter::query()->where('id', $e->matterId)->whereNotNull('deletedAt')->first(['id', 'visibility', 'judicialSecrecy']) : null;

        return [
            'contactId' => $e->contactId,
            'matterId' => $trashed ? null : $e->matterId,
            'restrictedMatterId' => $trashed && ($trashed->visibility !== 'PUBLIC' || $trashed->judicialSecrecy) ? $trashed->id : null,
        ];
    }

    /**
     * Baixa o PDF assinado e guarda nos documentos do Orvya, uma vez só por envelope (`sourceKey`), mesmo com a conclusão
     * e a abertura dos detalhes ao mesmo tempo. O vínculo que mudou enquanto o arquivo era gravado vale para o documento.
     */
    private function storeSigned(OdsignEnvelope $e, string $userId): Document
    {
        $file = $this->fetchFile($e, 'signed');
        $links = self::documentLinks($e);
        $document = app(DocumentsService::class)->storeGenerated($file['body'], $file['name'], 'Assinado: '.$e->subject, $links, $userId, 'odsign:'.$e->odsignId);
        Db::tx(function () use ($e, $document, $links) {
            $current = OdsignEnvelope::query()->lockForUpdate()->findOrFail($e->id);
            if ($current->signedDocumentId === null) {
                $current->update(['signedDocumentId' => $document->id]);
                $this->linkSigned($current, $links, self::documentLinks($current));
                if (! $document->wasRecentlyCreated) {
                    // Guardado numa tentativa interrompida: os vínculos dele são os daquela hora, e não os lidos agora.
                    [$before, $after] = self::signedGap($current);
                    $this->linkSigned($current, $before, $after);
                }
            }
        });

        return $document;
    }

    /**
     * Responsável pelo documento assinado: quem enviou o envelope, quem conectou a conta, o titular ou um administrador,
     * nesta ordem, o primeiro com vínculo ativo no escritório.
     */
    private function owner(OdsignEnvelope $e, ?OdsignConnection $connection): ?string
    {
        $tenantId = $e->tenantId ?? Ctx::tenantId();
        $active = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false);
        $candidates = array_values(array_unique(array_filter([$e->createdById, $connection?->createdById, Tenant::admin()->whereKey($tenantId)->value('ownerUserId')])));
        $members = (clone $active)->whereIn('userId', $candidates)->pluck('userId')->all();

        return array_find($candidates, static fn ($id) => in_array($id, $members, true))
            ?? $active->orderByDesc('isAdmin')->orderBy('createdAt')->value('userId');
    }

    // ---------- Webhooks ----------

    /**
     * Processa um evento recebido: atualiza o envelope pelo detalhe do ODSign (a ordem de chegada não é garantida, e o
     * detalhe é sempre o estado atual) e, na conclusão, recusa, anulação ou expiração, avisa quem vê o envelope. Na
     * conclusão, guarda o PDF assinado nos documentos do Orvya.
     *
     * @param  array<string, mixed>  $envelope  o envelope como veio no evento
     */
    public function handleEvent(string $event, string $odsignId, array $envelope = []): string
    {
        $connection = OdsignConnection::query()->first();
        if (! $connection || ! in_array($connection->status, OdsignConnectionService::LIVE, true)) {
            return 'IGNORED';
        }
        try {
            $detail = $this->connections->call($connection, static fn (OdsignClient $c) => $c->getEnvelope($odsignId));
        } catch (AppError $error) {
            if (in_array($error->errorCode, ['ODSIGN_NOT_FOUND', 'ODSIGN_FORBIDDEN'], true)) {
                return $this->closeFromEvent($odsignId, $envelope) ? 'PROCESSED' : 'IGNORED';
            }
            throw $error;
        }
        $known = OdsignEnvelope::query()->where('odsignId', $odsignId)->first(['id', 'status']);
        $e = $this->upsertDetail($detail);
        $justCompleted = $e->status === 'completed' && $known?->status !== 'completed';
        if ($event === 'envelope.completed' || $justCompleted) {
            $this->afterCompleted($e, $connection);
        } elseif ($event === 'envelope.declined' || $event === 'envelope.voided') {
            // Numa tentativa anterior, a situação pode ter sido gravada e o aviso não: aqui o evento é que decide.
            $this->notifyAll($e, $event === 'envelope.declined' ? 'declined' : 'voided');
        } else {
            $this->noticeStatusChange($e, $known?->status);
        }

        return 'PROCESSED';
    }

    /**
     * Situação final de um envelope que a conta conectada não mostra mais (eliminado lá, de outra conta ou sem
     * permissão): a conferência também não o alcança, e vale o que veio no evento.
     *
     * @param  array<string, mixed>  $envelope
     */
    private function closeFromEvent(string $odsignId, array $envelope): bool
    {
        $status = $envelope['status'] ?? null;
        if (! is_string($status) || ! isset(self::STATUS_NOTICE[$status])) {
            return false;
        }
        $e = OdsignEnvelope::query()->where('odsignId', $odsignId)->whereNull('deletedAt')->whereNotIn('status', array_keys(self::STATUS_NOTICE))->first();
        if (! $e) {
            return false;
        }
        $e->update(['status' => $status, 'statusLabel' => null, 'waitingFor' => null] + ($status === 'completed' ? ['progress' => 100] : []) + array_filter([
            'finalSha256' => is_string($envelope['final_sha256'] ?? null) ? $envelope['final_sha256'] : null,
            'completedAt' => self::date($envelope['completed_at'] ?? null),
            'voidedAt' => self::date($envelope['voided_at'] ?? null),
            'declinedAt' => self::date($envelope['declined_at'] ?? null),
        ]));
        $this->notifyAll($e, $status, $status === 'completed'
            ? 'O envelope foi concluído, mas a conta ODSign conectada não tem mais acesso a ele, e o documento assinado não foi guardado nos documentos do Orvya.' : null);

        return true;
    }

    private function declineReason(OdsignEnvelope $e): ?string
    {
        foreach ((array) (is_array($e->detail) ? ($e->detail['recipients'] ?? []) : []) as $r) {
            if (is_array($r) && ($r['status'] ?? null) === 'declined') {
                return trim(($r['name'] ?? 'Um destinatário').' recusou'.(Js::truthy($r['decline_reason'] ?? null) ? ': '.$r['decline_reason'] : '.'));
            }
        }

        return null;
    }

    private function afterCompleted(OdsignEnvelope $e, OdsignConnection $connection): void
    {
        // Excluído do Orvya (webhook repetido depois da exclusão): nem arquiva nem avisa.
        if ($e->deletedAt !== null) {
            return;
        }
        $body = match ($this->ensureArchived($e, $connection)) {
            'stored' => 'O documento assinado foi guardado nos documentos do Orvya'.(self::documentLinks($e)['matterId'] ? ', no processo vinculado.' : ($e->contactId ? ', no contato vinculado.' : '.')),
            'failed' => 'O documento assinado está pronto para baixar. Ele vai para os documentos do Orvya na próxima conferência com o ODSign.',
            default => 'O documento assinado está pronto para baixar.',
        };
        $this->notifyAll($e, 'completed', $body);
    }

    /**
     * Todo envelope concluído tem o PDF assinado nos documentos do Orvya (17/12/2026, pedido do dono: sem opção de ligar
     * ou desligar e sem o "Salvar nos documentos" manual), vinculado ao contato e ao processo quando houver. Roda na
     * conclusão (webhook) e de novo ao abrir o envelope e na conferência, até dar certo. `signedDocumentId` evita
     * duplicar. Devolve 'stored', 'failed' ou 'skipped' (já arquivado, excluído do Orvya, não concluído ou sem dono).
     */
    private function ensureArchived(OdsignEnvelope $e, ?OdsignConnection $connection = null): string
    {
        if ($e->status !== 'completed' || $e->deletedAt !== null || $e->signedDocumentId) {
            return 'skipped';
        }
        $owner = $this->owner($e, $connection ?? $this->connections->connection());
        if (! $owner) {
            return 'skipped';
        }
        try {
            // Guardado antes e excluído dos documentos por alguém: não volta.
            return $this->storeSigned($e, $owner)->deletedAt === null ? 'stored' : 'skipped';
        } catch (Throwable $error) {
            Log::warning("[ODSign] Arquivamento automático do envelope {$e->id} falhou: {$error->getMessage()}");

            return 'failed';
        }
    }

    /** Mudança de situação vista pela conferência ou pela abertura dos detalhes: avisa as situações finais (não a importação). */
    private function noticeStatusChange(OdsignEnvelope $e, ?string $before): void
    {
        if ($before !== null && $before !== $e->status && isset(self::STATUS_NOTICE[$e->status])) {
            $this->notifyAll($e, $e->status);
        }
    }

    private function noticeBody(OdsignEnvelope $e, string $status): ?string
    {
        $reason = is_array($e->detail) ? ($e->detail['void_reason'] ?? null) : null;

        return match ($status) {
            'completed' => 'O documento assinado está pronto para baixar.',
            'declined' => $this->declineReason($e) ?? 'Um destinatário recusou o envelope.',
            'voided' => Js::truthy($reason) ? "Motivo da anulação: $reason" : 'O envelope foi anulado e os links de assinatura deixaram de funcionar.',
            'expired' => 'O prazo do envelope terminou antes de todos concluírem.',
            default => null,
        };
    }

    /**
     * Quem pode receber aviso do envelope: usuários ativos que veem o processo dele, inclusive na lixeira. Os avisos saem
     * das rotinas, sem pessoa no contexto: a regra é conferida em cada vínculo.
     *
     * @param  ?list<string>  $only  só entre estes
     * @return array{0: list<string>, 1: array<string, string>} usuários e o processo do aviso, que a caixa reconfere na leitura
     */
    private static function audience(OdsignEnvelope $e, string $tenantId, ?array $only = null): array
    {
        $members = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->when($only !== null, static fn ($q) => $q->whereIn('userId', $only))->get(['userId', 'profile', 'isAdmin', 'canAccessFinancial', 'canAccessHonoraries']);
        $matter = $e->matterId ? Matter::admin()->where('tenantId', $tenantId)->where('id', $e->matterId)->first(['id', 'deletedAt', ...MatterAccess::MATTER_ACCESS_SELECT]) : null;
        if (! $matter) {
            return [$members->pluck('userId')->all(), []];
        }
        $teams = TeamMember::admin()->where('tenantId', $tenantId)->whereIn('teamId', array_filter([$matter->teamId, $matter->responsibleTeamId]))->get(['userId', 'teamId'])->groupBy('userId');
        $users = $members->filter(static fn ($m) => Permissions::canViewMatter(MemberCtx::from($m, ($teams[$m->userId] ?? collect())->pluck('teamId')->all()), $matter))->pluck('userId')->values()->all();

        return [$users, $matter->deletedAt === null ? ['matterId' => $matter->id] : []];
    }

    /**
     * Avisa os usuários ativos do escritório que veem o envelope, e não só quem enviou (categoria Documentos, preferência
     * `odsign`, que vem ligada). Um aviso por envelope e situação: o webhook repetido, a conferência e a abertura dos
     * detalhes não avisam de novo. O envelope excluído do Orvya não avisa (o webhook da anulação de "Anular e excluir"
     * chega depois).
     */
    private function notifyAll(OdsignEnvelope $e, string $status, ?string $body = null): void
    {
        $prefix = self::STATUS_NOTICE[$status] ?? null;
        if ($prefix === null || $e->deletedAt !== null) {
            return;
        }
        try {
            $tenantId = $e->tenantId ?? Ctx::tenantId();
            $link = self::NOTICE_LINK.$e->id;
            if (Alert::admin()->where('tenantId', $tenantId)->where('link', $link)->where('title', 'like', "$prefix:%")->exists()) {
                return;
            }
            [$users, $scope] = self::audience($e, $tenantId);
            app(AlertsService::class)->notify($users, $scope + [
                'tenantId' => $tenantId, 'category' => 'DOCUMENT', 'title' => mb_substr("$prefix: {$e->subject}", 0, 200),
                'body' => $body ?? $this->noticeBody($e, $status), 'link' => $link, 'prefKey' => 'odsign',
                // O evento e a abertura dos detalhes podem ver a mudança ao mesmo tempo.
                'dedupeKey' => "envelope-status:{$e->id}:$status",
            ]);
        } catch (Throwable $error) {
            Log::warning("[ODSign] Aviso do envelope {$e->id} não criado: {$error->getMessage()}");
        }
    }

    /**
     * Avisos dados antes de guardarem o processo do envelope: recebem o processo, que a caixa reconfere na leitura. Com ele
     * na lixeira, só os de quem não o via: o processo excluído esconderia o aviso de todos. Devolve quantos são.
     */
    public function scopeNotices(OdsignEnvelope $e, bool $write): int
    {
        [$users, $scope] = self::audience($e, (string) $e->tenantId);
        $notices = Alert::query()->where('link', self::NOTICE_LINK.$e->id)->whereNull('matterId')->when($scope === [], static fn ($q) => $q->whereNotIn('userId', $users));

        return $write ? $notices->update(['matterId' => $e->matterId]) : $notices->count();
    }

    /**
     * Signatários que passaram a "Visualizado" desde o espelho anterior (o envelope recém-importado não conta: a primeira
     * leitura não sabe o que já tinha sido visto).
     *
     * @param  list<array<string, mixed>>  $previous
     * @param  list<array<string, mixed>>  $current
     * @return list<array<string, mixed>>
     */
    private static function newlyViewed(array $previous, array $current): array
    {
        $before = [];
        foreach ($previous as $r) {
            if (is_array($r) && isset($r['id'])) {
                $before[$r['id']] = $r['status'] ?? null;
            }
        }

        return array_values(array_filter($current, static fn ($r) => isset($r['id']) && self::actsOn($r) && ($r['status'] ?? null) === OdsignCatalog::RECIPIENT_VIEWED
            && array_key_exists($r['id'], $before) && in_array($before[$r['id']], [null, ...OdsignCatalog::RECIPIENT_NOT_VIEWED], true)));
    }

    /**
     * "Visualizou o envelope": um aviso por signatário para quem enviou o envelope pelo Orvya (o envelope importado do
     * ODSign não tem responsável no Orvya e não avisa). O webhook repetido e a conferência não repetem (`dedupeKey`).
     *
     * @param  list<array<string, mixed>>  $recipients
     */
    private function noticeViewed(OdsignEnvelope $e, array $recipients): void
    {
        if (! Js::truthy($e->createdById) || $e->deletedAt !== null) {
            return;
        }
        $tenantId = $e->tenantId ?? Ctx::tenantId();
        foreach ($recipients as $r) {
            try {
                $name = Js::truthy($r['name'] ?? null) ? $r['name'] : ($r['email'] ?? 'Signatário');
                [$users, $scope] = self::audience($e, $tenantId, [$e->createdById]);
                app(AlertsService::class)->notify($users, $scope + [
                    'tenantId' => $tenantId, 'category' => 'DOCUMENT',
                    'title' => mb_substr("$name visualizou o envelope: {$e->subject}", 0, 200),
                    'link' => self::NOTICE_LINK.$e->id, 'prefKey' => 'clientViewed',
                    'dedupeKey' => "envelope-viewed:{$e->id}:{$r['id']}",
                ]);
            } catch (Throwable $error) {
                Log::warning("[ODSign] Aviso de visualização do envelope {$e->id} não criado: {$error->getMessage()}");
            }
        }
    }

    /**
     * Estado vindo no próprio webhook, gravado na hora (antes do processamento em fila) para a lista refletir o evento.
     * A situação final (concluído, recusado, anulado ou expirado) fica para o processamento ou a conferência, que a gravam
     * junto com o aviso e o arquivamento: gravada aqui, com a conexão parada, os dois se perderiam, porque só a mudança
     * os dispara. Um evento atrasado também não reabre o envelope encerrado nem muda o excluído do Orvya.
     */
    public function applyWebhookStatus(array $envelope): void
    {
        $odsignId = (string) ($envelope['id'] ?? '');
        $status = $envelope['status'] ?? null;
        if ($odsignId === '' || ! in_array($status, OdsignCatalog::STATUSES, true) || isset(self::STATUS_NOTICE[$status])) {
            return;
        }
        OdsignEnvelope::query()->where('odsignId', $odsignId)->whereNull('deletedAt')->whereNotIn('status', array_keys(self::STATUS_NOTICE))
            ->update(['status' => $status, 'statusLabel' => null, 'updatedAt' => Carbon::now()]);
    }
}
