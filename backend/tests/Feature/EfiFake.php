<?php

namespace Tests\Feature;

use App\Modules\Efi\EfiMetaStore;
use GuzzleHttp\Promise\PromiseInterface;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

/**
 * API Cobranças da Efí em memória para os testes (equivale a test/fixtures/fake-efi.ts): autorização OAuth, boleto/link
 * one-step, detalhe, listagem, carnê, alteração de vencimento, cancelamento, baixa manual e notificações, por `Http::fake`.
 * Nenhuma chamada sai para a Efí.
 */
final class EfiFake
{
    public const CLIENT_ID = 'Client_Id_teste';

    public const CLIENT_SECRET = 'Client_Secret_teste';

    /** @var array<int, array<string, mixed>> */
    public array $charges = [];

    /** @var array<int, array<string, mixed>> */
    public array $carnets = [];

    /** @var list<array{method: string, path: string, body: mixed, query: array<string, string>}> */
    public array $requests = [];

    /** @var array<string, array{status: int, body?: mixed}> */
    public array $failNext = [];

    /** @var array<string, int> por caminho: a cobrança é criada, mas a resposta se perde com esta situação */
    public array $loseNext = [];

    /** @var list<array<string, mixed>> */
    public array $resends = [];

    public int $authorizations = 0;

    /** O detalhe do boleto volta sem a linha digitável e sem o PIX. */
    public bool $withoutSlip = false;

    public bool $parcelsAsCharges = true;

    private int $nextId = 1000;

    public function __construct(public string $host = 'https://efi-fake.test') {}

    /** Instala o fake nos hosts indicados (o da Efí real, em homologação, ou o host de teste). */
    public function install(array $hosts = []): void
    {
        $handler = fn (Request $r) => $this->handle($r);
        $patterns = [$this->host.'/*' => $handler];
        foreach ($hosts as $h) {
            $patterns[$h.'/*'] = $handler;
        }
        Http::fake($patterns);
    }

    /** Parâmetros de query, sem o `parse_str` que trocaria pontos por sublinhados. */
    public static function queryOf(string $url): array
    {
        $out = [];
        foreach (explode('&', (string) parse_url($url, PHP_URL_QUERY)) as $pair) {
            if ($pair === '') {
                continue;
            }
            [$k, $v] = array_pad(explode('=', $pair, 2), 2, '');
            $out[urldecode($k)] = urldecode($v);
        }

        return $out;
    }

    private function ok(mixed $data, int $status = 200): PromiseInterface
    {
        return Http::response(['code' => $status, 'data' => $data], $status);
    }

    private static function day(int $offset = 0): string
    {
        return gmdate('Y-m-d', time() - 3 * 3600 + $offset * 86400);
    }

