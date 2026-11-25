<?php

namespace App\Modules\Support\Site;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Modules\PublicSite\SiteKey;
use App\Modules\PublicSite\SiteVisitor;
use App\Modules\Support\Schemas;
use Illuminate\Http\Request;

/**
 * Chat do site (canal SITE do Atendimento), chamado pelo servidor do site com a chave (`/public/site/chat*`, rotas em
 * `PublicSite/routes.php`, atrás do {@see SiteKey} e sem cache): situação e horário, desafio anti-robô, começo da
 * conversa, consulta das mensagens novas e envio, com o token da conversa em `X-Chat-Token`. Desligado, só a situação
 * responde (as outras, 503 `CHAT_DISABLED`, antes de olhar o corpo).
 */
#[PublicRoute]
#[SkipCsrf]
class SiteChatController extends Controller
{
    public function __construct(private SiteChatService $chat) {}

    public function status()
    {
        return $this->chat->status();
    }

    public function challenge()
    {
        return $this->chat->challenge();
    }

    public function start(Request $request)
    {
        $this->chat->assertEnabled();
        // A isca vem antes da validação: robô que preenche tudo recebe só a recusa genérica.
        SiteChatService::rejectBait((array) (self::rawBody($request) ?? []));
        $input = $this->body(Schemas::siteChatStart(), $request);

        return $this->chat->start(SiteVisitor::of($request)->ip, $input);
    }

    public function messages(Request $request)
    {
        $this->chat->assertEnabled();
        $q = $this->query(Schemas::siteChatPoll(), $request);

        return $this->chat->poll($request->headers->get(SiteChatService::TOKEN_HEADER), (int) ($q['after'] ?? 0));
    }

    public function send(Request $request)
    {
        $this->chat->assertEnabled();
        SiteChatService::rejectBait((array) (self::rawBody($request) ?? []));
        $input = $this->body(Schemas::siteChatMessage(), $request);

        return $this->chat->send(SiteVisitor::of($request)->ip, $request->headers->get(SiteChatService::TOKEN_HEADER), $input);
    }
}
