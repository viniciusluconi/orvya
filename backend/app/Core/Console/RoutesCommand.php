<?php

namespace App\Core\Console;

use App\Core\Http\Attributes\AllowImpersonationWrite;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\AnySession;
use App\Core\Http\Attributes\DuringInstall;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\PortalRoute;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\RouteMeta;
use App\Core\Jobs\JobsService;
use Illuminate\Console\Command;
use Illuminate\Routing\Router;

/** Exporta rotas com atributos de autorização e jobs registrados, para a matriz de cobertura. */
class RoutesCommand extends Command
{
    protected $signature = 'orvya:routes';

    protected $description = 'Exporta em JSON as rotas da API e os jobs registrados';

    public function handle(Router $router, JobsService $jobs): int
    {
        $routes = [];
        foreach ($router->getRoutes() as $route) {
            if (! str_starts_with($route->uri(), 'api/v1')) {
                continue;
            }
            $meta = RouteMeta::of($route);
            foreach (array_diff($route->methods(), ['HEAD']) as $method) {
                $routes[] = [
                    'method' => $method,
                    'uri' => $route->uri(),
                    'action' => $route->getActionName(),
                    'status' => $meta->get(HttpCode::class)?->status,
                    'public' => $meta->has(PublicRoute::class),
                    'noTenant' => $meta->has(NoTenant::class),
                    'duringInstall' => $meta->has(DuringInstall::class),
                    'skipCsrf' => $meta->has(SkipCsrf::class),
                    'allowReadOnly' => $meta->has(AllowReadOnly::class),
                    'allowImpersonationWrite' => $meta->has(AllowImpersonationWrite::class),
                    'portal' => $meta->has(PortalRoute::class),
                    'anySession' => $meta->has(AnySession::class),
                    'office' => $meta->get(RequireOffice::class)?->action,
                    'platform' => $meta->get(RequirePlatform::class)?->permission,
                    'platformAreas' => $meta->get(RequirePlatformAreas::class)?->areas,
                ];
            }
        }
        $this->line(json_encode(['routes' => $routes, 'handlers' => $jobs->handlerNames(), 'crons' => $jobs->listCrons()], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

        return self::SUCCESS;
    }
}