    private function handle(Request $r): PromiseInterface
    {
        $path = (string) parse_url($r->url(), PHP_URL_PATH);
        $method = $r->method();
        $query = self::queryOf($r->url());
        $body = $r->body() !== '' ? json_decode($r->body(), true) : null;
        if ($path === '/v1/authorize') {
            $this->authorizations++;
            $ok = $r->header('Authorization')[0] === 'Basic '.base64_encode(self::CLIENT_ID.':'.self::CLIENT_SECRET);

            return $ok ? Http::response(['access_token' => 'tok-'.$this->authorizations, 'expires_in' => 600], 200) : Http::response(['error' => 'invalid_client'], 401);
        }
        $this->requests[] = ['method' => $method, 'path' => $path, 'body' => $body, 'query' => $query];
        if (isset($this->failNext[$path])) {
            $f = $this->failNext[$path];
            unset($this->failNext[$path]);

            return Http::response($f['body'] ?? '', $f['status']);
        }

        if (isset($this->loseNext[$path])) {
            $status = $this->loseNext[$path];
            unset($this->loseNext[$path]);
            $this->handle($r);

            return Http::response('', $status);
        }

        return match (true) {
            $method === 'POST' && $path === '/v1/charge/one-step' => $this->oneStep($body),
            $method === 'POST' && $path === '/v1/charge/one-step/link' => $this->link($body),
            $method === 'GET' && $path === '/v1/charges' => $this->list($query),
            $method === 'POST' && $path === '/v1/carnet' => $this->createCarnet($body),
            (bool) preg_match('#^/v1/carnet/(\d+)$#', $path, $m) && $method === 'GET' => isset($this->carnets[(int) $m[1]]) ? $this->ok($this->carnetView((int) $m[1])) : Http::response(['error' => 'not_found'], 404),
            (bool) preg_match('#^/v1/carnet/(\d+)/parcel/(\d+)(/cancel|/settle)?$#', $path, $m) && $method === 'PUT' => $this->parcelAction((int) $m[1], (int) $m[2], $m[3] ?? '', $body),
            (bool) preg_match('#^/v1/carnet/(\d+)/cancel$#', $path, $m) && $method === 'PUT' => $this->carnetCancel((int) $m[1]),
            (bool) preg_match('#^/v1/carnet/(\d+)/resend$#', $path, $m) && $method === 'POST' => $this->resendRecord(['carnet' => (int) $m[1], 'email' => $body['email'] ?? null]),
            (bool) preg_match('#^/v1/carnet/(\d+)/history$#', $path, $m) && $method === 'POST' => $this->ok(['ok' => true]),
            (bool) preg_match('#^/v1/charge/(\d+)$#', $path, $m) && $method === 'GET' => $this->detail((int) $m[1]),
            (bool) preg_match('#^/v1/charge/(\d+)/billet$#', $path, $m) && $method === 'PUT' => $this->refuseOther((int) $m[1], 'banking_billet') ?? $this->setDue((int) $m[1], $body),
            (bool) preg_match('#^/v1/charge/(\d+)/link$#', $path, $m) && $method === 'PUT' => $this->refuseOther((int) $m[1], 'link') ?? $this->setDue((int) $m[1], $body),
            (bool) preg_match('#^/v1/charge/(\d+)/cancel$#', $path, $m) && $method === 'PUT' => $this->mutate((int) $m[1], 'canceled'),
            (bool) preg_match('#^/v1/charge/(\d+)/settle$#', $path, $m) && $method === 'PUT' => $this->mutate((int) $m[1], 'settled'),
            (bool) preg_match('#^/v1/charge/(\d+)/metadata$#', $path, $m) && $method === 'PUT' => $this->setMetadata((int) $m[1], $body),
            (bool) preg_match('#^/v1/charge/(\d+)/history$#', $path, $m) && $method === 'POST' => $this->addNote((int) $m[1], $body),
            (bool) preg_match('#^/v1/charge/(\d+)/(billet|link)/resend$#', $path, $m) && $method === 'POST' => $this->refuseOther((int) $m[1], $m[2] === 'link' ? 'link' : 'banking_billet') ?? $this->resendRecord(['charge' => (int) $m[1], 'email' => $body['email'] ?? null]),
            (bool) preg_match('#^/v1/notification/(.+)$#', $path, $m) && $method === 'GET' => $this->notification($m[1]),
            default => Http::response(['error' => 'route_not_found', 'error_description' => "$method $path"], 404),
        };
    }

    /** A Efí só aceita as rotas de boleto em boleto e as de link em link de pagamento. */
    private function refuseOther(int $id, string $method): ?PromiseInterface
    {
        return isset($this->charges[$id]) && $this->charges[$id]['method'] !== $method
            ? Http::response(['code' => 3500034, 'error' => 'invalid_operation', 'error_description' => 'Operação não permitida para esta forma de pagamento.'], 400)
            : null;
    }

    private function resendRecord(array $r): PromiseInterface
    {
        $this->resends[] = $r;

        return $this->ok(['ok' => true]);
    }

    private function newCharge(array $base): array
    {
        $id = ++$this->nextId;
        $charge = $base + [
            'charge_id' => $id, 'status' => 'waiting', 'total' => 0, 'custom_id' => null, 'created_at' => (new \DateTimeImmutable('now', new \DateTimeZone('America/Sao_Paulo')))->format('Y-m-d H:i:s'), 'notification_url' => null, 'items' => [], 'customer' => [],
            'method' => 'banking_billet', 'carnet' => null, 'expire_at' => self::day(5), 'configurations' => [], 'history' => [], 'notes' => [],
        ];
        $this->charges[$id] = $charge;

        return $charge;
    }

    /** Cobrança emitida fora do Orvya (painel/app da Efí). */
    public function addExternal(array $base): array
    {
        return $this->newCharge($base);
    }

