<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Core\Validation\Z;
use App\Models\GlobalSetting;
use App\Modules\Ops\OpsCliService;
use Illuminate\Support\Carbon;
use Throwable;

/** Estado durável: o host continua o trabalho quando a própria API é recriada. */
class AppReleaseService
{
    public const APP_RELEASE_KEY = 'app.version.release';

    public const DEFAULT_APP_VERSION = '1.0.2';

    private const LOCK = 'SELECT pg_advisory_xact_lock(hashtextextended(\'app-version-release\', 0))';

    public function __construct(private SettingsService $settings, private AuditService $audit) {}

    private function cli(): OpsCliService
    {
        return app(OpsCliService::class);
    }

    private static function pending(mixed $release): bool
    {
        return is_array($release) && in_array($release['status'] ?? null, ['QUEUED', 'RUNNING'], true);
    }

    private static function value(string $key): mixed
    {
        return GlobalSetting::admin()->where('key', $key)->first()?->value;
    }

    public function request(string $rawVersion): array
    {
        $version = Schemas::appVersion()->parse(['version' => $rawVersion])['version'];
        $capability = $this->cli()->appVersionHost();
        if (($capability['available'] ?? null) !== true) {
            throw Errors::upstream('A atualização de imagens não está disponível nesta instalação.');
        }
        $by = Ctx::userId();
        $release = Db::adminTx(function () use ($version, $by) {
            Db::admin()->select(self::LOCK);
            $existing = self::value(self::APP_RELEASE_KEY);
            if (self::pending($existing)) {
                if ($existing['version'] === $version) {
                    return $existing;
                }
                throw Errors::conflict('APP_VERSION_IN_PROGRESS', 'Aguarde a atualização da versão em andamento.');
            }
            $current = self::value(SettingsService::APP_VERSION_SETTING_KEY);
            $next = ['id' => bin2hex(random_bytes(16)), 'version' => $version, 'previousVersion' => $current['version'] ?? self::DEFAULT_APP_VERSION, 'status' => 'QUEUED', 'requestedAt' => Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'requestedBy' => $by];
            GlobalSetting::upsertOne(['key' => self::APP_RELEASE_KEY], ['value' => $next, 'updatedBy' => $by], ['value' => $next, 'updatedBy' => $by], 'admin');
            $this->audit->log(['action' => 'app.version.request', 'entity' => 'GlobalSetting', 'entityId' => SettingsService::APP_VERSION_SETTING_KEY, 'tenantId' => null, 'before' => ['version' => $next['previousVersion']], 'after' => ['version' => $version, 'operationId' => $next['id']]]);

            return $next;
        });
        $this->reconcile();

        return $release;
    }

    public function reconcile(): ?array
    {
        $release = self::value(self::APP_RELEASE_KEY);
        if (! self::pending($release)) {
            return $release;
        }
        try {
            $result = $this->cli()->appVersionHost($release['id'], $release['version']);
            $parsed = Z::object([
                'id' => Z::string(), 'version' => Z::string(), 'status' => Z::enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']),
                'error' => Z::string()->optional(), 'services' => Z::array(Z::string())->optional(),
            ])->parse($result);
            if ($parsed['id'] !== $release['id'] || $parsed['version'] !== $release['version']) {
                throw new \RuntimeException('Resposta de outra atualização.');
            }
        } catch (Throwable) {
            // A conexão pode cair depois de o host aceitar a operação. Repetir o mesmo id é seguro.
            return array_merge($release, ['error' => 'Conexão com o servidor interrompida. O acompanhamento será retomado automaticamente.']);
        }

        return Db::adminTx(function () use ($release, $parsed) {
            Db::admin()->select(self::LOCK);
            $current = self::value(self::APP_RELEASE_KEY);
            if (($current['id'] ?? null) !== $release['id'] || ! self::pending($current)) {
                return $current;
            }
            $updated = array_merge($current, ['status' => $parsed['status']], isset($parsed['error']) ? ['error' => $parsed['error']] : [], isset($parsed['services']) ? ['services' => $parsed['services']] : []);
            GlobalSetting::admin()->where('key', self::APP_RELEASE_KEY)->update(['value' => json_encode($updated, JSON_UNESCAPED_UNICODE)]);
            if ($parsed['status'] === 'SUCCEEDED') {
                $value = ['version' => $parsed['version']];
                GlobalSetting::upsertOne(['key' => SettingsService::APP_VERSION_SETTING_KEY], ['value' => $value, 'updatedBy' => $current['requestedBy']], ['value' => $value, 'updatedBy' => $current['requestedBy']], 'admin');
                $this->settings->invalidate(SettingsService::APP_VERSION_SETTING_KEY);
            }
            if (in_array($parsed['status'], ['SUCCEEDED', 'FAILED'], true)) {
                $ctx = new RequestCtx("app-version-{$current['id']}");
                $ctx->userId = $current['requestedBy'];
                $ctx->platformRole = 'SUPER_ADMIN';
                Ctx::run($ctx, fn () => $this->audit->log(['action' => 'app.version.result', 'entity' => 'GlobalSetting', 'entityId' => SettingsService::APP_VERSION_SETTING_KEY, 'tenantId' => null, 'before' => ['version' => $current['previousVersion']], 'after' => ['version' => $parsed['version'], 'status' => $parsed['status'], 'error' => $parsed['error'] ?? null, 'operationId' => $current['id']]]));
            }

            return $updated;
        });
    }
}
