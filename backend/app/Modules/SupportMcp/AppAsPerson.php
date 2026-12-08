<?php

namespace App\Modules\SupportMcp;

use App\Core\Context\Ctx;
use App\Core\Services\SessionService;
use App\Core\Support\Crypto;
use App\Models\Session;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Facade;
use stdClass;

/**
 * Usa as rotas do próprio app com uma sessão temporária da pessoa: permissões, plano, validação e auditoria são as mesmas de
 * quando ela usa a tela. A sessão é revogada em seguida.
 */
class AppAsPerson
{
    private const SESSION_SECONDS = 120;

    /**
     * @param  array<string, scalar|null>  $query
     * @param  array<string, mixed>  $body
     */
    public function call(SupportPerson $person, string $method, string $path, array $query = [], array $body = []): mixed
    {
        $member = $person->member();
        $token = Crypto::token(32);
        $now = Carbon::now();
        $session = Session::admin()->create([
            'id' => Crypto::sha256($token), 'kind' => 'APP', 'userId' => $person->user->id, 'tenantId' => $member->tenantId,
            'ip' => request()->ip(), 'userAgent' => SupportPerson::USER_AGENT,
            'expiresAt' => $now->copy()->addSeconds(self::SESSION_SECONDS), 'absoluteExpiresAt' => $now->copy()->addSeconds(self::SESSION_SECONDS),
        ]);
        try {
            return $this->send($token, $method, $path, $query, $body);
        } finally {
            Session::admin()->where('id', $session->id)->update(['revokedAt' => Carbon::now()]);
        }
    }

    /**
     * @param  array<string, scalar|null>  $query
     * @param  array<string, mixed>  $body
     */
    private function send(string $token, string $method, string $path, array $query, array $body): mixed
    {
        $outer = request();
        $context = Ctx::get();
        $csrf = Crypto::token(24);
        $queryString = http_build_query(array_filter($query, static fn ($value) => $value !== null && $value !== ''));
        $inner = Request::create(
            '/api/v1/'.$path.($queryString === '' ? '' : "?$queryString"), $method, [],
            [SessionService::SESSION_COOKIE => $token, SessionService::CSRF_COOKIE => $csrf], [],
            [
                'HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => $csrf, 'HTTP_USER_AGENT' => SupportPerson::USER_AGENT,
                'CONTENT_TYPE' => 'application/json', 'REMOTE_ADDR' => (string) $outer->ip(), 'QUERY_STRING' => $queryString,
            ],
            $method === 'GET' ? null : json_encode($body === [] ? new stdClass : $body),
        );
        try {
            $response = app(Kernel::class)->handle($inner);
        } finally {
            app()->instance('request', $outer);
            Facade::clearResolvedInstance('request');
            Ctx::enter($context);
        }
        $data = json_decode((string) $response->getContent(), true);
        if ($response->getStatusCode() >= 400) {
            throw new SupportToolDenied(self::errorText((string) ($data['error']['message'] ?? 'O Orvya não concluiu a operação.'), $data['error']['details'] ?? null));
        }

        return $data;
    }

    /** @param array<string, mixed>|null $details */
    public static function errorText(string $message, ?array $details): string
    {
        $fields = array_map(static fn (array $field) => $field['message'] ?? '', $details['fieldErrors'] ?? []);

        return 'O Orvya respondeu: '.trim($message.' '.implode(' ', $fields));
    }
}
