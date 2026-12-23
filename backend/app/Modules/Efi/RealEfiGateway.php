<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Modules\Charges\ChargeDetailsGateway;
use App\Modules\Charges\ChargeGateway;
use App\Modules\Charges\ChargeMirrorGateway;
use Throwable;

/** Gateway real: EfiClient por credencial da conta do escritório (boleto/Bolix, link de pagamento e carnê). */
class RealEfiGateway implements ChargeDetailsGateway, ChargeGateway, ChargeMirrorGateway
{
    private const LIST_TYPES = ['billet', 'card'];

    /** Parcelas de carnê: tipo de listagem não documentado; uma recusa da Efí não derruba a listagem. */
    private const OPTIONAL_LIST_TYPES = ['carnet'];

    private const LIST_WINDOW_DAYS = 180;

    private const LIST_PAGE = 100;

    public string $provider = 'EFI';

    public array $capabilities = EfiGateway::EFI_CAPABILITIES;

    /** @param array{notificationUrl: ?string, daysToWriteOff?: ?int, meta: EfiMetaStore} $opts */
    public function __construct(
        public readonly EfiClient $client,
        public string $mode,
        private array $opts,
    ) {}

    public function test(): array
    {
        $this->client->test();

        return ['ok' => true, 'walletId' => null, 'balance' => null];
    }

    public function createCustomer(array $input): array
    {
        throw EfiGateway::unsupported('O cadastro de clientes');
    }

    public function getCustomer(string $id): ?array
    {
        return null;
    }

    public function listCustomers(): array
    {
        return [];
    }

    private function meta(): EfiMetaStore
    {
        return $this->opts['meta'];
    }

    /** @return array{input: array, value: int, items: list<array>, metadata: array, discount: ?array} */
    private function body(array $input): array
    {
        if (! Js::truthy($input['payer'] ?? null)) {
            throw Errors::rule('CONTACT_MISSING_DOCUMENT', 'Informe os dados do pagador para emitir a cobrança na Efí.');
        }
        $carnet = ($input['billingType'] ?? null) === 'CARNET';
        if (($input['installmentCount'] ?? 1) > 1 && ! $carnet) {
            throw Errors::field('installmentCount', 'Na Efí, o parcelamento é feito pelo carnê.');
        }
        $inputDiscount = $input['discount'] ?? null;
        if ($carnet && is_array($inputDiscount) && $inputDiscount['value'] > 0) {
            throw Errors::field('discount', 'O carnê da Efí não aceita desconto.');
        }
        if (($input['fine']['type'] ?? null) === 'FIXED' && $input['fine']['value'] > 0) {
            throw EfiGateway::unsupported('A multa em valor fixo');
        }
        $value = EfiStatus::toCents(Js::number($input['value'] ?? $input['totalValue'] ?? 0));
        $name = Js::truthy($input['description'] ?? null) ? $input['description'] : 'Cobrança';
        $items = [['name' => mb_substr(Js::trim((string) preg_replace('/\s+/u', ' ', (string) $name)), 0, 255), 'value' => $value, 'amount' => 1]];
        $metadata = [];
        if (Js::truthy($input['externalReference'] ?? null)) {
            $metadata['custom_id'] = EfiGateway::toEfiRef((string) $input['externalReference']);
        }
        if (Js::truthy($this->opts['notificationUrl'] ?? null)) {
            $metadata['notification_url'] = $this->opts['notificationUrl'];
        }
        $d = is_array($inputDiscount) && $inputDiscount['value'] > 0 ? $inputDiscount : null;
        $discount = $d !== null ? [
            'type' => ($d['type'] ?? null) === 'FIXED' ? 'currency' : 'percentage',
            'value' => ($d['type'] ?? null) === 'FIXED' ? EfiStatus::toCents($d['value']) : EfiStatus::efiPercent($d['value']),
            'until_date' => EfiGateway::addDays($input['dueDate'], -(int) ($d['dueDateLimitDays'] ?? 0)),
        ] : null;

        return ['input' => $input, 'value' => $value, 'items' => $items, 'metadata' => $metadata, 'discount' => $discount];
    }

    private function payerMeta(array $input): array
    {
        return ['name' => $input['payer']['name'], 'document' => Validators::cleanCpfCnpj((string) ($input['payer']['document'] ?? '')), 'email' => $input['payer']['email'] ?? null];
    }

