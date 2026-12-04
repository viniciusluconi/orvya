<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;
use App\Modules\Captain\CliLogin;

/**
 * Amicus no app do escritório. A situação e as ações (editor, publicação, processo, Copilot e o chat) valem para a equipe,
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
        private CliLogin $logins,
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

    /** POST /captain/account/cli-login: gera o link de login do Claude (setup-token) ou do Codex (device code). */
    #[RequireOffice('admin.access')]
    #[HttpCode(201)]
    public function cliLoginStart()
    {
        $this->rate->hit('captain:cli-login:'.Ctx::userId(), 10, 600);
        $provider = $this->body(Schemas::cliLogin())['provider'];
        if ($provider === 'CLAUDE' && ! config('orvya.captain.claude_code_token')) {
            throw Errors::rule('CAPTAIN_PROVIDER_OFF', 'A conexão pelo Claude Code está desligada.');
        }
        if ($provider === 'CODEX' && ! ChatGptOAuth::codexEnabled()) {
            throw Errors::rule('CAPTAIN_CHATGPT_UNAVAILABLE', 'A conexão pelo Codex está desligada.');
        }

        return ['login' => $this->logins->start(self::owner(), $provider)];
    }

    /** GET /captain/account/cli-login/{id}: a situação do login; ao concluir, guarda a credencial na conta. */
    #[RequireOffice('admin.access')]
    public function cliLoginStatus(string $id)
    {
        $login = $this->logins->status(self::owner(), $id);

        return $this->applyLogin($login);
    }

    /** POST /captain/account/cli-login/{id}/code: o código que o claude.ai mostra depois do login. */
    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function cliLoginCode(string $id)
    {
        return ['login' => $this->logins->code(self::owner(), $id, $this->body(Schemas::cliLoginCode())['code'])];
    }

    #[RequireOffice('admin.access')]
    public function cliLoginCancel(string $id)
    {
        $this->logins->cancel(self::owner(), $id);

        return ['ok' => true];
    }

    private static function owner(): string
    {
        return 'tenant:'.Ctx::tenantId().':'.Ctx::userId();
    }

    /** @param  array<string, mixed>  $login */
    private function applyLogin(array $login): array
    {
        $credential = $login['credential'] ?? null;
        unset($login['credential']);
        if (! is_string($credential)) {
            return ['login' => $login];
        }
        // A credencial chega uma única vez: se a conta não aceitar, o popup mostra o motivo (e não um erro de formulário).
        try {
            $account = $login['provider'] === 'CODEX' ? $this->account->chatgptCodex($credential) : $this->account->setClaudeKey($credential);
        } catch (AppError $e) {
            return ['login' => ['status' => 'error', 'error' => self::reason($e)] + $login];
        }

        return ['login' => $login, 'account' => $account];
    }

    /** A mensagem de um erro de campo (ex.: a Anthropic recusou o token) ou a do próprio erro. */
    private static function reason(AppError $e): string
    {
        foreach ((array) ($e->details['fieldErrors'] ?? []) as $f) {
            if (is_array($f) && is_string($f['message'] ?? null) && $f['message'] !== '') {
                return $f['message'];
            }
        }

        return $e->getMessage();
    }

    /** PUT /captain/account/chatgpt/codex: conecta o ChatGPT pelo auth.json do `codex login`. */
    #[RequireOffice('admin.access')]
    public function chatgptCodex()
    {
        $this->rate->hit('captain:chatgpt:'.Ctx::userId(), 20, 600);

        return $this->account->chatgptCodex($this->body(Schemas::chatgptCodex())['auth']);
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

    /** Chat do Amicus: habilidades e tipos de @ liberados para a pessoa. */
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
