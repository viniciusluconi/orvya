<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Modules\WhatsApp\WhatsAppSettings;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

/**
 * Graph API da Meta (Cloud API do WhatsApp) em memória, por `Http::fake` com `Http::preventStrayRequests()`: conta,
 * números, debug_token, inscrição do app, modelos, envio de mensagens, arquivos e registro. Nenhuma chamada sai para a
 * Meta. Credenciais e respostas são de teste.
 */
final class WhatsAppMetaFake
{
    public const TOKEN = 'EAAG-token-de-teste-0123456789';

    public const WABA = '111222333';

    public const PHONE_ID = '444555666';

    public const APP_ID = '777888999';

    public const APP_SECRET = 'segredo-do-app-de-teste';

    public const VERIFY_TOKEN = 'verifica-de-teste-0123456789';

    /** @var list<array{method: string, url: string, path: string, query: array<string, mixed>, data: array<string, mixed>, headers: array<string, mixed>, multipart: bool}> */
    public array $requests = [];

    /** Próximas respostas forçadas por "MÉTODO caminho" (ex.: `POST /v27.0/444555666/messages`). @var array<string, list<array{status: int, body?: mixed}>> */
    public array $failNext = [];

    /** @var list<array<string, mixed>> modelos da conta */
    public array $templates = [];

    /** @var array<string, string> mídia na Meta: id => conteúdo */
    public array $media = [];

    /** @var array<string, mixed> */
    public array $account = ['id' => self::WABA, 'name' => 'Orvya Digital', 'currency' => 'BRL', 'timezone_id' => '25', 'account_review_status' => 'APPROVED', 'business_verification_status' => 'pending', 'health_status' => ['can_send_message' => 'LIMITED']];

    /** @var list<array<string, mixed>> */
    public array $numbers = [
        ['id' => self::PHONE_ID, 'display_phone_number' => '+55 45 3333-0000', 'verified_name' => 'Orvya', 'quality_rating' => 'GREEN', 'code_verification_status' => 'VERIFIED', 'status' => 'CONNECTED', 'name_status' => 'APPROVED', 'whatsapp_business_manager_messaging_limit' => 'TIER_250'],
        ['id' => '999000111', 'display_phone_number' => '+55 45 3333-0001', 'verified_name' => 'Orvya Suporte', 'quality_rating' => 'GREEN', 'code_verification_status' => 'VERIFIED', 'status' => 'PENDING', 'name_status' => 'PENDING_REVIEW'],
    ];

