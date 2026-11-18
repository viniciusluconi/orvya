<?php

namespace App\Modules\Marketing;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Models\MarketingConversion;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\WhatsApp\MetaClient;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Throwable;

/**
 * Saída de conversões para as plataformas de anúncio, pelo servidor ("MarketingConversion"). Cada evento do funil
 * cria, uma vez só, uma linha por destino que o escritório alcança: Google Ads com gclid, gbraid ou wbraid; Microsoft
 * Ads com msclkid; Meta com fbclid (ou, se configurado, também sem clique). Destino desligado: a linha nasce DISABLED e
 * nunca sai. Ficam de fora o plano Interno, cortesias, demonstração e a equipe da plataforma, ações de quem acessa como
 * outra pessoa e quem se opôs à medição. Nada aqui interrompe cadastro, importação, tratamento ou pagamento.
 */
class ConversionsService
{
    public const JOB = 'marketing.conversion.deliver';

    /** Janela das plataformas: a conversão vale até 90 dias depois do clique. */
    public const WINDOW_DAYS = 90;

    public const MAX_ATTEMPTS = 6;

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
        if (Ctx::get()->impersonatedBy || AcquisitionReportService::isExcluded($tenantId)) {
            return [];
        }
        $a = TenantAttribution::admin()->where('tenantId', $tenantId)->first();
        $optedOut = $a?->userId && User::admin()->where('id', $a->userId)->whereNotNull('adMeasurementOptOutAt')->exists();
        $owner = Tenant::admin()->where('id', $tenantId)->value('ownerUserId');
        if ($optedOut || ($owner && User::admin()->where('id', $owner)->whereNotNull('adMeasurementOptOutAt')->exists())) {
            return [];
        }
        $clicks = array_filter(['gclid' => $a?->gclid, 'gbraid' => $a?->gbraid, 'wbraid' => $a?->wbraid, 'fbclid' => $a?->fbclid, 'msclkid' => $a?->msclkid]);
        // A compra provocada por um link do checkout (e-mail, WhatsApp, anúncio) usa o clique desse link.
        if ($invoiceId) {
            $origin = PlatformInvoice::admin()->where('id', $invoiceId)->where('tenantId', $tenantId)->value('origin');
            $origin = is_string($origin) ? json_decode($origin, true) : $origin;
            foreach (['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'] as $k) {
                if (is_array($origin) && ! empty($origin[$k])) {
                    $clicks = [$k => (string) $origin[$k]] + $clicks;
                }
            }
        }
        $targets = [];
        foreach (['gclid', 'gbraid', 'wbraid'] as $k) {
            if (isset($clicks[$k])) {
                $targets['GOOGLE_ADS'] = [$k, $clicks[$k]];
                break;
            }
        }
        if (isset($clicks['msclkid'])) {
            $targets['MICROSOFT_ADS'] = ['msclkid', $clicks['msclkid']];
        }
        $meta = $this->settings->raw()['meta'] ?? [];
        if (isset($clicks['fbclid']) || (is_array($meta) && ($meta['onlyAdClicks'] ?? true) === false)) {
            $targets['META'] = isset($clicks['fbclid']) ? ['fbclid', $clicks['fbclid']] : [null, null];
        }
        $created = [];
        foreach ($targets as $destination => [$kind, $clickId]) {
            if (! in_array($event, $this->settings->events($destination), true)) {
                continue;
            }
            $enabled = $this->settings->enabled($destination);
            $row = $this->insert($tenantId, $event, $reference, $destination, $valueCents, $occurredAt, $kind, $clickId, $enabled ? 'PENDING' : 'DISABLED');
            if (! $row) {
                continue;
            }
            $created[] = $row;
            if ($enabled && $destination === 'META') {
                try {
                    $this->jobs->enqueue(self::JOB, ['id' => $row->id, '__tenantId' => $tenantId], ['jobId' => "mkt-conv-{$row->id}", 'attempts' => self::MAX_ATTEMPTS, 'backoff' => ['type' => 'exponential', 'delay' => 60000]]);
                } catch (Throwable $e) {
                    report($e);
                }
            }
        }

