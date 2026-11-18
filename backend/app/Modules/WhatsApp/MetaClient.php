<?php

namespace App\Modules\WhatsApp;

use App\Core\Support\Phone;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Cliente da Graph API para a Cloud API do WhatsApp (uma conta WhatsApp Business da plataforma).
 * Autenticação por token permanente de usuário do sistema (Bearer) e, com o segredo do app, `appsecret_proof` em toda
 * chamada. Toda falha vira MetaApiException com a mensagem em português, sem o token nem o segredo.
 *
 * Destinatário: celular sempre com "+" (sem ele a Meta completa com o DDI do número da plataforma) e, no Brasil, sem o
 * 9 inicial (Phone::whatsapp). Quem usa nome de usuário e não compartilha o número chega só com o BSUID: o envio vai
 * pelo campo `recipient` (Cloud API, desde 07/2026), exceto modelos de autenticação.
 */
class MetaClient
{
    public const BASE_URL = 'https://graph.facebook.com';

    /** Versão padrão da Graph API (v27.0, de 04/11/2026); v21.0 é a mais antiga ainda aceita (até 21/01/2027). */
    public const DEFAULT_VERSION = 'v27.0';

    /** whatsapp_business_manager_messaging_limit substitui messaging_limit_tier (limite por portfólio desde a v24). */
    public const PHONE_FIELDS = 'id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status,status,platform_type,throughput,account_mode,whatsapp_business_manager_messaging_limit,is_official_business_account,health_status,webhook_configuration';

    public const PHONE_FIELDS_BASIC = 'id,display_phone_number,verified_name,quality_rating,code_verification_status,status';

    public const ACCOUNT_FIELDS = 'id,name,status,currency,timezone_id,message_template_namespace,account_review_status,business_verification_status,ownership_type,health_status,whatsapp_business_manager_messaging_limit';

    public const ACCOUNT_FIELDS_BASIC = 'id,name,currency,timezone_id,message_template_namespace,account_review_status';

    /** Campos do webhook inscritos pela configuração automática no app. */
    public const WEBHOOK_FIELDS = ['messages', 'message_template_status_update', 'message_template_quality_update', 'template_category_update', 'phone_number_quality_update', 'phone_number_name_update', 'account_update', 'account_review_update', 'business_capability_update', 'user_preferences'];

    public const TEMPLATE_FIELDS = 'id,name,language,status,category,parameter_format,components,quality_score,rejected_reason,previous_category';

    /** BSUID (`US.13491208655302741918`) ou BSUID pai (`US.ENT.…`): identificador do usuário no portfólio de negócios. */
    public const BSUID_PATTERN = '/^[A-Z]{2}\.(ENT\.)?\d{6,40}$/D';

    public function __construct(
        protected ?string $token = null,
        protected ?string $wabaId = null,
        protected ?string $phoneNumberId = null,
        protected ?string $version = null,
        protected ?string $appId = null,
        protected ?string $appSecret = null,
    ) {}

    /** @param  array<string, mixed>  $c  credenciais em uso (WhatsAppSettings::credentials) */
    public static function fromCredentials(array $c): self
    {
        $v = static fn (string $k) => ($s = trim((string) ($c[$k] ?? ''))) === '' ? null : $s;

        return new self($v('token'), $v('wabaId'), $v('phoneNumberId'), $v('apiVersion'), $v('appId'), $v('appSecret'));
    }

    public function configured(): bool
    {
        return (bool) ($this->token && $this->wabaId && $this->phoneNumberId);
    }

    public function version(): string
    {
        return self::validVersion($this->version) ? (string) $this->version : self::DEFAULT_VERSION;
    }

    public static function validVersion(?string $version): bool
    {
        return is_string($version) && preg_match('/^v\d{2,3}\.0$/D', $version) === 1;
    }

    public function wabaId(): ?string
    {
        return $this->wabaId;
    }

    public function phoneNumberId(): ?string
    {
        return $this->phoneNumberId;
    }

    public static function isBsuid(?string $value): bool
    {
        return is_string($value) && preg_match(self::BSUID_PATTERN, $value) === 1;
    }

