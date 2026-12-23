<?php

namespace App\Modules\Superadmin\System;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Super Admin › CLI (docs/modulos/cli.md): a situação do serviço para a página do terminal do root, o ingresso da conexão e os
 * avisos do serviço do host. A política de conteúdo da página é do nginx interno (infra/nginx/default.conf).
 */
#[RequirePlatformAreas('OPERATIONS')]
class CliController extends Controller
{
    public function __construct(private CliGateway $cli, private RateLimitService $rate) {}

    #[RequirePlatform('platform.ops.write')]
    public function show()
    {
        $this->authorizeCli();

        return ['state' => $this->cli->state(), 'path' => CliGateway::PATH, 'version' => CliGateway::VERSION];
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function ticket()
    {
        $this->authorizeCli();
        $this->rate->hit('cli:ticket:'.Ctx::userId(), 30, 60);
        if ($this->cli->state() !== 'ready') {
            throw Errors::conflict('CLI_NOT_INSTALLED', 'O serviço da CLI não está instalado neste servidor.');
        }

        return new JsonResponse(['ticket' => $this->cli->ticket((string) Ctx::userId(), (string) Ctx::get()->sessionId)], 200, ['Cache-Control' => 'no-store, private']);
    }

    /** Conferências e avisos do serviço do host, assinados com a chave do instalador. */
    #[PublicRoute]
    #[SkipCsrf]
    #[HttpCode(200)]
    public function event(Request $request)
    {
        $this->rate->hit('cli:event:ip:'.$request->ip(), 240, 60);
        $message = $this->cli->read($request);
        if (! $message) {
            throw Errors::forbidden();
        }
        // Uma vez só: o serviço repete com o mesmo código o aviso que ficou sem resposta, e o que já entrou não entra de novo.
        if (! Cache::add('cli:event:'.$message['code'], true, Carbon::now()->addHour())) {
            throw Errors::conflict('CLI_EVENT_REPEATED', 'Aviso já recebido.');
        }
        $user = User::admin()->find($message['user']);
        if ($message['event'] === 'check') {
            return ['ok' => $user && $this->cli->allows($user, $message['session'], $request->ip())];
        }
        if (! $user || ! in_array($message['event'], CliGateway::EVENTS, true)) {
            throw Errors::rule('CLI_EVENT_UNKNOWN', 'Aviso desconhecido.');
        }
        $this->cli->record($user, $message['event'], $message['data']);

        return ['ok' => true];
    }

    /** A CLI é ligada por pessoa: a área Operação sozinha não basta. */
    private function authorizeCli(): void
    {
        $user = User::admin()->find(Ctx::userId());
        if (! $user || ! CliGateway::granted($user)) {
            throw Errors::forbidden('A CLI não está ligada para você. Quem cuida da equipe a liga em Configurações › Equipe.', 'CLI_NOT_GRANTED');
        }
    }
}
