<?php

namespace App\Modules\Rgps;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\RgpsCalculation;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Super Admin › Integrações › Fábrica de Cálculos: a chave `x-api-key` concedida pela Fábrica (cifrada com Crypto) e a
 * chave de liga e desliga. A variável FABRICA_CALCULOS_API_KEY vale mais que o painel. Integração nova e externa: nasce
 * desligada, mesmo com a chave salva; sem ela ligada, as calculadoras que dependem da Fábrica ficam indisponíveis e as
 * utilidades do Orvya continuam funcionando.
 *
 * A chave é pessoal e intransferível nos Termos de Uso da Fábrica (item 3.2): quem a pede é o dono da plataforma, e o
 * uso dela pelos escritórios é decisão dele (docs/modulos/calculos-previdenciarios.md).
 */
class FabricaSettings
{
    public const SETTING = 'rgps.fabrica';

    public const LAST_TEST = 'rgps.fabrica.lastTest';

    public function __construct(private SettingsService $settings, private AuditService $audit, private RateLimitService $rate) {}

    public static function baseUrl(): string
    {
        return rtrim((string) (config('orvya.fabrica_calculos.url') ?: 'https://fabrica-de-calculos.app.trf3.jus.br'), '/');
    }

    public static function envKey(): ?string
    {
        $key = config('orvya.fabrica_calculos.api_key');

        return is_string($key) && trim($key) !== '' ? trim($key) : null;
    }

    /** @return array<string, mixed> */
    public function stored(): array
    {
        $value = $this->settings->get(self::SETTING, []);

        return is_array($value) ? $value : [];
    }

    public function keySource(): ?string
    {
        return self::envKey() !== null ? 'env' : (! empty($this->stored()['apiKeyEnc']) ? 'db' : null);
    }

    /** Chave efetiva, ou null sem chave (ou com a cifra trocada). */
    public function apiKey(): ?string
    {
        if (self::envKey() !== null) {
            return self::envKey();
        }
        $enc = $this->stored()['apiKeyEnc'] ?? null;
        if (! is_string($enc) || $enc === '') {
            return null;
        }
        try {
            return Crypto::decrypt($enc);
        } catch (Throwable) {
            Log::warning('[Fábrica de Cálculos] A chave de API não pôde ser decifrada (ENCRYPTION_KEY trocada?).');

            return null;
        }
    }

    public function enabled(): bool
    {
        return (bool) ($this->stored()['enabled'] ?? false);
    }

    public function configured(): bool
    {
        return $this->apiKey() !== null;
    }

    /** Ligada e com chave: as calculadoras que dependem da Fábrica podem calcular. */
    public function active(): bool
    {
        return $this->enabled() && $this->configured();
    }

    /** @return array{ok: bool, at: string, error?: ?string, detail?: ?string}|null */
    public function lastTest(): ?array
    {
        $t = $this->settings->get(self::LAST_TEST);

        return is_array($t) && isset($t['at']) ? $t : null;
    }

    /** Situação para o Super Admin, sem a chave. */
    public function view(): array
    {
        $s = $this->stored();
        $source = $this->keySource();
        $since = Carbon::now()->subDay();

        return [
            'source' => $source,
            'enabled' => $this->enabled(),
            'active' => $this->active(),
            'keyMasked' => $source === 'env' ? 'Definida por variável de ambiente' : (! empty($s['apiKeyEnc']) ? '••••'.($s['apiKeyLast4'] ?? '') : null),
            'baseUrl' => self::baseUrl(),
            'lastTest' => $this->lastTest(),
            'usage' => [
                'computed24h' => RgpsCalculation::admin()->where('computedAt', '>=', $since)->count(),
                'failed24h' => RgpsCalculation::admin()->where('status', 'FAILED')->where('updatedAt', '>=', $since)->count(),
                'queued' => RgpsCalculation::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->count(),
            ],
            'limits' => 'Classe Público (advocacia): 30 cálculos por minuto por chave; consultas (GET) sem limite. A classe é atribuída pela Fábrica na análise do pedido da chave.',
        ];
    }

