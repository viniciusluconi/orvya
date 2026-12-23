<?php

namespace App\Modules\Efi;

/**
 * Dados que a Efí não devolve em todas as consultas (descrição, link de pagamento, pagador) e o Orvya guarda ao emitir.
 *
 * EfiChargeMeta: description?, invoiceUrl?, billingType?, payer? { name, document?, email? }, fine? { value, type? },
 * interest? { value }, discount? { value, dueDateLimitDays?, type? }, carnetId?, parcel?, parcels? (parcela de carnê:
 * identificador do carnê, número da parcela e total de parcelas), dueDate? (link de pagamento), barcode?, pix? { qrcode?, qrcode_image? }, bankSlipUrl?
 * (dados do boleto da parcela, caso a consulta da cobrança não os devolva), paidCents? (valor pago informado na notificação).
 */
interface EfiMetaStore
{
    /**
     * @param  list<string>  $ids
     * @return array<string, array<string, mixed>> dados por identificador da cobrança (só os encontrados)
     */
    public function get(array $ids): array;

    /** @param array<string, mixed> $meta */
    public function set(string $id, array $meta): void;
}
