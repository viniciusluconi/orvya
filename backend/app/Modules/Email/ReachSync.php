<?php

namespace App\Modules\Email;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Shared\NotificationPrefs;
use App\Core\Support\Js;
use App\Models\Membership;
use App\Models\Plan;
use App\Models\UserPreference;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Contatos do Hostinger Reach (campanhas de e-mail do Orvya, perfil `mail.orvya.net`) a partir dos usuários: todo
 * usuário ativo de escritório (fora do portal do cliente) vira contato com tags de plano, situação do escritório e
 * papel, para as campanhas segmentadas montadas no Reach. Quem desliga "Novidades e dicas do Orvya" (preferência de
 * e-mail `news`) fica descadastrado no Reach; quem se descadastra pelo Reach tem a preferência desligada no Orvya; quem
 * religa a preferência volta a ser inscrito.
 *
 * Usa o token da API da conta Hostinger (hPanel › Perfil › API), não o da Mail API. Roda todo dia às 3h40 e pelo botão
 * do Super Admin. Configuração em GlobalSetting `email.reach`.
 */
final class ReachSync
{
    public const KEY = 'email.reach';

    public const BASE_URL = 'https://developers.hostinger.com/api/reach/v1';

    public const ALL_TAG = 'Cliente Orvya';

    private const STATUS_LABELS = ['TRIAL' => 'Em teste', 'ACTIVE' => 'Ativo', 'PAST_DUE' => 'Inadimplente', 'SUSPENDED' => 'Suspenso', 'CANCELED' => 'Cancelado'];

    public function __construct(private SettingsService $settings, private AuditService $audit) {}

    /** @return array<string, mixed> */
    private function raw(): array
    {
        $v = $this->settings->get(self::KEY);

        return is_array($v) ? $v : [];
    }

    private function token(): ?string
    {
        $enc = $this->raw()['tokenEnc'] ?? null;

        return is_string($enc) && $enc !== '' ? $this->settings->dec($enc) : null;
    }

    private function profile(): ?string
    {
        $p = $this->raw()['profileUuid'] ?? null;

        return is_string($p) && $p !== '' ? $p : null;
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $raw = $this->raw();

        return [
            'connected' => $this->token() !== null && $this->profile() !== null,
            'enabled' => ($raw['enabled'] ?? false) === true,
            'profileUuid' => $this->profile(),
            'domain' => $raw['domain'] ?? null,
            'brand' => $raw['brand'] ?? null,
            'limits' => $raw['limits'] ?? null,
            'lastSync' => $raw['lastSync'] ?? null,
        ];
    }

