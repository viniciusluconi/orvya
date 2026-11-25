<?php

namespace App\Modules\Marketing;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use InvalidArgumentException;
use Throwable;

/**
 * Super Admin › Integrações › Conversões de anúncios ("marketing.conversions"):
 * - Google Ads pela Data Manager API (envio pelo servidor, com a espera e as novas tentativas de GoogleAdsConversions)
 *   ou pela importação programada de arquivo (endereço HTTPS com usuário e senha), um dos dois por vez;
 * - Microsoft Ads pela importação de arquivo e a Meta pela Conversions API.
 * Tudo desligado por padrão; ligar qualquer destino exige a data de publicação da Política de Privacidade que descreve o
 * envio. Segredos (senha do arquivo, chave da conta de serviço, segredo e token do OAuth, token da Meta) ficam cifrados
 * e nunca saem na tela nem nos registros.
 */
class ConversionSettings
{
    public const KEY = 'marketing.conversions';

    public const DESTINATIONS = ['GOOGLE_ADS', 'META', 'MICROSOFT_ADS'];

    /** Nome de cada evento nas plataformas (a ação de conversão precisa existir com este nome na conta de anúncios). */
    public const DEFAULT_NAMES = [
        'cadastro' => 'Orvya - Cadastro', 'teste_iniciado' => 'Orvya - Início do teste', 'processos_importados' => 'Orvya - Importação de processos',
        'publicacao_tratada' => 'Orvya - Primeira publicação tratada', 'pagamento_1' => 'Orvya - Primeiro pagamento', 'renovacao' => 'Orvya - Renovação',
    ];

    /** Conta do Google Ads do Orvya (404-317-3603), sugerida enquanto o Super Admin não salvar outra. */
    public const GOOGLE_CUSTOMER_ID = '4043173603';

    /** Envio ao Google Ads: arquivo de importação programada ou Data Manager API. */
    public const GOOGLE_MODES = ['FILE', 'API'];

    /** Credencial da Data Manager API: conta de serviço (recomendada) ou cliente OAuth com token de atualização. */
    public const GOOGLE_AUTH = ['SERVICE_ACCOUNT', 'OAUTH'];

    public function __construct(private SettingsService $settings) {}

    /** @return array<string, mixed> */
    public function raw(): array
    {
        $v = $this->settings->get(self::KEY, []);

        return is_array($v) ? $v : [];
    }

    public function enabled(string $destination): bool
    {
        $raw = $this->raw();
        $key = self::section($destination);

        return ! empty($raw['policyPublishedAt']) && ! empty($raw[$key]['enabled']);
    }

    private static function section(string $destination): string
    {
        return match ($destination) {
            'GOOGLE_ADS' => 'google', 'META' => 'meta', 'MICROSOFT_ADS' => 'microsoft', default => throw new InvalidArgumentException($destination),
        };
    }

    /** Como o Google Ads recebe: `FILE` (importação programada, o padrão) ou `API` (Data Manager API). */
    public function googleMode(): string
    {
        $mode = $this->raw()['google']['mode'] ?? 'FILE';

        return in_array($mode, self::GOOGLE_MODES, true) ? $mode : 'FILE';
    }

    /** O arquivo de importação vale para o destino (Microsoft sempre; Google só no modo arquivo). */
    public function fileEnabled(string $destination): bool
    {
        return $this->enabled($destination) && ($destination !== 'GOOGLE_ADS' || $this->googleMode() === 'FILE');
    }

    /** O Google Ads recebe pela Data Manager API (ligado, no modo API). */
    public function googleApiEnabled(): bool
    {
        return $this->enabled('GOOGLE_ADS') && $this->googleMode() === 'API';
    }

    /** Nome do evento na plataforma (configurado ou o padrão). */
    public function name(string $destination, string $event): string
    {
        $names = $this->raw()[self::section($destination)]['names'] ?? [];

        return is_array($names) && is_string($names[$event] ?? null) && $names[$event] !== '' ? $names[$event] : self::DEFAULT_NAMES[$event];
    }