    /** Carnê (`POST /v1/carnet`, 1 a 12 parcelas): cada parcela é uma cobrança com boleto próprio. Devolve a 1ª parcela. */
    private function createCarnet(array $input, array $b): array
    {
        $repeats = (int) ($input['installmentCount'] ?? 1);
        $description = $input['description'] ?? null;
        $body = [
            'items' => $b['items'],
            'customer' => EfiGateway::efiCustomer($input['payer']),
            'expire_at' => $input['dueDate'],
            'repeats' => $repeats,
            'split_items' => true,
            'configurations' => ['fine' => EfiStatus::efiPercent($input['fine']['value'] ?? 0), 'interest' => EfiStatus::efiDailyInterest($input['interest']['value'] ?? 0)],
        ];
        $notices = [self::textNotice($input)];
        if (Js::truthy($description)) {
            $body['message'] = EfiGateway::shortMessage((string) $description);
        }
        $body['metadata'] = Js::obj($b['metadata']);
        $days = $this->opts['daysToWriteOff'] ?? null;
        try {
            $r = $this->client->request('POST', '/v1/carnet', $days === null ? $body : array_replace_recursive($body, ['configurations' => ['days_to_write_off' => $days]]));
        } catch (AppError $e) {
            // A Efí não documenta este prazo no carnê. Recusa definitiva não cria nada: o carnê sai com o prazo padrão dela.
            if ($days === null || $e->status !== 422 || $e->errorCode === 'EFI_INVALID_CREDENTIALS') {
                throw $e;
            }
            $r = $this->client->request('POST', '/v1/carnet', $body);
            $notices[] = 'A Efí não aceitou no carnê o prazo da conta para pagar depois do vencimento: vale o prazo padrão dela.';
        }
        $data = $r['data'] ?? null;
        $charges = is_array($data['charges'] ?? null) ? array_values($data['charges']) : [];
        if (! Js::truthy($data['carnet_id'] ?? null) || $charges === []) {
            throw EfiUpstreamError::upstream('A Efí não confirmou o carnê.', null, ambiguous: true);
        }
        $carnetId = (string) $data['carnet_id'];
        $first = null;
        usort($charges, static fn ($x, $y) => Js::number($x['parcel'] ?? null) <=> Js::number($y['parcel'] ?? null));
        foreach ($charges as $c) {
            $parcel = Js::number($c['parcel'] ?? null);
            $meta = [
                'description' => $repeats === 1 ? $description : (Js::truthy($description) ? "Parcela $parcel de $repeats. $description" : "Parcela $parcel de $repeats"),
                'invoiceUrl' => $c['parcel_link'] ?? $c['url'] ?? $data['link'] ?? null,
                'billingType' => 'CARNET',
                'payer' => $this->payerMeta($input),
                'fine' => $input['fine'] ?? null,
                'interest' => $input['interest'] ?? null,
                'carnetId' => $carnetId,
                'parcel' => $parcel,
                'parcels' => $repeats,
                'barcode' => $c['barcode'] ?? null,
                'pix' => $c['pix'] ?? null,
                'bankSlipUrl' => $c['pdf']['charge'] ?? null,
            ];
            $this->meta()->set((string) $c['charge_id'], $meta);
            $first ??= ['raw' => EfiGateway::carnetParcelRaw(['carnet_id' => $carnetId, 'custom_id' => $b['metadata']['custom_id'] ?? null, 'customer' => EfiGateway::efiCustomer($input['payer'])], $c), 'meta' => $meta];
        }

        return EfiGateway::fromEfi($first['raw'], $first['meta']) + self::notice($notices);
    }

    /** @param list<?string> $notices avisos para quem emite; o campo só existe quando há algum */
    private static function notice(array $notices): array
    {
        $notices = array_filter($notices);

        return $notices === [] ? [] : ['notice' => implode(' ', $notices)];
    }

    /** Aviso do texto que não coube na mensagem da cobrança: 80 letras no carnê e no link, 400 no boleto. */
    private static function textNotice(array $input): ?string
    {
        $text = (string) ($input['description'] ?? '');

        return match ($input['billingType'] ?? null) {
            'CARNET' => EfiGateway::messageNotice($text, EfiGateway::shortMessage($text), 'do carnê', 80),
            'CREDIT_CARD' => EfiGateway::messageNotice($text, EfiGateway::shortMessage($text), 'do link de pagamento', 80),
            default => EfiGateway::messageNotice($text, EfiGateway::billetMessage($text), 'do boleto', 400),
        };
    }