        return $created;
    }

    private function insert(string $tenantId, string $event, string $reference, string $destination, ?int $valueCents, Carbon $occurredAt, ?string $kind, ?string $clickId, string $status): ?MarketingConversion
    {
        $id = Cuid::generate();
        $inserted = Db::admin()->insert(
            'INSERT INTO "MarketingConversion" ("id", "tenantId", "event", "reference", "destination", "valueCents", "currency", "occurredAt", "clickKind", "clickId", "status", "createdAt", "updatedAt")
             VALUES (?, ?, ?, ?, ?, ?, \'BRL\', ?, ?, ?, ?, now(), now())
             ON CONFLICT ("tenantId", "event", "reference", "destination") DO NOTHING',
            [$id, $tenantId, $event, $reference, $destination, $valueCents, $occurredAt->copy()->utc(), $kind, $clickId, $status],
        );

        return $inserted ? MarketingConversion::admin()->where('id', $id)->where('tenantId', $tenantId)->first() : null;
    }

    /**
     * Arquivo da importação programada (Google Ads ou Microsoft Ads): as conversões dos últimos 90 dias com o clique da
     * plataforma. A primeira leitura marca as pendentes como enviadas; a plataforma descarta as repetidas.
     */
    public function file(string $destination, ?Carbon $now = null): string
    {
        $now ??= Carbon::now();
        $rows = MarketingConversion::admin()->where('destination', $destination)->whereIn('status', ['PENDING', 'SENT'])
            ->where('occurredAt', '>=', $now->copy()->subDays(self::WINDOW_DAYS))->orderBy('occurredAt')->get();
        $pending = $rows->where('status', 'PENDING')->pluck('id')->all();
        if ($pending !== []) {
            MarketingConversion::admin()->whereIn('id', $pending)->update(['status' => 'SENT', 'sentAt' => $now, 'updatedAt' => $now]);
        }
        $value = static fn (MarketingConversion $r) => $r->valueCents === null ? '' : number_format(((int) $r->valueCents) / 100, 2, '.', '');
        if ($destination === 'MICROSOFT_ADS') {
            $lines = ['Microsoft Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency'];
            foreach ($rows as $r) {
                $lines[] = self::csv([(string) $r->clickId, $this->settings->name($destination, $r->event), $r->occurredAt->copy()->utc()->format('Y-m-d\TH:i:s\Z'), $value($r), $r->currency]);
            }

            return implode("\r\n", $lines)."\r\n";
        }
        // Google Ads: o fuso vai na linha de parâmetros; gbraid e wbraid só nas colunas próprias (um identificador por linha).
        $tz = (string) config('orvya.commercial_timezone');
        $lines = ["Parameters:TimeZone=$tz", 'Google Click ID,GBRAID,WBRAID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency'];
        foreach ($rows as $r) {
            $lines[] = self::csv([
                $r->clickKind === 'gclid' ? (string) $r->clickId : '', $r->clickKind === 'gbraid' ? (string) $r->clickId : '', $r->clickKind === 'wbraid' ? (string) $r->clickId : '',
                $this->settings->name($destination, $r->event), $r->occurredAt->copy()->setTimezone($tz)->format('Y-m-d H:i:s'), $value($r), $r->currency,
            ]);
        }

        return implode("\r\n", $lines)."\r\n";
    }

    /** @param list<string> $cells */
    private static function csv(array $cells): string
    {
        return implode(',', array_map(static fn (string $c) => preg_match('/[",\r\n]/', $c) ? '"'.str_replace('"', '""', $c).'"' : $c, $cells));
    }

    /** Entrega uma conversão à Conversions API da Meta (job com novas tentativas). */
    public function deliverMeta(string $id): void
    {
        $row = MarketingConversion::admin()->where('id', $id)->first();
        if (! $row || $row->destination !== 'META' || $row->status !== 'PENDING') {
            return;
        }
        if (! $this->settings->enabled('META') || ! ($cfg = $this->settings->meta())) {
            MarketingConversion::admin()->where('id', $id)->update(['status' => 'DISABLED', 'updatedAt' => Carbon::now()]);

            return;
        }
        if ($row->occurredAt->lt(Carbon::now()->subDays(7))) {
            // A Conversions API recusa eventos com mais de 7 dias.
            MarketingConversion::admin()->where('id', $id)->update(['status' => 'EXPIRED', 'updatedAt' => Carbon::now()]);

            return;
        }
        $payload = ['data' => [$this->metaEvent($row)]] + ($cfg['testEventCode'] ? ['test_event_code' => $cfg['testEventCode']] : []);
        $attempts = $row->attempts + 1;
        try {
            $response = Http::timeout(15)->acceptJson()->asJson()
                ->post('https://graph.facebook.com/'.MetaClient::DEFAULT_VERSION."/{$cfg['datasetId']}/events?access_token=".rawurlencode($cfg['token']), $payload);
            $ok = $response->successful();
            $summary = mb_substr((string) $response->body(), 0, 500);
        } catch (Throwable $e) {
            $ok = false;
            $summary = mb_substr($e->getMessage(), 0, 500);
        }
        MarketingConversion::admin()->where('id', $id)->update([
            'status' => $ok ? 'SENT' : ($attempts >= self::MAX_ATTEMPTS ? 'FAILED' : 'PENDING'),
            'attempts' => $attempts, 'lastResponse' => $summary, 'sentAt' => $ok ? Carbon::now() : null, 'updatedAt' => Carbon::now(),
        ]);
        if (! $ok && $attempts < self::MAX_ATTEMPTS) {
            throw new RuntimeException('Meta recusou ou não respondeu; nova tentativa pelo job.');
        }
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

    /** Diário: conversões pendentes fora da janela das plataformas viram EXPIRED. */
    public function expire(?Carbon $now = null): int
    {
        $now ??= Carbon::now();

        return MarketingConversion::admin()->where('status', 'PENDING')->where('occurredAt', '<', $now->copy()->subDays(self::WINDOW_DAYS))->update(['status' => 'EXPIRED', 'updatedAt' => $now]);
    }

    /** Super Admin: a saída mais recente, com a situação de cada linha. @return list<array<string, mixed>> */
    public function recent(int $limit = 200): array
    {
        $names = Tenant::admin()->pluck('name', 'id');

        return MarketingConversion::admin()->orderByDesc('createdAt')->limit($limit)->get()->map(static fn (MarketingConversion $r) => [
            'id' => $r->id, 'tenant' => ['id' => $r->tenantId, 'name' => $names[$r->tenantId] ?? null], 'event' => $r->event, 'destination' => $r->destination,
            'valueCents' => $r->valueCents === null ? null : (int) $r->valueCents, 'occurredAt' => $r->occurredAt->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'clickKind' => $r->clickKind, 'status' => $r->status, 'attempts' => $r->attempts, 'lastResponse' => $r->lastResponse,
            'sentAt' => $r->sentAt?->utc()->format('Y-m-d\TH:i:s.v\Z'),
        ])->all();
    }
}
