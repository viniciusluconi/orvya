<?php

namespace App\Modules\Marketing;

use App\Core\Database\Db;
use App\Core\Support\Phone;
use App\Models\MarketingConversion;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use RuntimeException;
use Throwable;

/**
 * Conversões do Google Ads pelo servidor, pela Data Manager API ("MarketingConversion" com destino GOOGLE_ADS, no modo
 * API de Super Admin › Aquisição › Conversões de anúncios):
 *
 * - um evento por requisição (a API recusa a requisição inteira se um evento falhar), com o identificador de clique da
 *   chegada (gclid; sem ele, wbraid e depois gbraid, nunca dois juntos), a data e hora com o fuso de Brasília, o valor
 *   em BRL quando houver, o `transactionId` único do evento (o `order_id`: reenviar não duplica) e, com gclid e só se
 *   ligado na configuração (desligado por padrão), o e-mail e o celular padronizados e em SHA-256 (conversões
 *   otimizadas para leads);
 * - a primeira tentativa espera 6 horas do clique (antes disso o Google recusa com TOO_RECENT_CLICK), as seguintes têm
 *   espera crescente, e o resultado do processamento é consultado pelo `requestId` até 24 horas depois;
 * - a janela é de 90 dias do clique (63 para o e-mail e o celular), e ficam de fora, também na hora do envio, quem se
 *   opôs à medição e as contas internas, de cortesia, de demonstração e da equipe.
 *
 * Roda no cron `marketing.conversions.google` (a cada 10 minutos, no Horizon) e nunca interrompe cadastro, importação,
 * tratamento ou pagamento: as conversões só são lidas e atualizadas aqui.
 */
class GoogleAdsConversions
{
    public const DELETED_ACCOUNT_NOTE = 'Fora do envio: a origem pessoal foi removida com a conta.';

    public const CRON = 'marketing.conversions.google';

    /** O Google só aceita a conversão 6 horas depois do clique; a primeira tentativa espera isso e mais uma folga. */
    public const WAIT_AFTER_CLICK_MINUTES = 370;

    /** Janela das conversões offline de clique (e a do e-mail e celular, nas conversões otimizadas para leads). */
    public const WINDOW_DAYS = 90;

    public const USER_DATA_WINDOW_DAYS = 63;

    public const MAX_ATTEMPTS = 8;

    /** Espera antes de cada nova tentativa, em minutos (a 2ª espera 15, a 3ª 30…). */
    private const BACKOFF_MINUTES = [15, 30, 60, 120, 240, 480, 960];

    /** Consulta do processamento: a primeira 30 minutos depois, a cada até 1 hora, por até 24 horas. */
    private const CHECK_FIRST_MINUTES = 30;

    private const CHECK_FOR_HOURS = 24;

    /** Motivo do erro de processamento => [o que fazer, espera em minutos, texto]. */
    private const REASONS = [
        'TOO_RECENT_CLICK' => ['retry', 360, 'O clique tem menos de 6 horas; nova tentativa em 6 horas.'],
        'DESTINATION_TOO_RECENTLY_CREATED' => ['retry', 240, 'A ação de conversão foi criada há pouco; nova tentativa em 4 horas.'],
        'INTERNAL_ERROR' => ['retry', 60, 'Erro interno do Google; nova tentativa em 1 hora.'],
        'DUPLICATE_TRANSACTION_ID' => ['done', 0, 'Já estava no Google (mesmo order_id): não foi contada de novo.'],
        'DUPLICATE_GCLID' => ['done', 0, 'Já estava no Google (mesmo clique e horário): não foi contada de novo.'],
        'EXPIRED_CLICK' => ['expired', 0, 'O clique passou da janela da ação de conversão (até 90 dias).'],
        'EVENT_TOO_OLD' => ['expired', 0, 'A conversão passou da idade máxima aceita pelo Google.'],
        'CONVERSION_PRECEDES_CLICK' => ['failed', 0, 'O horário da conversão é anterior ao do clique.'],
        'INVALID_GCLID' => ['failed', 0, 'O Google não conseguiu ler o gclid.'],
        'INVALID_GBRAID' => ['failed', 0, 'O Google não conseguiu ler o gbraid.'],
        'INVALID_WBRAID' => ['failed', 0, 'O Google não conseguiu ler o wbraid.'],
        'INVALID_AD_IDENTIFIERS' => ['failed', 0, 'O identificador de clique foi recusado pelo Google.'],
        'CLICK_NOT_FOUND' => ['failed', 0, 'O Google não encontrou o clique (pode não ser de um anúncio desta conta).'],
        'INVALID_CLICK' => ['failed', 0, 'O clique não é de uma campanha do Google Ads.'],
        'INVALID_OPERATING_ACCOUNT_FOR_CLICK' => ['failed', 0, 'O clique é de outra conta do Google Ads.'],
        'OPERATING_ACCOUNT_MISMATCH_FOR_AD_IDENTIFIER' => ['failed', 0, 'O clique é de outra conta do Google Ads.'],
        'DESTINATION_ACCOUNT_ENHANCED_CONVERSIONS_TERMS_NOT_SIGNED' => ['failed', 0, 'Aceite os termos de dados do cliente das conversões otimizadas na conta do Google Ads.'],
        'ONE_PER_CLICK_CONVERSION_ACTION_NOT_PERMITTED_WITH_BRAID' => ['failed', 0, 'Com gbraid ou wbraid, a ação de conversão precisa contar "Todas" as conversões.'],
        'DENIED_CONSENT' => ['failed', 0, 'O Google recusou por consentimento negado (adUserData).'],
        'NO_CONSENT' => ['failed', 0, 'O Google recusou por falta de consentimento na conta (serviços principais do Google Ads).'],
        'UNKNOWN_CONSENT' => ['failed', 0, 'O Google não conseguiu determinar o consentimento (adUserData).'],
    ];

