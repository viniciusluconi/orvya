<?php

namespace App\Modules\Asaas;

use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\ProviderCustomerLink;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Leitura das cobranças, notas e clientes no provedor da conta, extraída de TenantChargesService sem alteração de
 * comportamento. A escolha entre espelho local (Efí) e consulta ao provedor com cache de 60 s (Asaas), o fallback
 * silencioso quando a conta não tem nota fiscal habilitada, e a ordem de resolução do nome do cliente — primeiro os
 * contatos vinculados no Orvya, depois o cache de 1 dia, depois o provedor — ficam exatamente como estavam.
 */
class TenantChargeProviderData
{
    public function __construct(
        private ProviderChargeMirrorService $mirror,
        private TenantChargeCache $cache,
    ) {}

    /**
     * Efí: espelho local (ProviderCharge), sincronizado quando muda; Asaas: consulta ao provedor com cache de 60 s.
     *
     * @return list<array<string, mixed>>
     */
    public function payments(FinancialAccount $account, object $gw, array $q): array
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
            $all = $this->cache->cached($account->id, 'payments:'.($from ?? '').':'.($to ?? ''), Js::truthy($q['fresh'] ?? null), static fn () => array_values(array_filter($gw->listPayments(['dueFrom' => $from, 'dueTo' => $to]), $notDeleted)));
        }
        $source = $q['source'] ?? null;

        return Js::truthy($source) ? array_values(array_filter($all, static fn ($p) => TenantChargeFormat::sourceOf($p) === $source)) : $all;
    }

    /**
     * NFS-e por cobrança (a mais recente ativa). Contas sem nota fiscal habilitada no Asaas não quebram a listagem.
     *
     * @return array<string, array<string, mixed>>
     */
    public function invoices(FinancialAccount $account, object $gw, bool $fresh): array
    {
        return $this->cache->cached($account->id, 'invoices', $fresh, static function () use ($account, $gw) {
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
                if (! $cur || (TenantChargeFormat::liveInvoice($i) && ! TenantChargeFormat::liveInvoice($cur))) {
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
    public function customers(FinancialAccount $account, object $gw, array $ids): array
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
            $toCache[$c['id']] = (string) json_encode($info, TenantChargeFormat::JSON);
        }
        if ($toCache !== []) {
            $redis->hmset($hashKey, $toCache);
            $redis->expire($hashKey, 86400);
        }

        return $out;
    }
}