    private function oneStep(?array $body): PromiseInterface
    {
        $billet = $body['payment']['banking_billet'] ?? [];
        if (($billet['customer'] ?? []) === [] && ($body['items'] ?? []) === []) {
            return Http::response(['error' => 'validation_error', 'error_description' => ['property' => '/customer', 'message' => 'Dados do pagador inválidos']], 400);
        }
        $c = $this->newCharge([
            'total' => array_sum(array_column($body['items'] ?? [], 'value')), 'custom_id' => $body['metadata']['custom_id'] ?? null, 'notification_url' => $body['metadata']['notification_url'] ?? null,
            'items' => $body['items'] ?? [], 'customer' => $billet['customer'] ?? [], 'expire_at' => $billet['expire_at'] ?? self::day(5), 'configurations' => $billet['configurations'] ?? [],
        ]);

        return $this->ok(['charge_id' => $c['charge_id'], 'status' => 'waiting', 'total' => $c['total'], 'custom_id' => $c['custom_id'], 'payment' => 'banking_billet', 'expire_at' => $c['expire_at'], 'barcode' => '34191.'.$c['charge_id'], 'pix' => $this->pix($c), 'billet_link' => 'https://link.efipay.com.br/'.$c['charge_id'], 'pdf' => ['charge' => $this->pdf($c)]]);
    }

    private function link(?array $body): PromiseInterface
    {
        $c = $this->newCharge(['status' => 'link', 'method' => 'link', 'total' => array_sum(array_column($body['items'] ?? [], 'value')), 'custom_id' => $body['metadata']['custom_id'] ?? null, 'notification_url' => $body['metadata']['notification_url'] ?? null, 'items' => $body['items'] ?? [], 'customer' => $body['customer'] ?? [], 'expire_at' => $body['settings']['expire_at'] ?? self::day(5)]);

        return $this->ok(['charge_id' => $c['charge_id'], 'status' => 'link', 'total' => $c['total'], 'custom_id' => $c['custom_id'], 'payment_url' => 'https://pagamento.efipay.com.br/'.$c['charge_id'], 'expire_at' => $c['expire_at']]);
    }

    private function pix(array $c): array
    {
        return ['qrcode' => '00020126-'.$c['charge_id'], 'qrcode_image' => 'data:image/png;base64,QUJD'];
    }

    private function pdf(array $c): string
    {
        return 'https://download.efipay.com.br/'.$c['charge_id'].'.pdf';
    }

    private function createCarnet(?array $body): PromiseInterface
    {
        $id = ++$this->nextId;
        $repeats = (int) ($body['repeats'] ?? 1);
        $total = array_sum(array_column($body['items'] ?? [], 'value'));
        $each = (int) floor($total / $repeats);
        $charges = [];
        for ($i = 1; $i <= $repeats; $i++) {
            $due = gmdate('Y-m-d', (int) strtotime(($body['expire_at'] ?? self::day(5)).'T12:00:00Z +'.($i - 1).' month'));
            $c = $this->newCharge(['total' => $each, 'custom_id' => $body['metadata']['custom_id'] ?? null, 'notification_url' => $body['metadata']['notification_url'] ?? null, 'items' => $body['items'] ?? [], 'customer' => $body['customer'] ?? [], 'method' => 'carnet', 'carnet' => ['id' => $id, 'parcel' => $i], 'expire_at' => $due, 'configurations' => $body['configurations'] ?? []]);
            $charges[] = $c['charge_id'];
        }
        $this->carnets[$id] = ['charges' => $charges, 'custom_id' => $body['metadata']['custom_id'] ?? null, 'status' => 'active'];

        return $this->ok($this->carnetView($id));
    }

    private function carnetView(int $id): array
    {
        $parcels = [];
        foreach ($this->carnets[$id]['charges'] as $cid) {
            $c = $this->charges[$cid];
            $parcels[] = ['charge_id' => $c['charge_id'], 'parcel' => $c['carnet']['parcel'], 'status' => $c['status'], 'value' => $c['total'], 'expire_at' => $c['expire_at'], 'url' => "https://link.efipay.com.br/carne/{$c['charge_id']}", 'parcel_link' => "https://link.efipay.com.br/carne/{$c['charge_id']}", 'pdf' => ['charge' => "https://download.efipay.com.br/carne/{$c['charge_id']}.pdf"], 'barcode' => '34191.'.$c['charge_id'], 'pix' => $this->pix($c), 'configurations' => $c['configurations']];
        }

        return ['carnet_id' => $id, 'status' => $this->carnets[$id]['status'], 'custom_id' => $this->carnets[$id]['custom_id'], 'link' => "https://link.efipay.com.br/carne/$id", 'pdf' => ['carnet' => "https://download.efipay.com.br/carne/$id.pdf"], 'charges' => $parcels];
    }

