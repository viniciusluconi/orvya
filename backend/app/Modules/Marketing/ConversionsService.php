<?php

namespace App\Modules\Marketing;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Models\MarketingConversion;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Throwable;

/**
 * Saída de conversões para as plataformas de anúncio, pelo servidor ("MarketingConversion"). Cada evento do funil
 * cria, uma vez só, uma linha por destino que o escritório alcança: Google Ads com gclid, wbraid ou gbraid (nessa
 * ordem, a do Google); Microsoft Ads com msclkid; Meta com fbclid (ou, se configurado, também sem clique). Destino
 * desligado: a linha nasce DISABLED e nunca sai. Ficam de fora o plano Interno, cortesias, demonstração e a equipe da
 * plataforma, ações de quem acessa como outra pessoa e quem se opôs à medição. Nada aqui interrompe cadastro,
 * importação, tratamento ou pagamento. O Google Ads recebe pela Data Manager API (GoogleAdsConversions, no cron) ou
 * pelo arquivo de importação programada (`file`); a Meta, pela Conversions API (job com novas tentativas).
 */
class ConversionsService
{
    public const JOB = 'marketing.conversion.deliver';

    /** Janela das plataformas: a conversão vale até 90 dias depois do clique. */
    public const WINDOW_DAYS = 90;

    /** O arquivo repete por 7 dias as conversões já lidas (se uma importação falhar); o Order ID evita contar duas vezes. */
    public const FILE_REPEAT_DAYS = 7;

    public const MAX_ATTEMPTS = 6;

    /** Cabeçalho do arquivo do Google: o do modelo "conversões de cliques" (Google Click ID), com o Order ID opcional. */
    public const GOOGLE_FILE_HEADER = 'Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID';

    /** Arquivo de uma ação (`?evento=`), para a conexão HTTPS da Central de dados do Google Ads. */
    public const GOOGLE_EVENT_FILE_HEADER = 'Google Click ID,Conversion Time,Conversion Value,Conversion Currency,Order ID';

    public const BRAID_ONLY_NOTE = 'Só com wbraid ou gbraid (iPhone): o arquivo do Google aceita só o gclid. Sai pela Data Manager API, se ligada até 90 dias depois do clique.';

    private const META_API_VERSION = 'v27.0';

    /** Evento do Orvya => evento da Conversions API da Meta. */
    private const META_EVENTS = [
        'cadastro' => 'CompleteRegistration', 'teste_iniciado' => 'StartTrial', 'processos_importados' => 'ProcessosImportados',
        'publicacao_tratada' => 'PrimeiraPublicacaoTratada', 'pagamento_1' => 'Purchase', 'renovacao' => 'Renovacao',
    ];

    public function __construct(private ConversionSettings $settings, private JobsService $jobs) {}

    /**
     * Grava o evento na saída (depois do commit, por MarketingEvents). Devolve as linhas criadas.
     *
     * @return list<MarketingConversion>
     */
    public function record(string $tenantId, string $event, string $reference, ?int $valueCents, Carbon $occurredAt, ?string $invoiceId = null): array
    {
        // Serializa com a exclusão da origem: nenhuma linha nova pode guardar um clique já removido.
        return Db::adminTx(fn () => $this->recordWithinTransaction($tenantId, $event, $reference, $valueCents, $occurredAt, $invoiceId));
    }

