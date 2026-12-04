<?php

namespace App\Modules\Captain;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Modules\Captain\Office\ChatGptOAuth;
use App\Modules\Captain\Office\Schemas as OfficeSchemas;
use App\Modules\Support\SupportConversationsService;
use Throwable;

/**
 * Super Admin › Amicus: configurações (chave, tetos), assistentes, base de conhecimento, cenários, ferramentas,
 * servidores MCP, playground e uso; e o Copilot no Atendimento (editor, resumo, sugestão, pergunta, FAQs).
 *
 * Área Clientes (a mesma do Atendimento). Ler: `platform.read`. Alterar, playground e Copilot: `platform.write`.
 */
#[RequirePlatformAreas('CLIENTS')]
class CaptainController extends Controller
{
    public function __construct(
        private CaptainSettings $settings,
        private CaptainAssistantsService $assistants,
        private CaptainReplyService $replies,
        private CaptainCopilot $copilot,
        private SupportConversationsService $conversations,
        private RateLimitService $rate,
        private AuditService $audit,
        private CliLogin $logins,
    ) {}

    // ---------------------------------------------------------------- configurações

    #[RequirePlatform('platform.read')]
    public function settingsView()
    {
        return ['settings' => $this->settings->view(), 'monthCostCents' => CaptainAssistantsService::monthCostCents()];
    }

    #[RequirePlatform('platform.write')]
    public function saveSettings()
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $changed = $this->settings->save($this->body(Schemas::settings()), Ctx::userId());
        $this->audit->log(['action' => 'captain.settings', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null, 'after' => ['campos' => $changed]]);