    public function __construct(private ConversionSettings $settings, private GoogleAdsClient $client) {}

    // --------------------------------------------------------------------------------------------------------------
    // Montagem do evento

    /**
     * E-mail como o Google pede antes do hash: sem espaços, em minúsculas e, no Gmail (gmail.com e googlemail.com),
     * sem os pontos e sem o "+sufixo" antes da arroba.
     */
    public static function normalizeEmail(?string $email): ?string
    {
        $email = strtolower((string) preg_replace('/\s+/u', '', (string) $email));
        if (! str_contains($email, '@')) {
            return null;
        }
        [$local, $domain] = explode('@', $email, 2);
        if ($local === '' || $domain === '') {
            return null;
        }
        if (in_array($domain, ['gmail.com', 'googlemail.com'], true)) {
            $local = str_replace('.', '', explode('+', $local, 2)[0]);
        }

        return $local === '' ? null : "$local@$domain";
    }

    /** Celular em E.164 com o "+" (`45999991234` → `+5545999991234`), ou null quando não for um número válido. */
    public static function normalizePhone(?string $phone): ?string
    {
        $e164 = Phone::e164($phone);

        return $e164 === null ? null : '+'.$e164;
    }

    /** SHA-256 em hexadecimal minúsculo (encoding HEX da requisição). */
    public static function sha256(string $value): string
    {
        return hash('sha256', $value);
    }

    /** Data e hora do evento em RFC 3339 com o fuso de Brasília: `2026-11-23T18:24:44-03:00`. */
    public static function timestamp(Carbon $at): string
    {
        return $at->copy()->setTimezone((string) config('orvya.commercial_timezone'))->format('Y-m-d\TH:i:sP');
    }

    /** Momento do clique de anúncio da linha: o gravado ou, nas linhas antigas, a chegada do escritório. */
    public static function clickAt(MarketingConversion $row): Carbon
    {
        if ($row->clickAt) {
            return $row->clickAt->copy();
        }
        $a = TenantAttribution::admin()->where('tenantId', $row->tenantId)->first(['id', 'arrivedAt', 'signupAt']);

        return ($a?->arrivedAt ?? $a?->signupAt ?? $row->occurredAt)->copy();
    }

    /**
     * Clique e momento do clique de um evento: o da fatura (link do checkout) quando ela tem um, senão o da chegada
     * ao cadastro. Ordem do Google: gclid, depois wbraid (web, iPhone) e gbraid (app, iPhone).
     *
     * @param  array<string, mixed>  $origin  origem da fatura ("PlatformInvoice"."origin"), se houver
     * @return array{0: ?string, 1: ?string, 2: ?Carbon} [tipo, valor, momento do clique]
     */
    public static function click(?TenantAttribution $a, array $origin = []): array
    {
        foreach (['gclid', 'wbraid', 'gbraid'] as $kind) {
            if (! empty($origin[$kind]) && is_string($origin[$kind])) {
                $at = is_string($origin['ts'] ?? null) && strtotime($origin['ts']) !== false ? Carbon::parse($origin['ts']) : null;

                return [$kind, $origin[$kind], $at];
            }
        }
        foreach (['gclid', 'wbraid', 'gbraid'] as $kind) {
            if ($a && ! empty($a->{$kind})) {
                return [$kind, (string) $a->{$kind}, $a->arrivedAt ?? $a->signupAt];
            }
        }

        return [null, null, null];
    }

