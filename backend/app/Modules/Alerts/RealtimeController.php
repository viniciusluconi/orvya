<?php

namespace App\Modules\Alerts;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Services\EventsService;
use App\Core\Services\SessionService;
use App\Core\Validation\Z;
use Illuminate\Http\Request;

/**
 * Rotas internas do serviço de tempo real (`services/realtime`), que atende `GET /api/v1/events/stream` sem
 * ocupar um processo PHP por conexão (REV-001). As regras de sessão continuam aqui:
 *
 * - `authorize` passa pelo guard normal com o cookie do navegador, como a abertura do stream PHP, e devolve a
 *   identidade e o canal do Redis;
 * - `check` repete só o `canStream` (revogação, vínculo, escritório bloqueado) no heartbeat e a cada evento,
 *   sem passar pelo guard, que renovaria a sessão e a manteria viva só por ter uma aba aberta.
 *
 * Ambas exigem o token interno `REALTIME_TOKEN`; sem ele respondem 404. O nginx também não as expõe ao público.
 */
class RealtimeController extends Controller
{
    public function __construct(private SessionService $sessions) {}

    private static function assertToken(Request $request): void
    {
        $expected = (string) config('orvya.realtime_token');
        $given = (string) $request->header('X-Realtime-Token', '');
        if ($expected === '' || ! hash_equals($expected, $given)) {
            throw Errors::notFound();
        }
    }

    /** Mesmas regras de acesso de `GET events/stream` (sessão de escritório). */
    public function authorize(Request $request)
    {
        self::assertToken($request);
        $userId = (string) Ctx::userId();
        $tenantId = (string) Ctx::tenantId();
        $sessionId = (string) Ctx::get()->sessionId;
        if (! $this->sessions->canStream($sessionId, $userId, $tenantId)) {
            throw Errors::notFound();
        }

        return ['userId' => $userId, 'tenantId' => $tenantId, 'sessionId' => $sessionId, 'channel' => EventsService::channel($tenantId, $userId)];
    }

    #[PublicRoute]
    #[SkipCsrf]
    #[HttpCode(200)]
    public function check(Request $request)
    {
        self::assertToken($request);
        $b = $this->body(Z::object(['sessionId' => Z::string()->min(1), 'userId' => Z::string()->min(1), 'tenantId' => Z::string()->min(1)]));

        return ['ok' => $this->sessions->canStream($b['sessionId'], $b['userId'], $b['tenantId'])];
    }
}
