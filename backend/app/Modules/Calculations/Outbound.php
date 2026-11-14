<?php

namespace App\Modules\Calculations;

use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Psr\Http\Message\ResponseInterface;
use RuntimeException;

/** Chamadas externas restritas às fontes públicas fixas (outbound.ts); redirecionamento nunca é seguido. */
final class Outbound
{
    private const HOSTS = [
        'api.bcb.gov.br',
        'apisidra.ibge.gov.br',
        'www.bcb.gov.br',
        'www3.bcb.gov.br',
        'www.ipeadata.gov.br',
        'ipeadata.gov.br',
        'sistemaswebb3-listados.b3.com.br',
        'www.b3.com.br',
        'sistemaswebb3-derivativos.b3.com.br',
    ];

    private const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

    /** Teto do corpo baixado (o mesmo de SourceHttp::RESPONSE_MAX_BYTES), conferido pelo Content-Length antes do corpo. */
    private const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;

    /** @param array{accept: string, jsonBody?: mixed, timeout: int, maxBytes?: int} $init */
    public static function fetchFixed(string $url, array $init): Response
    {
        $target = parse_url($url);
        $host = strtolower((string) ($target['host'] ?? ''));
        $port = $target['port'] ?? null;
        if (! is_array($target)
            || strtolower((string) ($target['scheme'] ?? '')) !== 'https'
            || ! in_array($host, self::HOSTS, true)
            || isset($target['user'])
            || isset($target['pass'])
            || ($port !== null && $port !== 443)) {
            throw new RuntimeException('Fonte de índices não permitida');
        }
        // Sem `stream`: com ele o Guzzle troca o cURL pelo handler de streams do PHP, e o firewall da API SIDRA do IBGE
        // recusa esse cliente com uma página "Request Rejected" (HTML, status 200), o que derrubava IPCA, INPC e IPCA-15.
        // O corpo é baixado pelo cURL dentro do timeout; o tamanho é limitado pelo Content-Length antes do corpo e, na
        // leitura, por readLimitedText, como no fetch do original.
        $max = $init['maxBytes'] ?? self::MAX_DOWNLOAD_BYTES;
        $client = Http::withOptions([
            'allow_redirects' => false,
            'on_headers' => static function (ResponseInterface $headers) use ($max): void {
                $length = $headers->getHeaderLine('Content-Length');
                if ($length !== '' && ctype_digit($length) && (int) $length > $max) {
                    throw new RuntimeException('Resposta da fonte excede o limite');
                }
            },
        ])
            ->withHeaders(['Accept' => $init['accept']])
            ->connectTimeout($init['timeout'])
            ->timeout($init['timeout']);
        $response = array_key_exists('jsonBody', $init)
            ? $client->withBody((string) json_encode($init['jsonBody'], JSON_UNESCAPED_SLASHES), 'application/json')->post($url)
            : $client->get($url);
        if (in_array($response->status(), self::REDIRECT_STATUSES, true)) {
            throw new RuntimeException('Redirecionamento recusado na fonte de índices');
        }

        return $response;
    }

    /** Corpo limitado em tamanho e tempo total. */
    public static function readLimitedText(Response $response, int $max, float $deadline): string
    {
        $stream = $response->toPsrResponse()->getBody();
        $size = 0;
        $buffer = '';
        while (! $stream->eof()) {
            if (microtime(true) > $deadline) {
                throw new RuntimeException('Tempo esgotado ao ler a fonte');
            }
            $chunk = $stream->read(65536);
            if ($chunk === '') {
                continue;
            }
            $size += strlen($chunk);
            if ($size > $max) {
                throw new RuntimeException('Resposta da fonte excede o limite');
            }
            $buffer .= $chunk;
        }
        $stream->close();

        return $buffer;
    }
}