    /**
     * E-mail e celular da conta (quem fez o cadastro; sem ele, o dono do escritório), padronizados e em SHA-256.
     *
     * @return list<array<string, string>>
     */
    public static function userIdentifiers(string $tenantId): array
    {
        $userId = TenantAttribution::admin()->where('tenantId', $tenantId)->value('userId') ?: Tenant::admin()->where('id', $tenantId)->value('ownerUserId');
        $user = $userId ? User::admin()->find($userId, ['id', 'email', 'phone']) : null;
        $out = [];
        if ($email = self::normalizeEmail($user?->email)) {
            $out[] = ['emailAddress' => self::sha256($email)];
        }
        if ($phone = self::normalizePhone($user?->phone)) {
            $out[] = ['phoneNumber' => self::sha256($phone)];
        }

        return $out;
    }

    /**
     * Evento da Data Manager API (`Event`) de uma linha.
     *
     * @param  array<string, mixed>  $cfg  ConversionSettings::googleApi()
     * @return array<string, mixed>
     */
    public function event(MarketingConversion $row, array $cfg, ?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $event = [
            'adIdentifiers' => [(string) $row->clickKind => (string) $row->clickId],
            'eventTimestamp' => self::timestamp($row->occurredAt),
            'transactionId' => $row->id,
            'eventSource' => 'WEB',
        ];
        if ($row->valueCents !== null) {
            $event['conversionValue'] = round(((int) $row->valueCents) / 100, 2);
            $event['currency'] = $row->currency ?: 'BRL';
        }
        // E-mail e celular só com gclid: com gbraid ou wbraid sem gclid, o Google ignora esses dados.
        if ($cfg['userData'] && $row->clickKind === 'gclid' && self::clickAt($row)->gt($now->copy()->subDays(self::USER_DATA_WINDOW_DAYS))) {
            $ids = self::userIdentifiers($row->tenantId);
            if ($ids !== []) {
                $event['userData'] = ['userIdentifiers' => $ids];
            }
        }

        return $event;
    }

    /**
     * Corpo de `events:ingest` com um evento para a ação de conversão do evento.
     *
     * @param  array<string, mixed>  $cfg
     * @return array<string, mixed>
     */
    public function request(MarketingConversion $row, array $cfg, bool $validateOnly = false, ?Carbon $now = null): array
    {
        $action = $cfg['actions'][$row->event] ?? null;
        if (! is_string($action) || $action === '') {
            throw new RuntimeException('Sem ação de conversão configurada para o evento.');
        }
        $body = [
            'destinations' => [[
                'operatingAccount' => ['accountType' => 'GOOGLE_ADS', 'accountId' => $cfg['customerId']],
                'loginAccount' => ['accountType' => 'GOOGLE_ADS', 'accountId' => $cfg['loginCustomerId']],
                'productDestinationId' => $action,
            ]],
            'events' => [$this->event($row, $cfg, $now)],
            'encoding' => 'HEX',
            'validateOnly' => $validateOnly,
        ];
        if (! empty($cfg['consent'])) {
            $body['consent'] = ['adUserData' => 'CONSENT_'.$cfg['consent']];
        }

        return $body;
    }

    // --------------------------------------------------------------------------------------------------------------
    // Envio contínuo

    /**
     * Cron: envia as pendentes cujo horário chegou e consulta o processamento das aceitas. Uma rodada por vez.
     *
     * @return array<string, mixed>
     */
    public function run(?Carbon $now = null, int $limit = 100): array
    {
        $now ??= Carbon::now();
        if (! $this->settings->googleApiEnabled()) {
            return ['skipped' => 'Google Ads pela API desligado'];
        }
        $cfg = $this->settings->googleApi();
        if ($cfg === null) {
            return ['skipped' => 'Configuração da Data Manager API incompleta'];
        }
        $result = Cache::lock('marketing:google-dm:run', 900)->get(fn () => ['sent' => $this->deliverDue($cfg, $now, $limit), 'checked' => $this->checkDue($cfg, $now, $limit)]);

        return $result ?: ['skipped' => 'Outra rodada em andamento'];
    }