    /** Eventos que a plataforma recebe (por padrão, todos). @return list<string> */
    public function events(string $destination): array
    {
        $events = $this->raw()[self::section($destination)]['events'] ?? null;

        return is_array($events) && $events !== [] ? array_values(array_intersect(array_keys(self::DEFAULT_NAMES), $events)) : array_keys(self::DEFAULT_NAMES);
    }

    /** Conferência do usuário e da senha do arquivo de importação (Google Ads e Microsoft Ads), em tempo constante. */
    public function fileAuthorized(string $destination, ?string $user, ?string $password): bool
    {
        $cfg = $this->raw()[self::section($destination)] ?? [];
        if (! is_array($cfg) || empty($cfg['fileUser']) || empty($cfg['filePasswordHash']) || ! is_string($user) || ! is_string($password)) {
            return false;
        }

        return hash_equals((string) $cfg['fileUser'], $user) && password_verify($password, (string) $cfg['filePasswordHash']);
    }

    /** @return array{datasetId: string, token: string, testEventCode: ?string, onlyAdClicks: bool}|null */
    public function meta(): ?array
    {
        $cfg = $this->raw()['meta'] ?? [];
        if (! is_array($cfg) || empty($cfg['datasetId']) || empty($cfg['tokenEnc'])) {
            return null;
        }

        return ['datasetId' => (string) $cfg['datasetId'], 'token' => Crypto::decrypt((string) $cfg['tokenEnc']), 'testEventCode' => ($cfg['testEventCode'] ?? '') ?: null, 'onlyAdClicks' => ($cfg['onlyAdClicks'] ?? true) !== false];
    }

    /**
     * Configuração da Data Manager API com os segredos abertos, ou null se faltar a conta, a credencial ou alguma ação
     * de conversão. Só para o envio (GoogleAdsConversions); nunca vai para a tela nem para os registros.
     *
     * @return array{customerId: string, loginCustomerId: string, authType: string, serviceAccount: ?array{client_email: string, private_key: string, token_uri: string}, oauth: ?array{clientId: string, clientSecret: string, refreshToken: string}, actions: array<string, string>, userData: bool, consent: ?string}|null
     */
    public function googleApi(): ?array
    {
        $g = $this->raw()['google'] ?? [];
        if (! is_array($g)) {
            return null;
        }
        $customer = self::digits($g['customerId'] ?? '') ?: self::GOOGLE_CUSTOMER_ID;
        $actions = self::actions(is_array($g['actions'] ?? null) ? $g['actions'] : []);
        $auth = ($g['authType'] ?? 'SERVICE_ACCOUNT') === 'OAUTH' ? 'OAUTH' : 'SERVICE_ACCOUNT';
        $serviceAccount = null;
        $oauth = null;
        try {
            if ($auth === 'SERVICE_ACCOUNT' && ! empty($g['serviceAccountEnc'])) {
                $serviceAccount = self::serviceAccount(Crypto::decrypt((string) $g['serviceAccountEnc']));
            }
            if ($auth === 'OAUTH' && ! empty($g['oauthClientId']) && ! empty($g['oauthClientSecretEnc']) && ! empty($g['oauthRefreshTokenEnc'])) {
                $oauth = ['clientId' => (string) $g['oauthClientId'], 'clientSecret' => Crypto::decrypt((string) $g['oauthClientSecretEnc']), 'refreshToken' => Crypto::decrypt((string) $g['oauthRefreshTokenEnc'])];
            }
        } catch (Throwable $e) {
            report($e);

            return null;
        }
        if (strlen($customer) !== 10 || $actions === [] || ($serviceAccount === null && $oauth === null)) {
            return null;
        }
        $consent = $g['consent'] ?? '';

        return [
            'customerId' => $customer, 'loginCustomerId' => self::digits($g['loginCustomerId'] ?? '') ?: $customer, 'authType' => $auth,
            'serviceAccount' => $serviceAccount, 'oauth' => $oauth, 'actions' => $actions, 'userData' => ($g['userData'] ?? false) === true,
            'consent' => in_array($consent, ['GRANTED', 'DENIED'], true) ? $consent : null,
        ];
    }

