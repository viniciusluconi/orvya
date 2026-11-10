<?php

namespace App\Modules\Signatures;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/** Rede, 429 e 5xx: o worker tenta de novo. */
class PadesUnavailableError extends RuntimeException {}

/** Recusa 4xx do serviço, com o código de negócio. */
class PadesRejectedError extends RuntimeException
{
    public function __construct(string $message, public readonly string $errorCode, public readonly int $status)
    {
        parent::__construct($message);
    }
}

/** Cliente do serviço PAdES (pades.ts). O PDF trafega em base64 na rede interna; a chave privada não sai do serviço. */
class Pades
{
    public static function isIcpBrasilSubject(string $subject): bool
    {
        return preg_match('/\bO=ICP-Brasil\b/i', $subject) === 1;
    }

    public static function subjectName(string $subject): string
    {
        $cn = preg_match('/(?:^|,\s*)CN=([^,]+)/i', $subject, $m) ? trim($m[1]) : $subject;

        return (string) preg_replace('/:\d{11,14}$/D', '', $cn);
    }

    /** @param array<string, string> $headers */
    private function call(string $method, string $path, ?array $body, int $timeout, array $headers = []): mixed
    {
        $base = rtrim(trim((string) config('orvya.pades.url')), '/');
        if ($base === '') {
            throw new PadesUnavailableError('Serviço de selo (PAdES) não configurado neste servidor.');
        }
        if ($body !== null) {
            $token = trim((string) config('orvya.pades.service_token'));
            if ($token !== '') {
                $headers['X-Pades-Service-Token'] = $token;
            }
        }
        try {
            $request = Http::connectTimeout(min($timeout, 10))->timeout($timeout)->withHeaders($headers);
            $res = $method === 'GET' ? $request->get($base.$path) : $request->post($base.$path, $body);
        } catch (ConnectionException $e) {
            throw new PadesUnavailableError('Serviço de selo (PAdES) indisponível: '.$e->getMessage());
        }
        $json = $res->json();
        $err = is_array($json) && is_array($json['error'] ?? null) ? $json['error'] : [];
        if ($res->status() >= 500 || $res->status() === 429) {
            throw new PadesUnavailableError($err['message'] ?? "Serviço de selo (PAdES): HTTP {$res->status()}");
        }
        if (! $res->successful()) {
            throw new PadesRejectedError($err['message'] ?? "HTTP {$res->status()}", $err['code'] ?? 'PADES_ERROR', $res->status());
        }

        return $json;
    }

    public function health(int $timeout = 5): array
    {
        return $this->call('GET', '/health', null, $timeout);
    }

    /** @return array<string, mixed> resposta do serviço, com `pdf` em bytes no lugar de `pdfBase64` */
    public function sign(string $pdf, string $level, string $requestId): array
    {
        $r = $this->call('POST', '/v1/sign', ['requestId' => $requestId, 'level' => $level, 'pdfBase64' => base64_encode($pdf)], 180);
        if (! is_string($r['pdfBase64'] ?? null) || ! in_array($r['level'] ?? null, ['B-B', 'B-T', 'B-LT', 'B-LTA'], true)) {
            throw new PadesUnavailableError('O serviço de selo devolveu uma resposta inválida.');
        }
        $sealed = (string) base64_decode($r['pdfBase64']);
        if (! str_contains(substr($sealed, 0, 1024), '%PDF-') || hash('sha256', $sealed) !== ($r['sha256'] ?? null)) {
            throw new PadesUnavailableError('O PDF devolvido pelo serviço de selo não confere com o hash informado.');
        }
        unset($r['pdfBase64']);
        $r['pdf'] = $sealed;

        return $r;
    }

    public function validate(string $pdf): array
    {
        return $this->call('POST', '/v1/validate', ['pdfBase64' => base64_encode($pdf)], 120);
    }

    public function installCertificate(string $pfx, string $password): array
    {
        $token = trim((string) config('orvya.pades.admin_token'));
        if ($token === '') {
            throw new PadesRejectedError('A gestão do certificado não está configurada neste servidor (PADES_ADMIN_TOKEN).', 'CERTIFICATE_MANAGEMENT_UNAVAILABLE', 503);
        }

        return $this->call('POST', '/v1/certificate', ['pfxBase64' => base64_encode($pfx), 'password' => $password], 180, ['X-Pades-Admin-Token' => $token]);
    }
}
