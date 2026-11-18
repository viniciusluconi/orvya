<?php

namespace App\Modules\Marketing;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use InvalidArgumentException;

/**
 * Super Admin › Integrações › Conversões de anúncios ("marketing.conversions"): Google Ads e Microsoft Ads pela
 * importação programada de arquivo (endereço HTTPS com usuário e senha) e a Conversions API da Meta. Tudo desligado
 * por padrão; ligar qualquer destino exige a data de publicação da Política de Privacidade que descreve o envio.
 */
class ConversionSettings
{
    public const KEY = 'marketing.conversions';

    public const DESTINATIONS = ['GOOGLE_ADS', 'META', 'MICROSOFT_ADS'];

    /** Nome padrão de cada evento nas plataformas (precisa existir igual na conta de anúncios). */
    public const DEFAULT_NAMES = [
        'cadastro' => 'Orvya - Cadastro', 'teste_iniciado' => 'Orvya - Teste iniciado', 'processos_importados' => 'Orvya - Processos importados',
        'publicacao_tratada' => 'Orvya - Primeira publicação tratada', 'pagamento_1' => 'Orvya - Primeiro pagamento', 'renovacao' => 'Orvya - Renovação',
    ];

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

        return [
            'policyPublishedAt' => $raw['policyPublishedAt'] ?? null,
            'google' => $dest(is_array($raw['google'] ?? null) ? $raw['google'] : [], true),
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
                if ($c['enabled'] && ($c['fileUser'] === '' || empty($c['filePasswordHash']))) {
                    throw Errors::field("$key.fileUser", 'Defina o usuário e a senha do arquivo antes de ligar.');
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
}
