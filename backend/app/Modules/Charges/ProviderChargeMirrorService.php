<?php

namespace App\Modules\Charges;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use stdClass;
use Throwable;

/**
 * Espelho local das cobranças do provedor (ProviderCharge), hoje para contas Efí: a aba Cobranças lê daqui em vez de
 * percorrer a API a cada consulta, e as cobranças emitidas no painel ou no app da Efí também aparecem.
 *
 * Fontes: emissões e ações (versão do cache da conta muda → próxima leitura sincroniza), notificações (gravam a
 * cobrança já consultada), `efi.charges.sync` a cada 30 min (60 dias) e de madrugada (500 dias) e o botão "Sincronizar".
 */
class ProviderChargeMirrorService
{
    /**
     * Sincronização completa: cobranças criadas nos últimos 500 dias. Cobre carnês de 12 parcelas (365 dias) com o prazo
     * máximo de pagamento após o vencimento (120 dias), ou seja, toda cobrança que ainda pode mudar de situação.
     */
    public const FULL_SYNC_DAYS = 500;

    /** Sincronização rápida (a cada 30 min): cobranças criadas nos últimos 60 dias, inclusive as emitidas fora do Orvya. */
    public const QUICK_SYNC_DAYS = 60;

    /** Até onde um período antigo leva a busca no provedor: 5 anos. */
    public const MAX_COVER_DAYS = 1826;

    /** "Sincronizar" repetido em menos de 2 minutos só lê o espelho. */
    private const FRESH_THROTTLE_MS = 120000;

    private const LOCK_TTL = 600;

    /** Esperas de 250 ms pela sincronização em andamento: 60 s em "Sincronizar" e nas rotinas, 5 s ao abrir a lista. */
    private const LOCK_TRIES = 240;

    private const READ_LOCK_TRIES = 20;

    /** Depois de uma falha do provedor, as leituras servem o espelho por este tempo antes de tentar de novo. */
    private const FAILURE_TTL = 60;

    /** A cobrança paga que nem o detalhe do provedor data só volta a ser consultada depois de 7 dias. */
    private const UNDATED_TTL = 604800;