    /**
     * @param  array<string, mixed>  $cfg
     * @return array<string, int> situação final => quantidade
     */
    public function deliverDue(array $cfg, Carbon $now, int $limit = 100): array
    {
        $rows = MarketingConversion::admin()->where('destination', 'GOOGLE_ADS')->where('status', 'PENDING')
            ->where(static fn ($q) => $q->whereNull('nextAttemptAt')->orWhere('nextAttemptAt', '<=', $now))
            ->orderByRaw('"nextAttemptAt" ASC NULLS FIRST')->orderBy('occurredAt')->limit($limit)->get();
        $counts = [];
        foreach ($rows as $row) {
            $state = $this->deliver($row, $cfg, $now);
            $counts[$state] = ($counts[$state] ?? 0) + 1;
        }

        return $counts;
    }

    /**
     * Envia uma linha (ou a reagenda, marca fora da janela ou fora do envio). Devolve a situação depois do passo.
     *
     * @param  array<string, mixed>  $cfg
     */
    public function deliver(MarketingConversion $row, array $cfg, ?Carbon $now = null): string
    {
        return self::withAttributionLock($row->tenantId, function () use ($row, $cfg, $now): string {
            $current = MarketingConversion::admin()->where('id', $row->id)->where('tenantId', $row->tenantId)->first();
            if (! $current || $current->status !== 'PENDING') {
                return $current?->status ?? 'MISSING';
            }

            return $this->deliverLocked($current, $cfg, $now);
        });
    }

    /** @param array<string, mixed> $cfg */
    private function deliverLocked(MarketingConversion $row, array $cfg, ?Carbon $now): string
    {
        $now ??= Carbon::now();
        if ($skip = self::exclusion($row->tenantId)) {
            return $this->finish($row, 'EXCLUDED', $skip, $now);
        }
        $clickAt = self::clickAt($row);
        if ($clickAt->lt($now->copy()->subDays(self::WINDOW_DAYS))) {
            return $this->finish($row, 'EXPIRED', 'O clique tem mais de 90 dias: o Google não recebe mais esta conversão.', $now);
        }
        if (empty($cfg['actions'][$row->event])) {
            return $this->finish($row, 'FAILED', 'Sem ação de conversão configurada para este evento.', $now);
        }
        $ready = $clickAt->copy()->addMinutes(self::WAIT_AFTER_CLICK_MINUTES);
        if ($ready->gt($now)) {
            $this->update($row, 'PENDING', ['nextAttemptAt' => $ready, 'clickAt' => $row->clickAt ?? $clickAt]);

            return 'WAITING';
        }
        $attempts = (int) $row->attempts + 1;
        try {
            $accepted = $this->client->ingest($cfg, $this->request($row, $cfg, false, $now));
        } catch (GoogleAdsException $e) {
            if (! $e->retryable || $attempts >= self::MAX_ATTEMPTS) {
                return $this->finish($row, 'FAILED', $e->getMessage(), $now, $attempts);
            }
            $this->update($row, 'PENDING', ['attempts' => $attempts, 'lastResponse' => $e->getMessage(), 'nextAttemptAt' => self::backoff($now, $attempts)]);

            return 'RETRY';
        } catch (Throwable $e) {
            report($e);
            $this->update($row, 'PENDING', ['attempts' => $attempts, 'lastResponse' => 'Erro ao montar ou enviar: '.GoogleAdsClient::clean($e->getMessage()), 'nextAttemptAt' => self::backoff($now, $attempts)]);

            return 'RETRY';
        }
        $warnings = array_map(static fn (array $w) => trim(($w['reason'] ?? '').' '.($w['field'] ?? '')), $accepted['warnings']);
        $this->update($row, 'SENT', [
            'attempts' => $attempts, 'sentAt' => $now, 'requestId' => $accepted['requestId'] ?: null, 'confirmedAt' => null,
            'nextAttemptAt' => $accepted['requestId'] ? $now->copy()->addMinutes(self::CHECK_FIRST_MINUTES) : null,
            'lastResponse' => GoogleAdsClient::clean('Aceita pela Data Manager API; aguardando o processamento.'.($warnings ? ' Avisos: '.implode(', ', $warnings) : '')),
        ]);

        return 'SENT';
    }

