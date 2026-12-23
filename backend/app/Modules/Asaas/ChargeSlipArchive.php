<?php

namespace App\Modules\Asaas;

use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\Document;
use App\Models\FinancialAccount;
use App\Models\Tenant;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Documents\DocumentsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/**
 * Boleto nos documentos do Orvya (17/12/2026, pedido do dono): toda cobrança emitida com boleto (Asaas ou Efí, de um
 * lançamento, de uma fatura ou avulsa, inclusive parcelada ou em carnê) tem o PDF de cada boleto guardado sozinho nos
 * documentos, vinculado ao cliente e ao processo, sem opção manual de salvar. Roda em fila logo depois da emissão,
 * porque o provedor pode levar alguns segundos para liberar o PDF; tenta de novo com espera crescente. A origem
 * (`sourceKey` "boleto:<provedor>:<id>") evita gravar o mesmo boleto duas vezes. Cobrança alterada ou cancelada depois:
 * o PDF guardado fica marcado, e o boleto alterado entra de novo.
 */
class ChargeSlipArchive
{
    public const JOB = 'charges.slip.archive';

    /** Formas de pagamento sem boleto. */
    private const NO_SLIP = ['PIX', 'CREDIT_CARD', 'DEBIT_CARD'];

    public function __construct(
        private JobsService $jobs,
        private ChargeProviderRegistry $charges,
        private TenantChargeBoletos $boletos,
        private TenantChargeViews $views,
        private DocumentsService $documents,
        private AuditService $audit,
    ) {}

    /**
     * Agenda a gravação dos boletos de uma cobrança recém-emitida. Uma falha aqui não desfaz a emissão: só fica no log.
     *
     * @param  array<string, mixed>  $payment  a cobrança devolvida pelo provedor (a 1ª parcela, se parcelada)
     * @param  ?string  $jobId  identificação do agendamento; por padrão, um só por cobrança
     */
    public function schedule(FinancialAccount $account, array $payment, ?string $contactId, ?string $matterId, string $label, ?string $jobId = null): void
    {
        $id = (string) ($payment['id'] ?? '');
        if ($id === '' || in_array($payment['billingType'] ?? null, self::NO_SLIP, true)) {
            return;
        }
        $this->push($id, $jobId ?? 'charge-slip-'.$account->tenantId.'-'.$id, [
            'accountId' => $account->id, 'paymentId' => $id, 'installment' => $payment['installment'] ?? null, 'externalReference' => $payment['externalReference'] ?? null,
            'contactId' => $contactId, 'matterId' => $matterId, 'label' => mb_substr($label, 0, 120),
        ]);
    }

    /** @param array<string, mixed> $data */
    private function push(string $id, string $jobId, array $data): void
    {
        try {
            $this->jobs->enqueue(self::JOB, $data, ['jobId' => $jobId, 'attempts' => 6, 'backoff' => ['type' => 'exponential', 'delay' => 30000]]);
        } catch (Throwable $error) {
            Log::warning("[Cobranças] Não foi possível agendar o boleto $id para os documentos: {$error->getMessage()}");
        }
    }

    /**
     * A cobrança mudou no provedor (valor, vencimento, descrição): o boleto guardado não vale mais. Ele continua nos
     * documentos, marcado como substituído, e o atual é gravado com os mesmos vínculos.
     *
     * @param  array<string, mixed>  $payment  a cobrança já alterada
     * @param  array{string, string}|null  $labels  a descrição de antes e a de agora, quando ela pode ter mudado
     */
    public function replace(string $accountId, array $payment, ?array $labels = null): void
    {
        $id = (string) ($payment['id'] ?? '');
        foreach ($this->mark([$id], 'substituído') as $old) {
            if (in_array($payment['billingType'] ?? null, self::NO_SLIP, true)) {
                continue;
            }
            $this->push($id, 'charge-slip-'.$old['documentId'], [
                'accountId' => $accountId, 'paymentId' => $id, 'contactId' => $old['contactId'], 'matterId' => $old['matterId'],
                'title' => self::title($old['description'], $labels),
            ]);
        }
    }