    public function createPayment(array $input): array
    {
        $b = $this->body($input);
        $card = ($input['billingType'] ?? null) === 'CREDIT_CARD';
        try {
            if (($input['billingType'] ?? null) === 'CARNET') {
                return $this->createCarnet($input, $b);
            }
            $hasDescription = Js::truthy($input['description'] ?? null);
            if ($card) {
                $settings = ['payment_method' => 'credit_card', 'expire_at' => $input['dueDate'], 'request_delivery_address' => false];
                if ($b['discount'] !== null) {
                    $settings['conditional_discount'] = $b['discount'];
                }
                if ($hasDescription) {
                    $settings['message'] = EfiGateway::shortMessage((string) $input['description']);
                }
                $body = ['items' => $b['items'], 'metadata' => Js::obj($b['metadata'])];
                if (Js::truthy($input['payer']['email'] ?? null)) {
                    $body['customer'] = ['email' => $input['payer']['email']];
                }
                $body['settings'] = $settings;
                $r = $this->client->request('POST', '/v1/charge/one-step/link', $body);
            } else {
                $configurations = ['fine' => EfiStatus::efiPercent($input['fine']['value'] ?? 0), 'interest' => EfiStatus::efiDailyInterest($input['interest']['value'] ?? 0)];
                if (($this->opts['daysToWriteOff'] ?? null) !== null) {
                    $configurations['days_to_write_off'] = $this->opts['daysToWriteOff'];
                }
                $billet = ['customer' => EfiGateway::efiCustomer($input['payer']), 'expire_at' => $input['dueDate'], 'configurations' => $configurations];
                if ($b['discount'] !== null) {
                    $billet['conditional_discount'] = $b['discount'];
                }
                $message = EfiGateway::billetMessage($input['description'] ?? null);
                if (Js::truthy($message)) {
                    $billet['message'] = $message;
                }
                $r = $this->client->request('POST', '/v1/charge/one-step', ['items' => $b['items'], 'metadata' => Js::obj($b['metadata']), 'payment' => ['banking_billet' => $billet]]);
            }
            $data = $r['data'] ?? null;
            if (! is_array($data) || (! array_key_exists('charge_id', $data) && ! array_key_exists('id', $data))) {
                throw EfiUpstreamError::upstream('A Efí não confirmou o identificador da cobrança.', null, ambiguous: true);
            }
            $id = (string) ($data['charge_id'] ?? $data['id']);
            $meta = [
                'description' => $input['description'] ?? null,
                'invoiceUrl' => $data['payment_url'] ?? $data['link'] ?? null,
                'billingType' => $input['billingType'] ?? null,
                'payer' => $this->payerMeta($input),
                'fine' => $input['fine'] ?? null,
                'interest' => $input['interest'] ?? null,
                'discount' => $input['discount'] ?? null,
            ] + ($card ? ['dueDate' => $input['dueDate']] : []);
            $this->meta()->set($id, $meta);

            return EfiGateway::fromEfi(array_merge($data, ['custom_id' => $data['custom_id'] ?? $b['metadata']['custom_id'] ?? null, 'expire_at' => $data['expire_at'] ?? $input['dueDate'], 'total' => $data['total'] ?? $b['value']]), $meta) + self::notice([self::textNotice($input)]);
        } catch (EfiUpstreamError $e) {
            // Nunca repete POST às cegas: resposta inconclusiva exige consulta pelo custom_id.
            if (($e->network || $e->ambiguous) && Js::truthy($input['externalReference'] ?? null)) {
                try {
                    $found = $this->findPaymentByExternalReference((string) $input['externalReference']);
                } catch (Throwable) {
                    $found = null;
                }
                if ($found !== null) {
                    return $found + self::notice([self::textNotice($input)]);
                }
            }
            throw $e;
        }
    }

    private function detail(string $id): ?array
    {
        try {
            $data = $this->client->request('GET', '/v1/charge/'.rawurlencode($id))['data'] ?? null;

            return is_array($data) ? $data : null;
        } catch (AppError $e) {
            if ($e->status === 404) {
                return null;
            }
            throw $e;
        }
    }