    /** @var array<string, mixed> */
    public array $debug = ['is_valid' => true, 'expires_at' => 0, 'type' => 'SYSTEM_USER', 'scopes' => ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'], 'app_id' => self::APP_ID];

    /** Campo de conta que a versão da API não conhece (erro 100 na primeira leitura). */
    public bool $unknownField = false;

    private int $sent = 0;

    private int $uploads = 0;

    private int $created = 0;

    public function install(): self
    {
        Http::preventStrayRequests();
        Http::fake([
            'graph.facebook.com/*' => fn (Request $r) => $this->handle($r),
            'lookaside.fbsbx.com/*' => fn (Request $r) => $this->download($r),
        ]);

        return $this;
    }

    /** Credenciais completas salvas no painel (o .env de teste não define WHATSAPP_*). */
    public static function configure(array $overrides = []): void
    {
        $value = $overrides + [
            'enabled' => true,
            'tokenEnc' => Crypto::encrypt(self::TOKEN), 'tokenLast4' => substr(self::TOKEN, -4),
            'wabaId' => self::WABA, 'phoneNumberId' => self::PHONE_ID, 'appId' => self::APP_ID,
            'appSecretEnc' => Crypto::encrypt(self::APP_SECRET), 'appSecretLast4' => substr(self::APP_SECRET, -4),
            'verifyTokenEnc' => Crypto::encrypt(self::VERIFY_TOKEN), 'verifyTokenLast4' => substr(self::VERIFY_TOKEN, -4),
            'apiVersion' => 'v27.0',
        ];
        app(WhatsAppSettings::class)->store($value);
    }

    /** Modelo de Utilidade aprovado, como a Meta devolve. @return array<string, mixed> */
    public function approvedTemplate(string $name = 'orvya_retomar_atendimento', string $body = 'Olá, {{1}}! Aqui é a equipe de suporte do *Orvya*. Responda esta mensagem para continuar.', array $extra = []): array
    {
        $t = ['id' => (string) (9000 + count($this->templates)), 'name' => $name, 'language' => 'pt_BR', 'status' => 'APPROVED', 'category' => 'UTILITY', 'parameter_format' => 'POSITIONAL', 'components' => [['type' => 'BODY', 'text' => $body]]] + $extra;
        $this->templates[] = $t;

        return $t;
    }

    /** @return list<array<string, mixed>> */
    public function calls(string $method, string $suffix): array
    {
        return array_values(array_filter($this->requests, static fn ($r) => $r['method'] === $method && str_ends_with($r['path'], $suffix)));
    }

    /** @return list<array<string, mixed>> corpos enviados a /{número}/messages */
    public function messages(): array
    {
        return array_map(static fn ($r) => $r['data'], $this->calls('POST', '/messages'));
    }

    /** @return list<string> textos livres enviados */
    public function texts(): array
    {
        return array_values(array_map(static fn ($m) => $m['text']['body'] ?? $m['interactive']['body']['text'] ?? '', array_filter($this->messages(), static fn ($m) => in_array($m['type'] ?? null, ['text', 'interactive'], true))));
    }

    private function json(mixed $body, int $status = 200): mixed
    {
        return Http::response($body, $status);
    }

    private function handle(Request $r): mixed
    {
        $url = $r->url();
        $path = (string) parse_url($url, PHP_URL_PATH);
        parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
        $method = strtoupper($r->method());
        $data = $r->isJson() ? (array) $r->data() : ($r->isForm() ? (array) $r->data() : []);
        $this->requests[] = ['method' => $method, 'url' => $url, 'path' => $path, 'query' => $query, 'data' => $data, 'headers' => $r->headers(), 'multipart' => $r->isMultipart()];
        $key = "$method $path";
        if (! empty($this->failNext[$key])) {
            $fail = array_shift($this->failNext[$key]);

            return $this->json($fail['body'] ?? ['error' => ['message' => 'Falha simulada', 'code' => 131000]], $fail['status']);
        }
        $p = preg_replace('#^/v\d+\.0#', '', $path);

        return match (true) {
            $method === 'GET' && $p === '/'.self::WABA => $this->accountResponse($query),
            $method === 'GET' && $p === '/'.self::WABA.'/phone_numbers' => $this->json(['data' => $this->numbers]),
            $method === 'GET' && $p === '/'.self::WABA.'/subscribed_apps' => $this->json(['data' => [['whatsapp_business_api_data' => ['id' => self::APP_ID, 'name' => 'Orvya'], 'override_callback_uri' => null]]]),
            $method === 'POST' && $p === '/'.self::WABA.'/subscribed_apps' => $this->json(['success' => true]),
            $method === 'GET' && $p === '/debug_token' => $this->json(['data' => $this->debug]),
            $method === 'POST' && $p === '/'.self::APP_ID.'/subscriptions' => $this->json(['success' => true]),
            $method === 'GET' && $p === '/'.self::WABA.'/message_templates' => $this->json(['data' => $this->templates, 'paging' => ['cursors' => ['after' => null]]]),
            $method === 'POST' && $p === '/'.self::WABA.'/message_templates' => $this->createTemplate($data),
            $method === 'DELETE' && $p === '/'.self::WABA.'/message_templates' => $this->deleteTemplate($query),
            $method === 'POST' && (bool) preg_match('#^/(\d+)/messages$#', $p) => $this->message($data),
            $method === 'POST' && (bool) preg_match('#^/(\d+)/media$#', $p) => $this->json(['id' => 'media-up-'.(++$this->uploads)]),
            $method === 'POST' && (bool) preg_match('#^/(\d+)/register$#', $p, $m) => $this->register($m[1]),
            $method === 'POST' && (bool) preg_match('#^/(\d+)$#', $p) => $this->json(['success' => true]),
            $method === 'GET' && (bool) preg_match('#^/(\d{4,})$#', $p, $m) && $this->template($m[1]) !== null => $this->json($this->template($m[1])),
            $method === 'GET' && (bool) preg_match('#^/([\w.-]+)$#', $p, $m) && isset($this->media[$m[1]]) => $this->json(['url' => 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid='.$m[1], 'mime_type' => 'image/jpeg', 'file_size' => strlen($this->media[$m[1]]), 'id' => $m[1]]),
            default => $this->json(['error' => ['message' => "Rota simulada desconhecida: $key", 'code' => 100]], 400),
        };
    }

    private function accountResponse(array $query): mixed
    {
        if ($this->unknownField && str_contains((string) ($query['fields'] ?? ''), 'health_status')) {
            return $this->json(['error' => ['message' => '(#100) Tried accessing nonexisting field (health_status)', 'code' => 100]], 400);
        }

        return $this->json($this->account);
    }

    private function message(array $data): mixed
    {
        $n = ++$this->sent;
        $contact = isset($data['recipient']) ? ['input' => $data['recipient'], 'user_id' => $data['recipient']] : ['input' => $data['to'] ?? '', 'wa_id' => ltrim((string) ($data['to'] ?? ''), '+')];
        if (($data['status'] ?? null) === 'read') {
            return $this->json(['success' => true]);
        }

        return $this->json(['messaging_product' => 'whatsapp', 'contacts' => [$contact], 'messages' => [['id' => "wamid.OUT{$n}"]]]);
    }

    /** Registro na Cloud API: o número passa a CLOUD_API e Conectado, como a Meta mostra depois do registro. */
    private function register(string $id): mixed
    {
        foreach ($this->numbers as $i => $n) {
            if ($n['id'] === $id) {
                $this->numbers[$i] = ['platform_type' => 'CLOUD_API', 'status' => 'CONNECTED'] + $n;
            }
        }

        return $this->json(['success' => true]);
    }

    private function createTemplate(array $data): mixed
    {
        $id = (string) (8000 + (++$this->created));
        $this->templates[] = ['id' => $id, 'name' => $data['name'] ?? '', 'language' => $data['language'] ?? '', 'status' => 'PENDING', 'category' => $data['category'] ?? 'UTILITY', 'components' => $data['components'] ?? []];

        return $this->json(['id' => $id, 'status' => 'PENDING', 'category' => $data['category'] ?? 'UTILITY']);
    }

    private function deleteTemplate(array $query): mixed
    {
        $this->templates = array_values(array_filter($this->templates, static fn ($t) => ! ($t['name'] === ($query['name'] ?? null) && (! isset($query['hsm_id']) || $t['id'] === $query['hsm_id']))));

        return $this->json(['success' => true]);
    }

    private function template(string $id): ?array
    {
        foreach ($this->templates as $t) {
            if ((string) $t['id'] === $id) {
                return $t;
            }
        }

        return null;
    }

    private function download(Request $r): mixed
    {
        parse_str((string) parse_url($r->url(), PHP_URL_QUERY), $query);
        $this->requests[] = ['method' => 'GET', 'url' => $r->url(), 'path' => (string) parse_url($r->url(), PHP_URL_PATH), 'query' => $query, 'data' => [], 'headers' => $r->headers(), 'multipart' => false];
        $id = (string) ($query['mid'] ?? '');

        return isset($this->media[$id]) ? Http::response($this->media[$id], 200, ['Content-Type' => 'image/jpeg']) : Http::response('', 404);
    }
}