    /**
     * Nome do boleto gravado de novo, sem o vencimento. A descrição nova da cobrança entra no lugar da antiga; o nome que
     * a pessoa deu ao documento fica.
     *
     * @param  array{string, string}|null  $labels
     */
    private static function title(string $description, ?array $labels): string
    {
        $title = (string) preg_replace('/ — vence \d{2}\/\d{2}\/\d{4}$/u', '', $description);
        [$from, $to] = array_map(self::label(...), $labels ?? ['', '']);
        if ($from === $to || ! preg_match('/^(Boleto(?: \(parcela \d+ de \d+\))?)(?:: (.+))?$/us', $title, $m) || ($m[2] ?? '') !== $from) {
            return $title;
        }

        return $m[1].($to !== '' ? ": $to" : '');
    }

    private static function label(string $text): string
    {
        return trim(mb_substr($text, 0, 120));
    }

    /**
     * A cobrança sem boleto (Pix, cartão) passou a ter um na alteração: não há documento anterior de onde tirar os
     * vínculos, e o boleto entra como na emissão. Ela pode ir e voltar mais de uma vez: cada alteração agenda de novo.
     *
     * @param  array<string, mixed>  $payment  a cobrança já alterada
     */
    public function gained(FinancialAccount $account, ?string $previousBillingType, array $payment, ?string $contactId, string $label): void
    {
        if ($contactId !== null && in_array($previousBillingType, self::NO_SLIP, true)) {
            $this->schedule($account, $payment, $contactId, null, $label, 'charge-slip-'.Str::uuid());
        }
    }

    /**
     * Cobranças canceladas: os boletos guardados continuam nos documentos, marcados como cancelados.
     *
     * @param  list<string>  $ids
     */
    public function cancel(array $ids): void
    {
        $this->mark($ids, 'cancelado');
    }

    /**
     * Cobrança restaurada no provedor: o boleto dela volta a valer e entra de novo, com o nome e os vínculos do último que
     * ficou marcado. O documento que a pessoa excluiu não volta.
     *
     * @param  array<string, mixed>  $payment
     */
    public function restore(string $accountId, array $payment): void
    {
        $id = (string) ($payment['id'] ?? '');
        if ($id === '' || in_array($payment['billingType'] ?? null, self::NO_SLIP, true)) {
            return;
        }
        $last = Document::query()->where(static fn ($w) => $w->whereRaw('starts_with("sourceKey", ?)', ["boleto:asaas:$id:"])->orWhereRaw('starts_with("sourceKey", ?)', ["boleto:efi:$id:"]))
            ->whereNull('deletedAt')->orderByDesc('createdAt')->first();
        if ($last) {
            $title = (string) preg_replace('/^Boleto (?:cancelado|substituído) — /u', '', self::title($last->description, null));
            $this->push($id, 'charge-slip-'.Str::uuid(), [
                'accountId' => $accountId, 'paymentId' => $id, 'contactId' => $last->contactId, 'matterId' => $last->matterId,
                'title' => preg_replace('/^Boleto (?:cancelado|substituído)/u', 'Boleto', $title),
            ]);
        }
    }

    /**
     * Marca o documento dos boletos que deixaram de valer e solta a origem, para o boleto novo poder ocupá-la. Uma falha
     * aqui não desfaz a mudança já aceita pelo provedor: só fica no log.
     *
     * @param  list<string>  $ids
     * @return list<array{documentId: string, contactId: ?string, matterId: ?string, description: string}>
     */
    private function mark(array $ids, string $word): array
    {
        $keys = [];
        foreach (array_filter($ids) as $id) {
            array_push($keys, "boleto:asaas:$id", "boleto:efi:$id");
        }
        $marked = [];
        try {
            foreach ($keys === [] ? [] : Document::query()->whereIn('sourceKey', $keys)->whereNull('deletedAt')->get() as $document) {
                $before = ['documentId' => $document->id, 'contactId' => $document->contactId, 'matterId' => $document->matterId, 'description' => $document->description];
                $document->update([
                    'description' => mb_substr(self::marked($document->description, $word), 0, 200),
                    'fileName' => self::marked((string) $document->fileName, $word),
                    'sourceKey' => $document->sourceKey.':'.$document->id,
                ]);
                $marked[] = $before;
                $this->audit->log(['action' => 'document.update', 'entity' => 'Document', 'entityId' => $document->id, 'before' => ['description' => $before['description']], 'after' => ['description' => $document->description]]);
            }
        } catch (Throwable $error) {
            Log::warning('[Cobranças] Boletos '.implode(', ', $ids)." sem a marca de $word nos documentos: {$error->getMessage()}");
        }

        return $marked;
    }