    /** `detail()` com `.catch(() => null)`. */
    private function detailOrNull(string $id): ?array
    {
        try {
            return $this->detail($id);
        } catch (Throwable) {
            return null;
        }
    }

    private function metaOf(string $id): ?array
    {
        return $this->meta()->get([$id])[$id] ?? null;
    }

    /** Parcela pelo carnê, quando a consulta da cobrança não a encontra. */
    private function carnetParcel(?array $meta, string $id): ?array
    {
        if (! Js::truthy($meta['carnetId'] ?? null)) {
            return null;
        }
        try {
            $carnet = $this->client->request('GET', '/v1/carnet/'.rawurlencode((string) $meta['carnetId']))['data'] ?? null;
        } catch (AppError $e) {
            if ($e->status === 404) {
                return null;
            }
            throw $e;
        }
        foreach ((is_array($carnet) && is_array($carnet['charges'] ?? null) ? $carnet['charges'] : []) as $c) {
            if ((string) ($c['charge_id'] ?? '') === $id) {
                return EfiGateway::carnetParcelRaw($carnet, $c);
            }
        }

        return null;
    }

    public function getPayment(string $id): ?array
    {
        $meta = $this->metaOf($id);
        $raw = $this->detail($id) ?? $this->carnetParcel($meta, $id);

        return $raw === null ? null : EfiGateway::fromEfi($raw, $meta);
    }

    /**
     * Caminho da parcela no carnê (`/v1/carnet/:id/parcel/:n`) ou da cobrança (`/v1/charge/:id`). `form` é a rota do que
     * muda com a forma de cobrança: alterar o vencimento e reenviar por e-mail (a parcela usa o próprio caminho).
     *
     * @return array{carnet: bool, path: string, form: string, meta: ?array}
     */
    private function target(string $id): array
    {
        $meta = $this->metaOf($id);
        $raw = null;
        if (! Js::truthy($meta['carnetId'] ?? null)) {
            // Parcela adotada (sem dados guardados): o detalhe da cobrança informa o carnê e a parcela.
            $raw = $this->detailOrNull($id);
            $carnetId = $raw['carnet']['carnet_id'] ?? null;
            $parcel = $raw['payment']['carnet']['parcel'] ?? null;
            if (Js::truthy($carnetId) && Js::truthy($parcel)) {
                $meta = array_merge($meta ?? [], ['carnetId' => (string) $carnetId, 'parcel' => Js::number($parcel)]);
            }
        }

        if (Js::truthy($meta['carnetId'] ?? null) && Js::truthy($meta['parcel'] ?? null)) {
            $path = '/v1/carnet/'.rawurlencode((string) $meta['carnetId']).'/parcel/'.$meta['parcel'];

            return ['carnet' => true, 'path' => $path, 'form' => $path, 'meta' => $meta];
        }
        $path = '/v1/charge/'.rawurlencode($id);
        $link = ($meta['billingType'] ?? null) === 'CREDIT_CARD' || EfiGateway::linkOf($raw) !== [];

        return ['carnet' => false, 'path' => $path, 'form' => $path.($link ? '/link' : '/billet'), 'meta' => $meta];
    }

    /**
     * `GET /v1/charges` (beta): exige tipo e intervalo de criação; percorre janelas de 180 dias e as páginas.
     *
     * @param  array<string, ?string>  $extra
     * @return list<array<string, mixed>>
     */
    private function list(string $begin, string $end, array $extra = []): array
    {
        $raw = [];
        for ($from = $begin; strcmp($from, $end) <= 0; $from = EfiGateway::addDays($from, self::LIST_WINDOW_DAYS + 1)) {
            $window = EfiGateway::addDays($from, self::LIST_WINDOW_DAYS);
            $to = strcmp($window, $end) < 0 ? $window : $end;
            foreach ([...self::LIST_TYPES, ...self::OPTIONAL_LIST_TYPES] as $chargeType) {
                $optional = in_array($chargeType, self::OPTIONAL_LIST_TYPES, true);
                for ($page = 1; $page <= 100; $page++) {
                    try {
                        $r = $this->client->request('GET', '/v1/charges', null, ['charge_type' => $chargeType, 'begin_date' => $from, 'end_date' => $to, 'limit' => self::LIST_PAGE, 'page' => $page] + $extra);
                    } catch (AppError $e) {
                        if ($optional && $e->status === 422) {
                            $r = ['data' => []];
                        } else {
                            throw $e;
                        }
                    }
                    $data = is_array($r['data'] ?? null) ? array_values($r['data']) : [];
                    array_push($raw, ...$data);
                    if (count($data) < self::LIST_PAGE) {
                        break;
                    }
                }
            }
        }
        $unique = [];
        foreach ($raw as $c) {
            $unique[(string) ($c['charge_id'] ?? $c['id'] ?? '')] = $c;
        }
        $metas = $this->meta()->get(array_map('strval', array_keys($unique)));
        $out = [];
        foreach ($unique as $id => $c) {
            $out[] = EfiGateway::fromEfi($c, $metas[$id] ?? null);
        }

        return $out;
    }