    /** Guarda o resultado do último teste (validateOnly) da Data Manager API, sem segredos. @param array<string, mixed> $result */
    public function saveGoogleTest(array $result): void
    {
        $raw = $this->raw();
        $raw['google'] = is_array($raw['google'] ?? null) ? $raw['google'] : [];
        $raw['google']['lastTest'] = $result;
        $this->settings->set(self::KEY, $raw);
    }

    /** "customers/4043173603/conversionActions/123" ou "123" => "123" (só os números do ID). */
    public static function actionId(mixed $value): ?string
    {
        if (! is_string($value) || ($value = trim($value)) === '') {
            return null;
        }
        if (preg_match('#^(?:customers/(\d{10})/conversionActions/)?(\d{1,20})$#D', str_replace('-', '', $value), $m) !== 1) {
            return null;
        }

        return $m[2];
    }

    /** @param array<mixed> $input @return array<string, string> evento => ID da ação de conversão */
    private static function actions(array $input): array
    {
        $out = [];
        foreach (array_keys(self::DEFAULT_NAMES) as $event) {
            $id = self::actionId($input[$event] ?? null);
            if ($id !== null) {
                $out[$event] = $id;
            }
        }

        return $out;
    }

    private static function digits(mixed $value): string
    {
        return is_string($value) || is_int($value) ? (string) preg_replace('/\D+/', '', (string) $value) : '';
    }

    /**
     * Chave JSON da conta de serviço do Google Cloud (a baixada no console): só o necessário para assinar o pedido de
     * token. Recusa o que não for uma chave de conta de serviço.
     *
     * @return array{client_email: string, private_key: string, token_uri: string}
     */
    public static function serviceAccount(string $json): array
    {
        $key = json_decode($json, true);
        if (! is_array($key) || ($key['type'] ?? '') !== 'service_account' || ! is_string($key['client_email'] ?? null) || ! str_contains((string) ($key['private_key'] ?? ''), 'PRIVATE KEY')) {
            throw new InvalidArgumentException('Chave de conta de serviço inválida.');
        }
        $tokenUri = is_string($key['token_uri'] ?? null) && str_starts_with($key['token_uri'], 'https://') ? $key['token_uri'] : 'https://oauth2.googleapis.com/token';

        return ['client_email' => $key['client_email'], 'private_key' => (string) $key['private_key'], 'token_uri' => $tokenUri];
    }

    /** Visão para a tela: segredos nunca saem. @return array<string, mixed> */
    public function view(): array
    {
        $raw = $this->raw();
        $dest = static fn (array $c, bool $file) => [
            'enabled' => ! empty($c['enabled']),
            'names' => array_merge(self::DEFAULT_NAMES, is_array($c['names'] ?? null) ? $c['names'] : []),
            'events' => is_array($c['events'] ?? null) && $c['events'] !== [] ? $c['events'] : array_keys(self::DEFAULT_NAMES),
        ] + ($file ? ['fileUser' => $c['fileUser'] ?? '', 'hasFilePassword' => ! empty($c['filePasswordHash'])] : []);
        $meta = is_array($raw['meta'] ?? null) ? $raw['meta'] : [];
        $google = is_array($raw['google'] ?? null) ? $raw['google'] : [];
        $actions = self::actions(is_array($google['actions'] ?? null) ? $google['actions'] : []);
        $customer = self::digits($google['customerId'] ?? '') ?: self::GOOGLE_CUSTOMER_ID;

        return [
            'policyPublishedAt' => $raw['policyPublishedAt'] ?? null,
            'google' => $dest($google, true) + [
                'mode' => $this->googleMode(),
                'customerId' => $customer,
                'loginCustomerId' => self::digits($google['loginCustomerId'] ?? ''),
                'authType' => ($google['authType'] ?? 'SERVICE_ACCOUNT') === 'OAUTH' ? 'OAUTH' : 'SERVICE_ACCOUNT',
                'serviceAccountEmail' => (string) ($google['serviceAccountEmail'] ?? ''),
                'hasServiceAccount' => ! empty($google['serviceAccountEnc']),
                'oauthClientId' => (string) ($google['oauthClientId'] ?? ''),
                'hasOauthClientSecret' => ! empty($google['oauthClientSecretEnc']),
                'hasOauthRefreshToken' => ! empty($google['oauthRefreshTokenEnc']),
                'actions' => array_map(static fn (string $id) => "customers/$customer/conversionActions/$id", $actions),
                'userData' => ($google['userData'] ?? false) === true,
                'consent' => in_array($google['consent'] ?? '', ['GRANTED', 'DENIED'], true) ? $google['consent'] : '',
                'apiReady' => $this->googleApi() !== null,
                'lastTest' => is_array($google['lastTest'] ?? null) ? $google['lastTest'] : null,
            ],
            'microsoft' => $dest(is_array($raw['microsoft'] ?? null) ? $raw['microsoft'] : [], true),
            'meta' => $dest($meta, false) + ['datasetId' => $meta['datasetId'] ?? '', 'hasToken' => ! empty($meta['tokenEnc']), 'testEventCode' => $meta['testEventCode'] ?? '', 'onlyAdClicks' => ($meta['onlyAdClicks'] ?? true) !== false],
            'events' => self::DEFAULT_NAMES,
        ];
    }

