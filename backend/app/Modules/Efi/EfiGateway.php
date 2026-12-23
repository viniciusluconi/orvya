<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;
use App\Core\Shared\Validators;
use App\Core\Support\Js;

/**
 * Funções utilitárias do gateway Efí (efi.gateway.ts): tradução da API Cobranças para o contrato neutro das cobranças
 * do escritório. As classes são RealEfiGateway e SimulatedEfiGateway.
 *
 * EfiChargeMeta (dados guardados ao emitir): ver EfiMetaStore. EfiNotificationEvent: id, type, custom_id?, status?
 * { current?, previous? }, identifiers? { charge_id?, carnet_id?, subscription_id? }, created_at?, received_by_bank_at?, value?.
 * EfiGatewayOptions: notificationUrl (URL com o token, enviada em cada cobrança), daysToWriteOff? (0–120), meta (EfiMetaStore).
 */
final class EfiGateway
{
    public const EFI_CAPABILITIES = [
        'customers' => false, 'invoices' => false, 'installments' => true, 'webhookAutoSetup' => false,
        'billingTypes' => ['UNDEFINED', 'BOLETO', 'PIX', 'CREDIT_CARD', 'CARNET'], 'installmentBillingTypes' => ['CARNET'],
        'slipHosts' => ['efipay.com.br', 'gerencianet.com.br', 'sejaefi.com.br'],
        'editableFields' => ['dueDate'],
        'fixedFine' => false, 'postalService' => false, 'feeReporting' => false, 'sandboxOverdue' => false, 'pixOnBoleto' => true,
    ];

    public static function unsupported(string $what): AppError
    {
        return new AppError(422, 'CHARGE_UNSUPPORTED', "$what não está disponível para cobranças da Efí.");
    }

    public static function addDays(string $iso, int $days): string
    {
        return gmdate('Y-m-d', (int) strtotime("{$iso}T12:00:00Z") + $days * 86400);
    }

    /** Até 4 linhas de 100 caracteres (instruções do boleto). */
    public static function billetMessage(?string $text): ?string
    {
        $words = array_values(array_filter(explode(' ', Js::trim((string) preg_replace('/\s+/u', ' ', $text ?? ''))), static fn ($w) => $w !== ''));
        $lines = [];
        $cur = '';
        foreach ($words as $w) {
            // Palavra maior que a linha (um endereço de pagamento, por exemplo) continua na seguinte.
            foreach (mb_str_split($w, 100) as $part) {
                $candidate = Js::trim("$cur $part");
                if (Js::length($candidate) > 100) {
                    $lines[] = $cur;
                    $cur = $part;
                } else {
                    $cur = $candidate;
                }
            }
            if (count($lines) >= 4) {
                break;
            }
        }
        if ($cur !== '' && count($lines) < 4) {
            $lines[] = $cur;
        }

        return $lines !== [] ? implode("\n", array_slice($lines, 0, 4)) : null;
    }

    /** Mensagem do carnê e do link: uma linha de até 80 letras, sem partir palavra. */
    public static function shortMessage(string $text): string
    {
        $t = Js::trim((string) preg_replace('/\s+/u', ' ', $text));
        if (mb_strlen($t) <= 80) {
            return $t;
        }

        $cut = mb_substr($t, 0, 77);

        return rtrim(mb_substr($t, 77, 1) === ' ' ? $cut : (string) preg_replace('/ \S*$/u', '', $cut), ' ,;:').'...';
    }

    /** Aviso para quem emite quando a mensagem enviada não levou o texto todo. */
    public static function messageNotice(string $text, ?string $sent, string $where, int $max): ?string
    {
        $bare = static fn (?string $v) => (string) preg_replace('/\s+/u', '', (string) $v);

        return $bare($text) === $bare($sent) ? null : "A mensagem $where aceita até $max letras: o texto saiu cortado.";
    }

    /**
     * `custom_id` da Efí aceita só letras, números, `_` e `-` (validado em homologação: `^[a-zA-Z0-9_-s]+$`). As referências
     * do Orvya (`entry:<id>`, `bill:<id>`, `charge:<uuid>`) trocam o primeiro `:` por `-` na ida e voltam na leitura.
     */
    public static function toEfiRef(string $ref): string
    {
        return (string) preg_replace('/[^a-zA-Z0-9_-]/', '_', (string) preg_replace('/^([a-z]+):/', '$1-', $ref));
    }