    /** @param array{token?: string|null, profileUuid?: string|null, enabled?: bool|null} $input */
    public function save(array $input): array
    {
        $token = Js::truthy($input['token'] ?? null) ? trim((string) $input['token']) : $this->token();
        if (! $token) {
            throw Errors::field('token', 'Informe o token da API da Hostinger (hPanel › Perfil › API).');
        }
        $resources = $this->call($token, fn (PendingRequest $h) => $h->get(self::BASE_URL.'/profiles'));
        $profiles = [];
        $limits = null;
        foreach ($resources as $resource) {
            foreach ((array) ($resource['profiles'] ?? []) as $p) {
                if (is_array($p) && isset($p['uuid'])) {
                    $profiles[] = $p;
                    $limits ??= $resource['limits'] ?? null;
                }
            }
        }
        if ($profiles === []) {
            throw Errors::field('token', 'Nenhum perfil do Reach encontrado nesta conta.');
        }
        $wanted = Js::truthy($input['profileUuid'] ?? null) ? (string) $input['profileUuid'] : $this->profile();
        $profile = collect($profiles)->firstWhere('uuid', $wanted) ?? collect($profiles)->first(static fn ($p) => str_ends_with((string) ($p['domain'] ?? ''), 'orvya.net')) ?? $profiles[0];
        $next = array_merge($this->raw(), [
            'profileUuid' => $profile['uuid'], 'domain' => $profile['domain'] ?? null, 'brand' => $profile['brand_name'] ?? null, 'limits' => $limits,
            'enabled' => (bool) ($input['enabled'] ?? ($this->raw()['enabled'] ?? false)),
        ]);
        if (Js::truthy($input['token'] ?? null)) {
            $next['tokenEnc'] = $this->settings->enc($token);
        }
        $this->settings->set(self::KEY, $next, Ctx::get()->userId);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => self::KEY, 'tenantId' => null, 'after' => ['profile' => $profile['domain'] ?? $profile['uuid'], 'enabled' => $next['enabled']]]);

        return $this->view();
    }

    public function disconnect(): array
    {
        $this->settings->remove(self::KEY);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => self::KEY, 'tenantId' => null, 'after' => ['connected' => false]]);

        return $this->view();
    }

    /**
     * Sincroniza contatos, tags e descadastros. `$manual`: pelo botão (roda mesmo com a sincronização automática
     * desligada).
     *
     * @return array<string, mixed>
     */
    public function run(bool $manual = false): array
    {
        $token = $this->token();
        $profile = $this->profile();
        if (! $token || ! $profile) {
            return ['skipped' => 'not_connected'];
        }
        if (! $manual && ($this->raw()['enabled'] ?? false) !== true) {
            return ['skipped' => 'disabled'];
        }
        $lock = Cache::lock('email.reach.sync', 600);
        if (! $lock->get()) {
            return ['skipped' => 'locked'];
        }
        try {
            $result = $this->sync($token, $profile);
            $this->settings->set(self::KEY, array_merge($this->raw(), ['lastSync' => ['ok' => true, 'at' => Carbon::now()->toIso8601String()] + $result]));

            return $result;
        } catch (Throwable $e) {
            $this->settings->set(self::KEY, array_merge($this->raw(), ['lastSync' => ['ok' => false, 'at' => Carbon::now()->toIso8601String(), 'error' => mb_substr($e->getMessage(), 0, 500)]]));
            if ($manual) {
                throw $e;
            }
            Log::warning('Reach: sincronização falhou', ['error' => $e->getMessage()]);

            return ['error' => $e->getMessage()];
        } finally {
            $lock->release();
        }
    }

    /** @return array{contacts: int, created: int, unsubscribed: int, optedOutInApp: int, resubscribed: int, tags: int} */
    private function sync(string $token, string $profile): array
    {
        $people = $this->audience();
        $base = self::BASE_URL.'/profiles/'.rawurlencode($profile);

        // Contatos que já existem no Reach (e-mail -> uuid, situação da inscrição).
        $existing = $this->contacts($token, $base);
        $created = 0;
        $new = array_values(array_filter($people, static fn ($p) => ! isset($existing[$p['email']]) && $p['news']));
        foreach (array_chunk($new, 100) as $chunk) {
            $this->call($token, fn (PendingRequest $h) => $h->post($base.'/contacts/bulk', ['contacts' => array_map(static fn ($p) => array_filter(['email' => $p['email'], 'name' => $p['name'], 'surname' => $p['surname']]), $chunk)]), true);
            $created += count($chunk);
        }
        if ($created > 0) {
            // A criação em lote é processada pela Hostinger em fila: lê de novo para ter os uuids.
            $want = count($existing) + $created;
            for ($try = 0; $try < 8; $try++) {
                usleep(2000000);
                $existing = $this->contacts($token, $base);
                if (count($existing) >= $want) {
                    break;
                }
            }
        }

        // Descadastros: no Orvya (preferência desligada) -> Reach; no Reach -> preferência desligada no Orvya. `offUsers`
        // guarda quem está desligado dos dois lados: se a preferência reaparece ligada, foi a pessoa que a religou em Meu
        // perfil, e não um descadastro novo pelo link do e-mail. A lista é gravada antes das tags e mesmo se um pedido
        // falhar: quem já foi reinscrito e sair depois pelo link não pode ser inscrito de novo pela rodada seguinte.
        $unsubscribed = 0;
        $optedOutInApp = 0;
        $resubscribed = 0;
        $off = array_intersect_key(array_fill_keys((array) ($this->raw()['offUsers'] ?? []), true), array_fill_keys(array_column($people, 'userId'), true));
        try {
            foreach ($people as $p) {
                $c = $existing[$p['email']] ?? null;
                if (! $c) {
                    unset($off[$p['userId']]);

                    continue;
                }
                $reachOff = in_array($c['status'], ['unsubscribed', 'bounced', 'complained'], true);
                if (! $p['news'] && ! $reachOff) {
                    $this->call($token, fn (PendingRequest $h) => $h->patch($base.'/contacts/'.rawurlencode($c['uuid']), ['subscription_status' => 'unsubscribed']), true);
                    $unsubscribed++;
                } elseif ($p['news'] && $c['status'] === 'unsubscribed' && isset($off[$p['userId']])) {
                    $this->call($token, fn (PendingRequest $h) => $h->patch($base.'/contacts/'.rawurlencode($c['uuid']), ['subscription_status' => 'subscribed']), true);
                    $resubscribed++;
                    unset($off[$p['userId']]);

                    continue;
                } elseif ($p['news'] && $c['status'] === 'unsubscribed') {
                    Unsubscribe::apply($p['userId'], 'news');
                    $optedOutInApp++;
                } elseif ($p['news']) {
                    unset($off[$p['userId']]);

                    continue;
                }
                $off[$p['userId']] = true;
            }
        } finally {
            $this->settings->set(self::KEY, array_merge($this->raw(), ['offUsers' => array_keys($off)]));
        }

        // Tags: cada tag gerenciada fica exatamente com os contatos do público que devem tê-la.
        $wanted = [];
        foreach ($people as $p) {
            if (! isset($existing[$p['email']])) {
                continue;
            }
            foreach ($p['tags'] as $tag) {
                $wanted[$tag][] = $existing[$p['email']]['uuid'];
            }
        }
        $managed = array_values(array_unique(array_merge(array_keys($wanted), (array) ($this->raw()['managedTags'] ?? []))));
        $tagUuids = [];
        foreach (array_chunk($managed, 50) as $names) {
            foreach ($this->call($token, fn (PendingRequest $h) => $h->post($base.'/tags', ['names' => $names])) as $t) {
                if (is_array($t) && isset($t['uuid'], $t['value'])) {
                    $tagUuids[(string) $t['value']] = (string) $t['uuid'];
                }
            }
        }
        foreach ($managed as $name) {
            $uuid = $tagUuids[$name] ?? null;
            if (! $uuid) {
                continue;
            }
            $should = array_values(array_unique($wanted[$name] ?? []));
            $has = array_column($this->contacts($token, $base, $uuid), 'uuid');
            $add = array_values(array_diff($should, $has));
            $remove = array_values(array_diff($has, $should));
            foreach (array_chunk($add, 100) as $chunk) {
                $this->call($token, fn (PendingRequest $h) => $h->post($base.'/tags/'.rawurlencode($uuid).'/contacts', ['contact_uuids' => $chunk]), true);
            }
            foreach (array_chunk($remove, 100) as $chunk) {
                $this->call($token, fn (PendingRequest $h) => $h->delete($base.'/tags/'.rawurlencode($uuid).'/contacts', ['contact_uuids' => $chunk]), true);
            }
        }
        $this->settings->set(self::KEY, array_merge($this->raw(), ['managedTags' => array_keys($wanted)]));

        return ['contacts' => count($people), 'created' => $created, 'unsubscribed' => $unsubscribed, 'optedOutInApp' => $optedOutInApp, 'resubscribed' => $resubscribed, 'tags' => count($wanted)];
    }

    /**
     * Público: usuários ativos com vínculo ativo em escritório não excluído (fora do portal do cliente), com as tags de
     * todos os escritórios de que participam.
     *
     * @return list<array{userId: string, email: string, name: string|null, surname: string|null, news: bool, tags: list<string>}>
     */
    private function audience(): array
    {
        $plans = Plan::admin()->pluck('name', 'id')->all();
        $members = Membership::admin()->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($q) => $q->where('isActive', true)->whereNotNull('email'))
            ->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))
            ->with(['user:id,name,email', 'tenant:id,status,ownerUserId', 'tenant.subscription:id,tenantId,planId'])
            ->get();
        $prefs = UserPreference::admin()->whereIn('userId', $members->pluck('userId')->unique()->all())->pluck('notificationPrefs', 'userId')->all();
        $out = [];
        foreach ($members as $m) {
            $email = mb_strtolower(trim((string) $m->user->email));
            if ($email === '' || ! filter_var($email, FILTER_VALIDATE_EMAIL)) {
                continue;
            }
            $np = $prefs[$m->userId] ?? null;
            $out[$email] ??= (function () use ($m, $email, $np) {
                $parts = preg_split('/\s+/', trim((string) $m->user->name), 2) ?: [];

                return ['userId' => $m->userId, 'email' => $email, 'name' => $parts[0] ?? null, 'surname' => $parts[1] ?? null, 'news' => NotificationPrefs::emailPrefEnabled(is_array($np) ? ($np['email'] ?? null) : null, 'news'), 'tags' => [self::ALL_TAG]];
            })();
            $status = (string) ($m->tenant->status instanceof \BackedEnum ? $m->tenant->status->value : $m->tenant->status);
            $out[$email]['tags'][] = 'Situação: '.(self::STATUS_LABELS[$status] ?? $status);
            $planId = $m->tenant->subscription?->planId;
            if ($planId && isset($plans[$planId])) {
                $out[$email]['tags'][] = 'Plano: '.$plans[$planId];
            }
            if ($m->tenant->ownerUserId === $m->userId) {
                $out[$email]['tags'][] = 'Titular do escritório';
            } elseif ($m->isAdmin) {
                $out[$email]['tags'][] = 'Administrador do escritório';
            }
        }
        foreach ($out as &$p) {
            $p['tags'] = array_values(array_unique($p['tags']));
        }

        return array_values($out);
    }

    /** @return array<string, array{uuid: string, status: string}> e-mail -> contato */
    private function contacts(string $token, string $base, ?string $tagUuid = null): array
    {
        $out = [];
        for ($page = 1; $page <= 50; $page++) {
            $json = $this->call($token, fn (PendingRequest $h) => $h->get($base.'/contacts', array_filter(['page' => $page, 'per_page' => 100, 'tag_uuid' => $tagUuid])), false, true);
            $rows = array_values(array_filter((array) ($json['data'] ?? []), 'is_array'));
            foreach ($rows as $r) {
                $email = mb_strtolower((string) ($r['email'] ?? ''));
                if ($email !== '' && isset($r['uuid'])) {
                    $out[$email] = ['uuid' => (string) $r['uuid'], 'status' => strtolower((string) ($r['subscription_status'] ?? $r['status'] ?? 'subscribed'))];
                }
            }
            $last = (int) ($json['meta']['last_page'] ?? 0);
            if ($rows === [] || count($rows) < 100 || ($last > 0 && $page >= $last)) {
                break;
            }
        }

        return $out;
    }

    /** @return array<mixed> */
    private function call(string $token, callable $request, bool $allowEmpty = false, bool $whole = false): array
    {
        $http = Http::withToken($token)->acceptJson()->withUserAgent('Orvya/'.config('orvya.app_version'))->connectTimeout(8)->timeout(30)->retry(2, 1500, throw: false);
        try {
            /** @var Response $response */
            $response = $request($http);
        } catch (ConnectionException) {
            throw new AppError(504, 'REACH_TIMEOUT', 'O Reach da Hostinger não respondeu. Tente de novo em instantes.');
        }
        if ($response->status() === 401 || $response->status() === 403) {
            throw new AppError(422, 'REACH_UNAUTHORIZED', 'A Hostinger recusou o token da API. Gere um novo em hPanel › Perfil › API.');
        }
        if (! $response->successful()) {
            $msg = $response->json('message') ?? $response->json('error') ?? ('erro '.$response->status());
            throw new AppError(502, 'REACH_ERROR', 'Reach: '.mb_substr(is_string($msg) ? $msg : json_encode($msg), 0, 300));
        }
        if ($allowEmpty && trim($response->body()) === '') {
            return [];
        }
        $json = $response->json();
        if (! is_array($json)) {
            return [];
        }

        return $whole ? $json : (array_is_list($json) ? $json : (is_array($json['data'] ?? null) ? $json['data'] : $json));
    }
}
