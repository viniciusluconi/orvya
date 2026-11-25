<?php

namespace App\Modules\Support\Site;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Controller;
use App\Models\User;
use App\Modules\Support\Schemas;
use Illuminate\Http\Request;

/**
 * Chat de suporte dentro do app (o ícone no canto, `/support/chat*`): o mesmo canal SITE do chat do site, para quem
 * está logado no app. Só a própria pessoa, de um escritório (sem impersonação), e só com a chave `app` dos ajustes do
 * chat do site; vale também com o escritório em modo leitura ou bloqueado, porque é por aqui que a pessoa pede ajuda para
 * regularizar. A equipe da plataforma, no próprio escritório, só lê o status (`preview`): o painel abre como prévia e
 * não começa nem envia atendimento.
 */
#[NoTenant]
#[AllowReadOnly]
class AppChatController extends Controller
{
    public function __construct(private SiteChatService $chat) {}

    public function status()
    {
        return $this->chat->appStatus($this->user(preview: true), Ctx::get()->platformRole !== 'NONE');
    }

    public function start(Request $request)
    {
        $user = $this->user();
        $this->chat->assertAppEnabled();
        $input = $this->body(Schemas::appChatStart(), $request);

        return $this->chat->appStart($user, Ctx::get()->tenantId, $input);
    }

    public function messages(Request $request)
    {
        $user = $this->user();
        $this->chat->assertAppEnabled();
        $q = $this->query(Schemas::siteChatPoll(), $request);

        return $this->chat->appPoll($user, (int) ($q['after'] ?? 0));
    }

    public function send(Request $request)
    {
        $user = $this->user();
        $this->chat->assertAppEnabled();
        $input = $this->body(Schemas::siteChatMessage(), $request);

        return $this->chat->appSend($user, $input);
    }

    /**
     * A própria pessoa, de escritório: a impersonação recebe 404, como rota que não existe. A equipe da plataforma também,
     * menos no status do próprio escritório (`$preview`), que alimenta a prévia do painel.
     */
    private function user(bool $preview = false): User
    {
        $ctx = Ctx::get();
        if ($ctx->impersonatedBy || ($ctx->platformRole !== 'NONE' && ! ($preview && $ctx->tenantId))) {
            throw Errors::notFound();
        }

        return User::admin()->where('id', Ctx::userId())->where('isActive', true)->first() ?? throw Errors::notFound();
    }
}