    /** @return list<MarketingConversion> */
    private function recordWithinTransaction(string $tenantId, string $event, string $reference, ?int $valueCents, Carbon $occurredAt, ?string $invoiceId): array
    {
        if (Ctx::get()->impersonatedBy || AcquisitionReportService::isExcluded($tenantId)) {
            return [];
        }
        $a = TenantAttribution::admin()->where('tenantId', $tenantId)->lockForUpdate()->first();
        if ($a?->measurementDisabledAt !== null) {
            return [];
        }
        $optedOut = $a?->userId && User::admin()->where('id', $a->userId)->whereNotNull('adMeasurementOptOutAt')->exists();
        $owner = Tenant::admin()->where('id', $tenantId)->value('ownerUserId');
        if ($optedOut || ($owner && User::admin()->where('id', $owner)->whereNotNull('adMeasurementOptOutAt')->exists())) {
            return [];
        }
        $clicks = array_filter(['gclid' => $a?->gclid, 'gbraid' => $a?->gbraid, 'wbraid' => $a?->wbraid, 'fbclid' => $a?->fbclid, 'msclkid' => $a?->msclkid]);
        $arrivedAt = $a?->arrivedAt ?? $a?->signupAt;
        $clickAt = array_fill_keys(array_keys($clicks), $arrivedAt);
        // A compra provocada por um link do checkout (e-mail, WhatsApp, anúncio) usa o clique desse link.
        $origin = GoogleAdsConversions::invoiceOrigin($tenantId, $invoiceId);
        $originAt = is_string($origin['ts'] ?? null) && strtotime($origin['ts']) !== false ? Carbon::parse($origin['ts']) : null;
        foreach (['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'] as $k) {
            if (! empty($origin[$k]) && is_string($origin[$k])) {
                $clicks = [$k => $origin[$k]] + $clicks;
                $clickAt[$k] = $originAt ?? $occurredAt;
            }
        }
        $targets = [];
        [$googleKind, $googleClick] = GoogleAdsConversions::click($a, $origin);
        if ($googleKind !== null) {
            $targets['GOOGLE_ADS'] = [$googleKind, $googleClick];
        }
        if (isset($clicks['msclkid'])) {
            $targets['MICROSOFT_ADS'] = ['msclkid', $clicks['msclkid']];
        }
        $meta = $this->settings->raw()['meta'] ?? [];
        if (isset($clicks['fbclid']) || (is_array($meta) && ($meta['onlyAdClicks'] ?? true) === false)) {
            $targets['META'] = isset($clicks['fbclid']) ? ['fbclid', $clicks['fbclid']] : [null, null];
        }
        $google = $this->settings->googleApiEnabled() ? $this->settings->googleApi() : null;
        $created = [];
        foreach ($targets as $destination => [$kind, $clickId]) {
            if (! in_array($event, $this->settings->events($destination), true)) {
                continue;
            }
            // Pela API, só os eventos com ação de conversão configurada.
            if ($destination === 'GOOGLE_ADS' && $this->settings->googleApiEnabled() && empty($google['actions'][$event])) {
                continue;
            }
            $enabled = $this->settings->enabled($destination);
            $at = $kind !== null ? ($clickAt[$kind] ?? $arrivedAt) : null;
            $at = $at instanceof Carbon ? $at : ($at ? Carbon::parse($at) : null);
            // Pela Data Manager API, a primeira tentativa espera 6 horas do clique (antes disso o Google recusa).
            $next = $destination === 'GOOGLE_ADS' && $google !== null ? max(($at ?? $occurredAt)->copy()->addMinutes(GoogleAdsConversions::WAIT_AFTER_CLICK_MINUTES), $occurredAt->copy()) : null;
            $row = $this->insert($tenantId, $event, $reference, $destination, $valueCents, $occurredAt, $kind, $clickId, $enabled ? 'PENDING' : 'DISABLED', $at, $next);
            if (! $row) {
                continue;
            }
            $created[] = $row;
            if ($enabled && $destination === 'META') {
                MarketingEvents::afterCommit(fn () => $this->jobs->enqueue(self::JOB, ['id' => $row->id, '__tenantId' => $tenantId], ['jobId' => "mkt-conv-{$row->id}", 'attempts' => self::MAX_ATTEMPTS, 'backoff' => ['type' => 'exponential', 'delay' => 60000]]));
            }
        }

        return $created;
    }

