<?php

namespace App\Modules\Acquisition;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\ResponseCookies;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Shared\Acquisition;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\AcquisitionVisitor;
use App\Models\ConversionOutbox;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use RuntimeException;
use Symfony\Component\HttpFoundation\Cookie;
use Throwable;

/** Consentimento, origem do cadastro e entrega de conversões à Meta (acquisition.service.ts). */
class AcquisitionService
{
    private const COOKIE = 'orvya_acquisition';

    private const MAX_AGE_MS = Acquisition::ACQUISITION_DAYS * 86400000;

    public function __construct(private RateLimitService $rate) {}

    /** Identificador do visitante no cookie cifrado; sem cookie válido não há registro de consentimento neste navegador. */
    public static function acquisitionVisitorId(mixed $req = null): ?string
    {
        try {
            $data = json_decode(Crypto::decrypt((string) $req?->cookies->get(self::COOKIE)), true, 8, JSON_THROW_ON_ERROR);
            if (is_string($data['id'] ?? null) && preg_match('/^[a-f0-9-]{36}$/D', $data['id']) && ($data['expires'] ?? 0) > Js::now()) {
                return $data['id'];
            }
        } catch (Throwable) {
            // Sem consentimento registrado.
        }

        return null;
    }

    /**
     * Grava a origem no escritório recém-criado. Chamar dentro de `Db::adminTx`.
     *
     * @return list<array{event_name: string, event_id: string, marketingAllowed: bool}>
     */
    public static function recordRegistration(Tenant $tenant, ?string $visitorId = null): array
    {
        if (Js::truthy($visitorId)) {
            Db::admin()->select('SELECT id FROM "AcquisitionVisitor" WHERE id = ? FOR UPDATE', [$visitorId]);
        }
        $visitor = Js::truthy($visitorId) ? AcquisitionVisitor::admin()->find($visitorId) : null;
        $valid = $visitor && $visitor->expiresAt->isFuture();
        Tenant::admin()->findOrFail($tenant->id)->update([
            'acquisitionVisitorId' => $valid ? $visitor->id : null,
            'acquisition' => $valid && ($visitor->analytics || $visitor->marketing) ? $visitor->context : null,
            'acquisitionIntent' => $valid ? $visitor->intent : null,
        ]);
        $names = ['CompleteRegistration'];
        if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->isFuture()) {
            $names[] = 'StartTrial';
        }
        $receipts = [];
        foreach ($names as $name) {
            $row = ConversionOutbox::upsertOne(['tenantId' => $tenant->id, 'eventName' => $name], ['id' => "{$tenant->id}:$name", 'status' => $valid && $visitor->marketing ? 'PENDING' : 'SUPPRESSED'], [], 'admin');
            $receipts[] = ['event_name' => $name, 'event_id' => $row->id, 'marketingAllowed' => $row->status !== 'SUPPRESSED'];
        }
        if ($valid && $visitor->analytics) {
            $visitor->update(['signupCompletedAt' => Carbon::now(), 'stages' => [...($visitor->stages ?? []), 'COMPLETE']]);
        }