    public function save(string $apiKey): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        if (self::envKey() !== null) {
            throw Errors::conflict('SETTING_FROM_ENV', 'A chave de API está definida no servidor (FABRICA_CALCULOS_API_KEY).');
        }
        $key = (string) preg_replace('/\s+/u', '', $apiKey);
        if (strlen($key) < 16 || strlen($key) > 512 || ! preg_match('/^[\x21-\x7E]+$/', $key)) {
            throw Errors::field('apiKey', 'Chave de API inválida: cole a chave concedida pela Fábrica de Cálculos, sem espaços.');
        }
        $cur = $this->stored();
        $this->settings->set(self::SETTING, array_merge($cur, ['enabled' => (bool) ($cur['enabled'] ?? false), 'apiKeyEnc' => Crypto::encrypt($key), 'apiKeyLast4' => substr($key, -4)]), Ctx::userId());
        $this->settings->remove(self::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => self::SETTING, 'tenantId' => null, 'before' => ['apiKey' => ! empty($cur['apiKeyEnc'])], 'after' => ['apiKey' => '[REDACTED]']]);

        return $this->view();
    }

    public function remove(): array
    {
        if (self::envKey() !== null) {
            throw Errors::conflict('SETTING_FROM_ENV', 'A chave de API está definida no servidor (FABRICA_CALCULOS_API_KEY).');
        }
        $cur = $this->stored();
        $this->settings->set(self::SETTING, array_diff_key($cur, ['apiKeyEnc' => 1, 'apiKeyLast4' => 1]) ?: new \stdClass, Ctx::userId());
        $this->settings->remove(self::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => self::SETTING, 'tenantId' => null, 'before' => ['apiKey' => true], 'after' => ['apiKey' => false]]);

        return $this->view();
    }

    public function setEnabled(bool $enabled): array
    {
        $cur = $this->stored();
        $this->settings->set(self::SETTING, array_merge($cur, ['enabled' => $enabled]), Ctx::userId());
        $this->audit->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => self::SETTING, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? false)], 'after' => ['enabled' => $enabled]]);

        return $this->view();
    }

    /**
     * Teste da chave sem gastar cota: a pesquisa de enquadramentos de tempo especial é um GET (sem limite de
     * requisições) e exige a chave. O resultado fica salvo para o cabeçalho da integração.
     *
     * @return array{ok: bool, error?: ?string, detail?: ?string}
     */
    public function test(): array
    {
        $this->rate->hit('sa:integration-test:'.Ctx::userId(), 20, 600);
        $key = $this->apiKey();
        if ($key === null) {
            return ['ok' => false, 'error' => 'Salve a chave de API antes de testar.'];
        }
        try {
            $response = Http::baseUrl(self::baseUrl())->acceptJson()->withHeaders(['x-api-key' => $key, 'User-Agent' => FabricaClient::USER_AGENT])->connectTimeout(8)->timeout(20)
                ->get('/rgps/api/v1/enquadramentos-tempo-especial', ['page' => 'size:1,page:1']);
            $body = $response->json();
            if ($response->successful() && is_array($body) && ($body['status'] ?? null) === 'ok') {
                $result = ['ok' => true, 'detail' => 'Chave aceita pela Fábrica de Cálculos.', 'error' => null];
            } elseif (in_array($response->status(), [401, 403], true)) {
                $result = ['ok' => false, 'error' => 'A Fábrica de Cálculos recusou a chave (HTTP '.$response->status().'). Confira a chave e os escopos concedidos.'];
            } else {
                $result = ['ok' => false, 'error' => 'A Fábrica de Cálculos respondeu HTTP '.$response->status().'.'];
            }
        } catch (Throwable $e) {
            $result = ['ok' => false, 'error' => 'Não foi possível falar com a Fábrica de Cálculos: '.mb_strimwidth($e->getMessage(), 0, 200, '…')];
        }
        $this->settings->set(self::LAST_TEST, $result + ['at' => Carbon::now()->toIso8601String()], Ctx::userId());

        return $result;
    }
}