    private function parcelCharge(int $carnet, int $parcel): ?int
    {
        return $this->carnets[$carnet]['charges'][$parcel - 1] ?? null;
    }

    private function parcelAction(int $carnet, int $parcel, string $action, ?array $body): PromiseInterface
    {
        $cid = $this->parcelCharge($carnet, $parcel);
        if ($cid === null) {
            return Http::response(['error' => 'not_found'], 404);
        }
        if ($action === '/cancel') {
            $this->transition($cid, 'canceled');
        } elseif ($action === '/settle') {
            $this->transition($cid, 'settled');
        } else {
            $this->charges[$cid]['expire_at'] = $body['expire_at'] ?? $this->charges[$cid]['expire_at'];
        }

        return $this->ok(['ok' => true]);
    }

    private function carnetCancel(int $carnet): PromiseInterface
    {
        foreach ($this->carnets[$carnet]['charges'] as $cid) {
            $this->transition($cid, 'canceled');
        }
        $this->carnets[$carnet]['status'] = 'canceled';

        return $this->ok(['ok' => true]);
    }

    private function detailView(array $c, bool $listing = false): array
    {
        $billet = ['expire_at' => $c['expire_at'], 'link' => 'https://link.efipay.com.br/'.$c['charge_id'], 'pdf' => ['charge' => $this->pdf($c)], 'barcode' => $this->withoutSlip ? null : '34191.'.$c['charge_id'], 'pix' => $this->withoutSlip ? null : $this->pix($c), 'configurations' => $c['configurations']];
        $view = ['charge_id' => $c['charge_id'], 'status' => $c['status'], 'total' => $c['total'], 'custom_id' => $c['custom_id'], 'created_at' => $c['created_at'], 'customer' => $c['customer'], 'items' => $c['items']];
        if (! $listing) {
            $view['history'] = array_merge([['message' => 'Cobrança criada', 'created_at' => $c['created_at']]], array_map(static fn ($h) => ['message' => "Situação alterada para {$h['current']}", 'created_at' => $h['created_at']], $c['history']), $c['notes']);
        }
        if ($c['method'] === 'carnet') {
            $view['carnet'] = ['carnet_id' => $c['carnet']['id']];
            $view['payment'] = ['method' => 'carnet', 'carnet' => ['parcel' => $c['carnet']['parcel'], 'pdf' => ['charge' => "https://download.efipay.com.br/carne/{$c['charge_id']}.pdf"], 'barcode' => '34191.'.$c['charge_id'], 'pix' => $this->pix($c), 'expire_at' => $c['expire_at'], 'configurations' => $c['configurations']]];
        } elseif ($c['method'] === 'link') {
            // Como na Efí: os dados do link vêm em `link`, e o pagamento só existe depois de pago.
            $view['link'] = ['message' => null, 'expire_at' => $c['expire_at'], 'request_delivery_address' => false, 'payment_method' => 'credit_card', 'payment_url' => 'https://pagamento.efipay.com.br/'.$c['charge_id']];
            if (in_array($c['status'], ['paid', 'approved', 'settled'], true)) {
                $view['payment'] = [$listing ? 'payment_method' : 'method' => 'credit_card'];
            }
        } else {
            $view['payment'] = ['method' => 'banking_billet', 'banking_billet' => $billet];
        }

        return $view;
    }

    private function detail(int $id): PromiseInterface
    {
        $c = $this->charges[$id] ?? null;
        if ($c === null || ($c['method'] === 'carnet' && ! $this->parcelsAsCharges)) {
            return Http::response(['error' => 'not_found'], 404);
        }

        return $this->ok($this->detailView($c));
    }