        return $receipts;
    }

    /**
     * Somente pagamentos da assinatura base confirmados pelo provedor; assentos extras e cobranças avulsas ficam de fora.
     * Chamar dentro de `Db::adminTx` (o webhook já segura a trava da assinatura).
     */
    public static function recordFirstPurchase(PlatformInvoice $invoice, float $paidValue): void
    {
        if ($invoice->kind !== 'SUBSCRIPTION' || ! is_finite($paidValue) || $paidValue <= 0) {
            return;
        }
        $previous = PlatformInvoice::admin()->where('tenantId', $invoice->tenantId)->where('kind', 'SUBSCRIPTION')->where('id', '!=', $invoice->id)->whereNotNull('paidAt')->count();
        if ($previous) {
            return;
        }
        $tenant = Tenant::admin()->findOrFail($invoice->tenantId);
        $visitor = Js::truthy($tenant->acquisitionVisitorId) ? AcquisitionVisitor::admin()->find($tenant->acquisitionVisitorId) : null;
        ConversionOutbox::upsertOne(['tenantId' => $invoice->tenantId, 'eventName' => 'Purchase'], [
            'id' => "{$invoice->tenantId}:Purchase", 'transactionId' => $invoice->id, 'value' => number_format($paidValue, 2, '.', ''), 'currency' => 'BRL',
            'occurredAt' => $invoice->paidAt ?? Carbon::now(), 'status' => $visitor?->marketing && $visitor->expiresAt->isFuture() ? 'PENDING' : 'SUPPRESSED',
        ], [], 'admin');
        $tenant->update(['firstPurchaseAt' => $tenant->firstPurchaseAt ?? $invoice->paidAt ?? Carbon::now()]);
    }

    /** @return array{domain: ?string} */
    private function cookieOptions(): array
    {
        $appUrl = (string) config('orvya.app_url');
        $websiteUrl = (string) config('orvya.website_url');
        $websiteHost = (string) parse_url($websiteUrl, PHP_URL_HOST);
        $appHost = (string) parse_url($appUrl, PHP_URL_HOST);
        $configured = config('orvya.acquisition_cookie_domain');
        $domain = $configured !== null ? preg_replace('/^\./', '', (string) $configured) : (str_ends_with($appHost, ".$websiteHost") ? $websiteHost : null);
        if ($domain !== null) {
            foreach ([$appHost, $websiteHost] as $host) {
                if ($host !== $domain && ! str_ends_with($host, ".$domain")) {
                    throw new RuntimeException('ACQUISITION_COOKIE_DOMAIN incompatível com APP_URL e WEBSITE_URL');
                }
            }
        }

        return ['domain' => $domain];
    }

    /** Remove os identificadores de anúncio dos pontos de contato gravados. @param array<string, mixed>|null $context @return array<string, mixed>|null */
    private static function stripAdIds(?array $context): ?array
    {
        if ($context === null) {
            return null;
        }
        foreach (['first', 'last'] as $key) {
            if (is_array($context[$key] ?? null)) {
                unset($context[$key]['fbc'], $context[$key]['fbp']);
            }
        }

        return $context;
    }

    private static function hashedId(string $id): string
    {
        return hash('sha256', $id);
    }

    /** @param array<string, mixed> $input */
    public function update(Request $req, array $input): array
    {
        $this->rate->hit("acquisition:ip:{$req->ip()}", 120, 600);
        $id = self::acquisitionVisitorId($req) ?? (string) Str::uuid();
        $consent = $input['consent'];
        ['old' => $old, 'expiresAt' => $expiresAt] = Db::adminTx(function () use ($id, $input, $consent) {
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["acquisition:$id"]);
            $old = AcquisitionVisitor::admin()->find($id);
            $consented = $consent['analytics'] || $consent['marketing'];
            $touch = ! empty($input['touch']) ? Acquisition::sanitizeAcquisitionTouch($input['touch'], [Acquisition::url(config('orvya.app_url'))['origin'], Acquisition::url(config('orvya.website_url'))['origin']]) : null;
            if ($touch && ! $consent['marketing']) {
                unset($touch['fbc'], $touch['fbp']);
            }
            $live = $old && $old->expiresAt->isFuture();
            $context = $live && is_array($old->context) ? $old->context : null;
            $merged = $consented ? Acquisition::mergeAcquisition($context ?? ['first' => null, 'last' => null], $touch) : null;
            if ($merged !== null && ! $consent['marketing']) {
                $merged = self::stripAdIds($merged);
            }
            $expiresAt = $live ? $old->expiresAt : Carbon::createFromTimestampMs(Js::now() + self::MAX_AGE_MS)->utc();
            $intent = $input['intent'] ?? null;
            $shared = ['analytics' => $consent['analytics'], 'marketing' => $consent['marketing'], 'expiresAt' => $expiresAt, 'context' => $merged];
            AcquisitionVisitor::upsertOne(
                ['id' => $id],
                $shared + ['consentDecided' => $input['decided'], 'intent' => $intent],
                $shared + ['consentDecided' => $input['decided'] || ($old?->consentDecided ?? false)]
                    + ($intent !== null ? ['intent' => $intent] : [])
                    + (! $consent['analytics'] ? ['signupStartedAt' => null, 'signupCompletedAt' => null, 'stages' => []] : []),
                'admin',
            );
            if (! $consent['marketing']) {
                $tenants = Tenant::admin()->where('acquisitionVisitorId', $id)->get(['id', 'acquisition']);
                foreach ($tenants as $t) {
                    $stored = self::stripAdIds(is_array($t->acquisition) ? $t->acquisition : null);
                    Tenant::admin()->findOrFail($t->id)->update(['acquisition' => $consent['analytics'] ? $stored : null]);
                }
                ConversionOutbox::admin()->whereIn('tenantId', $tenants->pluck('id')->all())->whereIn('status', ['PENDING', 'RETRY'])->update(['status' => 'SUPPRESSED']);
            }

            return ['old' => $old, 'expiresAt' => $expiresAt];
        });
        ['domain' => $domain] = $this->cookieOptions();
        ResponseCookies::queue(new Cookie(self::COOKIE, Crypto::encrypt(json_encode(['id' => $id, 'expires' => $expiresAt->getTimestampMs()])), (int) floor($expiresAt->getTimestampMs() / 1000), '/', $domain, SessionService::secureCookies(), true, false, Cookie::SAMESITE_LAX));

        return [
            'decided' => $input['decided'] || ($old?->consentDecided ?? false),
            'consent' => $consent,
            'expiresAt' => $expiresAt,
            'intent' => $input['intent'] ?? $old?->intent,
            'externalId' => $consent['marketing'] ? self::hashedId($id) : null,
            'pixelId' => $consent['marketing'] ? config('orvya.meta_pixel_id') : null,
        ];
    }

    public function current(Request $req): ?array
    {
        $id = self::acquisitionVisitorId($req);
        $v = $id ? AcquisitionVisitor::admin()->find($id) : null;
        if (! $v || ! $v->expiresAt->isFuture()) {
            return null;
        }

        return [
            'decided' => $v->consentDecided,
            'consent' => ['analytics' => $v->analytics, 'marketing' => $v->marketing],
            'expiresAt' => $v->expiresAt,
            'intent' => $v->intent,
            'externalId' => $v->marketing ? self::hashedId($v->id) : null,
            'pixelId' => $v->marketing ? config('orvya.meta_pixel_id') : null,
        ];
    }

    public function stage(Request $req, string $stage): void
    {
        $id = self::acquisitionVisitorId($req);
        if (! $id) {
            return;
        }
        $this->rate->hit("acquisition:stage:$id", 100, 600);
        // Somente códigos finitos: nada de e-mail, nome, valores validados ou texto de erro.
        Db::admin()->update(
            'UPDATE "AcquisitionVisitor" SET "stages" = array_append("stages", ?::text), "signupStartedAt" = CASE WHEN ? THEN now() ELSE "signupStartedAt" END, "updatedAt" = now()
             WHERE id = ? AND analytics = true AND "expiresAt" > now() AND NOT (?::text = ANY("stages"))',
            [$stage, $stage === 'START' ? 'true' : 'false', $id, $stage],
        );
    }

    /** @return list<array<string, mixed>> */
    public function receipts(string $tenantId, string $userId, Request $req): array
    {
        $tenant = Tenant::admin()->find($tenantId);
        if ($tenant?->ownerUserId !== $userId || ! Js::truthy($tenant?->acquisitionVisitorId) || $tenant->acquisitionVisitorId !== self::acquisitionVisitorId($req)) {
            return [];
        }
        $visitor = AcquisitionVisitor::admin()->find($tenant->acquisitionVisitorId);
        if (! $visitor?->marketing || ! $visitor->expiresAt->isFuture()) {
            return [];
        }
        $rows = ConversionOutbox::admin()->where('tenantId', $tenantId)->whereIn('eventName', ['CompleteRegistration', 'StartTrial', 'Purchase'])->where('status', '!=', 'SUPPRESSED')
            ->where('occurredAt', '>=', Carbon::createFromTimestampMs(Js::now() - 7 * 86400000)->utc())->get();

        return $rows->map(static fn (ConversionOutbox $row) => ['event_id' => $row->id, 'event_name' => $row->eventName] + ($row->value !== null ? ['value' => (float) Js::number($row->value), 'currency' => $row->currency] : []))->values()->all();
    }

    /** Validade de 90 dias: remove identificadores de anúncio e desativa entregas pendentes. */
    public function expire(): array
    {
        $expired = AcquisitionVisitor::admin()->where('expiresAt', '<=', Carbon::now())->limit(500)->pluck('id')->all();
        foreach ($expired as $id) {
            Db::adminTx(static function () use ($id) {
                $tenants = Tenant::admin()->where('acquisitionVisitorId', $id)->get(['id', 'acquisition']);
                foreach ($tenants as $tenant) {
                    Tenant::admin()->findOrFail($tenant->id)->update(['acquisition' => self::stripAdIds(is_array($tenant->acquisition) ? $tenant->acquisition : null), 'acquisitionVisitorId' => null]);
                }
                ConversionOutbox::admin()->whereIn('tenantId', $tenants->pluck('id')->all())->whereIn('status', ['PENDING', 'RETRY'])->update(['status' => 'SUPPRESSED']);
                AcquisitionVisitor::admin()->where('id', $id)->delete();
            });
        }

        return ['expired' => count($expired)];
    }

    /** Entrega à Conversions API. A configuração explícita no servidor é obrigatória: "PENDING" nunca significa enviado ou aceito. */
    public function deliver(): array
    {
        $pixel = config('orvya.meta_pixel_id');
        $token = config('orvya.meta_capi_token');
        $version = config('orvya.meta_graph_version');
        if (! Js::truthy($pixel) || ! Js::truthy($token) || ! Js::truthy($version)) {
            return ['configured' => false];
        }
        $cutoff = Carbon::createFromTimestampMs(Js::now() - 5 * 60000)->utc();
        $rows = ConversionOutbox::admin()->whereIn('status', ['PENDING', 'RETRY'])->where('attempts', '<', 12)
            ->where(static fn ($w) => $w->whereNull('attemptedAt')->orWhere('attemptedAt', '<', $cutoff))->orderBy('occurredAt')->limit(50)->get();
        foreach ($rows as $row) {
            $claimed = ConversionOutbox::admin()->where('id', $row->id)->where('attempts', $row->attempts)->where('status', $row->status)
                ->update(['attempts' => $row->attempts + 1, 'attemptedAt' => Carbon::now()]);
            if (! $claimed) {
                continue;
            }
            $tenant = Tenant::admin()->find($row->tenantId);
            $v = Js::truthy($tenant?->acquisitionVisitorId) ? AcquisitionVisitor::admin()->find($tenant->acquisitionVisitorId) : null;
            if (! $v?->marketing || ! $v->expiresAt->isFuture() || $tenant?->deletedAt) {
                ConversionOutbox::admin()->where('id', $row->id)->update(['status' => 'SUPPRESSED']);

                continue;
            }
            if (Js::now() - $row->occurredAt->getTimestampMs() > 7 * 86400000) {
                ConversionOutbox::admin()->where('id', $row->id)->update(['status' => 'EXPIRED']);

                continue;
            }
            $context = is_array($tenant->acquisition) ? $tenant->acquisition : null;
            $touch = $context['last'] ?? $context['first'] ?? null;
            $userData = ['external_id' => [self::hashedId($v->id)]]
                + (Js::truthy($touch['fbc'] ?? null) ? ['fbc' => $touch['fbc']] : [])
                + (Js::truthy($touch['fbp'] ?? null) ? ['fbp' => $touch['fbp']] : []);
            $event = [
                'event_name' => $row->eventName, 'event_id' => $row->id, 'event_time' => (int) floor($row->occurredAt->getTimestampMs() / 1000), 'action_source' => 'website',
                'event_source_url' => $touch['landing'] ?? Acquisition::url(config('orvya.app_url'))['origin'].'/signup',
                'user_data' => $userData,
            ] + ($row->value !== null ? ['custom_data' => ['value' => (float) Js::number($row->value), 'currency' => $row->currency]] : []);
            $body = ['data' => [$event]] + (Js::truthy(config('orvya.meta_test_event_code')) ? ['test_event_code' => config('orvya.meta_test_event_code')] : []);
            try {
                $response = Http::timeout(10)->withToken((string) $token)->asJson()->post("https://graph.facebook.com/$version/$pixel/events", $body);
                if (! $response->successful() || ($response->json('events_received') ?? null) !== 1) {
                    throw Errors::rule('META_REJECTED', 'META_REJECTED');
                }
                ConversionOutbox::admin()->where('id', $row->id)->update(['status' => 'ACCEPTED', 'acceptedAt' => Carbon::now(), 'lastError' => null]);
            } catch (Throwable) {
                ConversionOutbox::admin()->where('id', $row->id)->where('status', '!=', 'SUPPRESSED')->update(['status' => $row->attempts + 1 >= 12 ? 'FAILED' : 'RETRY', 'lastError' => 'META_DELIVERY_FAILED']);
            }
        }

        return ['configured' => true, 'processed' => $rows->count()];
    }
}