    private const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];

    /** Detalhes consultados por sincronização para completar a data de pagamento (a listagem da Efí não a traz). */
    private const MAX_DETAIL_FETCH = 50;

    public function __construct(private ChargeProviderRegistry $registry, private JobsService $jobs) {}

    private static function todaySP(): string
    {
        return gmdate('Y-m-d', time() - 3 * 3600);
    }

    private static function addDays(string $iso, int $days): string
    {
        return Carbon::parse("{$iso}T12:00:00Z")->utc()->addDays($days)->format('Y-m-d');
    }

    /** JSON com chaves ordenadas: o JSONB do Postgres reordena as chaves, então a comparação não pode depender da ordem. */
    private static function stable(mixed $v): string
    {
        return json_encode(self::sorted($v), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /** Número inteiro lido do JSONB como decimal (150.0) é o mesmo valor que 150 vindo do provedor. */
    private static function sorted(mixed $v): mixed
    {
        if ($v instanceof stdClass) {
            $v = get_object_vars($v);
        }
        if (is_float($v) && is_finite($v) && floor($v) === $v && abs($v) <= 9007199254740991) {
            return (int) $v;
        }
        if (! is_array($v)) {
            return $v;
        }
        if (! array_is_list($v)) {
            ksort($v, SORT_STRING);
        }

        return array_map(self::sorted(...), $v);
    }

    /** Versão do cache da aba Cobranças por conta (mesma chave de TenantChargesService, sem importar o serviço). */
    private static function versionKey(string $accountId): string
    {
        return "asaas:charges:v:$accountId";
    }

    private static function mirrorVersionKey(string $accountId): string
    {
        return "efi:mirror:v:$accountId";
    }

    private static function lockKey(string $accountId): string
    {
        return "efi:mirror:lock:$accountId";
    }

    private static function failureKey(string $accountId): string
    {
        return "efi:mirror:failed:$accountId";
    }

    private static function undatedKey(string $accountId, string $externalId): string
    {
        return "efi:mirror:undated:$accountId:$externalId";
    }

    private static function redisGet(string $key): ?string
    {
        $value = Redis::connection()->get($key);

        return $value === false || $value === null ? null : (string) $value;
    }

    /** Cobrança como array, qualquer que seja a forma entregue pelo gateway. @return array<string, mixed> */
    private static function payment(mixed $p): array
    {
        return is_array($p) ? $p : (array) json_decode((string) json_encode($p), true);
    }

    /** Contas cujo provedor oferece o espelho (Efí). */
    public function supports(mixed $account): bool
    {
        return (bool) data_get($account, 'chargeEnabled') && ChargeProviderRegistry::providerOf($account) === 'EFI';
    }

    /** Uma sincronização por conta de cada vez; quem chega depois espera a atual terminar (`$tries` esperas de 250 ms). */
    private function withLock(string $accountId, int $tries, callable $fn): mixed
    {
        $key = self::lockKey($accountId);
        $token = bin2hex(random_bytes(24));
        for ($i = 0; $i < $tries; $i++) {
            if (Redis::connection()->set($key, $token, 'EX', self::LOCK_TTL, 'NX')) {
                try {
                    return $fn();
                } finally {
                    try {
                        // Só o dono solta: depois do TTL, a trava pode ser de outra sincronização.
                        Redis::connection()->eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, $key, $token);
                    } catch (Throwable) {
                        // Redis fora: expira no TTL
                    }
                }
            }
            if ($i === 0) {
                Log::debug("Sincronização da conta $accountId em andamento; aguardando.");
            }
            usleep(250000);
        }

        return null;
    }

    // ------------------------------------------------------------------ gravação

    /**
     * Contatos do escritório por CPF/CNPJ (sem máscara), para identificar o cliente das cobranças emitidas fora do Orvya.
     *
     * @param  list<string>  $docs
     * @return array<string, ?string>
     */
    private function contactsByDocument(string $tenantId, array $docs): array
    {
        $out = [];
        if ($docs === []) {
            return $out;
        }
        $wanted = array_flip($docs);
        foreach (Contact::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->get(['id', 'documents']) as $c) {
            $d = (array) ($c->documents ?? []);
            foreach ([$d['cpf'] ?? null, $d['cnpj'] ?? null] as $raw) {
                $doc = Validators::cleanCpfCnpj(is_string($raw) ? $raw : '');
                if ($doc === '' || ! isset($wanted[$doc])) {
                    continue;
                }
                // Documento repetido em dois contatos: sem vínculo automático.
                $out[$doc] = array_key_exists($doc, $out) && $out[$doc] !== $c->id ? null : $c->id;
            }
        }

        return $out;
    }

    /**
     * Grava as cobranças no espelho; só escreve as que mudaram. Vale para requisições e jobs (conexão administrativa
     * com o tenantId explícito da conta).
     *
     * @param  mixed  $account  id, tenantId e chargeProvider da conta
     * @param  list<array<string, mixed>>  $payments
     * @return array{written: int}
     */
    public function upsert(mixed $account, array $payments): array
    {
        if ($payments === []) {
            return ['written' => 0];
        }
        $payments = array_map(self::payment(...), array_values($payments));
        $accountId = (string) data_get($account, 'id');
        $tenantId = (string) data_get($account, 'tenantId');
        $byId = ProviderCharge::admin()->where('tenantId', $tenantId)->where('accountId', $accountId)
            ->whereIn('externalId', array_map(static fn (array $p) => (string) $p['id'], $payments))
            ->get(['externalId', 'payment', 'contactId'])->keyBy('externalId');
        $customer = static fn (array $p) => Validators::cleanCpfCnpj(is_scalar($p['customer'] ?? null) ? (string) $p['customer'] : '');
        $needContact = [];
        foreach ($payments as $p) {
            if (! Js::truthy($byId->get((string) $p['id'])?->contactId) && Js::truthy($p['customer'] ?? null)) {
                $needContact[$customer($p)] = true;
            }
        }
        $docs = array_map('strval', array_keys($needContact));
        $provider = ChargeProviderRegistry::providerOf($account);
        // A escolha feita em Vincular contato para o CPF/CNPJ vale antes da busca pelo documento: resolve a duplicidade.
        $chosen = $docs === [] ? [] : ProviderCustomerLink::admin()->where('tenantId', $tenantId)->where('accountId', $accountId)->where('provider', $provider)
            ->whereIn('externalCustomerId', $docs)->pluck('contactId', 'externalCustomerId')->all();
        if ($chosen !== []) {
            $alive = Contact::admin()->where('tenantId', $tenantId)->whereIn('id', array_values($chosen))->whereNull('deletedAt')->pluck('id')->flip();
            $chosen = array_filter($chosen, static fn ($id) => isset($alive[$id]));
        }
        $contacts = $chosen + $this->contactsByDocument($tenantId, array_values(array_diff($docs, array_map('strval', array_keys($chosen)))));
        $now = Carbon::now();
        $written = 0;
        foreach ($payments as $p) {
            $id = (string) $p['id'];
            $prev = $byId->get($id);
            $contactId = $prev?->contactId ?? $contacts[$customer($p)] ?? null;
            if ($prev && self::stable($prev->payment) === self::stable($p) && $prev->contactId === $contactId) {
                continue;
            }
            $data = [
                'provider' => $provider,
                'ref' => $p['externalReference'] ?? null,
                'contactId' => $contactId,
                'status' => $p['status'],
                'billingType' => $p['billingType'],
                'carnetId' => $p['installment'] ?? null,
                'value' => number_format((float) Js::number($p['value'] ?? 0), 2, '.', ''),
                'dueDate' => Js::truthy($p['dueDate'] ?? null) ? $p['dueDate'] : null,
                'paidAt' => $p['clientPaymentDate'] ?? $p['paymentDate'] ?? null,
                'providerCreatedAt' => $p['dateCreated'] ?? null,
                'payerName' => $p['payer']['name'] ?? null,
                'payerDocument' => $p['payer']['document'] ?? (Js::truthy($p['customer'] ?? null) ? $customer($p) : null),
                'payment' => $p,
                'syncedAt' => $now,
            ];
            ProviderCharge::upsertOne(['accountId' => $accountId, 'externalId' => $id], ['tenantId' => $tenantId] + $data, $data, 'admin');
            $written++;
        }

        return ['written' => $written];
    }

    // ------------------------------------------------------------------ sincronização

    private function gateway(FinancialAccount $account): object
    {
        return $this->registry->forAccount($account);
    }

    /**
     * Cobranças pagas sem data de pagamento (a listagem da Efí não informa): usa a data já gravada no espelho ou, para as
     * que acabaram de ser pagas, consulta o detalhe da cobrança (no máximo 50 por sincronização). A que nem o detalhe
     * data dá a vez às seguintes.
     *
     * @param  list<array<string, mixed>>  $payments
     * @return list<array<string, mixed>>
     */
    private function withPaymentDates(FinancialAccount $account, object $gw, array $payments): array
    {
        $payments = array_map(self::payment(...), array_values($payments));
        $missing = array_filter($payments, static fn (array $p) => in_array($p['status'] ?? null, self::PAID, true) && ! Js::truthy($p['paymentDate'] ?? null) && ! Js::truthy($p['clientPaymentDate'] ?? null));
        if ($missing === []) {
            return $payments;
        }
        $paidAt = ProviderCharge::admin()->where('tenantId', $account->tenantId)->where('accountId', $account->id)
            ->whereIn('externalId', array_map(static fn (array $p) => (string) $p['id'], array_values($missing)))->whereNotNull('paidAt')
            ->pluck('paidAt', 'externalId')->all();
        $unknown = array_values(array_diff(array_map(static fn (array $p) => (string) $p['id'], $missing), array_map('strval', array_keys($paidAt))));
        $undated = $unknown === [] ? [] : array_flip(array_keys(array_filter(array_combine($unknown, Redis::connection()->mget(array_map(static fn (string $id) => self::undatedKey($account->id, $id), $unknown))), Js::truthy(...))));
        $fetched = 0;
        $out = [];
        foreach ($payments as $index => $p) {
            $id = (string) $p['id'];
            if (! array_key_exists($index, $missing)) {
                $out[] = $p;
            } elseif (array_key_exists($id, $paidAt)) {
                $out[] = array_merge($p, ['paymentDate' => $paidAt[$id], 'clientPaymentDate' => $paidAt[$id]]);
            } elseif ($fetched < self::MAX_DETAIL_FETCH && ! isset($undated[$id])) {
                $fetched++;
                try {
                    $full = $gw->getPayment($id);
                    $full = $full === null ? null : self::payment($full);
                    if (! Js::truthy($full['paymentDate'] ?? null)) {
                        Redis::connection()->set(self::undatedKey($account->id, $id), '1', 'EX', self::UNDATED_TTL);
                    }
                } catch (Throwable) {
                    $full = null;
                }
                $out[] = Js::truthy($full['paymentDate'] ?? null) ? array_merge($p, ['paymentDate' => $full['paymentDate'], 'clientPaymentDate' => $full['clientPaymentDate'] ?? $full['paymentDate']]) : $p;
            } else {
                $out[] = $p;
            }
        }

        return $out;
    }

    /** Lista no provedor as cobranças criadas em [begin, end] e grava no espelho. @return array{listed: int, written: int} */
    private function pull(FinancialAccount $account, string $begin, string $end): array
    {
        $gw = $this->gateway($account);
        if (! ChargeGatewayUtils::hasMirror($gw)) {
            return ['listed' => 0, 'written' => 0];
        }
        $payments = $this->withPaymentDates($account, $gw, $gw->listCreated($begin, $end));

        return ['listed' => count($payments), 'written' => $this->upsert($account, $payments)['written']];
    }

    /**
     * Sincroniza a conta: cobranças criadas nos últimos `days` dias (e, se `coverFrom` for anterior ao período já
     * coberto, também o intervalo que falta). Atualiza `chargeSyncedAt`/`chargeSyncFrom` e a versão sincronizada.
     *
     * @return array{listed: int, written: int, syncedAt: ?string, from: ?string, busy?: true}
     */
    public function sync(FinancialAccount $account, int $days, ?string $coverFrom = null, int $tries = self::LOCK_TRIES): array
    {
        $result = $this->withLock($account->id, $tries, function () use ($account, $days, $coverFrom) {
            $version = self::redisGet(self::versionKey($account->id)) ?? '0';
            $today = self::todaySP();
            $begin = self::addDays($today, -$days);
            $r = $this->pull($account, $begin, $today);
            $fresh = FinancialAccount::admin()->where('id', $account->id)->where('tenantId', $account->tenantId)->first(['chargeSyncFrom']);
            $from = Js::truthy($fresh?->chargeSyncFrom) && strcmp($fresh->chargeSyncFrom, $begin) < 0 ? $fresh->chargeSyncFrom : $begin;
            if (Js::truthy($coverFrom) && strcmp($coverFrom, $from) < 0) {
                $extra = $this->pull($account, $coverFrom, self::addDays($from, -1));
                $r['listed'] += $extra['listed'];
                $r['written'] += $extra['written'];
                $from = $coverFrom;
            }
            FinancialAccount::admin()->where('id', $account->id)->where('tenantId', $account->tenantId)->update(['chargeSyncedAt' => Carbon::now(), 'chargeSyncFrom' => $from]);
            // Versão lida antes da listagem: uma escrita durante a sincronização deixa o espelho desatualizado de novo.
            Redis::connection()->set(self::mirrorVersionKey($account->id), $version);
            Redis::connection()->del(self::failureKey($account->id));
            Log::debug("Conta {$account->id}: {$r['listed']} cobranças listadas, {$r['written']} gravadas ({$begin}…{$today}).");

            return $r + ['syncedAt' => Js::isoFromMs(Js::now()), 'from' => $from];
        });

        return $result ?? ['listed' => 0, 'written' => 0, 'syncedAt' => $account->chargeSyncedAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'from' => $account->chargeSyncFrom, 'busy' => true];
    }

    /** Handler de `efi.charges.sync.account`. */
    public function syncAccountById(string $tenantId, string $accountId, int $days): array
    {
        $account = FinancialAccount::admin()->where('id', $accountId)->where('tenantId', $tenantId)->first();
        if (! $account || ! $this->supports($account)) {
            return ['ignored' => true];
        }

        return Ctx::runAsTenant($tenantId, fn () => $this->sync($account, $days));
    }

    /** Todas as contas com espelho; uma falha não interrompe as demais. @return array{accounts: int, ok: int, failed: int} */
    public function syncAll(int $days): array
    {
        $accounts = FinancialAccount::admin()->where('chargeEnabled', true)->where('chargeProvider', 'EFI')
            ->whereIn('tenantId', static fn ($live) => $live->select('id')->from('Tenant')->whereNull('deletedAt')->whereNull('purgedAt'))->get();
        $ok = 0;
        $failed = 0;
        foreach ($accounts as $a) {
            try {
                Ctx::runAsTenant($a->tenantId, fn () => $this->sync($a, $days));
                $ok++;
            } catch (Throwable $e) {
                $failed++;
                Log::warning("Sincronização das cobranças da conta {$a->id} falhou: {$e->getMessage()}");
            }
        }

        return ['accounts' => $accounts->count(), 'ok' => $ok, 'failed' => $failed];
    }

    /** Enfileira a sincronização completa da conta (ao credenciar e em "Sincronizar tudo"). */
    public function enqueueFull(mixed $account): void
    {
        $accountId = (string) data_get($account, 'id');
        $tenantId = (string) data_get($account, 'tenantId');
        try {
            $this->jobs->enqueue(
                'efi.charges.sync.account',
                ['tenantId' => $tenantId, 'accountId' => $accountId, 'full' => true, '__tenantId' => $tenantId],
                ['jobId' => "efi-sync-$accountId-".Js::now(), 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 60000]],
            );
        } catch (Throwable $e) {
            Log::warning("Falha ao enfileirar a sincronização da conta $accountId: {$e->getMessage()}");
        }
    }

    // ------------------------------------------------------------------ leitura

    /**
     * Deixa o espelho pronto para uma leitura. Sincroniza quando: nunca sincronizou, houve emissão/ação/notificação desde
     * a última sincronização, o período pede cobranças mais antigas que as cobertas ou o usuário pediu "Sincronizar"
     * (`fresh`). Com o espelho já preenchido, a falha do provedor (`UNAVAILABLE`) ou outra sincronização em andamento
     * (`BUSY`) não impede a leitura: `problem` diz por que a lista pode estar incompleta. `limited`: o período pede
     * cobranças anteriores ao limite da busca ou, sem data inicial, a busca já está nele e não há como trazer mais.
     *
     * @param  array{from?: ?string, fresh?: bool}  $q
     * @return array{syncedAt: ?string, from: ?string, problem: 'BUSY'|'UNAVAILABLE'|null, message: ?string, limited: bool}
     */
    public function refresh(FinancialAccount $account, array $q): array
    {
        $today = self::todaySP();
        $oldest = self::addDays($today, -self::MAX_COVER_DAYS);
        // A cobrança que vence no período pode ter sido criada até um ano antes.
        $asked = Js::truthy($q['from'] ?? null) ? self::addDays($q['from'], -365) : null;
        $state = $this->readiness($account, $q, max($asked ?? self::addDays($today, -365), $oldest));

        return $state + ['limited' => $state['from'] !== null && ($asked === null ? $state['from'] <= $oldest : $asked < $oldest && $asked < $state['from'])];
    }

    /**
     * @param  array{fresh?: bool}  $q
     * @return array{syncedAt: ?string, from: ?string, problem: 'BUSY'|'UNAVAILABLE'|null, message: ?string}
     */
    private function readiness(FinancialAccount $account, array $q, string $need): array
    {
        $cur = self::redisGet(self::versionKey($account->id));
        $synced = self::redisGet(self::mirrorVersionKey($account->id));
        $stale = ! $account->chargeSyncedAt || ($cur ?? '0') !== ($synced ?? '');
        $uncovered = ! Js::truthy($account->chargeSyncFrom) || strcmp($need, $account->chargeSyncFrom) < 0;
        $freshAllowed = Js::truthy($q['fresh'] ?? null) && (! $account->chargeSyncedAt || Js::now() - $account->chargeSyncedAt->getTimestampMs() > self::FRESH_THROTTLE_MS);
        $state = ['syncedAt' => $account->chargeSyncedAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'from' => $account->chargeSyncFrom, 'problem' => null, 'message' => null];
        if (! $stale && ! $uncovered && ! $freshAllowed) {
            return $state;
        }
        $failure = $account->chargeSyncedAt && ! $freshAllowed ? self::redisGet(self::failureKey($account->id)) : null;
        if ($failure !== null) {
            return ['problem' => 'UNAVAILABLE', 'message' => $failure] + $state;
        }
        try {
            $r = $this->sync($account, self::FULL_SYNC_DAYS, $need, self::READ_LOCK_TRIES);
        } catch (Throwable $e) {
            if (! $account->chargeSyncedAt) {
                throw $e;
            }
            Log::warning("Conta {$account->id}: cobranças lidas do espelho, sem sincronizar: {$e->getMessage()}");
            $failure = $e instanceof AppError ? $e->getMessage() : 'Não foi possível consultar o provedor agora.';
            Redis::connection()->set(self::failureKey($account->id), $failure, 'EX', self::FAILURE_TTL);

            return ['problem' => 'UNAVAILABLE', 'message' => $failure] + $state;
        }

        return ['syncedAt' => $r['syncedAt'], 'from' => $r['from'], 'problem' => isset($r['busy']) ? 'BUSY' : null, 'message' => null];
    }

    /**
     * Cobranças da conta com vencimento no período, a partir do espelho. `refreshed`: quem chama já passou por `refresh`.
     * `wholeCarnets` traz também as demais parcelas dos carnês do período.
     *
     * @param  array{from?: ?string, to?: ?string, fresh?: bool, wholeCarnets?: bool, refreshed?: bool}  $q
     * @return list<array{payment: mixed, contactId: ?string}>
     */
    public function list(FinancialAccount $account, array $q): array
    {
        if (! Js::truthy($q['refreshed'] ?? null)) {
            $this->refresh($account, $q);
        }
        $rows = ProviderCharge::admin()->where('tenantId', $account->tenantId)->where('accountId', $account->id);
        $inPeriod = static function ($w) use ($q) {
            if (Js::truthy($q['from'] ?? null)) {
                $w->where('dueDate', '>=', $q['from']);
            }
            if (Js::truthy($q['to'] ?? null)) {
                $w->where('dueDate', '<=', $q['to']);
            }

            return $w;
        };
        if (Js::truthy($q['wholeCarnets'] ?? null) && (Js::truthy($q['from'] ?? null) || Js::truthy($q['to'] ?? null))) {
            $carnets = $inPeriod((clone $rows)->whereNotNull('carnetId'))->distinct()->pluck('carnetId')->all();
            $rows->where(static fn ($w) => $w->where(static fn ($x) => $inPeriod($x))->orWhereIn('carnetId', $carnets));
        } else {
            $inPeriod($rows);
        }

        return $rows->get(['payment', 'contactId', 'externalId'])->map(static fn (ProviderCharge $r) => ['payment' => $r->payment, 'contactId' => $r->contactId])->all();
    }

    /** Situação do espelho para a interface. @return array{syncedAt: ?string, from: ?string, external: int} */
    public function status(FinancialAccount $account): array
    {
        $external = ProviderCharge::admin()->where('tenantId', $account->tenantId)->where('accountId', $account->id)->whereNull('ref')->count();

        return ['syncedAt' => $account->chargeSyncedAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'from' => $account->chargeSyncFrom, 'external' => $external];
    }

    public function clear(mixed $account): void
    {
        $accountId = (string) data_get($account, 'id');
        $tenantId = (string) data_get($account, 'tenantId');
        ProviderCharge::admin()->where('tenantId', $tenantId)->where('accountId', $accountId)->delete();
        FinancialAccount::admin()->where('id', $accountId)->where('tenantId', $tenantId)->update(['chargeSyncedAt' => null, 'chargeSyncFrom' => null]);
        Redis::connection()->del(self::mirrorVersionKey($accountId));
    }
}
