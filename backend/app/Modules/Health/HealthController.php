<?php

namespace App\Modules\Health;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Http\Attributes\DuringInstall;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use App\Core\Services\GoogleOidcService;
use App\Core\Services\SettingsService;
use App\Core\Services\SmsMaisService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Core\Validation\Z;
use App\Modules\Plans\CommercialOffer;
use App\Modules\Superadmin\PublicNewsService;
use Illuminate\Support\Facades\Redis;
use Throwable;

#[PublicRoute]
#[DuringInstall]
class HealthController extends Controller
{
    public function __construct(
        private StorageService $storage,
        private SettingsService $settings,
        private GoogleOidcService $google,
        private SmsMaisService $sms,
    ) {}

    #[HttpCode(200)]
    public function healthz()
    {
        return ['status' => 'ok'];
    }

    public function readyz()
    {
        $checks = [
            'database' => self::check(static function () {
                Db::app()->select('SELECT 1');
                Db::admin()->select('SELECT 1');

                return true;
            }),
            'redis' => self::check(static fn () => in_array(Redis::connection()->client()->ping(), [true, '+PONG', 'PONG'], true)),
            'storage' => self::check(fn () => $this->storage->ping()),
        ];
        if (in_array(false, $checks, true)) {
            throw new AppError(503, 'NOT_READY', 'Dependências indisponíveis', $checks);
        }

        // A troca de banco mantém o processo de pé (o healthcheck não pode derrubá-lo), mas as demais rotas
        // respondem 503. O deploy confere este campo para não declarar saudável uma instalação em manutenção.
        return ['status' => 'ready', 'checks' => $checks, 'maintenance' => self::databaseMaintenance()];
    }

    private static function check(callable $check): bool
    {
        try {
            return (bool) $check();
        } catch (Throwable) {
            return false;
        }
    }

    /** Lê o estado de manutenção do cadastro de bancos (core/database-control.ts), cifrado no volume persistente. */
    private static function databaseMaintenance(): bool
    {
        try {
            $dir = config('orvya.database_control_dir') ?: storage_path('app/database');
            $file = rtrim((string) $dir, '/').'/connections.enc';
            if (! is_file($file)) {
                return false;
            }
            $state = json_decode(Crypto::decrypt((string) file_get_contents($file)), true);

            return is_array($state) && ! empty($state['operation']['maintenance']);
        } catch (Throwable) {
            return false;
        }
    }

    /** Configurações públicas usadas pelas telas sem sessão (login, suporte). */
    public function publicSettings()
    {
        return [
            'offer' => CommercialOffer::commercialOffer(),
            'signupEnabled' => $this->settings->get('signup.enabled', false),
            'googleLoginEnabled' => $this->google->enabled(),
            // SMS+ ligado: cadastro confirmado por SMS e recuperação de senha também por SMS.
            'smsVerificationEnabled' => $this->sms->enabled(),
            'support' => $this->settings->get('support.links', []) ?: new \stdClass,
        ];
    }

    public function publicNews(PublicNewsService $news)
    {
        $query = $this->query(Z::object([
            'cursor' => Z::string()->max(128)->optional(),
            'category' => Z::enum(PublicNewsService::CATEGORIES)->optional(),
            'limit' => Z::coerceNumber()->int()->min(1)->max(15)->default(3),
        ]));

        return $news->published($query['cursor'] ?? null, $query['category'] ?? null, $query['limit']);
    }

    public function version()
    {
        return ['version' => config('orvya.app_version'), 'gitSha' => config('orvya.git_sha')];
    }
}