    public static function fromEfiRef(mixed $ref): ?string
    {
        return Js::truthy($ref) ? (string) preg_replace('/^(entry|bill|charge|invoice)-/', '$1:', (string) $ref) : null;
    }

    /**
     * Dados do boleto da cobrança: avulso (`banking_billet`) ou parcela de carnê (`carnet`), no detalhe ou na listagem.
     *
     * @return array<string, mixed>
     */
    public static function billetOf(mixed $raw): array
    {
        $pay = is_array($raw['payment'] ?? null) ? $raw['payment'] : [];
        $b = $pay['banking_billet'] ?? $pay['carnet'] ?? $raw['banking_billet'] ?? [];

        return is_array($b) ? $b : [];
    }

    /**
     * Dados do link de pagamento (`link`: vencimento, forma aceita e endereço) no detalhe e na listagem. No boleto, o
     * mesmo nome traz só o endereço, em texto.
     *
     * @return array<string, mixed>
     */
    public static function linkOf(mixed $raw): array
    {
        return is_array($raw['link'] ?? null) ? $raw['link'] : [];
    }

    /**
     * Pagador no formato da Efí: CPF (pessoa física) ou `juridical_person` (CNPJ).
     *
     * @param  array<string, mixed>  $p  ChargePayer
     * @return array<string, mixed>
     */
    public static function efiCustomer(array $p): array
    {
        $doc = Validators::cleanCpfCnpj((string) ($p['document'] ?? ''));
        $phone = Js::truthy($p['phone'] ?? null) ? (string) preg_replace('/^55(?=\d{10,11}$)/D', '', Validators::onlyDigits((string) $p['phone'])) : '';
        $base = [];
        if (Js::truthy($p['email'] ?? null)) {
            $base['email'] = $p['email'];
        }
        if (preg_match('/^\d{10,11}$/D', $phone)) {
            $base['phone_number'] = $phone;
        }
        $a = $p['address'] ?? null;
        if (is_array($a) && Js::truthy($a['street'] ?? null) && Js::truthy($a['number'] ?? null) && Js::truthy($a['district'] ?? null) && Js::truthy($a['zipCode'] ?? null) && Js::truthy($a['city'] ?? null) && Js::truthy($a['state'] ?? null)) {
            $base['address'] = ['street' => $a['street'], 'number' => $a['number'], 'neighborhood' => $a['district'], 'zipcode' => Validators::onlyDigits((string) $a['zipCode']), 'city' => $a['city'], 'state' => $a['state']]
                + (Js::truthy($a['complement'] ?? null) ? ['complement' => $a['complement']] : []);
        }
        $name = mb_substr((string) ($p['name'] ?? ''), 0, 255);
        if (strlen($doc) === 14) {
            return $base + ['juridical_person' => ['corporate_name' => $name, 'cnpj' => $doc]];
        }

        return $base + ['name' => $name, 'cpf' => $doc];
    }