    private function insert(string $tenantId, string $event, string $reference, string $destination, ?int $valueCents, Carbon $occurredAt, ?string $kind, ?string $clickId, string $status, ?Carbon $clickAt = null, ?Carbon $nextAttemptAt = null): ?MarketingConversion
    {
        $id = Cuid::generate();
        $inserted = Db::admin()->insert(
            'INSERT INTO "MarketingConversion" ("id", "tenantId", "event", "reference", "destination", "valueCents", "currency", "occurredAt", "clickKind", "clickId", "status", "clickAt", "nextAttemptAt", "createdAt", "updatedAt")
             VALUES (?, ?, ?, ?, ?, ?, \'BRL\', ?, ?, ?, ?, ?, ?, now(), now())
             ON CONFLICT ("tenantId", "event", "reference", "destination") DO NOTHING',
            [$id, $tenantId, $event, $reference, $destination, $valueCents, $occurredAt->copy()->utc(), $kind, $clickId, $status, $clickAt?->copy()->utc(), $nextAttemptAt?->copy()->utc()],
        );

        return $inserted ? MarketingConversion::admin()->where('id', $id)->where('tenantId', $tenantId)->first() : null;
    }

    /**
     * Arquivo da importação programada (Google Ads ou Microsoft Ads): as conversões com o clique da plataforma nos
     * últimos 90 dias (contados do clique), menos as que saíram do envio depois de gravadas. A primeira leitura marca as
     * pendentes como enviadas; as já lidas se repetem por 7 dias, caso uma importação falhe, e o Order ID (Google) faz a
     * plataforma descartar a repetida. `$sample`: só o cabeçalho e uma linha de exemplo, sem ler nem marcar a fila.
     *
     * O arquivo do Google segue o modelo da importação de cliques (legado), que só tem a coluna do gclid: as
     * conversões que chegaram só com wbraid ou gbraid (iPhone) não entram nele e ficam na fila para a Data Manager API.
     *
     * `$event` (só Google): o arquivo de uma ação para a conexão HTTPS da Central de dados, que liga cada conexão a uma
     * única ação de conversão e lê a primeira linha como cabeçalho. Traz só as conversões desse evento, sem a linha de
     * parâmetros nem a coluna do nome, e com o fuso na própria data (ISO 8601).
     */
    public function file(string $destination, ?Carbon $now = null, bool $sample = false, ?string $event = null): string
    {
        $now ??= Carbon::now();
        $tz = (string) config('orvya.commercial_timezone');
        $lines = $destination === 'MICROSOFT_ADS'
            ? ['Microsoft Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency']
            : ($event !== null ? [self::GOOGLE_EVENT_FILE_HEADER] : ["Parameters:TimeZone=$tz", self::GOOGLE_FILE_HEADER]);
        if ($sample) {
            $row = GoogleAdsConversions::sample($event ?? 'cadastro', $now);
            $row->forceFill(['id' => 'AMOSTRA-ORVYA-1', 'clickId' => $destination === 'MICROSOFT_ADS' ? 'TESTE_ORVYA_MSCLKID' : 'TESTE_ORVYA_123', 'clickKind' => $destination === 'MICROSOFT_ADS' ? 'msclkid' : 'gclid']);
            $lines[] = $this->fileLine($row, $destination, $event);

            return implode("\r\n", $lines)."\r\n";
        }
        $window = $now->copy()->subDays(self::WINDOW_DAYS)->utc();
        if ($destination === 'GOOGLE_ADS') {
            $this->noteBraidOnly($now);
        }
        // A seleção inicial contém só IDs. Cada origem é relida, checada e serializada sob o bloqueio da exclusão.
        $candidates = MarketingConversion::admin()->where('destination', $destination)
            ->when($destination === 'GOOGLE_ADS', static fn ($q) => $q->where('clickKind', 'gclid'))
            ->when($event !== null, static fn ($q) => $q->where('event', $event))
            ->where(static fn ($q) => $q->where('status', 'PENDING')->orWhere(static fn ($q) => $q->where('status', 'SENT')->where('sentAt', '>=', $now->copy()->subDays(self::FILE_REPEAT_DAYS))))
            ->whereRaw('COALESCE("clickAt", "occurredAt") >= ?', [$window])->orderBy('occurredAt')->get(['id', 'tenantId']);
        $prepared = [];
        foreach ($candidates->groupBy('tenantId')->sortKeys() as $tenantId => $group) {
            $ids = $group->pluck('id')->all();
            $prepared += GoogleAdsConversions::withAttributionLock((string) $tenantId, function () use ($tenantId, $ids, $destination, $event, $now, $window): array {
                $rows = MarketingConversion::admin()->where('tenantId', $tenantId)->whereIn('id', $ids)
                    ->where(static fn ($q) => $q->where('status', 'PENDING')->orWhere(static fn ($q) => $q->where('status', 'SENT')->where('sentAt', '>=', $now->copy()->subDays(self::FILE_REPEAT_DAYS))))
                    ->whereRaw('COALESCE("clickAt", "occurredAt") >= ?', [$window])->get();
                $out = [];
                $pending = [];
                foreach ($rows as $row) {
                    if ($this->leaveOut($row, $now)) {
                        continue;
                    }
                    $out[$row->id] = $this->fileLine($row, $destination, $event);
                    if ($row->status === 'PENDING') {
                        $pending[] = $row->id;
                    }
                }
                if ($pending !== []) {
                    MarketingConversion::admin()->whereIn('id', $pending)->where('status', 'PENDING')->update([
                        'status' => 'SENT', 'sentAt' => $now, 'attempts' => Db::admin()->raw('"attempts" + 1'),
                        'lastResponse' => 'Lida pela importação programada.', 'updatedAt' => $now,
                    ]);
                }

                return $out;
            });
        }
        // Preserva a ordem original. Só ficam em memória linhas já autorizadas/materializadas; nunca o payload antigo.
        foreach ($candidates as $candidate) {
            if (isset($prepared[$candidate->id])) {
                $lines[] = $prepared[$candidate->id];
            }
        }

        return implode("\r\n", $lines)."\r\n";
    }

    private function fileLine(MarketingConversion $row, string $destination, ?string $event): string
    {
        $value = $row->valueCents === null ? '' : number_format(((int) $row->valueCents) / 100, 2, '.', '');
        if ($destination === 'MICROSOFT_ADS') {
            return self::csv([(string) $row->clickId, $this->settings->name($destination, $row->event), $row->occurredAt->copy()->utc()->format('Y-m-d\\TH:i:s\\Z'), $value, $row->currency]);
        }
        $at = $row->occurredAt->copy()->setTimezone((string) config('orvya.commercial_timezone'));
        if ($event !== null) {
            return self::csv([(string) $row->clickId, $at->format('Y-m-d\\TH:i:sP'), $value, $row->currency, $row->id]);
        }

        return self::csv([(string) $row->clickId, $this->settings->name($destination, $row->event), $at->format('Y-m-d H:i:s'), $value, $row->currency, $row->id]);
    }

    /**
     * Pendentes do Google só com wbraid ou gbraid: o arquivo não tem coluna para elas. Ficam na fila (a Data Manager
     * API as envia se for ligada dentro de 90 dias do clique) com o motivo à vista na tela e no comando.
     */
    private function noteBraidOnly(Carbon $now): void
    {
        MarketingConversion::admin()->where('destination', 'GOOGLE_ADS')->where('status', 'PENDING')->whereIn('clickKind', ['gbraid', 'wbraid'])
            ->where(static fn ($q) => $q->whereNull('lastResponse')->orWhere('lastResponse', '!=', self::BRAID_ONLY_NOTE))
            ->update(['lastResponse' => self::BRAID_ONLY_NOTE, 'updatedAt' => $now]);
    }

    /** Linha que ficou fora do envio (inclusive repetição de SENT): marca e tira do arquivo. */
    private function leaveOut(MarketingConversion $r, Carbon $now): bool
    {
        if (! ($reason = GoogleAdsConversions::exclusion($r->tenantId))) {
            return false;
        }
        MarketingConversion::admin()->where('id', $r->id)->whereIn('status', ['PENDING', 'SENT'])->update(['status' => 'EXCLUDED', 'lastResponse' => $reason, 'updatedAt' => $now]);

        return true;
    }

    /** @param list<string> $cells */
    private static function csv(array $cells): string
    {
        return implode(',', array_map(static fn (string $c) => preg_match('/[",\r\n]/', $c) ? '"'.str_replace('"', '""', $c).'"' : $c, $cells));
    }

    /** Entrega uma conversão à Conversions API da Meta (job com novas tentativas). */
    public function deliverMeta(string $id): void
    {
        $tenantId = MarketingConversion::admin()->where('id', $id)->value('tenantId');
        if (is_string($tenantId) && GoogleAdsConversions::withAttributionLock($tenantId, fn () => $this->deliverMetaLocked($id))) {
            // O job pede nova tentativa somente depois de confirmar o contador e o resultado da anterior.
            throw new RuntimeException('Meta recusou ou não respondeu; nova tentativa pelo job.');
        }
    }

    /** @return bool se o job precisa pedir outra tentativa após o commit */
    private function deliverMetaLocked(string $id): bool
    {
        $row = MarketingConversion::admin()->where('id', $id)->first();
        if (! $row || $row->destination !== 'META' || $row->status !== 'PENDING') {
            return false;
        }
        if ($reason = GoogleAdsConversions::exclusion($row->tenantId)) {
            MarketingConversion::admin()->where('id', $id)->where('status', 'PENDING')->update([
                'status' => 'EXCLUDED', 'nextAttemptAt' => null, 'lastResponse' => $reason, 'updatedAt' => Carbon::now(),
            ]);

            return false;
        }
        if (! $this->settings->enabled('META') || ! ($cfg = $this->settings->meta())) {
            MarketingConversion::admin()->where('id', $id)->update(['status' => 'DISABLED', 'updatedAt' => Carbon::now()]);

            return false;
        }
        if ($row->occurredAt->lt(Carbon::now()->subDays(7))) {
            // A Conversions API recusa eventos com mais de 7 dias.
            MarketingConversion::admin()->where('id', $id)->update(['status' => 'EXPIRED', 'updatedAt' => Carbon::now()]);

            return false;
        }
        $payload = ['data' => [$this->metaEvent($row)]] + ($cfg['testEventCode'] ? ['test_event_code' => $cfg['testEventCode']] : []);
        $attempts = $row->attempts + 1;
        try {
            $response = Http::timeout(15)->acceptJson()->asJson()
                ->post('https://graph.facebook.com/'.self::META_API_VERSION."/{$cfg['datasetId']}/events?access_token=".rawurlencode($cfg['token']), $payload);
            $ok = $response->successful();
            $summary = mb_substr((string) $response->body(), 0, 500);
        } catch (Throwable $e) {
            $ok = false;
            $summary = mb_substr($e->getMessage(), 0, 500);
        }
        MarketingConversion::admin()->where('id', $id)->where('status', 'PENDING')->update([
            'status' => $ok ? 'SENT' : ($attempts >= self::MAX_ATTEMPTS ? 'FAILED' : 'PENDING'),
            'attempts' => $attempts, 'lastResponse' => $summary, 'sentAt' => $ok ? Carbon::now() : null, 'updatedAt' => Carbon::now(),
        ]);

        return ! $ok && $attempts < self::MAX_ATTEMPTS;
    }

    /** @return array<string, mixed> o evento da Conversions API, com os dados da pessoa normalizados e em SHA-256 */
    public function metaEvent(MarketingConversion $row): array
    {
        $a = TenantAttribution::admin()->where('tenantId', $row->tenantId)->first();
        $user = $a?->userId ? User::admin()->find($a->userId, ['id', 'email', 'phone']) : null;
        $hash = static fn (?string $v) => $v === null || $v === '' ? null : hash('sha256', $v);
        $email = $user?->email ? strtolower(trim($user->email)) : null;
        $digits = $user?->phone ? preg_replace('/\D+/', '', (string) $user->phone) : null;
        $phone = $digits ? (str_starts_with($digits, '55') && strlen($digits) >= 12 ? $digits : '55'.$digits) : null;
        $userData = array_filter([
            'em' => $email ? [$hash($email)] : null,
            'ph' => $phone ? [$hash($phone)] : null,
            'external_id' => [$hash($row->tenantId)],
            // fbc = fb.1.<milissegundos da chegada>.<fbclid> (sem a chegada, o momento do evento).
            'fbc' => $row->clickKind === 'fbclid' && $row->clickId ? 'fb.1.'.(($a?->arrivedAt ?? $row->occurredAt)->getTimestampMs()).'.'.$row->clickId : null,
        ]);

        return array_filter([
            'event_name' => self::META_EVENTS[$row->event] ?? $row->event,
            'event_time' => $row->occurredAt->getTimestamp(),
            'event_id' => $row->id,
            'action_source' => 'system_generated',
            'user_data' => $userData,
            'custom_data' => $row->valueCents !== null ? ['value' => round(((int) $row->valueCents) / 100, 2), 'currency' => $row->currency] : null,
        ], static fn ($v) => $v !== null);
    }

    /** Diário: conversões pendentes fora da janela das plataformas (90 dias do clique) viram EXPIRED. */
    public function expire(?Carbon $now = null): int
    {
        $now ??= Carbon::now();

        return MarketingConversion::admin()->where('status', 'PENDING')->whereRaw('COALESCE("clickAt", "occurredAt") < ?', [$now->copy()->subDays(self::WINDOW_DAYS)->utc()])
            ->update(['status' => 'EXPIRED', 'nextAttemptAt' => null, 'lastResponse' => 'O clique passou de 90 dias antes do envio.', 'updatedAt' => $now]);
    }

    /**
     * Super Admin: a saída mais recente, com a situação de cada linha, a última resposta da plataforma e, no Google pela
     * API, a próxima tentativa e a confirmação do processamento. `$filter`: `errors` (falhas) ou `pending` (na fila).
     *
     * @return list<array<string, mixed>>
     */
    public function recent(int $limit = 200, ?string $filter = null): array
    {
        $names = Tenant::admin()->pluck('name', 'id');
        $iso = static fn (?Carbon $d) => $d?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z');
        $q = MarketingConversion::admin()->orderByDesc('createdAt')->limit($limit);
        if ($filter === 'errors') {
            $q->where('status', 'FAILED');
        } elseif ($filter === 'pending') {
            $q->where(static fn ($q) => $q->where('status', 'PENDING')->orWhere(static fn ($q) => $q->where('status', 'SENT')->whereNotNull('requestId')->whereNull('confirmedAt')->whereNotNull('nextAttemptAt')));
        }

        return $q->get()->map(static fn (MarketingConversion $r) => [
            'id' => $r->id, 'tenant' => ['id' => $r->tenantId, 'name' => $names[$r->tenantId] ?? null], 'event' => $r->event, 'destination' => $r->destination,
            'valueCents' => $r->valueCents === null ? null : (int) $r->valueCents, 'occurredAt' => $iso($r->occurredAt),
            'clickKind' => $r->clickKind, 'clickAt' => $iso($r->clickAt), 'status' => $r->status, 'attempts' => $r->attempts, 'lastResponse' => $r->lastResponse,
            'sentAt' => $iso($r->sentAt), 'nextAttemptAt' => $iso($r->nextAttemptAt), 'confirmedAt' => $iso($r->confirmedAt),
        ])->all();
    }

    /**
     * Resumo da fila por plataforma e situação (últimos 90 dias), com as pendentes que já podem sair e as falhas da
     * última semana.
     *
     * @return array<string, mixed>
     */
    public function summary(?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $rows = MarketingConversion::admin()->where('createdAt', '>=', $now->copy()->subDays(self::WINDOW_DAYS))
            ->selectRaw('"destination", "status", count(*) AS n, count(*) FILTER (WHERE "status" = \'SENT\' AND "confirmedAt" IS NOT NULL) AS confirmed')
            ->groupBy('destination', 'status')->get();
        $by = [];
        foreach ($rows as $r) {
            $by[$r->destination][$r->status] = (int) $r->getAttribute('n');
            if ($r->status === 'SENT') {
                $by[$r->destination]['CONFIRMED'] = (int) $r->getAttribute('confirmed');
            }
        }
        $due = MarketingConversion::admin()->where('status', 'PENDING')->where(static fn ($q) => $q->whereNull('nextAttemptAt')->orWhere('nextAttemptAt', '<=', $now))->count();

        return [
            'byDestination' => $by,
            'dueNow' => $due,
            'failedLastWeek' => MarketingConversion::admin()->where('status', 'FAILED')->where('updatedAt', '>=', $now->copy()->subDays(7))->count(),
            'googleMode' => $this->settings->googleMode(),
            'googleApiEnabled' => $this->settings->googleApiEnabled(),
        ];
    }
}
