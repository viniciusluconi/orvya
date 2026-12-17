<?php

namespace App\Modules\Captain\Tools;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;

/**
 * Ferramentas do Assistente e o Playground, no app do escritório.
 *
 * Cadastrar ferramenta própria, ligar servidor MCP e aprovar o que ele oferece é de administrador (`admin.access`):
 * é configuração que vale para o escritório todo e leva segredos. O Playground também, porque é onde se experimenta
 * essa configuração antes de a equipe usar.
 */
#[RequireOffice('admin.access')]
class ToolsController extends Controller
{
    public function __construct(
        private CustomToolService $customTools,
        private McpServerService $mcpServers,
        private RunService $runs,
        private RateLimitService $rate,
    ) {}

    // ---------- Ferramentas próprias do escritório ----------

    public function tools(string $assistantId)
    {
        return ['items' => $this->customTools->list($assistantId)];
    }

    #[HttpCode(201)]
    public function createTool(string $assistantId)
    {
        return $this->customTools->create($assistantId, $this->body(Schemas::customTool(true)));
    }

    public function updateTool(string $id)
    {
        return $this->customTools->update($id, $this->body(Schemas::customTool(false)));
    }

    #[HttpCode(204)]
    public function removeTool(string $id)
    {
        $this->customTools->delete($id);
    }

    /** Chamada de experiência, feita pelo administrador: o endereço de fora é chamado de verdade. */
    #[HttpCode(200)]
    public function testTool(string $id)
    {
        $this->rate->hit('captain:tool:test:'.Ctx::userId(), 20, 600);

        return $this->customTools->test($id, $this->body(Schemas::toolTest()));
    }

    // ---------- Servidores MCP ----------

    public function servers(string $assistantId)
    {
        return ['items' => $this->mcpServers->list($assistantId)];
    }

    #[HttpCode(201)]
    public function createServer(string $assistantId)
    {
        return $this->mcpServers->create($assistantId, $this->body(Schemas::mcpServer(true)));
    }

    public function updateServer(string $id)
    {
        return $this->mcpServers->update($id, $this->body(Schemas::mcpServer(false)));
    }

    #[HttpCode(204)]
    public function removeServer(string $id)
    {
        $this->mcpServers->delete($id);
    }

    /** Relê a lista de ferramentas do servidor. */
    #[HttpCode(200)]
    public function refreshServer(string $id)
    {
        $this->rate->hit('captain:mcp:refresh:'.Ctx::userId(), 30, 600);

        return $this->mcpServers->refresh($id);
    }

    public function serverTools(string $id)
    {
        $this->mcpServers->find($id);

        return ['items' => $this->mcpServers->tools($id)];
    }

    public function approveServerTool(string $id)
    {
        return $this->mcpServers->setToolApproval($id, $this->body(Schemas::mcpToolApproval()));
    }

    // ---------- Playground e execuções ----------

    /**
     * Playground: experimenta o assistente com todas as ferramentas, inclusive as próprias e as MCP. A execução pode
     * parar esperando a confirmação de uma ação que altera dados.
     */
    #[HttpCode(200)]
    public function play()
    {
        $this->rate->hit('captain:playground:'.Ctx::userId(), 60, 600);
        $b = $this->body(Schemas::play());

        return $this->runs->start($b['message'], 'PLAYGROUND', $b['assistantId'] ?? null, $b['history'] ?? []);
    }

    public function run(string $id)
    {
        return $this->runs->show($id);
    }

    /** A pessoa confirmou (ou recusou) cada ação pendente: a execução continua de onde parou. */
    #[HttpCode(200)]
    public function resumeRun(string $id)
    {
        $b = $this->body(Schemas::runDecisions());
        $decisions = [];
        foreach ($b['decisions'] as $decision) {
            $decisions[$decision['callId']] = $decision['approved'] === true;
        }

        return $this->runs->resume($id, $decisions);
    }

    #[HttpCode(200)]
    public function cancelRun(string $id)
    {
        return $this->runs->cancel($id);
    }
}
