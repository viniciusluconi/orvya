<?php

namespace App\Modules\Efi;

use App\Core\Support\Js;
use Illuminate\Support\Carbon;
use Throwable;

/** API Pix real (certificado da conta). */
class RealEfiAccountGateway implements EfiAccountGateway
{
    private const PAGE_SIZE = 1000;

    private const MAX_PAGES = 50;

    public bool $simulated = false;

    public function __construct(public readonly EfiPixClient $client) {}

    public function balance(): array
    {
        $r = $this->client->request('GET', '/v2/gn/saldo/', null, ['bloqueios' => true]);

        return ['available' => EfiPixGateway::num($r['saldo'] ?? null), 'blocked' => EfiPixGateway::blockedOf($r['bloqueios'] ?? null)];
    }

    private static function iso(Carbon $d): string
    {
        return Js::isoFromMs((int) $d->valueOf());
    }

    /**
     * Listagens paginadas no padrão da API Pix (`paginacao.paginaAtual`, `parametros.paginacao.quantidadeDePaginas`).
     *
     * @return list<array<string, mixed>>
     */
    private function pages(string $path, Carbon $inicio, Carbon $fim): array
    {
        $out = [];
        for ($page = 0; $page < self::MAX_PAGES; $page++) {
            $r = $this->client->request('GET', $path, null, [
                'inicio' => self::iso($inicio),
                'fim' => self::iso($fim),
                'paginacao.paginaAtual' => $page,
                'paginacao.itensPorPagina' => self::PAGE_SIZE,
            ]);
            $items = is_array($r['pix'] ?? null) ? array_values($r['pix']) : [];
            array_push($out, ...$items);
            $total = Js::number($r['parametros']['paginacao']['quantidadeDePaginas'] ?? 1);
            if ($page + 1 >= $total || count($items) < self::PAGE_SIZE) {
                break;
            }
        }

        return $out;
    }

    /** `String(x)` para identificadores: valores não escalares ficam vazios. */
    private static function str(mixed $v): string
    {
        return is_scalar($v) ? (string) $v : '';
    }

    public function received(Carbon $inicio, Carbon $fim): array
    {
        $lines = [];
        foreach ($this->pages('/v2/pix', $inicio, $fim) as $p) {
            $e2e = self::str($p['endToEndId'] ?? '');
            if ($e2e === '') {
                continue;
            }
            $payer = EfiPixGateway::party($p['gnExtras']['pagador'] ?? $p['pagador'] ?? null);
            $at = EfiPixGateway::when($p['horario'] ?? null, $fim);
            $lines[] = [
                'source' => 'PIX_IN', 'externalId' => $e2e, 'direction' => 'IN', 'amount' => EfiPixGateway::num($p['valor'] ?? null), 'occurredAt' => $at, 'status' => 'REALIZADO',
                'counterpartName' => $payer['name'], 'counterpartDocMasked' => $payer['doc'], 'counterpartBank' => $payer['bank'],
                'description' => Js::truthy($p['infoPagador'] ?? null) ? mb_substr((string) $p['infoPagador'], 0, 200) : null, 'txid' => $p['txid'] ?? null, 'endToEndId' => $e2e, 'raw' => $p,
            ];
            foreach (is_array($p['devolucoes'] ?? null) ? $p['devolucoes'] : [] as $d) {
                $id = self::str($d['id'] ?? $d['rtrId'] ?? '');
                if ($id === '') {
                    continue;
                }
                $lines[] = [
                    'source' => 'REFUND_OUT', 'externalId' => "$e2e:$id", 'direction' => 'OUT', 'amount' => EfiPixGateway::num($d['valor'] ?? null),
                    'occurredAt' => EfiPixGateway::when($d['horario']['liquidacao'] ?? $d['horario']['solicitacao'] ?? null, $at),
                    'status' => $d['status'] ?? null, 'counterpartName' => $payer['name'], 'counterpartDocMasked' => $payer['doc'], 'counterpartBank' => $payer['bank'],
                    'description' => $d['motivo'] ?? $d['natureza'] ?? null, 'txid' => $p['txid'] ?? null, 'endToEndId' => $d['rtrId'] ?? null, 'raw' => $d,
                ];
            }
        }

        return $lines;
    }

    public function sent(Carbon $inicio, Carbon $fim): array
    {
        $lines = [];
        foreach ($this->pages('/v2/gn/pix/enviados', $inicio, $fim) as $p) {
            $e2e = self::str($p['endToEndId'] ?? $p['e2eId'] ?? '');
            $id = $e2e !== '' ? $e2e : self::str($p['idEnvio'] ?? '');
            if ($id === '') {
                continue;
            }
            $to = EfiPixGateway::party($p['favorecido'] ?? null);
            $bank = $to['bank'] ?? (Js::truthy($p['favorecido']['chave'] ?? null) ? "Chave {$p['favorecido']['chave']}" : null);
            $lines[] = [
                'source' => 'PIX_OUT', 'externalId' => $id, 'direction' => 'OUT', 'amount' => EfiPixGateway::num($p['valor'] ?? null),
                'occurredAt' => EfiPixGateway::when($p['horario']['liquidacao'] ?? $p['horario']['solicitacao'] ?? null, $fim),
                'status' => $p['status'] ?? null, 'counterpartName' => $to['name'], 'counterpartDocMasked' => $to['doc'], 'counterpartBank' => $bank,
                'description' => Js::truthy($p['infoPagador'] ?? null) ? mb_substr((string) $p['infoPagador'], 0, 200) : null, 'txid' => null, 'endToEndId' => $e2e !== '' ? $e2e : null, 'raw' => $p,
            ];
            foreach (is_array($p['devolucoes'] ?? null) ? $p['devolucoes'] : [] as $d) {
                $rid = self::str($d['id'] ?? $d['rtrId'] ?? '');
                if ($rid === '') {
                    continue;
                }
                $lines[] = [
                    'source' => 'REFUND_IN', 'externalId' => "$id:$rid", 'direction' => 'IN', 'amount' => EfiPixGateway::num($d['valor'] ?? null),
                    'occurredAt' => EfiPixGateway::when($d['horario']['liquidacao'] ?? $d['horario']['solicitacao'] ?? null, $fim),
                    'status' => $d['status'] ?? null, 'counterpartName' => $to['name'], 'counterpartDocMasked' => $to['doc'], 'counterpartBank' => $to['bank'], 'description' => $d['motivo'] ?? $d['natureza'] ?? null,
                    'txid' => null, 'endToEndId' => $d['rtrId'] ?? null, 'raw' => $d,
                ];
            }
        }

        return $lines;
    }

    public function probe(): array
    {
        $fim = Carbon::now()->utc();
        $inicio = $fim->copy()->subDay();
        $query = ['inicio' => self::iso($inicio), 'fim' => self::iso($fim)];
        $calls = [
            'gn.balance.read' => fn () => $this->balance(),
            'pix.read' => fn () => $this->client->request('GET', '/v2/pix', null, $query),
            'gn.pix.send.read' => fn () => $this->client->request('GET', '/v2/gn/pix/enviados', null, $query),
        ];
        $out = [];
        foreach (EfiPixClient::EFI_PIX_PROBES as $p) {
            try {
                $calls[$p['scope']]();
                $out[] = $p + ['ok' => true, 'message' => null];
            } catch (Throwable $e) {
                $out[] = $p + ['ok' => false, 'message' => $e->getMessage()];
            }
        }

        return $out;
    }
}