    private function list(array $q): PromiseInterface
    {
        $type = $q['charge_type'] ?? '';
        $method = ['billet' => 'banking_billet', 'card' => 'link', 'carnet' => 'carnet'][$type] ?? null;
        $rows = array_values(array_filter($this->charges, static function ($c) use ($method, $q) {
            $created = substr($c['created_at'], 0, 10);

            return $c['method'] === $method && $created >= $q['begin_date'] && $created <= $q['end_date'] && (! isset($q['custom_id']) || $c['custom_id'] === $q['custom_id']);
        }));
        $limit = (int) ($q['limit'] ?? 100);
        $page = (int) ($q['page'] ?? 1);

        return $this->ok(array_map(fn ($c) => $this->detailView($c, true), array_slice($rows, ($page - 1) * $limit, $limit)));
    }

    private function setDue(int $id, ?array $body): PromiseInterface
    {
        if (! isset($this->charges[$id])) {
            return Http::response(['error' => 'not_found'], 404);
        }
        $this->charges[$id]['expire_at'] = $body['expire_at'] ?? $this->charges[$id]['expire_at'];

        return $this->ok(['ok' => true]);
    }

    private function mutate(int $id, string $status): PromiseInterface
    {
        if (! isset($this->charges[$id])) {
            return Http::response(['error' => 'not_found'], 404);
        }
        $this->transition($id, $status);

        return $this->ok(['ok' => true]);
    }

    private function setMetadata(int $id, ?array $body): PromiseInterface
    {
        if (! isset($this->charges[$id])) {
            return Http::response(['error' => 'not_found'], 404);
        }
        $this->charges[$id]['custom_id'] = $body['custom_id'] ?? $this->charges[$id]['custom_id'];
        $this->charges[$id]['notification_url'] = $body['notification_url'] ?? $this->charges[$id]['notification_url'];

        return $this->ok(['ok' => true]);
    }

    private function addNote(int $id, ?array $body): PromiseInterface
    {
        $this->charges[$id]['notes'][] = ['message' => $body['description'] ?? '', 'created_at' => (new \DateTimeImmutable('now', new \DateTimeZone('America/Sao_Paulo')))->format('Y-m-d H:i:s')];

        return $this->ok(['ok' => true]);
    }

    /** Muda a situação como a Efí faria (gera evento de notificação) e devolve o token da notificação. */
    public function transition(int $id, string $status, array $extra = []): string
    {
        $c = &$this->charges[$id];
        $previous = $c['status'];
        $c['status'] = $status;
        $c['history'][] = ['id' => count($c['history']) + 1, 'previous' => $previous, 'current' => $status, 'created_at' => (new \DateTimeImmutable('now', new \DateTimeZone('America/Sao_Paulo')))->format('Y-m-d H:i:s')] + $extra;

        return "ntf-$id-".count($c['history']);
    }

    private function notification(string $token): PromiseInterface
    {
        if (! preg_match('/^ntf-(\d+)-\d+$/', $token, $m) || ! isset($this->charges[(int) $m[1]])) {
            return Http::response(['error' => 'not_found'], 404);
        }
        $c = $this->charges[(int) $m[1]];
        $type = $c['method'] === 'carnet' ? 'carnet_charge' : 'charge';
        $events = array_map(static fn ($h) => ['id' => $h['id'], 'type' => $type, 'custom_id' => $c['custom_id'], 'status' => ['current' => $h['current'], 'previous' => $h['previous']], 'identifiers' => ['charge_id' => $c['charge_id']], 'created_at' => $h['created_at'], 'received_by_bank_at' => $h['received_by_bank_at'] ?? null, 'value' => $h['value'] ?? null], $c['history']);

        // A ordem do array não é garantida pela Efí: devolve do mais novo para o mais antigo.
        return $this->ok(array_values(array_reverse($events)));
    }

    public static function memoryMeta(): EfiMetaStore
    {
        return new class implements EfiMetaStore
        {
            /** @var array<string, array<string, mixed>> */
            public array $data = [];

            public function get(array $ids): array
            {
                $out = [];
                foreach ($ids as $i) {
                    if (isset($this->data[$i])) {
                        $out[$i] = $this->data[$i];
                    }
                }

                return $out;
            }

            public function set(string $id, array $meta): void
            {
                $this->data[$id] = $meta;
            }
        };
    }
}