    public function listPayments(array $filter): array
    {
        $today = EfiStatus::todaySP();
        // A listagem filtra pela criação: uma cobrança que vence no período pode ter sido criada até um ano antes.
        $begin = EfiGateway::addDays($filter['dueFrom'] ?? $today, -365);
        $ref = $filter['externalReference'] ?? null;
        $all = $this->list($begin, $today, ['custom_id' => Js::truthy($ref) ? EfiGateway::toEfiRef((string) $ref) : null]);

        return array_values(array_filter($all, static fn (array $p) => (! Js::truthy($filter['dueFrom'] ?? null) || strcmp($p['dueDate'], $filter['dueFrom']) >= 0)
            && (! Js::truthy($filter['dueTo'] ?? null) || strcmp($p['dueDate'], $filter['dueTo']) <= 0)
            && (! Js::truthy($ref) || $p['externalReference'] === $ref)));
    }

    public function findPaymentByExternalReference(string $ref): ?array
    {
        $today = EfiStatus::todaySP();
        $found = $this->list(EfiGateway::addDays($today, -30), $today, ['custom_id' => EfiGateway::toEfiRef($ref)]);
        // Boleto expirado ou estornado não aceita pagamento: não vale como a cobrança procurada.
        // Carnê adotado: a parcela de vencimento mais próximo é a 1ª.
        $found = array_values(array_filter($found, static fn (array $p) => $p['externalReference'] === $ref && ! in_array($p['status'], ['CANCELED', 'REFUNDED'], true)));
        usort($found, static fn ($a, $b) => strcmp($a['dueDate'], $b['dueDate']));

        return $found[0] ?? null;
    }

    public function updatePayment(string $id, array $input): array
    {
        if (Js::truthy($input['dueDate'] ?? null)) {
            ['form' => $form, 'meta' => $meta] = $this->target($id);
            $this->client->request('PUT', $form, ['expire_at' => $input['dueDate']]);
            if (isset($meta['dueDate'])) {
                $this->meta()->set($id, ['dueDate' => $input['dueDate']] + $meta);
            }
        }
        $p = $this->getPayment($id);
        if ($p === null) {
            throw new AppError(404, 'EFI_NOT_FOUND', 'Cobrança não encontrada na Efí.');
        }

        return $p;
    }

    public function deletePayment(string $id): void
    {
        $this->client->request('PUT', $this->target($id)['path'].'/cancel');
    }

    public function identificationField(string $id): ?array
    {
        $raw = $this->detailOrNull($id);
        $barcode = EfiGateway::billetOf($raw)['barcode'] ?? $raw['barcode'] ?? $this->metaOf($id)['barcode'] ?? null;

        return Js::truthy($barcode) ? ['identificationField' => (string) $barcode] : null;
    }

    public function pixQrCode(string $id): ?array
    {
        $raw = $this->detailOrNull($id);
        $meta = $this->metaOf($id);
        $billet = $raw !== null ? EfiGateway::billetOf($raw) : [];
        $pix = $billet['pix'] ?? $raw['payment']['pix'] ?? $raw['pix'] ?? $meta['pix'] ?? null;
        if (! Js::truthy($pix['qrcode'] ?? null)) {
            return null;
        }
        $image = (string) preg_replace('/^data:image\/[a-z+]+;base64,/', '', (string) ($pix['qrcode_image'] ?? ''));

        return ['payload' => (string) $pix['qrcode'], 'encodedImage' => $image, 'expirationDate' => substr((string) ($billet['expire_at'] ?? EfiStatus::todaySP()), 0, 10).' 23:59:59'];
    }

