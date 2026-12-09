<?php

namespace Tests\Feature;

use App\Modules\Odsign\OdsignPlatform;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use PHPUnit\Framework\Assert;

/**
 * ODSign em memória (`Http::fake`): a API v1 (contrato de https://docs.odsign.com.br/api/openapi.yaml: listagem,
 * criação multipart, detalhe, envio, reenviar, anular, trilha, downloads e a conta) e o servidor de autorização OAuth
 * (`/oauth/token` com troca do código, PKCE S256 e rotação do refresh token, e `/oauth/revoke`). As respostas de token,
 * conta, erros e eventos saem das fixtures reais gravadas pelo `OAuthFixturesTest` do ODSign (tests/Fixtures/odsign),
 * para o simulado não divergir do ODSign de verdade. Nenhuma chamada sai para o ODSign.
 */
final class OdsignFake
{
    public const BASE = 'https://odsign-fake.test/api/v1';

    /** Endereço do app do ODSign: os pontos do OAuth e o `iss` da volta (o padrão do config/orvya.php). */
    public const APP = 'https://app.odsign.com.br';

    public const CLIENT_ID = 'OrvyaClientIdDeTeste0123456789AB';

    public const CLIENT_SECRET = 'odcs_SegredoDoAplicativoOrvyaDeTeste0123456789abcdef';

    /** Segredo dos eventos das fixtures (o `OAuthFixturesTest` assina com ele). */
    public const EVENTS_SECRET = 'whsec_fixtureFixtureFixtureFixture01';

    /** @var array<string, array<string, mixed>> envelopes pelo UUID */
    public array $envelopes = [];

    /** @var list<array{method: string, path: string, query: array<string, string>, fields: array<string, string>, files: list<array{name: string, filename: ?string}>}> */
    public array $requests = [];

    /** Próximas respostas forçadas por "MÉTODO caminho" (ex.: `GET /envelopes/x`). @var array<string, array{status: int, body?: mixed}> */
    public array $failNext = [];

    /** Pendências devolvidas no envio (`422` com `errors.envelope`), como "Escolha a forma de autenticação de...". */
    public ?string $pendingOnSend = null;

    /** A API v1 exige `recipients[i][email]` de todos, mesmo com WhatsApp ou SMS; `false` simula a API que aceita só o celular. */
    public bool $emailRequired = true;

    private int $nextRecipient = 2000;

    // ---------- OAuth ----------

    /** @var array<string, array{challenge: string, redirect: string, scope: string}> códigos de autorização em aberto */
    public array $codes = [];

    /** @var array<string, array{connection: int, expires: int}> */
    public array $accessTokens = [];

    /** @var array<string, array{connection: int, used: bool}> */
    public array $refreshTokens = [];

    /** @var array<int, array{revoked: bool}> conexões ("Aplicativos conectados") */
    public array $connections = [];

    public int $nextConnection = 0;

    /** Renovações aceitas (para conferir que dois pedidos ao mesmo tempo viram uma só). */
    public int $refreshes = 0;

    /** Fixture do `GET /account` e ajustes por cima dela. */
    public string $account = 'account-corporate';

    /** @var array<string, mixed> */
    public array $accountOverrides = [];

    /** Conta parada no ODSign (`inactive` ou `awaiting_plan`): a API responde 403 com o código. */
    public ?string $accountStopped = null;

    /** O servidor de autorização fora do ar (tempo esgotado). */
    public bool $oauthDown = false;

    /** @var list<string> tokens revogados pelo `/oauth/revoke` */
    public array $revokedTokens = [];