    private static function marked(string $text, string $word): string
    {
        return str_starts_with($text, 'Boleto') ? "Boleto $word".substr($text, 6) : "Boleto $word — $text";
    }

    /** Job: baixa e grava o PDF de cada boleto da cobrança (todas as parcelas, se parcelada). */
    public function run(array $d): void
    {
        $account = FinancialAccount::query()->find($d['accountId'] ?? null);
        if (! $account || ! $account->chargeEnabled) {
            return;
        }
        $gw = $this->charges->forAccount($account);
        $provider = strtolower(ChargeProviderRegistry::providerOf($account));
        $ids = $this->paymentIds($gw, (string) $d['paymentId'], Js::truthy($d['installment'] ?? null) ? (string) $d['installment'] : null, Js::truthy($d['externalReference'] ?? null) ? (string) $d['externalReference'] : null);
        $userId = Js::truthy($d['__userId'] ?? null) ? (string) $d['__userId'] : Tenant::admin()->whereKey($account->tenantId)->value('ownerUserId');
        if (! $userId) {
            return;
        }
        $total = count($ids);
        $failed = [];
        foreach ($ids as $n => $id) {
            $key = "boleto:$provider:$id";
            if (Document::query()->where('sourceKey', $key)->exists()) {
                continue;
            }
            try {
                $slip = $this->boletos->slip($account, $gw, $id);
                if ($slip === null) {
                    continue;
                }
                $number = (int) ($slip['payment']['installmentNumber'] ?? ($n + 1));
                $due = Js::truthy($slip['payment']['dueDate'] ?? null) ? Carbon::parse((string) $slip['payment']['dueDate'])->format('d/m/Y') : null;
                $part = $total > 1 ? " (parcela $number de $total)" : '';
                $label = trim((string) ($d['label'] ?? '')) !== '' ? ': '.trim((string) $d['label']) : '';
                $title = (string) ($d['title'] ?? "Boleto$part$label");
                $this->documents->storeGenerated(
                    $slip['bytes'],
                    'Boleto'.($total > 1 || str_contains($title, ' (parcela ') ? " parcela $number" : '').($due ? ' '.str_replace('/', '-', $due) : '').'.pdf',
                    $title.($due ? " — vence $due" : ''),
                    ['contactId' => $d['contactId'] ?? null, 'matterId' => $d['matterId'] ?? null],
                    $userId,
                    $key,
                );
            } catch (Throwable $error) {
                $failed[] = $id;
                Log::warning("[Cobranças] Boleto $id ainda não foi para os documentos: {$error->getMessage()}");
            }
        }
        if ($failed !== []) {
            throw new RuntimeException('Boletos ainda indisponíveis: '.implode(', ', $failed));
        }
    }

    /** @return list<string> a cobrança ou, se parcelada (Asaas) ou em carnê (Efí), todas as parcelas */
    private function paymentIds(object $gw, string $paymentId, ?string $installment, ?string $externalReference): array
    {
        if ($installment === null) {
            return [$paymentId];
        }
        // Efí: o carnê lista as parcelas. Asaas: as parcelas têm a mesma referência externa da 1ª (o filtro que a API aceita).
        $ids = ChargeGatewayUtils::hasDetails($gw)
            ? $this->views->expandCarnets($gw, ['carnet:'.$installment])
            : ($externalReference === null ? [] : array_values(array_filter(array_map(
                static fn ($p) => (string) ($p['id'] ?? ''),
                array_filter($gw->listPayments(['externalReference' => $externalReference]), static fn ($p) => ($p['installment'] ?? null) === $installment && ! Js::truthy($p['deleted'] ?? null)),
            ))));

        return $ids !== [] ? $ids : [$paymentId];
    }
}