    /**
     * Converte uma cobrança da Efí (detalhe, listagem ou resposta de emissão) para o contrato neutro.
     *
     * @param  array<string, mixed>|null  $meta  EfiChargeMeta
     * @return array<string, mixed> GatewayPayment
     */
    public static function fromEfi(mixed $raw, ?array $meta = null, ?string $today = null): array
    {
        $raw = is_array($raw) ? $raw : [];
        $today ??= EfiStatus::todaySP();
        $pay = is_array($raw['payment'] ?? null) ? $raw['payment'] : [];
        $billet = self::billetOf($raw);
        $link = self::linkOf($raw);
        $method = $pay['method'] ?? $pay['payment_method'] ?? (is_string($raw['payment'] ?? null) ? $raw['payment'] : null) ?? $link['payment_method'] ?? null;
        $dueDate = substr(self::str($billet['expire_at'] ?? $raw['expire_at'] ?? $link['expire_at'] ?? $meta['dueDate'] ?? ''), 0, 10);
        $cust = is_array($raw['customer'] ?? null) ? $raw['customer'] : [];
        $jp = is_array($cust['juridical_person'] ?? null) ? $cust['juridical_person'] : [];
        $payerMeta = is_array($meta['payer'] ?? null) ? $meta['payer'] : null;
        $document = Validators::cleanCpfCnpj(self::str($jp['cnpj'] ?? $cust['cnpj'] ?? $cust['cpf'] ?? $payerMeta['document'] ?? ''));
        $name = $jp['corporate_name'] ?? $cust['name'] ?? $payerMeta['name'] ?? null;
        $status = EfiStatus::efiStatus($raw['status'] ?? null, $dueDate !== '' ? $dueDate : null, $today);
        $cfg = is_array($billet['configurations'] ?? null) ? $billet['configurations'] : [];
        $paidAt = $pay['paid_at'] ?? $raw['paid_at'] ?? $pay['received_by_bank_at'] ?? null;
        $itemsDescription = null;
        if (is_array($raw['items'] ?? null) && array_is_list($raw['items'])) {
            $names = array_filter(array_map(static fn ($i) => is_array($i) ? ($i['name'] ?? null) : null, $raw['items']), Js::truthy(...));
            $itemsDescription = implode(', ', array_map(self::str(...), $names));
        }
        $description = $meta['description'] ?? $itemsDescription;
        $billingType = $meta['billingType'] ?? match ($method) {
            'credit_card' => 'CREDIT_CARD',
            'banking_billet' => 'BOLETO',
            'carnet' => 'CARNET',
            default => 'UNDEFINED',
        };
        $carnet = is_array($raw['carnet'] ?? null) ? $raw['carnet'] : [];
        $carnetId = $meta['carnetId'] ?? $carnet['carnet_id'] ?? $raw['carnet_id'] ?? null;
        $parcel = $meta['parcel'] ?? (isset($billet['parcel']) ? Js::number($billet['parcel']) : null);
        $hasCarnet = $carnetId !== null;
        $paidDate = Js::truthy($paidAt) ? substr(self::str($paidAt), 0, 10) : null;
        $out = [
            'id' => self::str($raw['charge_id'] ?? $raw['id'] ?? null),
            'customer' => $document,
            'payer' => Js::truthy($name) ? ['name' => $name, 'document' => $document !== '' ? $document : null, 'email' => $cust['email'] ?? $payerMeta['email'] ?? null] : $payerMeta,
            'value' => EfiStatus::fromCents($raw['total'] ?? $pay['total'] ?? null),
            'netValue' => null,
            'billingType' => $billingType,
            'status' => $status,
            'dueDate' => $dueDate,
            'paymentDate' => $paidDate,
            'clientPaymentDate' => $paidDate,
            'invoiceUrl' => $billet['parcel_link'] ?? $billet['link'] ?? $link['payment_url'] ?? (is_string($raw['link'] ?? null) ? $raw['link'] : null) ?? $raw['payment_url'] ?? $meta['invoiceUrl'] ?? null,
            'bankSlipUrl' => $billet['pdf']['charge'] ?? $raw['pdf']['charge'] ?? $raw['billet_link'] ?? $meta['bankSlipUrl'] ?? null,
            'externalReference' => self::fromEfiRef($raw['custom_id'] ?? null),
            'description' => $description,
            'deleted' => ($raw['status'] ?? null) === 'canceled',
        ];
        // Com juros, multa ou desconto, o que entrou na conta difere do valor da cobrança (`value`).
        $paidCents = $pay['paid_value'] ?? $meta['paidCents'] ?? null;
        if (is_numeric($paidCents) && $paidCents > 0) {
            $out['paidValue'] = EfiStatus::fromCents($paidCents);
        }
        if (Js::truthy($raw['created_at'] ?? null)) {
            $out['dateCreated'] = substr(self::str($raw['created_at']), 0, 10);
        }

        return $out + [
            'fine' => is_int($cfg['fine'] ?? null) || is_float($cfg['fine'] ?? null) ? ['value' => EfiStatus::num($cfg['fine'] / 100), 'type' => 'PERCENTAGE'] : ($meta['fine'] ?? null),
            'interest' => is_int($cfg['interest'] ?? null) || is_float($cfg['interest'] ?? null) ? ['value' => EfiStatus::monthlyFromEfiInterest($cfg['interest'])] : ($meta['interest'] ?? null),
            'discount' => $meta['discount'] ?? null,
            'installment' => $hasCarnet ? self::str($carnetId) : null,
            'installmentNumber' => $hasCarnet ? $parcel : null,
        ];
    }

