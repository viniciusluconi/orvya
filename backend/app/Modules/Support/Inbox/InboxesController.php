<?php

namespace App\Modules\Support\Inbox;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;
use App\Modules\Support\Schemas;

/**
 * Super Admin › Atendimento › Caixas de entrada: a lista (com as conversas abertas de cada uma), a nova caixa de
 * website, os ajustes do widget (com o script de instalação e o segredo do HMAC), outro segredo e a exclusão.
 *
 * Área Clientes. Ler a lista: `platform.read`. Ajustes, segredo, criar, editar e excluir: `platform.write`.
 */
#[RequirePlatformAreas('CLIENTS')]
class InboxesController extends Controller
{
    public function __construct(private SupportInboxesService $inboxes, private RateLimitService $rate) {}

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return ['inboxes' => $this->inboxes->list(), 'appUrl' => rtrim((string) config('orvya.app_url'), '/')];
    }

    #[RequirePlatform('platform.write')]
    public function show(string $id)
    {
        return ['inbox' => $this->inboxes->detail($this->inboxes->find($id))];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(201)]
    public function create()
    {
        $this->rate->hit('support:inbox:'.Ctx::userId(), 20, 600);
        $input = $this->body(Schemas::inboxCreate());

        return ['inbox' => $this->inboxes->detail($this->inboxes->create($input))];
    }

    #[RequirePlatform('platform.write')]
    public function update(string $id)
    {
        $input = $this->body(Schemas::inboxUpdate());

        return ['inbox' => $this->inboxes->detail($this->inboxes->update($this->inboxes->find($id), $input))];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function rotateHmac(string $id)
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);

        return ['inbox' => $this->inboxes->detail($this->inboxes->rotateHmac($this->inboxes->find($id)))];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function delete(string $id)
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);

        return ['deletedConversations' => $this->inboxes->delete($this->inboxes->find($id))];
    }
}