    public function chargeDetail(string $id): ?array
    {
        $meta = $this->metaOf($id);
        $raw = $this->detail($id) ?? $this->carnetParcel($meta, $id);
        if ($raw === null) {
            return null;
        }
        $payment = EfiGateway::fromEfi($raw, $meta);
        $billet = EfiGateway::billetOf($raw);
        $carnetId = $raw['carnet']['carnet_id'] ?? $meta['carnetId'] ?? null;

        return [
            'payment' => $payment,
            'customer' => EfiGateway::efiCustomerInfo($raw['customer'] ?? null, $meta['payer'] ?? null),
            'history' => EfiGateway::efiHistory($raw['history'] ?? null),
            'items' => EfiGateway::efiItems($raw['items'] ?? null),
            'links' => ['view' => $billet['parcel_link'] ?? $billet['link'] ?? EfiGateway::linkOf($raw)['payment_url'] ?? $raw['payment_url'] ?? $meta['invoiceUrl'] ?? null, 'pdf' => $billet['pdf']['charge'] ?? $meta['bankSlipUrl'] ?? null],
            'carnet' => Js::truthy($carnetId) ? ['id' => (string) $carnetId, 'parcel' => $payment['installmentNumber'] ?? null, 'parcels' => $meta['parcels'] ?? null] : null,
            'createdAt' => $raw['created_at'] ?? null,
        ];
    }

    public function carnetDetail(string $carnetId): ?array
    {
        try {
            $carnet = $this->client->request('GET', '/v1/carnet/'.rawurlencode($carnetId))['data'] ?? null;
        } catch (AppError $e) {
            if ($e->status === 404) {
                return null;
            }
            throw $e;
        }
        if (! Js::truthy($carnet) || ! is_array($carnet)) {
            return null;
        }
        $charges = is_array($carnet['charges'] ?? null) ? array_values($carnet['charges']) : [];
        usort($charges, static fn ($a, $b) => Js::number($a['parcel'] ?? null) <=> Js::number($b['parcel'] ?? null));
        $metas = $this->meta()->get(array_map(static fn ($c) => (string) $c['charge_id'], $charges));
        // Cliente e itens não vêm no carnê: a 1ª parcela traz os dados da cobrança.
        $first = $charges !== [] ? $this->detailOrNull((string) $charges[0]['charge_id']) : null;
        $count = count($charges);
        $parcels = array_map(function (array $c) use ($carnet, $first, $metas, $count) {
            $m = $metas[(string) $c['charge_id']] ?? null;
            $raw = EfiGateway::carnetParcelRaw(array_merge($carnet, ['customer' => $first['customer'] ?? null]), array_merge($c, ['value' => $c['value'] ?? $c['total'] ?? $first['total'] ?? null]));
            $payment = EfiGateway::fromEfi($raw, $m !== null ? array_merge($m, ['parcels' => $count]) : ['parcels' => $count, 'billingType' => 'CARNET']);

            return $payment + ['links' => ['view' => $c['parcel_link'] ?? $c['url'] ?? null, 'pdf' => $c['pdf']['charge'] ?? null]];
        }, $charges);
        $sum = 0;
        foreach ($parcels as $p) {
            $sum += $p['value'];
        }

        return [
            'id' => (string) ($carnet['carnet_id'] ?? $carnetId),
            'status' => $carnet['status'] ?? null,
            'value' => array_key_exists('value', $carnet) ? EfiStatus::fromCents($carnet['value']) : $sum,
            'createdAt' => $carnet['created_at'] ?? $first['created_at'] ?? null,
            'customer' => EfiGateway::efiCustomerInfo($first['customer'] ?? null, $metas[(string) ($charges[0]['charge_id'] ?? '')]['payer'] ?? null),
            'history' => EfiGateway::efiHistory($carnet['history'] ?? null),
            'items' => EfiGateway::efiItems($first['items'] ?? null),
            'links' => ['view' => $carnet['carnet_link'] ?? $carnet['link'] ?? null, 'pdf' => $carnet['pdf']['carnet'] ?? null, 'cover' => $carnet['pdf']['cover'] ?? $carnet['cover'] ?? null],
            'parcels' => $parcels,
        ];
    }

