<?php

namespace App\Modules\Captain;

use App\Core\Errors\Errors;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Login das contas de IA pelas CLIs oficiais, rodando no servidor (serviço `ai-login`, isolado): "Conectar com o
 * Claude" abre o `claude setup-token` e "Conectar com o ChatGPT" o `codex login --device-auth`, cada um num diretório
 * próprio. A tela recebe o link (e, no Codex, o código de uso único) e mostra num popup; a pessoa entra na conta dela
 * e, no Claude, cola de volta o código que o claude.ai mostra. A credencial vem do serviço uma única vez e quem chama
 * a guarda (a conta do escritório ou o Motor).
 *
 * Cada login fica preso ao dono (`tenant:<escritório>:<usuário>` ou `platform:<usuário>`) por 20 min no cache: outro
 * escritório ou usuário não lê nem conclui o login de ninguém.
 */
class CliLogin
{
    public const PROVIDERS = ['CLAUDE', 'CODEX'];

    private const TTL = 1200;

    public static function configured(): bool
    {
        return trim((string) config('orvya.captain.ai_login_secret')) !== '' && trim((string) config('orvya.captain.ai_login_url')) !== '';
    }

    /** @return array{id: string, provider: string, status: string, url: ?string, userCode: ?string, needsCode: bool, error: ?string} */
    public function start(string $owner, string $provider): array
    {
        if (! self::configured()) {
            throw Errors::rule('CAPTAIN_CLI_LOGIN_UNAVAILABLE', 'O login pelo servidor não está configurado (CAPTAIN_AI_LOGIN_SECRET).');
        }
        $r = $this->send(fn (PendingRequest $h) => $h->post('/sessions', ['provider' => $provider, 'owner' => $owner]));
        if ($r->status() === 429) {
            throw Errors::rule('CAPTAIN_CLI_LOGIN_BUSY', 'Muitos logins em andamento agora. Tente de novo em alguns minutos.');
        }
        if (! $r->successful() || ! is_string($r->json('id'))) {
            throw Errors::upstream('Não foi possível preparar o login agora. Tente de novo.');
        }
        Cache::put(self::key($r->json('id')), ['owner' => $owner, 'provider' => $provider], self::TTL);

        return self::view((array) $r->json());
    }

    /**
     * Situação do login. Com `credential` (só uma vez, no momento em que ele conclui), quem chama guarda a credencial.
     *
     * @return array{id: string, provider: string, status: string, url: ?string, userCode: ?string, needsCode: bool, error: ?string, credential?: string}
     */
    public function status(string $owner, string $id): array
    {
        $this->own($owner, $id);
        $r = $this->send(fn (PendingRequest $h) => $h->get('/sessions/'.$id));
        if ($r->status() === 404) {
            Cache::forget(self::key($id));

            return ['id' => $id, 'provider' => '', 'status' => 'expired', 'url' => null, 'userCode' => null, 'needsCode' => false, 'error' => 'O login expirou. Gere um novo link.'];
        }
        if (! $r->successful()) {
            throw Errors::upstream('Não foi possível consultar o login agora. Tente de novo.');
        }
        $view = self::view((array) $r->json());
        if (is_string($r->json('credential')) && $r->json('credential') !== '') {
            Cache::forget(self::key($id));
            $view['credential'] = $r->json('credential');
        }

        return $view;
    }

    /** O código que o claude.ai mostra depois do login (o `claude setup-token` pede para colar). */
    public function code(string $owner, string $id, string $code): array
    {
        $this->own($owner, $id);
        $r = $this->send(fn (PendingRequest $h) => $h->post('/sessions/'.$id.'/code', ['code' => $code]));
        if ($r->status() === 422) {
            throw Errors::field('code', 'Este login não está esperando um código agora. Gere um novo link.');
        }
        if (! $r->successful()) {
            throw Errors::upstream('Não foi possível enviar o código agora. Tente de novo.');
        }

        return self::view((array) $r->json());
    }

    public function cancel(string $owner, string $id): void
    {
        $this->own($owner, $id);
        Cache::forget(self::key($id));
        try {
            $this->send(fn (PendingRequest $h) => $h->delete('/sessions/'.$id));
        } catch (\Throwable) {
            // O serviço apaga sozinho ao expirar.
        }
    }

    private function own(string $owner, string $id): void
    {
        $login = Cache::get(self::key($id));
        if (! is_array($login) || ($login['owner'] ?? null) !== $owner) {
            throw Errors::notFound('Login não encontrado. Gere um novo link.');
        }
    }

    /** @param  callable(PendingRequest): Response  $fn */
    private function send(callable $fn): Response
    {
        try {
            return $fn(Http::baseUrl(rtrim((string) config('orvya.captain.ai_login_url'), '/'))
                ->withHeaders(['x-ai-login-secret' => (string) config('orvya.captain.ai_login_secret')])
                ->acceptJson()->asJson()->timeout(10));
        } catch (ConnectionException) {
            throw Errors::upstream('O serviço de login das contas de IA não respondeu. Tente de novo.');
        }
    }

    private static function key(string $id): string
    {
        return 'captain:cli-login:'.hash('sha256', $id);
    }

    /**
     * @param  array<string, mixed>  $r
     * @return array{id: string, provider: string, status: string, url: ?string, userCode: ?string, needsCode: bool, error: ?string}
     */
    private static function view(array $r): array
    {
        return [
            'id' => (string) ($r['id'] ?? ''),
            'provider' => (string) ($r['provider'] ?? ''),
            'status' => (string) ($r['status'] ?? 'error'),
            'url' => is_string($r['url'] ?? null) ? $r['url'] : null,
            'userCode' => is_string($r['userCode'] ?? null) ? $r['userCode'] : null,
            'needsCode' => (bool) ($r['needsCode'] ?? false),
            'error' => is_string($r['error'] ?? null) ? $r['error'] : null,
        ];
    }
}
