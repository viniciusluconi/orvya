<?php

namespace App\Modules\Alerts;

use Illuminate\Support\Facades\Http;
use RuntimeException;

/** FCM HTTP v1. Credenciais de serviço pertencem exclusivamente ao processo do servidor. */
class FcmClient
{
    private ?string $accessToken = null;

    private int $refreshAt = 0;

    public function configured(): bool
    {
        return (bool) config('orvya.fcm.project') && (bool) config('orvya.fcm.email') && (bool) config('orvya.fcm.private_key');
    }

    /** @param array{alertId: string, tenantId: string, userId: string} $data */
    public function send(string $token, array $data): string
    {
        $project = rawurlencode((string) config('orvya.fcm.project'));
        $response = Http::timeout(15)->withoutRedirecting()->withToken($this->bearer())
            ->post("https://fcm.googleapis.com/v1/projects/$project/messages:send", ['message' => [
                'token' => $token,
                'data' => $data,
                'android' => ['priority' => 'high', 'ttl' => '3600s'],
            ]]);
        if ($response->successful()) {
            return 'sent';
        }
        foreach ((array) $response->json('error.details') as $detail) {
            if (($detail['errorCode'] ?? null) === 'UNREGISTERED') {
                return 'removed';
            }
        }
        if ($response->status() === 401) {
            $this->accessToken = null;
        }
        // Nada do corpo da resposta (pode conter o token do dispositivo) entra no log do job.
        throw new RuntimeException('FCM recusou o envio (HTTP '.$response->status().').');
    }

    private function bearer(): string
    {
        $now = time();
        if ($this->accessToken !== null && $this->refreshAt > $now) {
            return $this->accessToken;
        }
        $endpoint = 'https://oauth2.googleapis.com/token';
        $encode = static fn (string $value): string => rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
        $claim = ['iss' => config('orvya.fcm.email'), 'scope' => 'https://www.googleapis.com/auth/firebase.messaging',
            'aud' => $endpoint, 'iat' => $now, 'exp' => $now + 3600];
        $input = $encode('{"alg":"RS256","typ":"JWT"}').'.'.$encode(json_encode($claim, JSON_THROW_ON_ERROR));
        $key = str_replace('\\n', "\n", (string) config('orvya.fcm.private_key'));
        if (! openssl_sign($input, $signature, $key, OPENSSL_ALGO_SHA256)) {
            throw new RuntimeException('Credencial do FCM inválida.');
        }
        $response = Http::asForm()->withoutRedirecting()->timeout(15)->post($endpoint, [
            'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion' => $input.'.'.$encode($signature),
        ]);
        $bearer = $response->json('access_token');
        if (! $response->successful() || ! is_string($bearer) || $bearer === '') {
            throw new RuntimeException('Falha de autorização do FCM (HTTP '.$response->status().').');
        }
        $this->refreshAt = $now + min(3540, max(0, (int) $response->json('expires_in') - 60));

        return $this->accessToken = $bearer;
    }
}