    /**
     * Consulta o processamento das aceitas (`requestStatus:retrieve`): confirma, reenvia o que o Google manda repetir
     * (clique recente, ação recém-criada, erro interno) e marca o que não tem conserto.
     *
     * @param  array<string, mixed>  $cfg
     * @return array<string, int>
     */
    public function checkDue(array $cfg, Carbon $now, int $limit = 100): array
    {
        $rows = MarketingConversion::admin()->where('destination', 'GOOGLE_ADS')->where('status', 'SENT')->whereNotNull('requestId')
            ->whereNull('confirmedAt')->whereNotNull('nextAttemptAt')->where('nextAttemptAt', '<=', $now)
            ->orderBy('nextAttemptAt')->limit($limit)->get();
        $counts = [];
        foreach ($rows as $row) {
            $state = $this->check($row, $cfg, $now);
            $counts[$state] = ($counts[$state] ?? 0) + 1;
        }

        return $counts;
    }

    /** @param array<string, mixed> $cfg */
    public function check(MarketingConversion $row, array $cfg, ?Carbon $now = null): string
    {
        return self::withAttributionLock($row->tenantId, function () use ($row, $cfg, $now): string {
            $current = MarketingConversion::admin()->where('id', $row->id)->where('tenantId', $row->tenantId)->first();
            if (! $current || $current->status !== 'SENT' || ! $current->requestId) {
                return $current?->status ?? 'MISSING';
            }

            return $this->checkLocked($current, $cfg, $now);
        });
    }

    /** @param array<string, mixed> $cfg */
    private function checkLocked(MarketingConversion $row, array $cfg, ?Carbon $now): string
    {
        $now ??= Carbon::now();
        if ($skip = self::exclusion($row->tenantId)) {
            return $this->finish($row, 'EXCLUDED', $skip, $now);
        }
        $sentAt = $row->sentAt ?? $now;
        if ($sentAt->lt($now->copy()->subHours(self::CHECK_FOR_HOURS))) {
            $this->update($row, 'SENT', ['nextAttemptAt' => null, 'lastResponse' => 'Aceita pela Data Manager API; o Google não informou o resultado em 24 horas.']);

            return 'UNCONFIRMED';
        }
        try {
            $status = $this->client->requestStatus($cfg, (string) $row->requestId);
        } catch (GoogleAdsException $e) {
            $this->update($row, 'SENT', ['nextAttemptAt' => $now->copy()->addMinutes(self::CHECK_FIRST_MINUTES), 'lastResponse' => 'Aceita; consulta do processamento falhou: '.$e->getMessage()]);

            return 'PROCESSING';
        }
        $dest = is_array($status['requestStatusPerDestination'][0] ?? null) ? $status['requestStatusPerDestination'][0] : [];
        $state = (string) ($dest['requestStatus'] ?? 'PROCESSING');
        if (! in_array($state, ['SUCCESS', 'FAILED', 'PARTIAL_SUCCESS'], true)) {
            $elapsed = max(1, $sentAt->diffInMinutes($now));
            $this->update($row, 'SENT', ['nextAttemptAt' => $now->copy()->addMinutes((int) min(60, max(self::CHECK_FIRST_MINUTES, $elapsed * 0.3)))]);

            return 'PROCESSING';
        }
        $list = static fn (mixed $v): array => is_array($v) ? $v : [];
        $reasons = array_values(array_filter(array_map(static fn ($c) => is_array($c) ? (string) ($c['reason'] ?? '') : '', $list($list($dest['errorInfo'] ?? null)['errorCounts'] ?? null))));
        if ($state === 'SUCCESS' || $reasons === []) {
            $warnings = array_filter(array_map(static fn ($c) => is_array($c) ? str_replace('PROCESSING_WARNING_REASON_', '', (string) ($c['reason'] ?? '')) : '', $list($list($dest['warningInfo'] ?? null)['warningCounts'] ?? null)));
            $this->update($row, 'SENT', ['confirmedAt' => $now, 'nextAttemptAt' => null, 'lastResponse' => GoogleAdsClient::clean('Confirmada pelo Google.'.($warnings ? ' Avisos: '.implode(', ', $warnings) : ''))]);

            return 'CONFIRMED';
        }
        $reason = str_replace(['PROCESSING_ERROR_REASON_', 'PROCESSING_ERROR_'], '', $reasons[0]);
        [$action, $wait, $text] = self::REASONS[$reason] ?? ['failed', 0, 'O Google recusou a conversão.'];
        $text = "$text ($reason)";

        return match ($action) {
            'done' => $this->confirm($row, $now, $text),
            'expired' => $this->finish($row, 'EXPIRED', $text, $now),
            'retry' => (int) $row->attempts >= self::MAX_ATTEMPTS
                ? $this->finish($row, 'FAILED', $text.' Tentativas esgotadas.', $now)
                : $this->requeue($row, $now->copy()->addMinutes($wait), $text),
            default => $this->finish($row, 'FAILED', $text, $now),
        };
    }