    /** Parcela de carnê no formato de cobrança: os dados do carnê completam os da parcela. */
    public static function carnetParcelRaw(array $carnet, array $parcel): array
    {
        return [
            'charge_id' => $parcel['charge_id'] ?? null,
            'status' => $parcel['status'] ?? null,
            'total' => $parcel['value'] ?? $parcel['total'] ?? null,
            'custom_id' => $carnet['custom_id'] ?? $parcel['custom_id'] ?? null,
            'created_at' => $carnet['created_at'] ?? null,
            'customer' => $carnet['customer'] ?? null,
            'carnet' => ['carnet_id' => $carnet['carnet_id'] ?? null],
            'payment' => ['method' => 'carnet', 'carnet' => [
                'parcel' => $parcel['parcel'] ?? null, 'barcode' => $parcel['barcode'] ?? null, 'pix' => $parcel['pix'] ?? null, 'parcel_link' => $parcel['parcel_link'] ?? null,
                'link' => $parcel['url'] ?? null, 'pdf' => $parcel['pdf'] ?? null, 'expire_at' => $parcel['expire_at'] ?? null, 'configurations' => $parcel['configurations'] ?? null,
            ]],
        ];
    }

    /**
     * Cliente registrado na cobrança da Efí (PF ou PJ) no formato de exibição.
     *
     * @param  array<string, mixed>|null  $fallback  payer do EfiChargeMeta
     * @return array{name: mixed, document: ?string, email: mixed, phone: mixed, address: ?string}
     */
    public static function efiCustomerInfo(mixed $cust, ?array $fallback = null): array
    {
        $cust = is_array($cust) ? $cust : [];
        $jp = is_array($cust['juridical_person'] ?? null) ? $cust['juridical_person'] : [];
        $a = $cust['address'] ?? null;
        $address = null;
        if (Js::truthy($a) && is_array($a)) {
            $parts = [
                Js::truthy($a['street'] ?? null) ? $a['street'].(Js::truthy($a['number'] ?? null) ? ", {$a['number']}" : '') : null,
                $a['complement'] ?? null,
                $a['neighborhood'] ?? null,
                Js::truthy($a['city'] ?? null) ? $a['city'].(Js::truthy($a['state'] ?? null) ? "/{$a['state']}" : '') : null,
                $a['zipcode'] ?? null,
            ];
            $address = implode(' · ', array_map(self::str(...), array_filter($parts, Js::truthy(...))));
        }
        $document = Validators::cleanCpfCnpj(self::str($jp['cnpj'] ?? $cust['cnpj'] ?? $cust['cpf'] ?? $fallback['document'] ?? ''));

        return [
            'name' => $jp['corporate_name'] ?? $cust['name'] ?? $fallback['name'] ?? null,
            'document' => $document !== '' ? $document : null,
            'email' => $cust['email'] ?? $fallback['email'] ?? null,
            'phone' => $cust['phone_number'] ?? null,
            'address' => Js::truthy($address) ? $address : null,
        ];
    }

    /** @return list<array{at: string, message: string}> */
    public static function efiHistory(mixed $h): array
    {
        $out = [];
        foreach (is_array($h) ? $h : [] as $x) {
            if (is_array($x) && Js::truthy($x['message'] ?? null)) {
                $out[] = ['at' => self::str($x['created_at'] ?? ''), 'message' => self::str($x['message'])];
            }
        }

        return $out;
    }

    /** @return list<array{name: string, value: int|float, amount: int|float}> */
    public static function efiItems(mixed $items): array
    {
        return array_map(static fn ($i) => ['name' => self::str($i['name'] ?? ''), 'value' => EfiStatus::fromCents($i['value'] ?? null), 'amount' => Js::number($i['amount'] ?? 1)], array_values(is_array($items) ? $items : []));
    }

    /** A Efí não informa a tarifa por cobrança: sem valor líquido, nenhuma tarifa é lançada na baixa. */
    public static function noFee(array $p): array
    {
        $p['netValue'] = null;

        return $p;
    }

    /** `String(x)`, com o `null` do JS. */
    private static function str(mixed $v): string
    {
        return $v === null ? 'null' : (is_bool($v) ? ($v ? 'true' : 'false') : (is_scalar($v) ? (string) $v : (string) json_encode($v)));
    }
}
