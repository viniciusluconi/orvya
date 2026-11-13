<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use App\Modules\Contacts\ContactsService;
use App\Modules\Contacts\Schemas as ContactSchemas;
use Collator;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Normalizer;
use RuntimeException;
use Throwable;

/**
 * Cobranças avulsas do escritório (Financeiro › Cobranças): espelho das cobranças no provedor credenciado na conta
 * (ChargeProviderRegistry), com situação agrupada no vocabulário canônico, emissão/edição/remoção, NFS-e (quando o
 * provedor oferece) e boletos em lote (doc 06 §A.11). As consultas vão ao provedor e ficam 60s em cache por conta;
 * toda alteração feita aqui invalida o cache.
 */
class TenantChargesService
{
    private const GROUP_OF = [
        'RECEIVED' => 'RECEIVED', 'RECEIVED_IN_CASH' => 'RECEIVED', 'DUNNING_RECEIVED' => 'RECEIVED',
        'CONFIRMED' => 'CONFIRMED',
        'PENDING' => 'PENDING', 'AWAITING_RISK_ANALYSIS' => 'PENDING',
        'OVERDUE' => 'OVERDUE', 'DUNNING_REQUESTED' => 'OVERDUE',
    ];

    private const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED'];

    private const EDITABLE = ['PENDING', 'OVERDUE'];

    private const CACHE_TTL = 60;

    private const JSON = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

    public function __construct(
        private ChargeProviderRegistry $charges,
        private TenantAsaasService $tenantAsaas,
        private AuditService $audit,
        private ProviderChargeMirrorService $mirror,
        private EngineClient $engine,
    ) {}

    /** Versão do cache da aba por conta: incrementar invalida as consultas em cache (escritas e notificações). */
    public static function chargesCacheVersionKey(string $accountId): string
    {
        return "asaas:charges:v:$accountId";
    }

    private static function todaySP(): string
    {
        return substr(Js::isoFromMs(Js::now() - 3 * 3600000), 0, 10);
    }