    /** @return array<string, mixed> */
    public static function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(base_path("tests/Fixtures/odsign/{$name}.json")), true, 512, JSON_THROW_ON_ERROR);
    }

    public function install(): void
    {
        // O banco de testes guarda as linhas entre os testes: cada simulado numera as conexões a partir de um ponto aleatório.
        $this->nextConnection = random_int(1_000_000, 2_000_000_000);
        config([
            'orvya.odsign.api_url' => self::BASE, 'orvya.odsign.app_url' => self::APP,
            'orvya.odsign.oauth.client_id' => self::CLIENT_ID, 'orvya.odsign.oauth.client_secret' => self::CLIENT_SECRET, 'orvya.odsign.oauth.events_secret' => self::EVENTS_SECRET,
        ]);
        Http::preventStrayRequests();
        Http::fake([
            'odsign-fake.test/*' => fn (Request $r) => $this->handle($r),
            'app.odsign.com.br/oauth/*' => fn (Request $r) => $this->oauth($r),
        ]);
    }

    /**
     * A pessoa entra e clica em Permitir na janela do ODSign: confere o pedido como o `/oauth/authorize` de lá e devolve
     * a consulta da volta (`code`, `state` e `iss`).
     *
     * @return array{code: string, state: string, iss: string}
     */
    public function authorize(string $authorizeUrl): array
    {
        parse_str((string) parse_url($authorizeUrl, PHP_URL_QUERY), $q);
        Assert::assertStringStartsWith(self::APP.'/oauth/authorize?', $authorizeUrl);
        Assert::assertSame([self::CLIENT_ID, 'code', OdsignPlatform::redirectUri(), 'S256'], [$q['client_id'] ?? null, $q['response_type'] ?? null, $q['redirect_uri'] ?? null, $q['code_challenge_method'] ?? null]);
        $code = Str::random(48);
        $this->codes[$code] = ['challenge' => (string) $q['code_challenge'], 'redirect' => (string) $q['redirect_uri'], 'scope' => (string) ($q['scope'] ?? '')];

        return ['code' => $code, 'state' => (string) $q['state'], 'iss' => self::APP];
    }

    /** Todos os access tokens vencem agora (o próximo uso recebe `401`). */
    public function expireAccessTokens(): void
    {
        foreach ($this->accessTokens as &$t) {
            $t['expires'] = time() - 1;
        }
    }

    /** A conexão foi desfeita no ODSign (Aplicativos conectados): os tokens dela param de valer. */
    public function revokeConnection(int $id): void
    {
        $this->connections[$id]['revoked'] = true;
    }

    /**
     * Evento do aplicativo como o ODSign entrega (fixture `event-*`): corpo exato e assinatura com o segredo dos eventos.
     *
     * @return array{raw: string, headers: array<string, string>}
     */
    public static function event(string $fixture, array $overrides = [], ?string $secret = self::EVENTS_SECRET): array
    {
        $f = self::fixture($fixture);
        $body = array_replace_recursive($f['body'], $overrides);
        $raw = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return ['raw' => $raw, 'headers' => array_filter(['X-Event' => $body['event'], 'X-Delivery' => $f['headers']['X-Delivery'], 'X-Timestamp' => $f['headers']['X-Timestamp'], 'X-Signature' => $secret !== null ? hash_hmac('sha256', $raw, $secret) : null])];
    }

    private function oauth(Request $r)
    {
        $this->requests[] = ['method' => $r->method(), 'path' => (string) parse_url($r->url(), PHP_URL_PATH), 'query' => [], 'fields' => (array) $r->data(), 'files' => [], 'auth' => 'basic'];
        if ($this->oauthDown) {
            throw new ConnectionException('cURL error 28: Operation timed out');
        }
        $basic = base64_decode(substr((string) ($r->header('Authorization')[0] ?? ''), 6), true) ?: '';
        [$id, $secret] = array_map('rawurldecode', array_pad(explode(':', $basic, 2), 2, ''));
        if ($id !== self::CLIENT_ID || $secret !== self::CLIENT_SECRET) {
            $f = self::fixture('token-error-invalid-client');

            return Http::response($f['body'], $f['status'], $f['headers']);
        }
        $d = (array) $r->data();
        $path = (string) parse_url($r->url(), PHP_URL_PATH);
        if ($path === '/oauth/revoke') {
            $token = (string) ($d['token'] ?? '');
            $this->revokedTokens[] = $token;
            $connection = $this->refreshTokens[$token]['connection'] ?? $this->accessTokens[$token]['connection'] ?? null;
            if ($connection !== null) {
                $this->revokeConnection($connection);
            }

            return Http::response(self::fixture('revoke')['body'], 200, ['Cache-Control' => 'no-store']);
        }
        $invalid = fn (string $fixture) => Http::response(self::fixture($fixture)['body'], 400, ['Cache-Control' => 'no-store']);
        if (($d['grant_type'] ?? null) === 'authorization_code') {
            $code = $this->codes[(string) ($d['code'] ?? '')] ?? null;
            $verifier = (string) ($d['code_verifier'] ?? '');
            if (! $code || $code['redirect'] !== ($d['redirect_uri'] ?? null) || ! hash_equals($code['challenge'], rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '='))) {
                return $invalid('token-error-code-reused');
            }
            unset($this->codes[(string) $d['code']]);
            $connection = $this->nextConnection++;
            $this->connections[$connection] = ['revoked' => false];

            return Http::response($this->issue($connection, $code['scope']), 200, ['Cache-Control' => 'no-store', 'Pragma' => 'no-cache']);
        }
        if (($d['grant_type'] ?? null) === 'refresh_token') {
            $token = $this->refreshTokens[(string) ($d['refresh_token'] ?? '')] ?? null;
            if (! $token || $token['used'] || ($this->connections[$token['connection']]['revoked'] ?? true)) {
                return $invalid('token-error-refresh-reused');
            }
            $this->refreshTokens[(string) $d['refresh_token']]['used'] = true;
            $this->refreshes++;

            return Http::response($this->issue($token['connection'], implode(' ', OdsignPlatform::SCOPES)), 200, ['Cache-Control' => 'no-store', 'Pragma' => 'no-cache']);
        }

        return $invalid('token-error-invalid-request');
    }

    /** Resposta do `/oauth/token` (fixture real) com tokens novos. */
    private function issue(int $connection, string $scope): array
    {
        $body = self::fixture('token-authorization-code')['body'];
        $access = 'odat_'.Str::random(48);
        $refresh = 'odrt_'.Str::random(48);
        $this->accessTokens[$access] = ['connection' => $connection, 'expires' => time() + 3600];
        $this->refreshTokens[$refresh] = ['connection' => $connection, 'used' => false];
        $body['access_token'] = $access;
        $body['refresh_token'] = $refresh;
        $body['scope'] = $scope;
        $body['connection']['id'] = $connection;

        return $body;
    }

    /** Access token vivo de uma conexão (para conferir o que o Orvya mandou). */
    public function liveToken(): ?string
    {
        foreach (array_reverse($this->accessTokens, true) as $token => $t) {
            if ($t['expires'] > time() && ! ($this->connections[$t['connection']]['revoked'] ?? true)) {
                return $token;
            }
        }

        return null;
    }

    private static function now(): string
    {
        return gmdate('Y-m-d\TH:i:s+00:00');
    }

    public static function uuid(): string
    {
        $h = bin2hex(random_bytes(16));

        return substr($h, 0, 8).'-'.substr($h, 8, 4).'-7'.substr($h, 13, 3).'-8'.substr($h, 17, 3).'-'.substr($h, 20, 12);
    }

    /** Envelope pronto no "ODSign" (criado direto no app deles, por exemplo). */
    public function seed(array $overrides = []): array
    {
        $id = $overrides['id'] ?? self::uuid();
        $this->envelopes[$id] = array_replace_recursive([
            'id' => $id, 'subject' => 'Contrato de prestação de serviços', 'message' => null, 'status' => 'sent', 'status_label' => 'Em curso',
            'editable' => false, 'signing_order_enabled' => false, 'current_routing_order' => 1,
            'reminder_enabled' => true, 'reminder_delay_days' => 1, 'reminder_frequency_days' => 2, 'expire_enabled' => true, 'expire_after_days' => 120, 'expire_warn_days' => 3,
            'sender' => ['name' => 'Ana Prado', 'email' => 'ana@escritorio.com.br'], 'folder' => null, 'void_reason' => null,
            'original_sha256' => hash('sha256', $id), 'final_sha256' => null, 'has_final' => false, 'has_certificate' => false,
            'proofs' => ['timestamp' => null, 'seal' => null, 'package' => false],
            'created_at' => self::now(), 'sent_at' => self::now(), 'completed_at' => null, 'voided_at' => null, 'declined_at' => null,
            'expires_at' => gmdate('Y-m-d\TH:i:s+00:00', time() + 120 * 86400), 'updated_at' => self::now(), 'deleted_at' => null,
            'documents' => [['id' => 812, 'name' => 'contrato.pdf', 'order' => 1, 'pages' => 3, 'size' => 184233]],
            'recipients' => [[
                'id' => $this->nextRecipient++, 'type' => 'signer', 'type_label' => 'Assinatura obrigatória', 'name' => 'Maria Souza', 'email' => 'maria@exemplo.com.br',
                'routing_order' => 1, 'status' => 'sent', 'status_label' => 'Enviado', 'phone' => null, 'channel' => 'email', 'auth_method' => 'signature',
                'auth_label' => 'Assinatura manuscrita', 'require_tax_id' => true, 'tax_id' => null, 'sent_at' => self::now(), 'delivered_at' => null, 'signed_at' => null,
                'declined_at' => null, 'decline_reason' => null,
            ]],
            'fields' => [],
        ], $overrides);

        return $this->envelopes[$id];
    }

    /** Conclui o envelope como o ODSign faria quando todos assinam. */
    public function complete(string $id): void
    {
        $e = &$this->envelopes[$id];
        $e['status'] = 'completed';
        $e['status_label'] = 'Concluído';
        $e['completed_at'] = self::now();
        $e['updated_at'] = self::now();
        $e['has_final'] = true;
        $e['final_sha256'] = hash('sha256', 'assinado-'.$id);
        foreach ($e['recipients'] as &$r) {
            $r['status'] = $r['type'] === 'cc' ? 'completed' : 'signed';
            $r['signed_at'] = self::now();
        }
    }

    private static function query(string $url): array
    {
        $out = [];
        foreach (explode('&', (string) parse_url($url, PHP_URL_QUERY)) as $pair) {
            if ($pair !== '') {
                [$k, $v] = array_pad(explode('=', $pair, 2), 2, '');
                $out[urldecode($k)] = urldecode($v);
            }
        }

        return $out;
    }

    private static function summary(array $e): array
    {
        $actors = array_filter($e['recipients'], static fn ($r) => $r['type'] !== 'cc');
        $done = array_filter($actors, static fn ($r) => in_array($r['status'], ['signed', 'completed'], true));
        $waiting = null;
        if (in_array($e['status'], ['sent', 'delivered'], true)) {
            foreach ($actors as $r) {
                if (in_array($r['status'], ['sent', 'delivered'], true)) {
                    $waiting = $r['email'] === $e['sender']['email'] ? 'me' : $r['name'];
                    break;
                }
            }
        }

        return [
            'id' => $e['id'], 'subject' => $e['subject'], 'status' => $e['status'], 'status_label' => $e['status_label'],
            'recipients' => implode(', ', array_column($e['recipients'], 'name')), 'progress' => $actors ? (int) round(count($done) * 100 / count($actors)) : 0,
            'waiting_for' => $waiting, 'sender' => $e['sender']['name'], 'sender_id' => 14, 'sender_avatar_url' => null, 'folder_id' => null,
            'updated_at' => $e['updated_at'], 'expires_at' => $e['expires_at'], 'deleted' => false,
        ];
    }

    private function handle(Request $r)
    {
        $path = substr((string) parse_url($r->url(), PHP_URL_PATH), strlen('/api/v1'));
        $method = $r->method();
        $fields = [];
        $files = [];
        if ($r->isMultipart()) {
            foreach ($r->data() as $part) {
                if (isset($part['filename'])) {
                    $files[] = ['name' => $part['name'], 'filename' => $part['filename'], 'size' => strlen((string) $part['contents'])];
                } else {
                    // Campo repetido (sign_as[]): a primeira ocorrência no nome, as demais com "#n".
                    $name = isset($fields[$part['name']]) ? $part['name'].'#'.count(array_filter(array_keys($fields), static fn ($k) => $k === $part['name'] || str_starts_with($k, $part['name'].'#'))) : $part['name'];
                    $fields[$name] = (string) $part['contents'];
                }
            }
        } elseif ($method !== 'GET') {
            $fields = (array) $r->data();
        }
        $this->requests[] = ['method' => $method, 'path' => $path, 'query' => self::query($r->url()), 'fields' => $fields, 'files' => $files, 'auth' => $r->header('Authorization')[0] ?? ''];
        $bearer = substr((string) ($r->header('Authorization')[0] ?? ''), 7);
        $token = $this->accessTokens[$bearer] ?? null;
        if (! $token || $token['expires'] <= time() || ($this->connections[$token['connection']]['revoked'] ?? true)) {
            $f = self::fixture('api-401-invalid-token');

            return Http::response($f['body'], $f['status'], $f['headers']);
        }
        if ($this->accountStopped !== null) {
            $f = self::fixture($this->accountStopped === 'awaiting_plan' ? 'api-403-awaiting-plan' : 'api-403-inactive');

            return Http::response($f['body'], $f['status'], $f['headers']);
        }
        $key = "$method $path";
        if (isset($this->failNext[$key])) {
            $fail = $this->failNext[$key];
            if (($fail['times'] ?? 1) <= 1) {
                unset($this->failNext[$key]);
            } else {
                $this->failNext[$key]['times'] = $fail['times'] - 1;
            }

            return Http::response($fail['body'] ?? ['message' => 'Erro.'], $fail['status'], $fail['headers'] ?? []);
        }
        $headers = ['X-RateLimit-Limit' => '120', 'X-RateLimit-Remaining' => '119'];
        if ($method === 'GET' && $path === '/account') {
            return Http::response(['data' => array_replace_recursive(self::fixture($this->account)['body']['data'], $this->accountOverrides)], 200, $headers);
        }
        if ($method === 'GET' && $path === '/envelopes') {
            $q = self::query($r->url());
            $items = array_values(array_filter($this->envelopes, static function ($e) use ($q) {
                if (isset($q['status']) && $q['status'] !== '' && ! in_array($e['status'], explode(',', $q['status']), true)) {
                    return false;
                }

                return ! isset($q['from_date']) || strtotime($e['updated_at']) >= strtotime($q['from_date']);
            }));
            usort($items, static fn ($a, $b) => strcmp($b['updated_at'], $a['updated_at']));
            $per = max(1, min(100, (int) ($q['per_page'] ?? 25)));
            $page = max(1, (int) ($q['page'] ?? 1));

            return Http::response(['data' => array_map(self::summary(...), array_slice($items, ($page - 1) * $per, $per)), 'meta' => [
                'page' => $page, 'per_page' => $per, 'total' => count($items), 'last_page' => max(1, (int) ceil(count($items) / $per)),
            ]], 200, $headers);
        }
        if ($method === 'POST' && $path === '/envelopes') {
            return $this->create($fields, $files);
        }
        if (! preg_match('#^/envelopes/([^/]+)(/.*)?$#', $path, $m) || ! isset($this->envelopes[$m[1]])) {
            return Http::response(['message' => 'Envelope não encontrado.'], 404);
        }
        $id = $m[1];
        $sub = $m[2] ?? '';
        $e = &$this->envelopes[$id];

        return match (true) {
            $method === 'GET' && $sub === '' => Http::response(['data' => $e], 200, $headers),
            $method === 'POST' && $sub === '/send' => $e['status'] !== 'created'
                ? Http::response(['message' => 'Este envelope já foi enviado.', 'errors' => ['envelope' => ['Este envelope já foi enviado.']]], 422)
                : Http::response(['data' => $this->markSent($id)], 200),
            $method === 'POST' && $sub === '/resend' => in_array($e['status'], ['sent', 'delivered'], true)
                ? Http::response(['message' => 'Reenviado.'], 200)
                : Http::response(['message' => 'Só é possível reenviar envelopes em curso.', 'errors' => ['envelope' => ['Só é possível reenviar envelopes em curso.']]], 422),
            $method === 'POST' && $sub === '/void' => in_array($e['status'], ['sent', 'delivered', 'correct'], true)
                ? Http::response(['data' => $this->markVoided($id, (string) ($fields['reason'] ?? ''))], 200)
                : Http::response(['message' => 'Só é possível anular envelopes em curso.', 'errors' => ['envelope' => ['Só é possível anular envelopes em curso.']]], 422),
            $method === 'GET' && $sub === '/audit-events' => Http::response(['data' => [
                ['id' => 40201, 'action' => 'created', 'action_label' => 'Registrado', 'description' => 'O envelope foi criado por Ana Prado', 'actor_name' => 'Ana Prado', 'actor_email' => 'ana@escritorio.com.br', 'source' => 'api', 'ip' => '200.150.10.20', 'envelope_status' => 'created', 'document_sha256' => null, 'created_at' => $e['created_at']],
                ['id' => 40202, 'action' => 'sent', 'action_label' => 'Convite enviado', 'description' => 'O envelope foi enviado', 'actor_name' => 'Ana Prado', 'actor_email' => 'ana@escritorio.com.br', 'source' => 'api', 'ip' => '200.150.10.20', 'envelope_status' => 'sent', 'document_sha256' => $e['original_sha256'], 'created_at' => $e['created_at']],
            ]], 200),
            $method === 'GET' && (bool) preg_match('#^/documents/([a-z]+)$#', $sub, $k) => $this->document($e, $k[1]),
            default => Http::response(['message' => 'Endpoint não encontrado.'], 404),
        };
    }

    private function document(array $e, string $kind)
    {
        if (! in_array($kind, ['signed', 'original', 'package', 'final', 'certificate', 'timestamp'], true)) {
            return Http::response(['message' => 'Tipo de documento inválido. Use: signed, original, package, final, certificate, timestamp.'], 404);
        }
        if ($e['status'] !== 'completed') {
            return Http::response(['message' => 'Documento ainda não concluído.'], 404);
        }
        $ext = ['package' => 'zip', 'timestamp' => 'tsr'][$kind] ?? 'pdf';
        $type = ['package' => 'application/zip', 'timestamp' => 'application/timestamp-reply'][$kind] ?? 'application/pdf';
        $body = $ext === 'pdf' ? "%PDF-1.7\n% {$kind} {$e['id']}\n%%EOF" : "$kind-{$e['id']}";

        return Http::response($body, 200, ['Content-Type' => $type, 'Content-Disposition' => 'attachment; filename="'.$e['subject'].'-'.$kind.'.'.$ext.'"']);
    }

    private function markSent(string $id): array
    {
        $this->envelopes[$id]['status'] = 'sent';
        $this->envelopes[$id]['status_label'] = 'Em curso';
        $this->envelopes[$id]['sent_at'] = self::now();
        $this->envelopes[$id]['updated_at'] = self::now();
        foreach ($this->envelopes[$id]['recipients'] as &$rec) {
            $rec['status'] = 'sent';
        }

        return $this->envelopes[$id];
    }

    private function markVoided(string $id, string $reason): array
    {
        $this->envelopes[$id]['status'] = 'voided';
        $this->envelopes[$id]['status_label'] = 'Anulado';
        $this->envelopes[$id]['void_reason'] = $reason;
        $this->envelopes[$id]['voided_at'] = self::now();
        $this->envelopes[$id]['updated_at'] = self::now();

        return $this->envelopes[$id];
    }

    /** @param array<string, string> $f @param list<array{name: string, filename: ?string}> $files */
    private function create(array $f, array $files)
    {
        if ($files === []) {
            return Http::response(['message' => 'The files field is required.', 'errors' => ['files' => ['The files field is required.']]], 422);
        }
        $missing = [];
        for ($i = 0; $this->emailRequired && isset($f["recipients[$i][name]"]); $i++) {
            if (($f["recipients[$i][email]"] ?? '') === '') {
                $missing["recipients.$i.email"] = ["The recipients.$i.email field is required."];
            }
        }
        if ($missing !== []) {
            $more = count($missing) - 1;

            return Http::response(['message' => reset($missing)[0].($more > 0 ? " (and $more more ".($more === 1 ? 'error' : 'errors').')' : ''), 'errors' => $missing], 422);
        }
        $recipients = [];
        for ($i = 0; isset($f["recipients[$i][name]"]); $i++) {
            // Várias formas por pessoa (`auth_methods[]`, aceito pelo ODSign desde 28/11): a lista vem na ordem das
            // etapas e `auth_method` traz a primeira; com uma só forma, o ODSign não manda a lista.
            $methods = self::list($f, "recipients[$i][auth_methods][]");
            $method = $methods[0] ?? null;
            $recipients[] = [
                'id' => $this->nextRecipient++, 'type' => $f["recipients[$i][type]"] ?? 'signer', 'type_label' => 'Assinatura obrigatória',
                'name' => $f["recipients[$i][name]"], 'email' => $f["recipients[$i][email]"] ?? null, 'routing_order' => (int) ($f["recipients[$i][routing_order]"] ?? ($i + 1)),
                'status' => 'created', 'status_label' => 'Aguardando a vez', 'phone' => isset($f["recipients[$i][phone]"]) ? '55'.preg_replace('/\D/', '', $f["recipients[$i][phone]"]) : null,
                'channel' => $f["recipients[$i][channel]"] ?? 'email', 'whatsapp_auth' => ($f["recipients[$i][whatsapp_auth]"] ?? '0') === '1', 'sms_auth' => ($f["recipients[$i][sms_auth]"] ?? '0') === '1',
                'auth_method' => $method, 'auth_methods' => count($methods) > 1 ? $methods : null, 'auth_label' => $method,
                'require_tax_id' => ($f["recipients[$i][require_tax_id]"] ?? '0') === '1', 'tax_id' => null,
                'sign_as' => self::list($f, "recipients[$i][sign_as][]"), 'sign_as_label' => $f["recipients[$i][sign_as_label]"] ?? null,
                'initials' => ($f["recipients[$i][initials]"] ?? '0') === '1', 'attachment_requests' => self::attachmentRequests($f, $i),
                'sent_at' => null, 'delivered_at' => null, 'signed_at' => null, 'declined_at' => null, 'decline_reason' => null,
            ];
        }
        $id = self::uuid();
        $this->seed([
            'id' => $id, 'subject' => $f['subject'] ?? '', 'message' => $f['message'] ?? null, 'status' => 'created', 'status_label' => 'Rascunho',
            'signing_order_enabled' => ($f['signing_order'] ?? '0') === '1', 'sent_at' => null,
            'documents' => array_map(static fn ($file, $i) => ['id' => 900 + $i, 'name' => $file['filename'], 'order' => $i + 1, 'pages' => 1, 'size' => $file['size']], $files, array_keys($files)),
        ]);
        $this->envelopes[$id]['recipients'] = $recipients;
        if (($f['send'] ?? '0') === '1') {
            if ($this->pendingOnSend !== null) {
                return Http::response(['message' => $this->pendingOnSend, 'errors' => ['envelope' => [$this->pendingOnSend]]], 422);
            }
            $this->markSent($id);
        }

        return Http::response(['data' => $this->envelopes[$id]], 201);
    }

    /** Campo repetido do multipart (`sign_as[]`): o `fields` guarda o último; os demais vêm de `requests`. @return list<string> */
    private static function list(array $f, string $name): array
    {
        return array_values(array_filter(array_map(static fn ($k) => $f[$k], array_filter(array_keys($f), static fn ($k) => $k === $name || str_starts_with($k, $name.'#')))));
    }

    /** @return list<array{id: string, name: string, help: ?string, required: bool}> */
    private static function attachmentRequests(array $f, int $i): array
    {
        $out = [];
        for ($j = 0; isset($f["recipients[$i][attachment_requests][$j][name]"]); $j++) {
            $out[] = ['id' => 'req'.($j + 1), 'name' => $f["recipients[$i][attachment_requests][$j][name]"], 'help' => $f["recipients[$i][attachment_requests][$j][help]"] ?? null, 'required' => ($f["recipients[$i][attachment_requests][$j][required]"] ?? '1') === '1'];
        }

        return $out;
    }

    /** Última requisição para o caminho (e método). */
    public function last(string $method, string $path): ?array
    {
        foreach (array_reverse($this->requests) as $req) {
            if ($req['method'] === $method && $req['path'] === $path) {
                return $req;
            }
        }

        return null;
    }
}