    /**
     * Campo do destinatário: `to` com "+" e o número no formato da Cloud API, ou `recipient` com o BSUID.
     *
     * @return array<string, string>
     */
    public static function target(string $to): array
    {
        return self::isBsuid($to) ? ['recipient' => $to] : ['to' => '+'.Phone::whatsapp($to)];
    }

    /** $json: corpo em JSON (sem ele, o envio de arquivo monta o multipart). */
    protected function http(bool $json = true): PendingRequest
    {
        if (! $this->token) {
            throw new MetaApiException('Informe o token de acesso da Meta.');
        }
        $http = Http::baseUrl(self::BASE_URL.'/'.$this->version())->acceptJson()
            ->connectTimeout(10)->timeout(20)->withToken($this->token)->withHeaders(['User-Agent' => 'Orvya']);
        if ($json) {
            $http->asJson();
        }

        // Com o segredo do app, toda chamada leva a prova do token (exigida quando o app liga "Require App Secret").
        return $this->appSecret ? $http->withQueryParameters(['appsecret_proof' => hash_hmac('sha256', $this->token, $this->appSecret)]) : $http;
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  array<string, mixed>  $query  parâmetros na URL (o Guzzle descarta a query escrita direto no caminho)
     * @return array<string, mixed>
     */
    protected function call(string $method, string $uri, array $data = [], array $query = []): array
    {
        try {
            $http = $this->http();
            if ($query) {
                $http->withQueryParameters($query);
            }
            $res = $data === [] && $method !== 'get' ? $http->{$method}($uri) : $http->{$method}($uri, $data);
        } catch (ConnectionException) {
            throw new MetaApiException('Meta: sem resposta da Graph API (tempo esgotado ou rede indisponível). Tente novamente.');
        }
        if (! $res->successful()) {
            throw $this->error($res);
        }
        $json = $res->json();

        return is_array($json) ? $json : [];
    }

    protected function error(Response $res): MetaApiException
    {
        $e = $res->json('error');
        $code = is_array($e) && isset($e['code']) && is_numeric($e['code']) ? (int) $e['code'] : null;
        $sub = is_array($e) && isset($e['error_subcode']) && is_numeric($e['error_subcode']) ? (int) $e['error_subcode'] : null;
        $details = is_array($e) ? ($e['error_data']['details'] ?? null) : null;
        $message = is_array($e) ? ($e['error_user_msg'] ?? $e['message'] ?? '') : '';
        $message = is_string($message) ? $message : '';
        // A Resumable Upload API responde com debug_info em vez de error.
        if ($message === '' && is_string($res->json('debug_info.message'))) {
            $message = mb_substr((string) $res->json('debug_info.message'), 0, 200);
        }
        if ($message === '') {
            $message = match (true) {
                $res->status() === 401 => 'não autorizado (HTTP 401)',
                $res->status() >= 500 => 'Graph API indisponível (HTTP '.$res->status().')',
                default => 'HTTP '.$res->status(),
            };
        }
        $details = is_string($details) ? $this->hide($details) : null;

        return new MetaApiException($this->hide(MetaApiException::describe($code, $message, $details, $sub)), $code, $sub, $details, $res->status());
    }

    /** Tira o token e o segredo de qualquer texto que vá para a tela ou para o registro. */
    public function hide(string $text): string
    {
        foreach (array_filter([$this->token, $this->appSecret, $this->appSecret && $this->token ? hash_hmac('sha256', $this->token, $this->appSecret) : null]) as $secret) {
            $text = str_replace((string) $secret, '••••', $text);
        }

        return $text;
    }

    protected function waba(): string
    {
        return $this->wabaId ?: throw new MetaApiException('Informe o ID da conta WhatsApp Business (WABA).');
    }

    protected function phone(): string
    {
        return $this->phoneNumberId ?: throw new MetaApiException('Escolha o número que envia as mensagens (ID do número).');
    }

    // ---------------------------------------------------------------- conta e números

    /** @return array<string, mixed> */
    public function account(): array
    {
        try {
            return $this->call('get', $this->waba(), ['fields' => self::ACCOUNT_FIELDS]);
        } catch (MetaApiException $e) {
            if ($e->metaCode !== 100) {
                throw $e;
            }

            // Campo que não existe nesta versão da API: repete só com os essenciais.
            return $this->call('get', $this->waba(), ['fields' => self::ACCOUNT_FIELDS_BASIC]);
        }
    }

    /** @return list<array<string, mixed>> */
    public function phoneNumbers(): array
    {
        try {
            $res = $this->call('get', $this->waba().'/phone_numbers', ['fields' => self::PHONE_FIELDS, 'limit' => 50]);
        } catch (MetaApiException $e) {
            if ($e->metaCode !== 100) {
                throw $e;
            }
            $res = $this->call('get', $this->waba().'/phone_numbers', ['fields' => self::PHONE_FIELDS_BASIC, 'limit' => 50]);
        }

        return array_values(array_filter((array) ($res['data'] ?? []), 'is_array'));
    }

    /** @return list<array<string, mixed>> apps inscritos na conta (com o desvio do endereço, quando houver) */
    public function subscribedApps(): array
    {
        return array_values(array_filter((array) ($this->call('get', $this->waba().'/subscribed_apps')['data'] ?? []), 'is_array'));
    }

    /** Inscreve o app (dono do token) para receber os webhooks desta conta WhatsApp Business (idempotente). */
    public function subscribeApp(): void
    {
        $this->call('post', $this->waba().'/subscribed_apps');
    }

    /**
     * Desvio do endereço só para esta conta (WABA): as mensagens e os status dela vão para o Orvya, e o endereço do
     * app continua o mesmo para as demais contas que o app atende (quando o app da Meta não é exclusivo do Orvya).
     * Eventos de modelos e da conta não têm desvio: seguem no endereço do app e o Orvya os lê pela sincronização de
     * hora em hora. Com um app, uma WABA e um portfólio só do Orvya, o endereço do próprio app basta e o desvio sai.
     */
    public function overrideWabaWebhook(string $callbackUrl, string $verifyToken): void
    {
        $this->call('post', $this->waba().'/subscribed_apps', ['override_callback_uri' => $callbackUrl, 'verify_token' => $verifyToken]);
    }

    /** Desvio do endereço só para um número (vale antes do da conta e do app). */
    public function overridePhoneWebhook(string $phoneNumberId, string $callbackUrl, string $verifyToken): void
    {
        $this->call('post', $phoneNumberId, ['webhook_configuration' => ['override_callback_uri' => $callbackUrl, 'verify_token' => $verifyToken]]);
    }

    /**
     * Endereço, token de verificação e campos do webhook no nível do app (o mesmo que App Dashboard › WhatsApp ›
     * Configuração). Usa o token do app (ID|segredo); a Meta confere o endereço na hora com um GET. Muda o endereço de
     * todas as contas do app: com app compartilhado, use o desvio da conta ou do número.
     */
    public function subscribeAppWebhook(string $callbackUrl, string $verifyToken): void
    {
        if (! $this->appId || ! $this->appSecret) {
            throw new MetaApiException('Informe o ID e o segredo do app da Meta para configurar o endereço do app.');
        }
        try {
            $res = Http::baseUrl(self::BASE_URL.'/'.$this->version())->acceptJson()->asForm()->connectTimeout(10)->timeout(30)
                ->withHeaders(['User-Agent' => 'Orvya'])
                ->post($this->appId.'/subscriptions', [
                    'object' => 'whatsapp_business_account',
                    'callback_url' => $callbackUrl,
                    'verify_token' => $verifyToken,
                    'fields' => implode(',', self::WEBHOOK_FIELDS),
                    'access_token' => $this->appId.'|'.$this->appSecret,
                ]);
        } catch (ConnectionException) {
            throw new MetaApiException('Meta: sem resposta da Graph API (tempo esgotado ou rede indisponível). Tente novamente.');
        }
        if (! $res->successful()) {
            throw $this->error($res);
        }
    }

    /**
     * Situação do token (validade, expiração e permissões) pelo debug_token com o token do app.
     *
     * @return array{valid: bool, expiresAt: int|null, type: string|null, scopes: list<string>, appId: string|null}|null null sem ID ou segredo do app
     */
    public function debugToken(): ?array
    {
        if (! $this->appId || ! $this->appSecret || ! $this->token) {
            return null;
        }
        try {
            $res = Http::baseUrl(self::BASE_URL.'/'.$this->version())->acceptJson()->connectTimeout(10)->timeout(20)
                ->withHeaders(['User-Agent' => 'Orvya'])
                ->get('debug_token', ['input_token' => $this->token, 'access_token' => $this->appId.'|'.$this->appSecret]);
        } catch (ConnectionException) {
            throw new MetaApiException('Meta: sem resposta da Graph API (tempo esgotado ou rede indisponível). Tente novamente.');
        }
        if (! $res->successful()) {
            throw $this->error($res);
        }
        $d = (array) $res->json('data', []);

        return [
            'valid' => (bool) ($d['is_valid'] ?? false),
            'expiresAt' => isset($d['expires_at']) && is_numeric($d['expires_at']) ? (int) $d['expires_at'] : null, // 0 = nunca expira
            'type' => isset($d['type']) && is_string($d['type']) ? $d['type'] : null,
            'scopes' => array_values(array_filter(array_map(static fn ($s) => is_string($s) ? $s : null, (array) ($d['scopes'] ?? [])))),
            'appId' => isset($d['app_id']) && is_scalar($d['app_id']) ? (string) $d['app_id'] : null,
        ];
    }

    /** Registra o número na Cloud API (PIN de 6 dígitos da confirmação em duas etapas). */
    public function registerNumber(string $phoneNumberId, string $pin): void
    {
        $this->call('post', $phoneNumberId.'/register', ['messaging_product' => 'whatsapp', 'pin' => $pin]);
    }

    // ---------------------------------------------------------------- modelos

    /** @return list<array<string, mixed>> todos os modelos da conta (todas as páginas) */
    public function templates(): array
    {
        $all = [];
        $after = null;
        for ($page = 0; $page < 50; $page++) {
            $res = $this->call('get', $this->waba().'/message_templates', array_filter(['fields' => self::TEMPLATE_FIELDS, 'limit' => 100, 'after' => $after]));
            array_push($all, ...array_values(array_filter((array) ($res['data'] ?? []), 'is_array')));
            $after = $res['paging']['cursors']['after'] ?? null;
            if (! $after || empty($res['paging']['next'])) {
                break;
            }
        }

        return $all;
    }

    /** @return array<string, mixed> */
    public function template(string $id): array
    {
        return $this->call('get', $id, ['fields' => self::TEMPLATE_FIELDS]);
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed> {id, status, category}
     */
    public function createTemplate(array $payload): array
    {
        return $this->call('post', $this->waba().'/message_templates', $payload);
    }

    /**
     * Edita um modelo (só components; nome, idioma e categoria de aprovado não mudam). Aprovado: até 1 vez a cada
     * 24 h e 10 a cada 30 dias; recusado ou pausado: sem limite. Toda edição volta para análise.
     *
     * @param  array<string, mixed>  $payload
     */
    public function editTemplate(string $id, array $payload): void
    {
        $this->call('post', $id, $payload);
    }

    /** Exclui o modelo no idioma informado (`hsm_id`) ou, sem id, em todos os idiomas. Não tem desfazer. */
    public function deleteTemplate(string $name, ?string $id = null): void
    {
        $this->call('delete', $this->waba().'/message_templates', [], array_filter(['name' => $name, 'hsm_id' => $id]));
    }

    // ---------------------------------------------------------------- envio

    /**
     * Modelo aprovado. Devolve {contacts: [{input, wa_id|user_id}], messages: [{id, message_status?}]}.
     *
     * @param  list<array<string, mixed>>  $components
     * @return array<string, mixed>
     */
    public function sendTemplate(string $to, string $name, string $language, array $components = [], ?string $callbackData = null, ?string $phoneNumberId = null): array
    {
        $template = ['name' => $name, 'language' => ['code' => $language]];
        if ($components) {
            $template['components'] = $components;
        }

        return $this->call('post', ($phoneNumberId ?: $this->phone()).'/messages', array_filter([
            'messaging_product' => 'whatsapp',
            'recipient_type' => 'individual',
            ...self::target($to),
            'type' => 'template',
            'template' => $template,
            'biz_opaque_callback_data' => $callbackData, // volta nos webhooks de status (até 512 caracteres)
        ], static fn ($v) => $v !== null));
    }

    /**
     * Texto livre (até 4.096 caracteres), só dentro da janela de atendimento (24 h depois da última mensagem da
     * pessoa), pelo número que recebeu a mensagem.
     *
     * @return array<string, mixed>
     */
    public function sendText(string $to, string $body, ?string $phoneNumberId = null, bool $preview = false): array
    {
        return $this->call('post', ($phoneNumberId ?: $this->phone()).'/messages', [
            'messaging_product' => 'whatsapp',
            'recipient_type' => 'individual',
            ...self::target($to),
            'type' => 'text',
            'text' => ['preview_url' => $preview, 'body' => mb_substr($body, 0, 4096)],
        ]);
    }

    /**
     * Botões de resposta (até 3, título de até 20 caracteres) ou lista (até 10 linhas), dentro da janela de
     * atendimento. O clique volta no webhook como `interactive.button_reply.id` ou `list_reply.id`.
     *
     * @param  array{type: 'button'|'list', buttons?: list<array{id: string, title: string}>, button?: string, sections?: list<array{title?: string, rows: list<array{id: string, title: string, description?: string}>}>, header?: string, footer?: string}  $interactive
     * @return array<string, mixed>
     */
    public function sendInteractive(string $to, string $body, array $interactive, ?string $phoneNumberId = null): array
    {
        $payload = ['type' => $interactive['type'], 'body' => ['text' => mb_substr($body, 0, 1024)]];
        if (! empty($interactive['header'])) {
            $payload['header'] = ['type' => 'text', 'text' => mb_substr((string) $interactive['header'], 0, 60)];
        }
        if (! empty($interactive['footer'])) {
            $payload['footer'] = ['text' => mb_substr((string) $interactive['footer'], 0, 60)];
        }
        if ($interactive['type'] === 'button') {
            $buttons = array_slice($interactive['buttons'] ?? [], 0, 3);
            $payload['action'] = ['buttons' => array_map(static fn ($b) => ['type' => 'reply', 'reply' => ['id' => mb_substr($b['id'], 0, 256), 'title' => mb_substr($b['title'], 0, 20)]], $buttons)];
        } else {
            $left = 10;
            $sections = [];
            foreach ($interactive['sections'] ?? [] as $section) {
                $rows = array_slice($section['rows'], 0, $left);
                $left -= count($rows);
                $sections[] = array_filter([
                    'title' => isset($section['title']) ? mb_substr($section['title'], 0, 24) : null,
                    'rows' => array_map(static fn ($r) => array_filter(['id' => mb_substr($r['id'], 0, 200), 'title' => mb_substr($r['title'], 0, 24), 'description' => isset($r['description']) ? mb_substr($r['description'], 0, 72) : null], static fn ($v) => $v !== null), $rows),
                ], static fn ($v) => $v !== null);
                if ($left <= 0) {
                    break;
                }
            }
            $payload['action'] = ['button' => mb_substr((string) ($interactive['button'] ?? 'Escolher'), 0, 20), 'sections' => $sections];
        }

        return $this->call('post', ($phoneNumberId ?: $this->phone()).'/messages', [
            'messaging_product' => 'whatsapp',
            'recipient_type' => 'individual',
            ...self::target($to),
            'type' => 'interactive',
            'interactive' => $payload,
        ]);
    }

    /**
     * Arquivo já enviado à Meta (uploadMedia), dentro da janela de atendimento: image, video, audio, document ou
     * sticker. Legenda só em imagem, vídeo e documento (até 1.024 caracteres); o documento leva o nome do arquivo.
     *
     * @return array<string, mixed>
     */
    public function sendMedia(string $to, string $type, string $mediaId, ?string $caption = null, ?string $fileName = null, ?string $phoneNumberId = null): array
    {
        $media = ['id' => $mediaId];
        if ($caption !== null && trim($caption) !== '' && in_array($type, ['image', 'video', 'document'], true)) {
            $media['caption'] = mb_substr($caption, 0, 1024);
        }
        if ($type === 'document' && $fileName) {
            $media['filename'] = mb_substr($fileName, 0, 240);
        }

        return $this->call('post', ($phoneNumberId ?: $this->phone()).'/messages', [
            'messaging_product' => 'whatsapp',
            'recipient_type' => 'individual',
            ...self::target($to),
            'type' => $type,
            $type => $media,
        ]);
    }

    /**
     * Marca a mensagem recebida (e as anteriores da conversa) como lida: a pessoa vê os ✓✓ azuis. $typing mostra
     * "digitando…" até a resposta sair (no máximo 25 s).
     */
    public function markRead(string $wamid, ?string $phoneNumberId = null, bool $typing = false): void
    {
        $this->call('post', ($phoneNumberId ?: $this->phone()).'/messages', ['messaging_product' => 'whatsapp', 'status' => 'read', 'message_id' => $wamid] + ($typing ? ['typing_indicator' => ['type' => 'text']] : []));
    }

    /** Envia o arquivo para a Meta (POST /{número}/media, multipart) e devolve o id da mídia, que vale 30 dias. */
    public function uploadMedia(string $contents, string $mime, string $fileName, ?string $phoneNumberId = null): string
    {
        try {
            $res = $this->http(false)->timeout(90)->attach('file', $contents, $fileName, ['Content-Type' => $mime])
                ->post(($phoneNumberId ?: $this->phone()).'/media', ['messaging_product' => 'whatsapp', 'type' => $mime]);
        } catch (ConnectionException) {
            throw new MetaApiException('Meta: sem resposta da Graph API (tempo esgotado ou rede indisponível). Tente novamente.');
        }
        if (! $res->successful()) {
            throw $this->error($res);
        }
        $id = $res->json('id');

        return is_scalar($id) && (string) $id !== '' ? (string) $id : throw new MetaApiException('Meta: o arquivo foi enviado, mas a Meta não devolveu o identificador.');
    }

    /**
     * Endereço temporário (5 minutos) de uma mídia: as recebidas ficam 7 dias na Meta; as enviadas, 30.
     *
     * @return array{url: string, mimeType: string|null, fileSize: int|null}
     */
    public function media(string $mediaId): array
    {
        $res = $this->call('get', rawurlencode($mediaId));
        $url = is_string($res['url'] ?? null) ? $res['url'] : '';
        if (! str_starts_with($url, 'https://')) {
            throw new MetaApiException('Meta: o arquivo não está mais disponível (a Meta guarda os recebidos por 7 dias).', null, null, null, 404);
        }

        return ['url' => $url, 'mimeType' => is_string($res['mime_type'] ?? null) ? $res['mime_type'] : null, 'fileSize' => isset($res['file_size']) && is_numeric($res['file_size']) ? (int) $res['file_size'] : null];
    }

    /** Baixa o arquivo do endereço de media() com o token, sem o appsecret_proof (a URL já vem assinada). */
    public function download(string $url, int $maxBytes): string
    {
        if (! str_starts_with($url, 'https://') || ! $this->token) {
            throw new MetaApiException('Meta: endereço do arquivo inválido.', null, null, null, 400);
        }
        try {
            $res = Http::withToken($this->token)->withHeaders(['User-Agent' => 'Orvya'])->connectTimeout(10)->timeout(90)->get($url);
        } catch (ConnectionException) {
            throw new MetaApiException('Meta: sem resposta ao baixar o arquivo (tempo esgotado ou rede indisponível). Tente novamente.');
        }
        if (! $res->successful()) {
            throw new MetaApiException('Meta: não foi possível baixar o arquivo (HTTP '.$res->status().').', null, null, null, $res->status());
        }
        $body = $res->body();
        if (strlen($body) > $maxBytes) {
            throw new MetaApiException('Arquivo grande demais para abrir no Atendimento.', null, null, null, 413);
        }

        return $body;
    }

    // ---------------------------------------------------------------- webhook

    /** Confere o cabeçalho X-Hub-Signature-256 (HMAC-SHA256 do corpo bruto com o segredo do app), em tempo constante. */
    public static function validSignature(string $body, ?string $header, ?string $appSecret): bool
    {
        if (! $appSecret || ! $header || ! str_starts_with($header, 'sha256=')) {
            return false;
        }

        return hash_equals('sha256='.hash_hmac('sha256', $body, $appSecret), strtolower($header));
    }
}