    private static function norm(string $v): string
    {
        return mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($v, Normalizer::FORM_D)));
    }

    private static function cents(int|float $v): float
    {
        return floor((float) $v * 100 + 0.5) / 100;
    }

    /** `cents(v).toFixed(2)`. */
    private static function fix2(mixed $v): string
    {
        return number_format(self::cents(Js::number($v)), 2, '.', '');
    }

    /** Número como no JSON do original: inteiro quando não há fração. */
    private static function num(mixed $v): int|float
    {
        $n = Js::number($v);

        return is_float($n) && is_finite($n) && floor($n) === $n && abs($n) <= 9007199254740991 ? (int) $n : $n;
    }

    private static function liveInvoice(array $i): bool
    {
        return ! in_array($i['status'] ?? null, ['CANCELED', 'ERROR'], true);
    }

    private static function isPaid(?string $status): bool
    {
        return in_array($status, self::PAID, true);
    }

    private static function isEditable(?string $status): bool
    {
        return in_array($status, self::EDITABLE, true);
    }

    private static function label(object $gw): string
    {
        return Schemas::CHARGE_PROVIDER_LABEL[$gw->provider] ?? $gw->provider;
    }

    /** O que a interface precisa saber do provedor (sem os hosts internos). */
    private static function publicCapabilities(object $gw): array
    {
        return array_diff_key($gw->capabilities, ['slipHosts' => true]);
    }

    /** Origem da cobrança no Orvya: lançamentos/faturas são geridos pelo registro de origem. */
    private static function originOf(array $p): ?array
    {
        $ref = (string) ($p['externalReference'] ?? '');
        if (str_starts_with($ref, 'entry:')) {
            return ['kind' => 'entry', 'id' => substr($ref, 6)];
        }
        if (str_starts_with($ref, 'bill:')) {
            return ['kind' => 'bill', 'id' => substr($ref, 5)];
        }

        return null;
    }

    /** Origem da cobrança: emitida pelo Orvya (tem referência) ou fora dele, no painel/app do provedor. */
    private static function sourceOf(array $p): string
    {
        return Js::truthy($p['externalReference'] ?? null) ? 'ORVYA' : 'PROVIDER';
    }

    // ------------------------------------------------------------------ conta e cache

    /** @return array{0: FinancialAccount, 1: object} */
    private function credentialed(string $accountId): array
    {
        $account = FinancialAccount::query()->where('id', $accountId)->first();
        if (! $account) {
            throw Errors::notFound('Conta não encontrada.');
        }
        if (! $account->chargeEnabled) {
            throw Errors::rule('ACCOUNT_NOT_CREDENTIALED', 'Credencie esta conta para emitir cobranças em Financeiro › Configurações › Contas.');
        }

        return [$account, $this->charges->forAccount($account)];
    }

    private function invalidate(string $accountId): void
    {
        Redis::connection()->incr(self::chargesCacheVersionKey($accountId));
    }

    private function cached(string $accountId, string $name, bool $fresh, callable $load): mixed
    {
        $redis = Redis::connection();
        $version = $redis->get(self::chargesCacheVersionKey($accountId));
        $version = $version === false || $version === null ? '0' : (string) $version;
        $key = "asaas:charges:$accountId:$version:$name";
        if (! $fresh) {
            $hit = $redis->get($key);
            if (Js::truthy($hit)) {
                return json_decode((string) $hit, true);
            }
        }
        $value = $load();
        $redis->setex($key, self::CACHE_TTL, (string) json_encode($value, self::JSON));

        return $value;
    }

    /**
     * Efí: espelho local (ProviderCharge), sincronizado quando muda; Asaas: consulta ao provedor com cache de 60 s.
     *
     * @return list<array<string, mixed>>
     */
    private function payments(FinancialAccount $account, object $gw, array $q): array
    {
        $notDeleted = static fn (array $p) => ! Js::truthy($p['deleted'] ?? null);
        if ($this->mirror->supports($account) && ChargeGatewayUtils::hasMirror($gw)) {
            $all = [];
            foreach ($this->mirror->list($account, $q) as $r) {
                $row = array_merge((array) $r['payment'], ['contactId' => $r['contactId']]);
                if ($notDeleted($row)) {
                    $all[] = $row;
                }
            }
        } else {
            $from = $q['from'] ?? null;
            $to = $q['to'] ?? null;
            $all = $this->cached($account->id, 'payments:'.($from ?? '').':'.($to ?? ''), Js::truthy($q['fresh'] ?? null), static fn () => array_values(array_filter($gw->listPayments(['dueFrom' => $from, 'dueTo' => $to]), $notDeleted)));
        }
        $source = $q['source'] ?? null;

        return Js::truthy($source) ? array_values(array_filter($all, static fn ($p) => self::sourceOf($p) === $source)) : $all;
    }

    /**
     * NFS-e por cobrança (a mais recente ativa). Contas sem nota fiscal habilitada no Asaas não quebram a listagem.
     *
     * @return array<string, array<string, mixed>>
     */
    private function invoices(FinancialAccount $account, object $gw, bool $fresh): array
    {
        return $this->cached($account->id, 'invoices', $fresh, static function () use ($account, $gw) {
            try {
                $all = $gw->listInvoices([]);
            } catch (Throwable $e) {
                Log::debug("[TenantCharges] Notas fiscais indisponíveis na conta {$account->id}: {$e->getMessage()}");
                $all = [];
            }
            $out = [];
            foreach ($all as $i) {
                if (! Js::truthy($i['payment'] ?? null)) {
                    continue;
                }
                $cur = $out[$i['payment']] ?? null;
                if (! $cur || (self::liveInvoice($i) && ! self::liveInvoice($cur))) {
                    $out[$i['payment']] = $i;
                }
            }

            return $out;
        });
    }

    /**
     * Nome/e-mail dos clientes: primeiro pelos contatos vinculados no Orvya, depois pelo cadastro no provedor (cache de 1 dia).
     *
     * @param  list<string>  $ids
     * @return array<string, array{name: string, email: ?string, contactId: ?string}>
     */
    private function customers(FinancialAccount $account, object $gw, array $ids): array
    {
        $out = [];
        // Sem cadastro de clientes no provedor (Efí), o pagador vem na própria cobrança (view).
        if ($ids === [] || ! Js::truthy($gw->capabilities['customers'] ?? null)) {
            return $out;
        }
        $links = ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', ChargeProviderRegistry::providerOf($account))->whereIn('externalCustomerId', $ids)->get();
        $byId = $links->isNotEmpty() ? Contact::query()->whereIn('id', $links->pluck('contactId')->all())->get(['id', 'name', 'emails'])->keyBy('id') : collect();
        foreach ($links as $l) {
            $c = $byId[$l->contactId] ?? null;
            if ($c) {
                $out[$l->externalCustomerId] = ['name' => $c->name, 'email' => $c->emails[0]['address'] ?? null, 'contactId' => $c->id];
            }
        }
        $missing = array_values(array_filter($ids, static fn ($id) => ! isset($out[$id])));
        if ($missing === []) {
            return $out;
        }
        $redis = Redis::connection();
        $hashKey = "asaas:customers:{$account->id}";
        $cached = $redis->hmget($hashKey, $missing);
        $unknown = [];
        foreach ($missing as $i => $id) {
            if (Js::truthy($cached[$i] ?? null)) {
                $out[$id] = json_decode((string) $cached[$i], true);
            } else {
                $unknown[] = $id;
            }
        }
        if ($unknown === []) {
            return $out;
        }
        try {
            $found = count($unknown) <= 15
                ? array_values(array_filter(array_map($gw->getCustomer(...), $unknown), static fn ($c) => Js::truthy($c)))
                : $gw->listCustomers();
        } catch (Throwable $e) {
            Log::warning("[TenantCharges] Falha ao consultar clientes no provedor (conta {$account->id}): {$e->getMessage()}");
            $found = [];
        }
        $toCache = [];
        foreach ($found as $c) {
            $info = ['name' => $c['name'] ?? null, 'email' => $c['email'] ?? null, 'contactId' => null];
            if (in_array($c['id'], $unknown, true)) {
                $out[$c['id']] = $info;
            }
            $toCache[$c['id']] = (string) json_encode($info, self::JSON);
        }
        if ($toCache !== []) {
            $redis->hmset($hashKey, $toCache);
            $redis->expire($hashKey, 86400);
        }

        return $out;
    }

    /** @return array<string, mixed> */
    private function view(array $p, array $cus, array $inv): array
    {
        $payer = $p['payer'] ?? null;
        $c = $cus[$p['customer'] ?? ''] ?? (Js::truthy($payer) ? ['name' => $payer['name'] ?? null, 'email' => $payer['email'] ?? null, 'contactId' => $p['contactId'] ?? null] : null);
        $origin = self::originOf($p);
        $status = $p['status'] ?? null;
        $billingType = $p['billingType'] ?? null;
        $invoice = $inv[$p['id']] ?? null;
        $fine = $p['fine'] ?? null;
        $interest = $p['interest'] ?? null;
        $discount = $p['discount'] ?? null;

        return [
            'id' => $p['id'],
            'customerId' => $p['customer'] ?? null,
            'customerName' => $c['name'] ?? 'Cliente não identificado',
            'customerEmail' => $c['email'] ?? null,
            'contactId' => $c['contactId'] ?? null,
            'value' => self::fix2($p['value'] ?? 0),
            'netValue' => ($p['netValue'] ?? null) === null ? null : self::fix2($p['netValue']),
            'description' => $p['description'] ?? null,
            'billingType' => $billingType,
            'billingTypeLabel' => Schemas::CHARGE_BILLING_TYPE_LABEL[$billingType] ?? $billingType,
            'status' => $status,
            'statusLabel' => Schemas::CHARGE_STATUS_LABEL[$status] ?? $status,
            'group' => self::GROUP_OF[$status] ?? null,
            'dueDate' => $p['dueDate'] ?? null,
            'paymentDate' => $p['clientPaymentDate'] ?? $p['paymentDate'] ?? null,
            'dateCreated' => $p['dateCreated'] ?? null,
            'invoiceUrl' => $p['invoiceUrl'] ?? null,
            'bankSlipUrl' => $p['bankSlipUrl'] ?? null,
            'installment' => $p['installment'] ?? null,
            'installmentNumber' => $p['installmentNumber'] ?? null,
            'postalService' => Js::truthy($p['postalService'] ?? null),
            'fine' => Js::truthy($fine) ? ['value' => self::num($fine['value'] ?? 0), 'type' => $fine['type'] ?? 'PERCENTAGE'] : null,
            'interestPct' => Js::truthy($interest) ? self::num($interest['value'] ?? 0) : null,
            'discount' => Js::truthy($discount) ? ['value' => self::num($discount['value'] ?? 0), 'type' => $discount['type'] ?? 'PERCENTAGE', 'dueDateLimitDays' => $discount['dueDateLimitDays'] ?? 0] : null,
            'origin' => $origin['kind'] ?? null,
            'source' => self::sourceOf($p),
            'editable' => self::isEditable($status) && ! $origin,
            'removable' => self::isEditable($status),
            'printable' => Js::truthy($p['bankSlipUrl'] ?? null) && ! self::isPaid($status),
            'invoice' => Js::truthy($invoice) ? ['id' => $invoice['id'], 'status' => $invoice['status'], 'number' => $invoice['number'] ?? null, 'pdfUrl' => $invoice['pdfUrl'] ?? null] : null,
            'kind' => 'CHARGE',
            'carnet' => null,
        ];
    }

    /**
     * Efí: as parcelas de um carnê viram uma linha só (como no painel da Efí), com parcelas pagas/total, próximo
     * vencimento e valor total; o id da linha é `carnet:<id>`. Boletos e links avulsos seguem uma linha cada.
     *
     * @return list<array<string, mixed>>
     */
    private function groupCarnets(array $rows): array
    {
        $out = [];
        $carnets = [];
        foreach ($rows as $r) {
            if ($r['billingType'] === 'CARNET' && Js::truthy($r['installment'])) {
                $carnets[(string) $r['installment']][] = $r;
            } else {
                $out[] = $r;
            }
        }
        foreach ($carnets as $id => $parcels) {
            $id = (string) $id;
            usort($parcels, static fn ($a, $b) => strcmp((string) $a['dueDate'], (string) $b['dueDate']));
            $paid = count(array_filter($parcels, static fn ($r) => self::isPaid($r['status'])));
            $open = array_values(array_filter($parcels, static fn ($r) => self::isEditable($r['status'])));
            $overdue = in_array('OVERDUE', array_column($parcels, 'status'), true);
            $status = $paid === count($parcels) ? 'PAID' : ($overdue ? 'OVERDUE' : 'UP_TO_DATE');
            $first = $parcels[0];
            $description = (string) preg_replace('/^Parcela \d+ de \d+\.\s*/', '', (string) ($first['description'] ?? ''));
            $out[] = array_merge($first, [
                'id' => "carnet:$id",
                'kind' => 'CARNET',
                'carnet' => ['id' => $id, 'parcels' => count($parcels), 'paid' => $paid, 'nextDueDate' => $open[0]['dueDate'] ?? null],
                'value' => self::fix2(array_sum(array_map(static fn ($r) => Js::number($r['value']), $parcels))),
                'netValue' => null,
                'description' => $description !== '' ? $description : null,
                'status' => $status,
                'statusLabel' => Schemas::CARNET_STATUS_LABEL[$status],
                'group' => $status === 'PAID' ? 'RECEIVED' : ($overdue ? 'OVERDUE' : 'PENDING'),
                'dueDate' => $open[0]['dueDate'] ?? $parcels[count($parcels) - 1]['dueDate'],
                'paymentDate' => null,
                'installmentNumber' => null,
                'editable' => false,
                'removable' => $open !== [],
                'printable' => in_array(true, array_column($parcels, 'printable'), true),
                'invoice' => null,
            ]);
        }

        return $out;
    }

    /**
     * Ids da listagem → cobranças: `carnet:<id>` vira as parcelas em aberto do carnê.
     *
     * @return list<string>
     */
    private function expandCarnets(object $gw, array $ids): array
    {
        $out = [];
        foreach ($ids as $id) {
            if (! str_starts_with($id, 'carnet:') || ! ChargeGatewayUtils::hasDetails($gw)) {
                $out[] = $id;

                continue;
            }
            $c = $gw->carnetDetail(substr($id, 7));
            foreach ($c['parcels'] ?? [] as $p) {
                if (! Js::truthy($p['deleted'] ?? null) && self::isEditable($p['status'] ?? null)) {
                    $out[] = $p['id'];
                }
            }
        }

        return array_values(array_unique($out));
    }

    // ------------------------------------------------------------------ situação (bloco 1)

    /** @return array<string, mixed> */
    public function summary(array $q): array
    {
        [$account, $gw] = $this->credentialed($q['accountId']);
        $billingType = $q['billingType'] ?? null;
        $all = array_filter($this->payments($account, $gw, $q), static fn ($p) => ! Js::truthy($billingType) || ($p['billingType'] ?? null) === $billingType);
        $groups = [];
        $customers = [];
        foreach (Schemas::CHARGE_GROUPS as $g) {
            $groups[$g] = ['value' => 0, 'netValue' => 0, 'count' => 0];
            $customers[$g] = [];
        }
        foreach ($all as $p) {
            $g = self::GROUP_OF[$p['status'] ?? ''] ?? null;
            if ($g === null) {
                continue;
            }
            $groups[$g]['value'] += Js::number($p['value'] ?? 0);
            $groups[$g]['netValue'] += Js::number($p['netValue'] ?? $p['value'] ?? 0);
            $groups[$g]['count']++;
            $customers[$g][(string) ($p['customer'] ?? '')] = true;
        }
        $total = array_sum(array_column($groups, 'value'));
        $out = [];
        foreach (Schemas::CHARGE_GROUPS as $g) {
            $out[$g] = ['value' => self::fix2($groups[$g]['value']), 'netValue' => self::fix2($groups[$g]['netValue']), 'count' => $groups[$g]['count'], 'customers' => count($customers[$g]), 'share' => $total > 0 ? self::num($groups[$g]['value'] / $total) : 0];
        }

        return [
            'accountId' => $account->id,
            'provider' => ChargeProviderRegistry::providerOf($account),
            'environment' => $account->chargeEnvironment,
            'capabilities' => self::publicCapabilities($gw),
            'total' => self::fix2($total),
            'groups' => $out,
        ];
    }

    // ------------------------------------------------------------------ listagem (bloco 2)

    /** @return array{rows: list<array<string, mixed>>, existing: int} */
    private function rows(array $q): array
    {
        [$account, $gw] = $this->credentialed($q['accountId']);
        $all = $this->payments($account, $gw, $q);
        $cus = $this->customers($account, $gw, array_values(array_unique(array_map(static fn ($p) => $p['customer'] ?? '', $all))));
        $inv = $this->invoices($account, $gw, Js::truthy($q['fresh'] ?? null));
        $term = Js::truthy($q['q'] ?? null) ? self::norm($q['q']) : null;
        $views = array_map(fn ($p) => $this->view($p, $cus, $inv), $all);
        $grouped = $gw->provider === 'EFI' ? $this->groupCarnets($views) : $views;
        // Linhas existentes no período (na Efí, o carnê conta como uma).
        $existing = count($grouped);
        $billingType = $q['billingType'] ?? null;
        $status = $q['status'] ?? null;
        $rows = array_values(array_filter($grouped, static function ($r) use ($billingType, $status, $term) {
            if (Js::truthy($billingType) && $r['billingType'] !== $billingType) {
                return false;
            }
            if (Js::truthy($status) && ($status === 'OTHER' ? Js::truthy($r['group']) : $r['group'] !== $status)) {
                return false;
            }
            if ($term === null) {
                return true;
            }
            foreach ([$r['customerName'], $r['customerEmail'], $r['description']] as $v) {
                if (Js::truthy($v) && str_contains(self::norm((string) $v), $term)) {
                    return true;
                }
            }

            return false;
        }));
        $dir = ($q['dir'] ?? 'desc') === 'asc' ? 1 : -1;
        $key = match ($q['sort'] ?? 'dueDate') {
            'name' => static fn ($r) => self::norm((string) $r['customerName']),
            'value' => static fn ($r) => Js::number($r['value']),
            'description' => static fn ($r) => self::norm((string) ($r['description'] ?? '')),
            'billingType' => static fn ($r) => (string) $r['billingTypeLabel'],
            'created' => static fn ($r) => (string) ($r['dateCreated'] ?? ''),
            default => static fn ($r) => (string) $r['dueDate'],
        };
        $collator = new Collator('en');
        usort($rows, static function ($a, $b) use ($key, $dir, $collator) {
            $x = $key($a);
            $y = $key($b);
            $c = is_string($x) ? strcmp($x, (string) $y) : $x <=> $y;

            return ($c !== 0 ? $c : (int) $collator->compare((string) $a['id'], (string) $b['id'])) * $dir;
        });

        return ['rows' => $rows, 'existing' => $existing];
    }

    /** @return array<string, mixed> */
    public function list(array $q): array
    {
        ['rows' => $rows, 'existing' => $existing] = $this->rows($q);
        $start = ($q['page'] - 1) * $q['pageSize'];

        return [
            'items' => array_slice($rows, $start, $q['pageSize']),
            'total' => count($rows),
            'totalValue' => self::fix2(array_sum(array_map(static fn ($r) => Js::number($r['value']), $rows))),
            'existing' => $existing,
            'page' => $q['page'],
            'pageSize' => $q['pageSize'],
        ];
    }

    public function exportCsv(array $q): string
    {
        $rows = $this->rows($q)['rows'];
        $esc = static function (mixed $v): string {
            $s = $v === null ? '' : (string) $v;
            // Evita fórmulas ao abrir no Excel (CSV injection).
            $safe = preg_match('/^[=+\-@\t\r]/', $s) ? "'$s" : $s;

            return preg_match('/[";\n\r]/', $safe) ? '"'.str_replace('"', '""', $safe).'"' : $safe;
        };
        $br = static fn (?string $iso) => Js::truthy($iso) ? substr($iso, 8, 2).'/'.substr($iso, 5, 2).'/'.substr($iso, 0, 4) : '';
        $num = static fn (?string $v) => $v === null ? '' : str_replace('.', ',', $v);
        $header = ['Cliente', 'E-mail', 'Valor', 'Valor líquido', 'Descrição', 'Forma de pagamento', 'Vencimento', 'Pagamento', 'Situação', 'Parcela', 'Nota fiscal', 'Link da fatura', 'Identificador no provedor'];
        $lines = [implode(';', $header)];
        foreach ($rows as $r) {
            $lines[] = implode(';', array_map($esc, [
                $r['customerName'], $r['customerEmail'], $num($r['value']), $num($r['netValue']), $r['description'], $r['billingTypeLabel'], $br($r['dueDate']), $br($r['paymentDate']), $r['statusLabel'],
                $r['installmentNumber'] ?? '', $r['invoice'] ? ($r['invoice']['number'] ?? $r['invoice']['status']) : '', $r['invoiceUrl'], $r['id'],
            ]));
        }

        return "\u{FEFF}".implode("\r\n", $lines);
    }

    // ------------------------------------------------------------------ emissão, edição e remoção

    /** @return array{fine: array<string, mixed>, interest: array<string, mixed>, discount: array<string, mixed>} */
    private function adjustments(array $input): array
    {
        return [
            'interest' => ['value' => $input['interestPct']],
            'fine' => ['value' => $input['fine']['value'], 'type' => $input['fine']['type']],
            'discount' => ['value' => $input['discount']['value'], 'type' => $input['discount']['type'], 'dueDateLimitDays' => $input['discount']['dueDateLimitDays']],
        ];
    }

    /** Recursos que o provedor da conta não oferece são recusados antes de qualquer chamada. */
    private function requireSupported(object $gw, array $input): void
    {
        $c = $gw->capabilities;
        $label = self::label($gw);
        if (! in_array($input['billingType'], $c['billingTypes'], true)) {
            throw Errors::field('billingType', "Forma de pagamento não disponível nas cobranças do $label.");
        }
        if ($input['installmentCount'] > 1 && ! Js::truthy($c['installments'])) {
            throw Errors::field('installmentCount', "O parcelamento não está disponível nas cobranças do $label.");
        }
        if ($input['installmentCount'] > 1 && Js::truthy($c['installmentBillingTypes']) && ! in_array($input['billingType'], $c['installmentBillingTypes'], true)) {
            $types = implode(' ou ', array_map(static fn ($t) => isset(Schemas::CHARGE_BILLING_TYPE_LABEL[$t]) ? mb_strtolower(Schemas::CHARGE_BILLING_TYPE_LABEL[$t]) : $t, $c['installmentBillingTypes']));
            throw Errors::field('installmentCount', "No $label, o parcelamento é feito pelo $types.");
        }
        if ($input['billingType'] === 'CARNET' && $input['discount']['value'] > 0) {
            throw Errors::field('discount', 'O carnê não aceita desconto.');
        }
        if ($input['fine']['type'] === 'FIXED' && $input['fine']['value'] > 0 && ! Js::truthy($c['fixedFine'])) {
            throw Errors::field('fine', "No $label, a multa é somente percentual.");
        }
        if ($input['postalService'] && ! Js::truthy($c['postalService'])) {
            throw Errors::field('postalService', "O envio pelos Correios não está disponível no $label.");
        }
    }

    /** Alterações fora dos campos editáveis do provedor (na Efí, só o vencimento) são recusadas. */
    private function requireEditable(object $gw, array $p, array $input): void
    {
        $allowed = $gw->capabilities['editableFields'];
        $changed = [
            'value' => self::cents(Js::number($input['value'])) !== self::cents(Js::number($p['value'] ?? 0)),
            'billingType' => $input['billingType'] !== ($p['billingType'] ?? null),
            'description' => ($input['description'] ?? '') !== ($p['description'] ?? ''),
            'postalService' => Js::truthy($input['postalService']) !== Js::truthy($p['postalService'] ?? null),
        ];
        $blocked = [];
        foreach ($changed as $field => $diff) {
            if ($diff && ! in_array($field, $allowed, true)) {
                $blocked[] = $field;
            }
        }
        if ($blocked !== []) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'No '.self::label($gw).', só é possível alterar o vencimento de uma cobrança emitida.', ['fields' => $blocked]);
        }
    }

    private function requireInvoices(object $gw): void
    {
        if (! Js::truthy($gw->capabilities['invoices'] ?? null)) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'A nota fiscal (NFS-e) não está disponível nas cobranças do '.self::label($gw).'.');
        }
    }

    /** @return array<string, mixed> */
    public function create(array $input): array
    {
        [$account, $gw] = $this->credentialed($input['accountId']);
        if (! $account->isActive) {
            throw Errors::field('accountId', 'Conta inativa');
        }
        if (strcmp($input['dueDate'], self::todaySP()) < 0) {
            throw Errors::field('dueDate', 'A data de vencimento deve ser hoje ou futura.');
        }
        $contact = Contact::query()->where('id', $input['contactId'])->whereNull('deletedAt')->first();
        if (! $contact) {
            throw Errors::field('contactId', 'Cliente não encontrado.');
        }
        $this->requireSupported($gw, $input);
        ['customer' => $customer, 'payer' => $payer] = $this->tenantAsaas->customerFor($account, $gw, $contact);
        $value = Js::number($input['value']);
        $externalReference = 'charge:'.Str::uuid();
        $payment = $gw->createPayment(array_merge(
            ['customer' => $customer, 'payer' => $payer, 'billingType' => $input['billingType'], 'dueDate' => $input['dueDate']],
            ($input['description'] ?? null) !== null ? ['description' => $input['description']] : [],
            ['externalReference' => $externalReference, 'postalService' => $input['postalService']],
            $this->adjustments($input),
            $input['installmentCount'] > 1 ? ['installmentCount' => $input['installmentCount'], 'totalValue' => $value] : ['value' => $value],
        ));
        $this->invalidate($account->id);
        $this->audit->log([
            'action' => 'financial.charge.create',
            'entity' => 'Charge',
            'entityId' => $payment['id'],
            'after' => ['accountId' => $account->id, 'contactId' => $contact->id, 'billingType' => $input['billingType'], 'value' => $value, 'dueDate' => $input['dueDate'], 'installmentCount' => $input['installmentCount'], 'externalReference' => $externalReference],
        ]);
        $cus = [$customer => ['name' => $contact->name, 'email' => $contact->emails[0]['address'] ?? null, 'contactId' => $contact->id]];

        return $this->view($payment, $cus, []);
    }

    private function payment(object $gw, string $id): array
    {
        $p = $gw->getPayment($id);
        if (! $p || Js::truthy($p['deleted'] ?? null)) {
            throw Errors::notFound('Cobrança não encontrada no provedor da conta.');
        }

        return $p;
    }

    /** @return array<string, mixed> */
    public function update(string $id, array $input): array
    {
        [$account, $gw] = $this->credentialed($input['accountId']);
        $p = $this->payment($gw, $id);
        if (self::originOf($p)) {
            throw Errors::rule('CHARGE_LINKED', 'Esta cobrança foi gerada por um lançamento ou fatura do Orvya. Altere-a pelo registro de origem.');
        }
        if (! self::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ser alteradas.');
        }
        if (strcmp($input['dueDate'], self::todaySP()) < 0 && $input['dueDate'] !== ($p['dueDate'] ?? null)) {
            throw Errors::field('dueDate', 'A data de vencimento deve ser hoje ou futura.');
        }
        $this->requireEditable($gw, $p, $input);
        // Provedores que só alteram o vencimento (Efí) recebem a data apenas quando ela muda.
        $fullUpdate = in_array('value', $gw->capabilities['editableFields'], true);
        $updated = $gw->updatePayment($id, array_merge(
            ['billingType' => $input['billingType'], 'value' => Js::number($input['value'])],
            $fullUpdate || $input['dueDate'] !== ($p['dueDate'] ?? null) ? ['dueDate' => $input['dueDate']] : [],
            ['description' => $input['description'] ?? '', 'postalService' => $input['postalService']],
            $this->adjustments($input),
        ));
        $this->invalidate($account->id);
        $this->audit->log([
            'action' => 'financial.charge.update',
            'entity' => 'Charge',
            'entityId' => $id,
            'before' => ['value' => $p['value'] ?? null, 'dueDate' => $p['dueDate'] ?? null, 'billingType' => $p['billingType'] ?? null, 'description' => $p['description'] ?? null],
            'after' => ['value' => Js::number($input['value']), 'dueDate' => $input['dueDate'], 'billingType' => $input['billingType'], 'description' => $input['description'] ?? null],
        ]);
        $cus = $this->customers($account, $gw, [$updated['customer'] ?? '']);
        $inv = $this->invoices($account, $gw, false);

        return $this->view($updated, $cus, $inv);
    }

    private function removeOne(FinancialAccount $account, object $gw, string $id): void
    {
        $p = $this->payment($gw, $id);
        if (self::isPaid($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_ALREADY_PAID', 'A cobrança já foi paga e não pode ser removida.');
        }
        if (! self::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_REMOVABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ser removidas.');
        }
        $origin = self::originOf($p);
        // Cobrança de lançamento/fatura: o cancelamento também atualiza o registro de origem.
        if ($origin) {
            try {
                $this->tenantAsaas->cancelCharge($origin['kind'], $origin['id']);
            } catch (AppError $e) {
                if ($e->status !== 404) {
                    throw $e;
                }
                $gw->deletePayment($id);
            }
        } else {
            $gw->deletePayment($id);
        }
        $this->audit->log(['action' => 'financial.charge.remove', 'entity' => 'Charge', 'entityId' => $id, 'before' => ['accountId' => $account->id, 'value' => $p['value'] ?? null, 'dueDate' => $p['dueDate'] ?? null, 'status' => $p['status'] ?? null, 'origin' => $origin['kind'] ?? null]]);
    }

    public function remove(string $id, string $accountId): void
    {
        [$account, $gw] = $this->credentialed($accountId);
        try {
            if (str_starts_with($id, 'carnet:')) {
                $this->cancelCarnetOf($account, $gw, substr($id, 7));

                return;
            }
            $this->removeOne($account, $gw, $id);
        } finally {
            $this->invalidate($account->id);
        }
    }

    /** @return array{removed: int, failed: list<array{id: string, message: string}>} */
    public function removeMany(string $accountId, array $ids): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $failed = [];
        $removed = 0;
        foreach (array_values(array_unique($ids)) as $id) {
            try {
                if (str_starts_with($id, 'carnet:')) {
                    $this->cancelCarnetOf($account, $gw, substr($id, 7));
                } else {
                    $this->removeOne($account, $gw, $id);
                }
                $removed++;
            } catch (Throwable $e) {
                $failed[] = ['id' => $id, 'message' => $e->getMessage()];
            }
        }
        $this->invalidate($account->id);

        return ['removed' => $removed, 'failed' => $failed];
    }

    // ------------------------------------------------------------------ nota fiscal (NFS-e)

    /** @return array<string, mixed> */
    public function invoice(string $id, string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $this->requireInvoices($gw);
        $p = $this->payment($gw, $id);
        try {
            $list = $gw->listInvoices(['payment' => $id]);
        } catch (Throwable $e) {
            throw Errors::rule('ASAAS_INVOICES_UNAVAILABLE', "Notas fiscais indisponíveis nesta conta do provedor: {$e->getMessage()}");
        }
        $current = null;
        foreach ($list as $i) {
            if (self::liveInvoice($i)) {
                $current = $i;
                break;
            }
        }
        $current ??= $list[0] ?? null;
        $cus = $this->customers($account, $gw, [$p['customer'] ?? '']);

        return [
            'invoice' => $current ? ['id' => $current['id'], 'status' => $current['status'], 'statusDescription' => $current['statusDescription'] ?? null, 'number' => $current['number'] ?? null, 'pdfUrl' => $current['pdfUrl'] ?? null, 'xmlUrl' => $current['xmlUrl'] ?? null, 'effectiveDate' => $current['effectiveDate'] ?? null, 'value' => $current['value'] ?? null] : null,
            'canIssue' => ! $current || ! self::liveInvoice($current),
            'defaults' => ['serviceDescription' => $p['description'] ?? '', 'value' => self::fix2($p['value'] ?? 0), 'effectiveDate' => self::todaySP(), 'customerName' => $cus[$p['customer'] ?? '']['name'] ?? $p['payer']['name'] ?? null],
        ];
    }

    /** @return array<string, mixed> */
    public function issueInvoice(string $id, array $input): array
    {
        [$account, $gw] = $this->credentialed($input['accountId']);
        $this->requireInvoices($gw);
        $p = $this->payment($gw, $id);
        if (in_array($p['status'] ?? null, ['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS'], true)) {
            throw Errors::conflict('CHARGE_REFUNDED', 'Cobranças estornadas não podem receber nota fiscal.');
        }
        try {
            $existing = $gw->listInvoices(['payment' => $id]);
        } catch (Throwable) {
            $existing = [];
        }
        foreach ($existing as $i) {
            if (self::liveInvoice($i)) {
                throw Errors::conflict('INVOICE_ALREADY_EXISTS', 'Já existe uma nota fiscal para esta cobrança.');
            }
        }
        if (strcmp($input['effectiveDate'], self::todaySP()) < 0) {
            throw Errors::field('effectiveDate', 'A data de emissão deve ser hoje ou futura.');
        }
        if (Js::number($input['deductions']) >= Js::number($input['value'])) {
            throw Errors::field('deductions', 'As deduções devem ser menores que o valor da nota.');
        }
        $invoice = $gw->createInvoice([
            'payment' => $id,
            'serviceDescription' => $input['serviceDescription'],
            'observations' => $input['observations'],
            'externalReference' => "invoice:$id:".Str::uuid(),
            'value' => Js::number($input['value']),
            'deductions' => Js::number($input['deductions']),
            'effectiveDate' => $input['effectiveDate'],
            'municipalServiceId' => $input['municipalServiceId'] ?? null,
            'municipalServiceCode' => $input['municipalServiceCode'] ?? null,
            'municipalServiceName' => $input['municipalServiceName'],
            'taxes' => $input['taxes'],
        ]);
        $this->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.invoice', 'entity' => 'Charge', 'entityId' => $id, 'after' => ['invoiceId' => $invoice['id'], 'status' => $invoice['status'] ?? null, 'value' => Js::number($input['value']), 'effectiveDate' => $input['effectiveDate']]]);

        return ['id' => $invoice['id'], 'status' => $invoice['status'] ?? null, 'number' => $invoice['number'] ?? null, 'pdfUrl' => $invoice['pdfUrl'] ?? null];
    }

    /** @return list<array<string, mixed>> */
    public function municipalServices(string $accountId, string $q): array
    {
        [, $gw] = $this->credentialed($accountId);
        $this->requireInvoices($gw);
        try {
            return $gw->municipalServices($q);
        } catch (Throwable $e) {
            throw Errors::rule('ASAAS_FISCAL_INFO_MISSING', "Não foi possível consultar os serviços municipais no provedor. Verifique as informações fiscais da conta. ({$e->getMessage()})");
        }
    }

    // ------------------------------------------------------------------ espelho local (Efí)

    /**
     * Situação da sincronização das cobranças da conta (contas sem espelho: `supported: false`).
     *
     * @return array<string, mixed>
     */
    public function syncStatus(string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        if (! $this->mirror->supports($account) || ! ChargeGatewayUtils::hasMirror($gw)) {
            return ['supported' => false, 'syncedAt' => null, 'from' => null, 'external' => 0];
        }

        return array_merge(['supported' => true], $this->mirror->status($account));
    }

    /**
     * "Sincronizar": lista agora no provedor as cobranças dos últimos 500 dias e atualiza o espelho.
     *
     * @return array<string, mixed>
     */
    public function sync(string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        if (! $this->mirror->supports($account) || ! ChargeGatewayUtils::hasMirror($gw)) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'A sincronização não está disponível nas cobranças do '.self::label($gw).'.');
        }
        $r = $this->mirror->sync($account, ProviderChargeMirrorService::FULL_SYNC_DAYS);
        $this->audit->log(['action' => 'financial.charge.sync', 'entity' => 'FinancialAccount', 'entityId' => $account->id, 'after' => ['listed' => $r['listed'] ?? null, 'written' => $r['written'] ?? null]]);
        $fresh = FinancialAccount::query()->where('id', $account->id)->first();

        return array_merge(['supported' => true], $r, $this->mirror->status($fresh ?? $account));
    }

    /**
     * Vincula uma cobrança emitida fora do Orvya a um lançamento de entrada da mesma conta.
     *
     * @return array<string, mixed>
     */
    public function linkEntry(string $id, array $input): array
    {
        [$account, $gw] = $this->credentialed($input['accountId']);
        $p = $this->payment($gw, $id);
        if (Js::truthy($p['externalReference'] ?? null)) {
            throw Errors::conflict('CHARGE_ALREADY_LINKED', 'Esta cobrança já pertence a um registro do Orvya.');
        }
        if (! self::isEditable($p['status'] ?? null) && ! self::isPaid($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças em aberto, vencidas ou pagas podem ser vinculadas.');
        }
        $charge = $this->tenantAsaas->adoptCharge($input['entryId'], $account, $gw, $p);
        $this->invalidate($account->id);

        return $charge;
    }

    // ------------------------------------------------------------------ vínculo com o cadastro de contatos

    /**
     * Pagador e vínculo atual de uma cobrança (ou de um carnê, `carnet:<id>`). Na Efí vem do espelho, com o pagador e o
     * CPF/CNPJ na própria cobrança; no Asaas, do cliente do provedor.
     *
     * @return array{mirror: bool, externalId: ?string, carnetId: ?string, customerId: ?string, contactId: ?string, payer: array{name: ?string, document: ?string, email: ?string}}
     */
    private function chargeTarget(FinancialAccount $account, object $gw, string $id): array
    {
        if ($this->mirror->supports($account)) {
            $carnetId = str_starts_with($id, 'carnet:') ? substr($id, 7) : null;
            $row = ProviderCharge::query()->where('accountId', $account->id)->where($carnetId !== null ? 'carnetId' : 'externalId', $carnetId ?? $id)
                ->orderBy('dueDate')->first(['externalId', 'carnetId', 'contactId', 'payerName', 'payerDocument', 'payment']);
            if (! $row) {
                throw Errors::notFound('Cobrança não encontrada. Sincronize as cobranças e tente de novo.');
            }
            $payment = (array) $row->payment;
            $payer = (array) ($payment['payer'] ?? []);
            $document = Validators::onlyDigits((string) ($row->payerDocument ?? $payer['document'] ?? $payment['customer'] ?? ''));

            return [
                'mirror' => true, 'externalId' => $carnetId === null ? $id : null, 'carnetId' => $carnetId, 'customerId' => null, 'contactId' => $row->contactId,
                'payer' => ['name' => $row->payerName ?? ($payer['name'] ?? null), 'document' => $document !== '' ? $document : null, 'email' => $payer['email'] ?? null],
            ];
        }
        $p = $this->payment($gw, $id);
        $customerId = Js::truthy($p['customer'] ?? null) ? (string) $p['customer'] : null;
        if ($customerId === null) {
            throw Errors::rule('CHARGE_WITHOUT_CUSTOMER', 'A cobrança não tem cliente no '.self::label($gw).'.');
        }
        try {
            $customer = (array) ($gw->getCustomer($customerId) ?? []);
        } catch (Throwable $e) {
            Log::warning("[TenantCharges] Cliente $customerId não consultado no provedor (conta {$account->id}): {$e->getMessage()}");
            $customer = [];
        }
        $document = Validators::onlyDigits((string) ($customer['cpfCnpj'] ?? ''));
        $contactId = ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', ChargeProviderRegistry::providerOf($account))
            ->where('externalCustomerId', $customerId)->orderBy('createdAt')->value('contactId');

        return [
            'mirror' => false, 'externalId' => $id, 'carnetId' => null, 'customerId' => $customerId, 'contactId' => $contactId,
            'payer' => ['name' => $customer['name'] ?? null, 'document' => $document !== '' ? $document : null, 'email' => $customer['email'] ?? null],
        ];
    }

    /** @return list<array{id: string, name: string, kind: string, email: ?string}> */
    private function contactsWithDocument(string $document): array
    {
        return Contact::query()->whereNull('deletedAt')
            ->where(static fn ($w) => $w->whereRaw("regexp_replace(coalesce(documents->>'cpf', ''), '\\D', '', 'g') = ?", [$document])
                ->orWhereRaw("regexp_replace(coalesce(documents->>'cnpj', ''), '\\D', '', 'g') = ?", [$document]))
            ->orderBy('createdAt')->limit(20)->get(['id', 'name', 'kind', 'emails'])
            ->map(static fn (Contact $c) => ['id' => $c->id, 'name' => $c->name, 'kind' => $c->kind, 'email' => $c->emails[0]['address'] ?? null])->values()->all();
    }

    /**
     * Pagador da cobrança e os contatos com o mesmo CPF/CNPJ. Mais de um é duplicidade (o espelho da Efí não vincula
     * sozinho nesse caso e a tela oferece mesclar); nenhum, cadastrar o contato com os dados do pagador.
     *
     * @return array<string, mixed>
     */
    public function contactCandidates(string $id, string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $t = $this->chargeTarget($account, $gw, $id);
        $linked = Js::truthy($t['contactId']) ? Contact::query()->where('id', $t['contactId'])->whereNull('deletedAt')->first(['id', 'name']) : null;
        $candidates = $t['payer']['document'] !== null ? $this->contactsWithDocument($t['payer']['document']) : [];

        return ['payer' => $t['payer'], 'linked' => $linked ? ['id' => $linked->id, 'name' => $linked->name] : null, 'candidates' => $candidates, 'duplicate' => count($candidates) > 1];
    }

    /** @return array{contact: array{id: string, name: string}, linked: int} */
    public function linkContact(string $id, array $input): array
    {
        [$account, $gw] = $this->credentialed($input['accountId']);
        $contact = Contact::query()->where('id', $input['contactId'])->whereNull('deletedAt')->first(['id', 'name']);
        if (! $contact) {
            throw Errors::field('contactId', 'Contato não encontrado.');
        }

        return $this->attachContact($account, $gw, $id, $this->chargeTarget($account, $gw, $id), $contact);
    }

    /**
     * Cadastra o contato com os dados do pagador (nome, CPF ou CNPJ e e-mail) e vincula a cobrança. Recusa quando já
     * existe contato com o documento, para não criar duplicidade.
     *
     * @return array{contact: array{id: string, name: string}, linked: int, created: bool}
     */
    public function createContact(string $id, string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $t = $this->chargeTarget($account, $gw, $id);
        ['name' => $name, 'document' => $document, 'email' => $email] = $t['payer'];
        if (! Js::truthy($name)) {
            throw Errors::rule('CHARGE_PAYER_UNKNOWN', 'A cobrança não traz o nome do pagador para cadastrar o contato.');
        }
        if ($document !== null && $this->contactsWithDocument($document) !== []) {
            throw Errors::conflict('CONTACT_DOCUMENT_EXISTS', 'Já existe contato com este CPF/CNPJ: vincule a cobrança a ele.');
        }
        $company = $document !== null && strlen($document) === 14;
        $input = ContactSchemas::contact()->parse([
            'kind' => $company ? 'COMPANY' : 'PERSON', 'isClient' => true, 'name' => mb_substr((string) $name, 0, 200),
            'documents' => $document === null ? [] : [$company ? 'cnpj' : 'cpf' => $document],
            'emails' => Js::truthy($email) && filter_var($email, FILTER_VALIDATE_EMAIL) ? [['type' => 'BUSINESS', 'address' => (string) $email]] : [],
        ]);
        $created = app(ContactsService::class)->create($input);
        $contact = Contact::query()->findOrFail($created['id']);

        return $this->attachContact($account, $gw, $id, $t, $contact) + ['created' => true];
    }

    /**
     * Na Efí, a cobrança (ou o carnê) e as demais do mesmo pagador ainda sem contato passam ao contato, e a escolha fica
     * lembrada pelo CPF/CNPJ para as próximas. No Asaas, o vínculo é do cliente do provedor: todas as cobranças dele.
     *
     * @param  array<string, mixed>  $t
     * @return array{contact: array{id: string, name: string}, linked: int}
     */
    private function attachContact(FinancialAccount $account, object $gw, string $id, array $t, Contact $contact): array
    {
        $provider = ChargeProviderRegistry::providerOf($account);
        $document = $t['payer']['document'];
        if ($t['mirror']) {
            $rows = ProviderCharge::query()->where('accountId', $account->id);
            $linked = (clone $rows)->where($t['carnetId'] !== null ? 'carnetId' : 'externalId', $t['carnetId'] ?? $t['externalId'])->update(['contactId' => $contact->id]);
            if ($document !== null) {
                $linked += (clone $rows)->whereNull('contactId')->whereRaw("regexp_replace(coalesce(\"payerDocument\", ''), '\\D', '', 'g') = ?", [$document])->update(['contactId' => $contact->id]);
                $this->rememberCustomer($account, $provider, $document, $contact->id);
            }
        } else {
            $own = ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', $provider)->where('contactId', $contact->id)->first();
            if ($own && $own->externalCustomerId !== $t['customerId']) {
                $label = self::label($gw);
                throw Errors::conflict('CHARGE_CONTACT_HAS_CUSTOMER', "Este contato já corresponde a outro cliente desta conta no {$label}. Cada contato fica com um único cliente por conta: unifique os clientes no {$label} ou escolha outro contato.");
            }
            $this->rememberCustomer($account, $provider, (string) $t['customerId'], $contact->id);
            $linked = count(array_filter($this->payments($account, $gw, []), static fn ($p) => ($p['customer'] ?? null) === $t['customerId']));
        }
        $this->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.contact', 'entity' => 'FinancialAccount', 'entityId' => $account->id, 'before' => ['chargeId' => $id, 'contactId' => $t['contactId']], 'after' => ['contactId' => $contact->id, 'linked' => $linked]]);

        return ['contact' => ['id' => $contact->id, 'name' => $contact->name], 'linked' => $linked];
    }

    /**
     * Um contato por cliente do provedor em cada conta (no Asaas, o id do cliente; na Efí, o CPF/CNPJ do pagador). O
     * contato que já tem cliente na conta mantém o dele, como na mesclagem de contatos.
     */
    private function rememberCustomer(FinancialAccount $account, string $provider, string $customer, string $contactId): void
    {
        ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', $provider)->where('externalCustomerId', $customer)->where('contactId', '!=', $contactId)->delete();
        if (! ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', $provider)->where('contactId', $contactId)->exists()) {
            ProviderCustomerLink::upsertOne(['accountId' => $account->id, 'provider' => $provider, 'contactId' => $contactId], ['tenantId' => Ctx::tenantId(), 'externalCustomerId' => $customer]);
        }
    }

    /**
     * Cobranças do contato em todas as contas credenciadas (aba Cobranças do cadastro), da emissão mais recente para a
     * mais antiga. Uma conta com falha no provedor não derruba as demais: ela volta com `error`.
     *
     * @return array{items: list<array<string, mixed>>, accounts: list<array<string, mixed>>}
     */
    public function byContact(string $contactId): array
    {
        if (! Contact::query()->where('id', $contactId)->whereNull('deletedAt')->exists()) {
            throw Errors::notFound('Contato não encontrado.');
        }
        $items = [];
        $accounts = [];
        foreach (FinancialAccount::query()->where('chargeEnabled', true)->orderBy('name')->get() as $account) {
            $info = ['id' => $account->id, 'name' => $account->name, 'provider' => ChargeProviderRegistry::providerOf($account)];
            try {
                foreach ($this->rows(['accountId' => $account->id, 'sort' => 'created', 'dir' => 'desc'])['rows'] as $r) {
                    if (($r['contactId'] ?? null) === $contactId) {
                        $items[] = $r + ['accountId' => $account->id, 'accountName' => $account->name];
                    }
                }
            } catch (Throwable $e) {
                Log::warning("[TenantCharges] Cobranças do contato $contactId não consultadas na conta {$account->id}: {$e->getMessage()}");
                $info['error'] = 'Não foi possível consultar as cobranças desta conta agora.';
            }
            $accounts[] = $info;
        }
        usort($items, static fn ($a, $b) => strcmp((string) ($b['dateCreated'] ?? ''), (string) ($a['dateCreated'] ?? '')));

        return ['items' => $items, 'accounts' => $accounts];
    }

    // ------------------------------------------------------------------ detalhe e ações do painel do provedor (Efí)

    private function withDetails(object $gw): object
    {
        if (! ChargeGatewayUtils::hasDetails($gw)) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'O detalhamento não está disponível nas cobranças do '.self::label($gw).'.');
        }

        return $gw;
    }

    /**
     * Boleto, link ou parcela de carnê: dados da cobrança e do cliente, histórico, itens e links do provedor.
     *
     * @return array<string, mixed>
     */
    public function detail(string $id, string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $d = $this->withDetails($gw)->chargeDetail($id);
        if (! $d || (Js::truthy($d['payment']['deleted'] ?? null) && ($d['history'] ?? []) === [])) {
            throw Errors::notFound('Cobrança não encontrada no provedor da conta.');
        }
        $cus = $this->customers($account, $gw, [$d['payment']['customer'] ?? '']);

        return ['provider' => $gw->provider, 'charge' => $this->view($d['payment'], $cus, []), 'customer' => $d['customer'] ?? null, 'history' => $d['history'] ?? null, 'items' => $d['items'] ?? null, 'links' => $d['links'] ?? null, 'carnet' => $d['carnet'] ?? null, 'createdAt' => $d['createdAt'] ?? null];
    }

    /**
     * Carnê: parcelas, totais, cliente, histórico e itens.
     *
     * @return array<string, mixed>
     */
    public function carnet(string $carnetId, string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $c = $this->withDetails($gw)->carnetDetail($carnetId);
        if (! $c) {
            throw Errors::notFound('Carnê não encontrado no provedor da conta.');
        }
        $source = $c['parcels'] ?? [];
        $deleted = [];
        foreach ($source as $x) {
            $deleted[(string) $x['id']] ??= Js::truthy($x['deleted'] ?? null);
        }
        $cus = $this->customers($account, $gw, array_values(array_unique(array_map(static fn ($p) => $p['customer'] ?? '', $source))));
        $parcels = array_map(fn ($p) => array_merge($this->view($p, $cus, []), ['links' => $p['links'] ?? null]), $source);
        $live = array_values(array_filter($parcels, static fn ($p) => ! ($deleted[(string) $p['id']] ?? false)));
        $open = array_values(array_filter($live, static fn ($p) => self::isEditable($p['status'])));
        usort($open, static fn ($a, $b) => strcmp((string) $a['dueDate'], (string) $b['dueDate']));
        $paid = count(array_filter($live, static fn ($p) => self::isPaid($p['status'])));
        $status = ($c['status'] ?? null) === 'canceled' || $live === [] ? 'CANCELED' : ($paid === count($live) ? 'PAID' : (in_array('OVERDUE', array_column($live, 'status'), true) ? 'OVERDUE' : 'UP_TO_DATE'));

        return [
            'provider' => $gw->provider, 'id' => $c['id'], 'status' => $status, 'statusLabel' => Schemas::CARNET_STATUS_LABEL[$status], 'value' => self::fix2($c['value'] ?? 0), 'createdAt' => $c['createdAt'] ?? null,
            'parcelsCount' => count($parcels), 'paid' => $paid, 'nextDueDate' => $open[0]['dueDate'] ?? null, 'customer' => $c['customer'] ?? null, 'history' => $c['history'] ?? null, 'items' => $c['items'] ?? null, 'links' => $c['links'] ?? null,
            'parcels' => array_map(static fn ($p) => array_merge($p, ['canceled' => $deleted[(string) $p['id']] ?? false]), $parcels),
        ];
    }

    /**
     * Marcar como pago (baixa manual no provedor); lançamentos/faturas de origem recebem a baixa pelo pipeline.
     *
     * @return array<string, mixed>
     */
    public function settle(string $id, string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $p = $this->payment($gw, $id);
        if (! self::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ser marcadas como pagas.');
        }
        $this->withDetails($gw)->settle($id);
        $after = $gw->getPayment($id);
        if ($after) {
            $this->tenantAsaas->ingestRemoteState($account, $gw->provider, $after, ['eventId' => "settle_$id"]);
        }
        $this->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.settle', 'entity' => 'Charge', 'entityId' => $id, 'before' => ['status' => $p['status'] ?? null], 'after' => ['status' => $after['status'] ?? null]]);

        return $this->detail($id, $accountId);
    }

    /**
     * Novo vencimento de uma cobrança ou parcela (a Efí exige data posterior a hoje).
     *
     * @return array<string, mixed>
     */
    public function changeDueDate(string $id, array $input): array
    {
        [$account, $gw] = $this->credentialed($input['accountId']);
        $p = $this->payment($gw, $id);
        if (! self::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ter o vencimento alterado.');
        }
        if (strcmp($input['dueDate'], self::todaySP()) <= 0) {
            throw Errors::field('dueDate', 'O novo vencimento deve ser posterior a hoje.');
        }
        $gw->updatePayment($id, ['dueDate' => $input['dueDate']]);
        $this->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.dueDate', 'entity' => 'Charge', 'entityId' => $id, 'before' => ['dueDate' => $p['dueDate'] ?? null], 'after' => ['dueDate' => $input['dueDate']]]);

        return $this->detail($id, $input['accountId']);
    }

    private function cancelCarnetOf(FinancialAccount $account, object $gw, string $carnetId): void
    {
        $c = $this->withDetails($gw)->carnetDetail($carnetId);
        if (! $c) {
            throw Errors::notFound('Carnê não encontrado no provedor da conta.');
        }
        $hasOpen = false;
        foreach ($c['parcels'] ?? [] as $p) {
            if (! Js::truthy($p['deleted'] ?? null) && self::isEditable($p['status'] ?? null)) {
                $hasOpen = true;
                break;
            }
        }
        if (! $hasOpen) {
            throw Errors::conflict('CHARGE_NOT_REMOVABLE', 'O carnê não tem parcelas em aberto para cancelar.');
        }
        $gw->cancelCarnet($carnetId);
        $this->audit->log(['action' => 'financial.charge.carnet.cancel', 'entity' => 'Charge', 'entityId' => "carnet:$carnetId", 'before' => ['accountId' => $account->id, 'value' => $c['value'] ?? null]]);
    }

    /** @return array<string, mixed> */
    public function cancelCarnet(string $carnetId, string $accountId): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        try {
            $this->cancelCarnetOf($account, $gw, $carnetId);
        } finally {
            $this->invalidate($account->id);
        }

        return $this->carnet($carnetId, $accountId);
    }

    /**
     * Anotação no histórico do provedor (cobrança, parcela ou carnê).
     *
     * @param  array{chargeId?: string, carnetId?: string}  $target
     * @return array<string, mixed>
     */
    public function addNote(array $target, array $input): array
    {
        [$account, $gw] = $this->credentialed($input['accountId']);
        $this->withDetails($gw)->addNote($target, $input['description']);
        $this->audit->log(['action' => 'financial.charge.note', 'entity' => 'Charge', 'entityId' => isset($target['carnetId']) ? "carnet:{$target['carnetId']}" : $target['chargeId'], 'after' => ['accountId' => $account->id]]);

        return isset($target['carnetId']) ? $this->carnet($target['carnetId'], $input['accountId']) : $this->detail($target['chargeId'], $input['accountId']);
    }

    /**
     * Reenvio por e-mail pelo provedor (carnê inteiro, parcela ou boleto).
     *
     * @param  array{chargeId?: string, carnetId?: string}  $target
     * @return array{sent: true}
     */
    public function resend(array $target, array $input): array
    {
        [, $gw] = $this->credentialed($input['accountId']);
        $this->withDetails($gw)->resend($target, $input['email']);
        $this->audit->log(['action' => 'financial.charge.resend', 'entity' => 'Charge', 'entityId' => isset($target['carnetId']) ? "carnet:{$target['carnetId']}" : $target['chargeId'], 'after' => ['email' => $input['email']]]);

        return ['sent' => true];
    }

    // ------------------------------------------------------------------ boletos (imprimir/baixar em lote)

    /**
     * Junta os PDFs dos boletos num único arquivo (serviço engine). Só busca PDFs servidos pelo próprio provedor da conta.
     *
     * @return array{pdf: string, failed: list<string>}
     */
    public function boletos(string $accountId, array $ids): array
    {
        [$account, $gw] = $this->credentialed($accountId);
        $items = [];
        $failed = [];
        $simulated = $account->chargeEnvironment === 'SIMULATED';
        foreach ($this->expandCarnets($gw, $ids) as $id) {
            try {
                $p = $gw->getPayment($id);
            } catch (Throwable) {
                $p = null;
            }
            if (! $p || Js::truthy($p['deleted'] ?? null) || ! Js::truthy($p['bankSlipUrl'] ?? null)) {
                $failed[] = $id;

                continue;
            }
            if ($simulated) {
                $idf = $gw->identificationField($id);
                $cus = $this->customers($account, $gw, [$p['customer'] ?? '']);
                $payment = ['id' => $p['id'], 'value' => $p['value'], 'dueDate' => $p['dueDate']] + (Js::truthy($p['description'] ?? null) ? ['description' => $p['description']] : []);
                $items[] = ['id' => $id, 'simulated' => ['payment' => $payment, 'customer' => $cus[$p['customer'] ?? '']['name'] ?? $p['payer']['name'] ?? 'Cliente', 'line' => $idf['identificationField'] ?? '']];

                continue;
            }
            try {
                if (! ChargeGatewayUtils::isProviderHost($p['bankSlipUrl'], $gw->capabilities['slipHosts'])) {
                    throw new RuntimeException('host');
                }
                $res = Http::timeout(15)->connectTimeout(15)->withoutRedirecting()->get($p['bankSlipUrl']);
                $bytes = $res->body();
                if (! $res->successful() || strlen($bytes) > 10 * 1024 * 1024 || substr($bytes, 0, 4) !== '%PDF') {
                    throw new RuntimeException("status {$res->status()}");
                }
                $items[] = ['id' => $id, 'pdfBase64' => base64_encode($bytes)];
            } catch (Throwable $e) {
                Log::warning("[TenantCharges] Boleto $id indisponível: {$e->getMessage()}");
                $failed[] = $id;
            }
        }
        if ($items === []) {
            throw Errors::rule('BOLETO_UNAVAILABLE', 'Nenhum boleto disponível para as cobranças selecionadas.');
        }
        $merged = $this->engine->json('/v1/pdf/boletos', ['items' => $items]);

        return ['pdf' => (string) base64_decode((string) ($merged['pdfBase64'] ?? '')), 'failed' => array_values(array_merge($failed, $merged['failed'] ?? []))];
    }
}