    /** @param array<string, mixed> $input  validado por Schemas::conversionSettings */
    public function save(array $input, ?string $userId): array
    {
        $raw = $this->raw();
        $next = ['policyPublishedAt' => $input['policyPublishedAt'] ?? null];
        foreach (['google', 'microsoft', 'meta'] as $key) {
            $in = is_array($input[$key] ?? null) ? $input[$key] : [];
            $old = is_array($raw[$key] ?? null) ? $raw[$key] : [];
            $c = ['enabled' => (bool) ($in['enabled'] ?? false), 'names' => $in['names'] ?? ($old['names'] ?? []), 'events' => $in['events'] ?? ($old['events'] ?? [])];
            if ($key !== 'meta') {
                $c['fileUser'] = trim((string) ($in['fileUser'] ?? ($old['fileUser'] ?? '')));
                $password = (string) ($in['filePassword'] ?? '');
                $c['filePasswordHash'] = $password !== '' ? password_hash($password, PASSWORD_DEFAULT) : ($old['filePasswordHash'] ?? null);
                $fileMode = $key === 'microsoft' || ($in['mode'] ?? ($old['mode'] ?? 'FILE')) !== 'API';
                if ($c['enabled'] && $fileMode && ($c['fileUser'] === '' || empty($c['filePasswordHash']))) {
                    throw Errors::field("$key.fileUser", 'Defina o usuário e a senha do arquivo antes de ligar.');
                }
                if ($key === 'google') {
                    $c += $this->saveGoogleApi($in, $old, $c['enabled'] && ! $fileMode);
                }
            } else {
                $c['datasetId'] = trim((string) ($in['datasetId'] ?? ($old['datasetId'] ?? '')));
                $token = (string) ($in['token'] ?? '');
                $c['tokenEnc'] = $token !== '' ? Crypto::encrypt($token) : ($old['tokenEnc'] ?? null);
                $c['testEventCode'] = trim((string) ($in['testEventCode'] ?? ''));
                $c['onlyAdClicks'] = ($in['onlyAdClicks'] ?? true) !== false;
                if ($c['enabled'] && ($c['datasetId'] === '' || empty($c['tokenEnc']))) {
                    throw Errors::field('meta.datasetId', 'Informe o conjunto de dados e o token antes de ligar.');
                }
            }
            if ($c['enabled'] && empty($next['policyPublishedAt'])) {
                throw Errors::field('policyPublishedAt', 'Informe quando a Política de Privacidade que descreve o envio foi publicada.');
            }
            $next[$key] = $c;
        }
        $this->settings->set(self::KEY, $next, $userId);

        return $this->view();
    }