    private function confirm(MarketingConversion $row, Carbon $now, string $text): string
    {
        $this->update($row, 'SENT', ['confirmedAt' => $now, 'nextAttemptAt' => null, 'lastResponse' => $text]);

        return 'CONFIRMED';
    }

    /** Volta para a fila com o mesmo `transactionId`: o Google não conta duas vezes. */
    private function requeue(MarketingConversion $row, Carbon $at, string $text): string
    {
        $this->update($row, 'PENDING', ['requestId' => null, 'sentAt' => null, 'nextAttemptAt' => $at, 'lastResponse' => $text]);

        return 'RETRY';
    }

    private function finish(MarketingConversion $row, string $status, string $text, Carbon $now, ?int $attempts = null): string
    {
        $this->update($row, $status, ['nextAttemptAt' => null, 'lastResponse' => GoogleAdsClient::clean($text)] + ($attempts !== null ? ['attempts' => $attempts] : []));

        return $status;
    }

    /** @param array<string, mixed> $values */
    private function update(MarketingConversion $row, string $status, array $values): void
    {
        MarketingConversion::admin()->where('id', $row->id)->where('tenantId', $row->tenantId)->where('status', '!=', 'EXCLUDED')->update(['status' => $status, 'updatedAt' => Carbon::now()] + $values);
        $row->forceFill(['status' => $status] + $values);
    }

    /** Espera antes da próxima tentativa, com uma pequena variação para não juntar tudo no mesmo minuto. */
    private static function backoff(Carbon $now, int $attempts): Carbon
    {
        $minutes = self::BACKOFF_MINUTES[min(count(self::BACKOFF_MINUTES) - 1, max(0, $attempts - 1))];

        return $now->copy()->addMinutes($minutes)->addSeconds(random_int(0, 59));
    }

    /**
     * Serializa a verificação e uma tentativa de saída com a exclusão da mesma origem.
     * O bloqueio cobre uma chamada externa, nunca o lote inteiro de envios.
     *
     * @template T
     *
     * @param  callable(): T  $send
     * @return T
     */
    public static function withAttributionLock(string $tenantId, callable $send): mixed
    {
        return Db::adminTx(static function () use ($tenantId, $send) {
            TenantAttribution::admin()->where('tenantId', $tenantId)->lockForUpdate()->first(['id']);

            return $send();
        });
    }

    /** Motivo para a linha ficar fora do envio agora, ou null. */
    public static function exclusion(string $tenantId): ?string
    {
        if (AcquisitionReportService::isExcluded($tenantId)) {
            return 'Fora do envio: conta interna, de cortesia, de demonstração ou da equipe da plataforma.';
        }
        $attribution = TenantAttribution::admin()->where('tenantId', $tenantId)->first(['userId', 'measurementDisabledAt']);
        if ($attribution?->measurementDisabledAt !== null) {
            return self::DELETED_ACCOUNT_NOTE;
        }
        $userId = $attribution?->userId;
        $owner = Tenant::admin()->where('id', $tenantId)->value('ownerUserId');
        $ids = array_values(array_filter([$userId, $owner]));
        if ($ids !== [] && User::admin()->whereIn('id', $ids)->whereNotNull('adMeasurementOptOutAt')->exists()) {
            return 'Fora do envio: a pessoa se opôs à medição de anúncios (Meu perfil › Identificação).';
        }

        return null;
    }

    // --------------------------------------------------------------------------------------------------------------
    // Teste, prévia e reenvio

