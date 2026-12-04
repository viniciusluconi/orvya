<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;

/**
 * Captain no app do escritório. A situação e as ações (editor, publicação, processo, Copilot e o chat) valem para a equipe,
 * conforme a conta; a conta de IA (provedor, chave do Claude, ChatGPT, funcionalidades, tetos) e o uso são dos
 * administradores.
 */
class OfficeController extends Controller
{
    public function __construct(
        private OfficeAccountService $account,
        private OfficeTasks $tasks,
        private OfficeCopilot $copilot,
        private OfficeChat $chat,
        private RateLimitService $rate,
    ) {}

    public function status()
    {
        return $this->account->status();
    }

    #[RequireOffice('admin.access')]
    public function view()
    {
        return $this->account->view();
    }

    #[RequireOffice('admin.access')]
    public function save()
    {
        return $this->account->save($this->body(Schemas::account()));
    }

    #[RequireOffice('admin.access')]
    public function saveClaudeKey()
    {
        $this->rate->hit('captain:key:'.Ctx::tenantId(), 10, 600);

        return $this->account->setClaudeKey($this->body(Schemas::claudeKey())['apiKey']);
    }

    #[RequireOffice('admin.access')]
    public function removeClaudeKey()
    {
        return $this->account->removeClaudeKey();
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function chatgptStart()
    {
        $this->rate->hit('captain:chatgpt:'.Ctx::userId(), 20, 600);

        return $this->account->chatgptStart();
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function chatgptFinish()
    {
        $this->rate->hit('captain:chatgpt:'.Ctx::userId(), 20, 600);
        $b = $this->body(Schemas::chatgptFinish());

        return $this->account->chatgptFinish($b['code'], $b['state']);
    }

    #[RequireOffice('admin.access')]
    public function chatgptDisconnect()
    {
        return $this->account->chatgptDisconnect();
    }

    #[RequireOffice('admin.access')]
    public function usage()
    {
        return $this->account->usage($this->query(Schemas::usageQuery())['month'] ?? null);
    }

    private function limit(): void
    {
        $this->rate->hit('captain:task:'.Ctx::userId(), 60, 600);
    }

    #[HttpCode(200)]
    public function rewrite()
    {
        $this->limit();
        $b = $this->body(Schemas::rewrite());

        return $this->tasks->rewrite($b['operation'], $b['text']);
    }

    #[HttpCode(200)]
    public function publication(string $id)
    {
        $this->limit();

        return $this->tasks->publication($id);
    }

    #[HttpCode(200)]
    public function matter(string $id)
    {
        $this->limit();

        return $this->tasks->matter($id);
    }

    #[HttpCode(200)]
    public function ask()
    {
        $this->limit();
        $b = $this->body(Schemas::copilot());

        return $this->copilot->ask($b['message'], $b['history'] ?? []);
    }

    /** Chat do Captain: habilidades e tipos de @ liberados para a pessoa. */
    public function chatConfig()
    {
        return $this->chat->config();
    }

    public function mentions()
    {
        $q = $this->query(Schemas::mentionsQuery());

        return $this->chat->mentions($q['q'] ?? null, $q['type'] ?? null);
    }

    public function chats()
    {
        return $this->chat->list($this->query(Schemas::chatQuery())['q'] ?? null);
    }

    public function chat(string $id)
    {
        return $this->chat->get($id);
    }

    public function updateChat(string $id)
    {
        return $this->chat->update($id, $this->body(Schemas::chatUpdate()));
    }

    #[HttpCode(204)]
    public function removeChat(string $id): void
    {
        $this->chat->remove($id);
    }

    /** Mensagem nova (ou refazer a última resposta), com a resposta em eventos (SSE) no corpo. */
    #[HttpCode(200)]
    public function sendChat()
    {
        $this->limit();

        return $this->chat->send($this->body(Schemas::chatMessage()));
    }
}