    /** Baixa manual (`settle`): marca como paga sem movimentar a conta Efí. */
    public function settle(string $id): void
    {
        $this->client->request('PUT', $this->target($id)['path'].'/settle');
    }

    public function cancelCarnet(string $carnetId): void
    {
        $this->client->request('PUT', '/v1/carnet/'.rawurlencode($carnetId).'/cancel');
    }

    /** Anotação no histórico da cobrança ou do carnê (1–255 caracteres). */
    public function addNote(array $target, string $description): void
    {
        $path = array_key_exists('carnetId', $target) ? '/v1/carnet/'.rawurlencode($target['carnetId']).'/history' : '/v1/charge/'.rawurlencode($target['chargeId']).'/history';
        $this->client->request('POST', $path, ['description' => $description]);
    }

    /** Reenvio por e-mail: carnê inteiro, parcela de carnê, boleto ou link de pagamento. */
    public function resend(array $target, string $email): void
    {
        if (array_key_exists('carnetId', $target)) {
            $this->client->request('POST', '/v1/carnet/'.rawurlencode($target['carnetId']).'/resend', ['email' => $email]);

            return;
        }
        $this->client->request('POST', $this->target($target['chargeId'])['form'].'/resend', ['email' => $email]);
    }

    /** Cobranças criadas no intervalo (emitidas pelo Orvya ou no painel/app da Efí): base do espelho local. */
    public function listCreated(string $begin, string $end): array
    {
        return $this->list($begin, $end);
    }

    /**
     * Vincula uma cobrança emitida fora do Orvya a um registro do Orvya: grava o `custom_id` e a URL de notificação
     * (`PUT /v1/charge/:id/metadata`), para que as próximas mudanças de situação cheguem como as das cobranças emitidas aqui.
     */
    public function linkReference(string $id, string $ref): void
    {
        $t = $this->target($id);
        if ($t['carnet']) {
            throw EfiGateway::unsupported('O vínculo de parcelas de carnê');
        }
        $body = ['custom_id' => EfiGateway::toEfiRef($ref)];
        if (Js::truthy($this->opts['notificationUrl'] ?? null)) {
            $body['notification_url'] = $this->opts['notificationUrl'];
        }
        $this->client->request('PUT', "{$t['path']}/metadata", $body);
    }

    /**
     * Histórico de mudanças de situação de uma notificação (`GET /v1/notification/:token`).
     *
     * @return list<array<string, mixed>> EfiNotificationEvent
     */
    public function notification(string $token): array
    {
        $data = $this->client->request('GET', '/v1/notification/'.rawurlencode($token))['data'] ?? null;

        return is_array($data) ? array_values($data) : [];
    }

    /** Guarda o valor pago que a notificação informou: o detalhe da cobrança não o traz. */
    public function rememberPaidValue(string $id, int $cents): void
    {
        $this->meta()->set($id, ['paidCents' => $cents] + ($this->metaOf($id) ?? []));
    }

    public function listInvoices(array $filter): array
    {
        return [];
    }

    public function createInvoice(array $input): array
    {
        throw EfiGateway::unsupported('A nota fiscal (NFS-e)');
    }

    public function municipalServices(string $description): array
    {
        throw EfiGateway::unsupported('A nota fiscal (NFS-e)');
    }

    /** A Efí não registra webhook por conta: a URL de notificação vai em cada cobrança. */
    public function listWebhooks(): array
    {
        return [];
    }

    public function saveWebhook(array $cfg): array
    {
        throw EfiGateway::unsupported('O registro de webhook');
    }

    public function deleteWebhook(string $id): void
    {
        // nada a remover
    }

    /** Homologação: a baixa manual (`settle`) confirma a cobrança e gera notificação. */
    public function sandboxConfirm(string $id): void
    {
        if ($this->mode !== 'SANDBOX') {
            throw Errors::conflict('NOT_SANDBOX', 'Simulação disponível somente no ambiente de homologação.');
        }
        $this->client->request('PUT', $this->target($id)['path'].'/settle');
    }

    public function sandboxOverdue(string $id): void
    {
        throw EfiGateway::unsupported('A simulação de vencimento');
    }
}
