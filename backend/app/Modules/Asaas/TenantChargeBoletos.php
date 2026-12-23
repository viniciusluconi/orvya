<?php

namespace App\Modules\Asaas;

use App\Core\Errors\Errors;
use App\Core\Services\EngineClient;
use App\Core\Support\Js;
use App\Models\FinancialAccount;
use App\Modules\Charges\ChargeGatewayUtils;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Boletos em lote (doc 06 §A.11): baixa do provedor o PDF de cada cobrança selecionada, expandindo carnês em parcelas,
 * e manda o serviço engine juntar tudo num arquivo só. Cobrança sem boleto disponível volta em `failed`.
 */
class TenantChargeBoletos
{
    public function __construct(
        private EngineClient $engine,
        private TenantChargeAccount $accounts,
        private TenantChargeViews $views,
        private TenantChargeProviderData $data,
    ) {}

    /**
     * PDF de um boleto só (o que vai para os documentos do Orvya na emissão): o arquivo servido pelo próprio provedor
     * da conta ou, no ambiente simulado, o gerado pelo engine. Null quando a cobrança não tem boleto (Pix, cartão);
     * falha temporária (boleto ainda não pronto, provedor fora) lança, para a fila tentar de novo.
     *
     * @return array{bytes: string, payment: array<string, mixed>}|null
     */
    public function slip(object $account, object $gw, string $id): ?array
    {
        $p = $gw->getPayment($id);
        if (Js::truthy($p['deleted'] ?? null) || ! Js::truthy($p['bankSlipUrl'] ?? null)) {
            return null;
        }
        if ($account->chargeEnvironment === 'SIMULATED') {
            $idf = $gw->identificationField($id);
            $cus = $this->data->customers($account, $gw, [$p['customer'] ?? '']);
            $payment = ['id' => $p['id'], 'value' => $p['value'], 'dueDate' => $p['dueDate']] + (Js::truthy($p['description'] ?? null) ? ['description' => $p['description']] : []);
            $merged = $this->engine->json('/v1/pdf/boletos', ['items' => [['id' => $id, 'simulated' => ['payment' => $payment, 'customer' => $cus[$p['customer'] ?? '']['name'] ?? $p['payer']['name'] ?? 'Cliente', 'line' => $idf['identificationField'] ?? '']]]]);
            $bytes = (string) base64_decode((string) ($merged['pdfBase64'] ?? ''));
        } else {
            if (! ChargeGatewayUtils::isProviderHost($p['bankSlipUrl'], $gw->capabilities['slipHosts'])) {
                throw new RuntimeException('Endereço do boleto fora do provedor da conta.');
            }
            $res = Http::timeout(20)->connectTimeout(15)->withoutRedirecting()->get($p['bankSlipUrl']);
            $bytes = $res->body();
            if (! $res->successful()) {
                throw new RuntimeException("Boleto indisponível no provedor (status {$res->status()}).");
            }
        }
        if (strlen($bytes) > 10 * 1024 * 1024 || substr($bytes, 0, 4) !== '%PDF') {
            throw new RuntimeException('O provedor ainda não devolveu o PDF do boleto.');
        }

        return ['bytes' => $bytes, 'payment' => $p];
    }

    /**
     * Sem painel de carnê no provedor (Asaas), `carnet:<id>` é o parcelamento: vira as parcelas em aberto dele, na ordem.
     *
     * @param  list<string>  $ids
     * @return list<string>
     */
    private function expandInstallments(FinancialAccount $account, object $gw, array $ids): array
    {
        $wanted = array_values(array_filter($ids, static fn (string $id) => str_starts_with($id, 'carnet:')));
        if ($wanted === [] || ChargeGatewayUtils::hasDetails($gw)) {
            return $ids;
        }
        $parcels = [];
        foreach ($this->data->payments($account, $gw, []) as $p) {
            $key = 'carnet:'.($p['installment'] ?? '');
            if (in_array($key, $wanted, true) && TenantChargeFormat::isEditable($p['status'] ?? null)) {
                $parcels[$key][] = $p;
            }
        }
        $out = [];
        foreach ($ids as $id) {
            $found = $parcels[$id] ?? [];
            usort($found, static fn ($a, $b) => strcmp((string) ($a['dueDate'] ?? ''), (string) ($b['dueDate'] ?? '')));
            array_push($out, ...($found === [] ? [$id] : array_column($found, 'id')));
        }

        return $out;
    }

    /**
     * Junta os PDFs dos boletos num único arquivo (serviço engine). Só busca PDFs servidos pelo próprio provedor da conta.
     *
     * @return array{pdf: string, failed: list<string>}
     */
    public function boletos(string $accountId, array $ids): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $items = [];
        $failed = [];
        $simulated = $account->chargeEnvironment === 'SIMULATED';
        foreach ($this->views->expandCarnets($gw, $this->expandInstallments($account, $gw, $ids)) as $id) {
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
                $cus = $this->data->customers($account, $gw, [$p['customer'] ?? '']);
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