        return ['settings' => $this->settings->view(), 'monthCostCents' => CaptainAssistantsService::monthCostCents()];
    }

    /** PUT /superadmin/captain/settings/chatgpt: conecta o ChatGPT do motor pelo auth.json do `codex login`. */
    #[RequirePlatform('platform.write')]
    public function saveChatgpt()
    {
        $oauth = app(ChatGptOAuth::class);
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        if (! ChatGptOAuth::codexEnabled()) {
            throw Errors::rule('CAPTAIN_CHATGPT_UNAVAILABLE', 'A conexão pelo Codex está desligada.');
        }
        $auth = $this->body(OfficeSchemas::chatgptCodex())['auth'];
        $this->settings->saveChatgpt($oauth->fromCodexAuth($auth), Ctx::userId());
        $this->audit->log(['action' => 'captain.settings.chatgpt', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null]);

        return ['settings' => $this->settings->view(), 'monthCostCents' => CaptainAssistantsService::monthCostCents()];
    }

    /** POST /superadmin/captain/settings/cli-login: gera o link de login do Claude (setup-token) ou do Codex (device code). */
    #[RequirePlatform('platform.write')]
    #[HttpCode(201)]
    public function cliLoginStart()
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $provider = $this->body(OfficeSchemas::cliLogin())['provider'];
        if ($provider === 'CLAUDE' && ! config('orvya.captain.claude_code_token')) {
            throw Errors::rule('CAPTAIN_PROVIDER_OFF', 'A conexão pelo Claude Code está desligada.');
        }
        if ($provider === 'CODEX' && ! ChatGptOAuth::codexEnabled()) {
            throw Errors::rule('CAPTAIN_CHATGPT_UNAVAILABLE', 'A conexão pelo Codex está desligada.');
        }

        return ['login' => $this->logins->start('platform:'.Ctx::userId(), $provider)];
    }

    /** GET /superadmin/captain/settings/cli-login/{id}: a situação do login; ao concluir, guarda a credencial no Motor. */
    #[RequirePlatform('platform.write')]
    public function cliLoginStatus(string $id)
    {
        $login = $this->logins->status('platform:'.Ctx::userId(), $id);
        $credential = $login['credential'] ?? null;
        unset($login['credential']);
        if (! is_string($credential)) {
            return ['login' => $login];
        }
        if ($login['provider'] === 'CODEX') {
            try {
                $tokens = app(ChatGptOAuth::class)->fromCodexAuth($credential);
            } catch (AppError $e) {
                return ['login' => ['status' => 'error', 'error' => (string) ($e->details['fieldErrors'][0]['message'] ?? $e->getMessage())] + $login];
            }
            $this->settings->saveChatgpt($tokens, Ctx::userId());
            $this->audit->log(['action' => 'captain.settings.chatgpt', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null, 'after' => ['via' => 'servidor']]);
        } else {
            $this->settings->save(['apiKey' => $credential], Ctx::userId());
            $this->audit->log(['action' => 'captain.settings', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null, 'after' => ['campos' => ['apiKey'], 'via' => 'servidor']]);
        }

        return ['login' => $login, 'settings' => $this->settings->view(), 'monthCostCents' => CaptainAssistantsService::monthCostCents()];
    }

    /** POST /superadmin/captain/settings/cli-login/{id}/code: o código que o claude.ai mostra depois do login. */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function cliLoginCode(string $id)
    {
        return ['login' => $this->logins->code('platform:'.Ctx::userId(), $id, $this->body(OfficeSchemas::cliLoginCode())['code'])];
    }

    #[RequirePlatform('platform.write')]
    public function cliLoginCancel(string $id)
    {
        $this->logins->cancel('platform:'.Ctx::userId(), $id);

        return ['ok' => true];
    }

    /** DELETE /superadmin/captain/settings/chatgpt: desconecta o ChatGPT do motor (as contas que o usavam voltam à Anthropic). */
    #[RequirePlatform('platform.write')]
    public function removeChatgpt()
    {
        $this->settings->removeChatgpt(Ctx::userId());
        $this->audit->log(['action' => 'captain.settings.chatgpt.remove', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null]);

        return ['settings' => $this->settings->view(), 'monthCostCents' => CaptainAssistantsService::monthCostCents()];
    }

    // ---------------------------------------------------------------- assistentes

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return ['assistants' => $this->assistants->list(), 'configured' => $this->settings->configured()];
    }

    #[RequirePlatform('platform.read')]
    public function show(string $id)
    {
        return ['assistant' => $this->assistants->detail($this->assistants->find($id))];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(201)]
    public function create()
    {
        $this->rate->hit('captain:write:'.Ctx::userId(), 60, 600);

        return ['assistant' => $this->assistants->detail($this->assistants->create($this->body(Schemas::assistantCreate())))];
    }

    #[RequirePlatform('platform.write')]
    public function update(string $id)
    {
        $a = $this->assistants->update($this->assistants->find($id), $this->body(Schemas::assistantUpdate()));

        return ['assistant' => $this->assistants->detail($a)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function delete(string $id)
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $this->assistants->delete($this->assistants->find($id));

        return ['ok' => true];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function sync(string $id)
    {
        $this->rate->hit('captain:sync:'.Ctx::userId(), 20, 600);
        if (! $this->settings->configured()) {
            throw Errors::rule('CAPTAIN_NOT_CONFIGURED', 'Salve a chave da API da Anthropic em Amicus › Configurações.');
        }
        try {
            $a = $this->assistants->sync($this->assistants->find($id));
        } catch (AppError $e) {
            throw $e;
        } catch (Throwable $e) {
            throw Errors::upstream('A Anthropic recusou a sincronização: '.mb_substr($e->getMessage(), 0, 300));
        }

        return ['assistant' => $this->assistants->detail($a)];
    }

    // ---------------------------------------------------------------- documentos e FAQs

    #[RequirePlatform('platform.read')]
    public function documents(string $id)
    {
        return ['documents' => $this->assistants->documents($this->assistants->find($id))];
    }

    #[RequirePlatform('platform.read')]
    public function document(string $id, string $doc)
    {
        $d = $this->assistants->document($this->assistants->find($id), $doc);

        return ['document' => ['id' => $d->id, 'title' => $d->title, 'sourceUrl' => $d->sourceUrl, 'status' => $d->status, 'error' => $d->error, 'content' => $d->content]];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(201)]
    public function createDocument(string $id)
    {
        $this->rate->hit('captain:write:'.Ctx::userId(), 60, 600);
        $a = $this->assistants->find($id);
        $this->assistants->createDocument($a, $this->body(Schemas::document()));

        return ['documents' => $this->assistants->documents($a)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function deleteDocument(string $id, string $doc)
    {
        $a = $this->assistants->find($id);
        $this->assistants->deleteDocument($a, $doc);

        return ['documents' => $this->assistants->documents($a)];
    }

    #[RequirePlatform('platform.read')]
    public function responses(string $id)
    {
        $q = $this->query(Schemas::responsesQuery());

        return ['responses' => $this->assistants->responses($this->assistants->find($id), $q['status'] ?? null, $q['q'] ?? null)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(201)]
    public function createResponse(string $id)
    {
        $this->rate->hit('captain:write:'.Ctx::userId(), 120, 600);
        $r = $this->assistants->createResponse($this->assistants->find($id), $this->body(Schemas::response()));

        return ['response' => ['id' => $r->id]];
    }

    #[RequirePlatform('platform.write')]
    public function updateResponse(string $id, string $response)
    {
        $r = $this->assistants->updateResponse($this->assistants->find($id), $response, $this->body(Schemas::response(false)));

        return ['response' => ['id' => $r->id, 'status' => $r->status]];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function deleteResponse(string $id, string $response)
    {
        $this->assistants->deleteResponse($this->assistants->find($id), $response);

        return ['ok' => true];
    }

    // ---------------------------------------------------------------- cenários, ferramentas e MCP

    #[RequirePlatform('platform.read')]
    public function scenarios(string $id)
    {
        return ['scenarios' => $this->assistants->scenarios($this->assistants->find($id))];
    }

    #[RequirePlatform('platform.write')]
    public function saveScenario(string $id)
    {
        $a = $this->assistants->find($id);
        $this->assistants->saveScenario($a, $this->body(Schemas::scenario()));

        return ['scenarios' => $this->assistants->scenarios($a)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function deleteScenario(string $id, string $scenario)
    {
        $a = $this->assistants->find($id);
        $this->assistants->deleteScenario($a, $scenario);

        return ['scenarios' => $this->assistants->scenarios($a)];
    }

    #[RequirePlatform('platform.read')]
    public function tools(string $id)
    {
        return ['tools' => $this->assistants->customTools($this->assistants->find($id))];
    }

    #[RequirePlatform('platform.write')]
    public function saveTool(string $id)
    {
        $a = $this->assistants->find($id);
        $this->assistants->saveCustomTool($a, $this->body(Schemas::customTool()));

        return ['tools' => $this->assistants->customTools($a)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function deleteTool(string $id, string $tool)
    {
        $a = $this->assistants->find($id);
        $this->assistants->deleteCustomTool($a, $tool);

        return ['tools' => $this->assistants->customTools($a)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testTool(string $id, string $tool)
    {
        $this->rate->hit('captain:tooltest:'.Ctx::userId(), 20, 600);
        $input = $this->body(Schemas::toolTest());

        return $this->assistants->testCustomTool($this->assistants->find($id), $tool, $input['input'] ?? []);
    }

    #[RequirePlatform('platform.read')]
    public function mcp(string $id)
    {
        return ['servers' => $this->assistants->mcpServers($this->assistants->find($id))];
    }

    #[RequirePlatform('platform.write')]
    public function saveMcp(string $id)
    {
        $a = $this->assistants->find($id);
        $this->assistants->saveMcpServer($a, $this->body(Schemas::mcpServer()));

        return ['servers' => $this->assistants->mcpServers($a)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function deleteMcp(string $id, string $server)
    {
        $a = $this->assistants->find($id);
        $this->assistants->deleteMcpServer($a, $server);

        return ['servers' => $this->assistants->mcpServers($a)];
    }

    // ---------------------------------------------------------------- playground e uso

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function playground(string $id)
    {
        $this->rate->hit('captain:playground:'.Ctx::userId(), 30, 600);
        $input = $this->body(Schemas::playground());

        return $this->replies->playground($this->assistants->find($id), (string) Ctx::userId(), $input['message'], (bool) ($input['reset'] ?? false));
    }

    #[RequirePlatform('platform.read')]
    public function usage()
    {
        return $this->assistants->usage($this->query(Schemas::usageQuery())['month'] ?? null);
    }

    // ---------------------------------------------------------------- Copilot no Atendimento

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function rewrite()
    {
        $this->rate->hit('captain:copilot:'.Ctx::userId(), 60, 600);
        $input = $this->body(Schemas::rewrite());
        $c = ! empty($input['conversationId']) ? $this->conversations->find($input['conversationId']) : null;

        return ['text' => $this->copilot->rewrite($input['operation'], $input['content'], $c)];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function summary(string $id)
    {
        $this->rate->hit('captain:copilot:'.Ctx::userId(), 60, 600);

        return ['text' => $this->copilot->summary($this->conversations->find($id))];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function suggest(string $id)
    {
        $this->rate->hit('captain:copilot:'.Ctx::userId(), 60, 600);

        return ['text' => $this->copilot->replySuggestion($this->conversations->find($id))];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function ask(string $id)
    {
        $this->rate->hit('captain:copilot:'.Ctx::userId(), 60, 600);
        $input = $this->body(Schemas::ask());

        return ['text' => $this->copilot->ask($this->conversations->find($id), $input['question'])];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function faqs(string $id)
    {
        $this->rate->hit('captain:copilot:'.Ctx::userId(), 20, 600);
        $input = $this->body(Schemas::faqsFromConversation());
        $c = $this->conversations->find($id);
        $a = ! empty($input['assistantId']) ? $this->assistants->find($input['assistantId']) : CaptainReplyService::assistantFor($c);
        if (! $a) {
            throw Errors::rule('CAPTAIN_NO_ASSISTANT', 'Escolha o assistente que vai receber os FAQs.');
        }

        return ['faqs' => $this->copilot->faqsFromConversation($a, $c), 'assistantId' => $a->id];
    }
}