    /**
     * Campos da Data Manager API: conta, credencial (cifrada; vazio mantém a salva), ações de conversão, e-mail e
     * celular com hash (desligados por padrão: só com as conversões otimizadas para leads ligadas na conta do Google
     * Ads) e o consentimento. Ligar no modo API exige conta, credencial e ao menos uma ação.
     *
     * @param  array<string, mixed>  $in
     * @param  array<string, mixed>  $old
     * @return array<string, mixed>
     */
    private function saveGoogleApi(array $in, array $old, bool $apiOn): array
    {
        $customer = self::digits($in['customerId'] ?? ($old['customerId'] ?? '')) ?: self::GOOGLE_CUSTOMER_ID;
        $c = [
            'mode' => ($in['mode'] ?? ($old['mode'] ?? 'FILE')) === 'API' ? 'API' : 'FILE',
            'customerId' => $customer,
            'loginCustomerId' => self::digits($in['loginCustomerId'] ?? ($old['loginCustomerId'] ?? '')),
            'authType' => ($in['authType'] ?? ($old['authType'] ?? 'SERVICE_ACCOUNT')) === 'OAUTH' ? 'OAUTH' : 'SERVICE_ACCOUNT',
            'oauthClientId' => trim((string) ($in['oauthClientId'] ?? ($old['oauthClientId'] ?? ''))),
            'userData' => ($in['userData'] ?? ($old['userData'] ?? false)) === true,
            'consent' => in_array($in['consent'] ?? ($old['consent'] ?? ''), ['GRANTED', 'DENIED'], true) ? ($in['consent'] ?? $old['consent']) : '',
            'lastTest' => $old['lastTest'] ?? null,
        ];
        $actions = [];
        foreach (is_array($in['actions'] ?? null) ? $in['actions'] : (is_array($old['actions'] ?? null) ? $old['actions'] : []) as $event => $value) {
            if (! array_key_exists((string) $event, self::DEFAULT_NAMES) || ! is_string($value) || trim($value) === '') {
                continue;
            }
            $id = self::actionId($value);
            if ($id === null) {
                throw Errors::field("google.actions.$event", 'Use o ID da ação de conversão (customers/'.$customer.'/conversionActions/…) ou só os números.');
            }
            if (preg_match('#^customers/(\d{10})/#', str_replace('-', '', trim($value)), $m) === 1 && $m[1] !== $customer) {
                throw Errors::field("google.actions.$event", 'A ação de conversão é de outra conta ('.$m[1].'), não da conta '.$customer.'.');
            }
            $actions[$event] = $id;
        }
        $c['actions'] = $actions;
        $json = trim((string) ($in['serviceAccountJson'] ?? ''));
        if ($json !== '') {
            try {
                $key = self::serviceAccount($json);
            } catch (InvalidArgumentException) {
                throw Errors::field('google.serviceAccountJson', 'Cole o conteúdo da chave JSON da conta de serviço (tipo "service_account").');
            }
            $c['serviceAccountEnc'] = Crypto::encrypt(json_encode(['type' => 'service_account'] + $key, JSON_UNESCAPED_SLASHES));
            $c['serviceAccountEmail'] = $key['client_email'];
        } else {
            $c['serviceAccountEnc'] = $old['serviceAccountEnc'] ?? null;
            $c['serviceAccountEmail'] = $old['serviceAccountEmail'] ?? '';
        }
        foreach (['oauthClientSecret' => 'oauthClientSecretEnc', 'oauthRefreshToken' => 'oauthRefreshTokenEnc'] as $field => $stored) {
            $secret = trim((string) ($in[$field] ?? ''));
            $c[$stored] = $secret !== '' ? Crypto::encrypt($secret) : ($old[$stored] ?? null);
        }
        if ($apiOn) {
            $hasCredential = $c['authType'] === 'OAUTH' ? ($c['oauthClientId'] !== '' && ! empty($c['oauthClientSecretEnc']) && ! empty($c['oauthRefreshTokenEnc'])) : ! empty($c['serviceAccountEnc']);
            if (! $hasCredential) {
                throw Errors::field($c['authType'] === 'OAUTH' ? 'google.oauthClientId' : 'google.serviceAccountJson', 'Informe a credencial da Data Manager API antes de ligar o envio pela API.');
            }
            if ($actions === []) {
                throw Errors::field('google.actions.cadastro', 'Informe ao menos uma ação de conversão antes de ligar o envio pela API.');
            }
        }

        return $c;
    }
}