    /**
     * Teste da configuração com `validateOnly`: um evento de exemplo por ação de conversão, validado pela Data Manager
     * API sem gravar nada no Google nem mudar a fila. Guarda o resultado (sem segredos) para a tela.
     *
     * @return array{ok: bool, at: string, results: list<array{event: string, action: string, ok: bool, message: string}>}
     */
    public function test(?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $cfg = $this->settings->googleApi();
        if ($cfg === null) {
            throw new GoogleAdsException('Salve a conta, a credencial e ao menos uma ação de conversão antes de testar.', false);
        }
        $results = [];
        foreach ($cfg['actions'] as $event => $action) {
            $sample = self::sample($event, $now);
            try {
                $this->client->ingest($cfg, $this->request($sample, ['userData' => false] + $cfg, true, $now));
                $results[] = ['event' => $event, 'action' => $action, 'ok' => true, 'message' => 'Aceita na validação (nada foi gravado no Google).'];
            } catch (GoogleAdsException $e) {
                $results[] = ['event' => $event, 'action' => $action, 'ok' => false, 'message' => $e->getMessage()];
            }
        }
        $summary = ['ok' => $results !== [] && ! in_array(false, array_column($results, 'ok'), true), 'at' => $now->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'results' => $results];
        $this->settings->saveGoogleTest($summary);

        return $summary;
    }

    /**
     * Valida com `validateOnly` linhas reais da fila (comando `orvya:conversoes --validar`), sem mudar a situação delas.
     *
     * @param  Collection<int, MarketingConversion>  $rows
     * @return list<array{id: string, ok: bool, message: string}>
     */
    public function validateRows(Collection $rows, ?Carbon $now = null): array
    {
        $cfg = $this->settings->googleApi();
        if ($cfg === null) {
            throw new GoogleAdsException('Configuração da Data Manager API incompleta.', false);
        }
        $out = [];
        foreach ($rows as $row) {
            try {
                $out[] = self::withAttributionLock($row->tenantId, function () use ($row, $cfg, $now): array {
                    if ($skip = self::exclusion($row->tenantId)) {
                        return ['id' => $row->id, 'ok' => false, 'message' => $skip];
                    }
                    $current = MarketingConversion::admin()->where('id', $row->id)->where('tenantId', $row->tenantId)->first();
                    if (! $current || $current->status === 'EXCLUDED') {
                        return ['id' => $row->id, 'ok' => false, 'message' => 'Conversão indisponível para envio.'];
                    }
                    $this->client->ingest($cfg, $this->request($current, $cfg, true, $now));

                    return ['id' => $row->id, 'ok' => true, 'message' => 'Aceita na validação.'];
                });
            } catch (Throwable $e) {
                $out[] = ['id' => $row->id, 'ok' => false, 'message' => $e instanceof GoogleAdsException ? $e->getMessage() : GoogleAdsClient::clean($e->getMessage())];
            }
        }

        return $out;
    }

    /** Linha de exemplo (não gravada) para o teste: gclid fictício, agora, com valor nos eventos de pagamento. */
    public static function sample(string $event, Carbon $now): MarketingConversion
    {
        $row = new MarketingConversion;
        $row->forceFill([
            'id' => 'validacao-orvya-'.$event, 'tenantId' => 'validacao', 'event' => $event, 'reference' => 'validacao', 'destination' => 'GOOGLE_ADS',
            'valueCents' => in_array($event, ['pagamento_1', 'renovacao'], true) ? 11900 : null, 'currency' => 'BRL',
            'occurredAt' => $now->copy(), 'clickKind' => 'gclid', 'clickId' => 'TESTE_ORVYA_VALIDACAO', 'clickAt' => $now->copy()->subDay(), 'status' => 'PENDING', 'attempts' => 0,
        ]);

        return $row;
    }

    /** Falhas voltam para a fila (depois de corrigir a configuração), com o mesmo order_id. */
    public function retryFailed(?Carbon $now = null): int
    {
        $now ??= Carbon::now();

        return MarketingConversion::admin()->where('destination', 'GOOGLE_ADS')->where('status', 'FAILED')
            ->update(['status' => 'PENDING', 'attempts' => 0, 'nextAttemptAt' => $now, 'requestId' => null, 'sentAt' => null, 'updatedAt' => $now]);
    }

    /** Origem da fatura (link do checkout com clique), para o clique de pagamentos. @return array<string, mixed> */
    public static function invoiceOrigin(string $tenantId, ?string $invoiceId): array
    {
        if (! $invoiceId) {
            return [];
        }
        $origin = PlatformInvoice::admin()->where('id', $invoiceId)->where('tenantId', $tenantId)->value('origin');
        $origin = is_string($origin) ? json_decode($origin, true) : $origin;

        return is_array($origin) ? $origin : [];
    }
}
