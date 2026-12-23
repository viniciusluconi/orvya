<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;
use App\Modules\Captain\LegalBase\LegalBaseService;

/**
 * Assistente no app do escritório. A situação e as ações (editor, publicação, processo, Copilot e o chat) valem para a
 * equipe, conforme as preferências do escritório; as preferências (funcionalidades, quem usa, teto do mês) e o uso são
 * dos administradores.
 */
class OfficeController extends Controller
{
    public function __construct(
        private OfficeAccountService $account,
        private OfficeTasks $tasks,
        private OfficeCopilot $copilot,
        private OfficeChat $chat,
        private RateLimitService $rate,
        private LegalBaseService $legal,
        private OfficeDocuments $documents,
        private ContactInsights $insights,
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

    /** A base jurídica do assistente, para o escritório: só a versão e a data, sem nomes técnicos. */
    public function legalBase()
    {
        $v = $this->legal->active();

        return ['legalBase' => $v === null ? null : ['version' => $v->version, 'label' => $v->label, 'baseDate' => LegalBaseService::dateOf($v)]];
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

        return $this->tasks->rewrite($b['operation'], $b['text'], $b['matterId'] ?? null);
    }

    #[HttpCode(200)]
    public function publication(string $id)
    {
        $this->limit();

        return $this->tasks->publication($id);
    }

    /** A triagem guardada de uma publicação (`null` enquanto não houver). */
    public function triage(string $id)
    {
        return ['triage' => $this->tasks->storedPublication($id)];
    }

    /** A triagem guardada das publicações de uma lista: `?ids=a,b,c`. */
    public function triageList()
    {
        $ids = array_values(array_filter(explode(',', (string) request()->query('ids', '')), static fn (string $id) => preg_match('/^[A-Za-z0-9_-]{1,80}$/', $id) === 1));

        return ['items' => (object) $this->tasks->triageList($ids)];
    }

    #[HttpCode(200)]
    public function matter(string $id)
    {
        $this->limit();

        return $this->tasks->matter($id);
    }

    /** Insights do cliente guardados (da pessoa), com pendências e cobranças vencidas lidas agora: sem gastar resposta. */
    public function contactInsights(string $id)
    {
        return $this->insights->stored($id);
    }

    /** Gera ou refaz os insights do cliente: uma resposta do Assistente. */
    #[HttpCode(200)]
    public function contact(string $id)
    {
        $this->limit();

        return $this->insights->generate($id);
    }

    #[HttpCode(200)]
    public function ask()
    {
        $this->limit();
        $b = $this->body(Schemas::copilot());

        return $this->copilot->ask($b['message'], $b['history'] ?? []);
    }

    /** Chat do Assistente: habilidades e tipos de @ liberados para a pessoa. */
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

    /** Para a resposta em curso na conversa. Fechar o chat não para: a resposta segue em segundo plano. */
    #[HttpCode(204)]
    public function stopChat(string $id): void
    {
        $this->chat->stop($id);
    }

    /** Mensagem nova (ou refazer a última resposta), com a resposta em eventos (SSE) no corpo. */
    #[HttpCode(200)]
    public function sendChat()
    {
        $this->limit();

        return $this->chat->send($this->body(Schemas::chatMessage()));
    }

    /** Resposta da pessoa aos cartões de confirmação de uma mensagem do Assistente; a resposta continua em eventos (SSE). */
    #[HttpCode(200)]
    public function decideChat(string $id)
    {
        $this->limit();

        return $this->chat->decide($id, $this->body(Schemas::chatDecision()));
    }

    /** Arquivo gerado pelo Assistente no chat (PDF ou Word), para quem o pediu. */
    public function chatFile(string $token)
    {
        return $this->documents->download($token);
    }

    /** Salva nos documentos do Orvya um arquivo gerado no chat (pedido da pessoa, pelo cartão). */
    public function saveChatFile(string $token)
    {
        return $this->documents->save($token, $this->body(Schemas::chatFileSave()));
    }
}
