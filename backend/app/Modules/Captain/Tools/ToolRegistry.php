<?php

namespace App\Modules\Captain\Tools;

use App\Models\CaptainCustomTool;
use App\Models\CaptainMcpServer;
use App\Models\CaptainMcpTool;
use App\Modules\Captain\Office\OfficeCopilot;

/**
 * Tudo o que o Assistente pode chamar numa execução, reunido num lugar: as ferramentas do Orvya (processos, prazos,
 * publicações, contatos, documentos, financeiro, cálculo de prazo, propostas e a base de conhecimento), as ferramentas
 * próprias do escritório e as ferramentas aprovadas dos servidores MCP.
 *
 * Quem decide se uma ferramenta precisa de confirmação é aqui: ferramenta própria que não é GET e ferramenta MCP que o
 * servidor não marcou como só leitura. As ferramentas do Orvya já são só leitura — criar atividade ou documento é uma
 * proposta que a pessoa confirma no formulário.
 */
class ToolRegistry
{
    /** @var array<string, array{kind: string, tool?: CaptainCustomTool, server?: CaptainMcpServer, mcpTool?: CaptainMcpTool}>|null */
    private ?array $extra = null;

    public function __construct(
        private OfficeCopilot $copilot,
        private CustomToolService $customTools,
        private McpServerService $mcpServers,
        private HttpToolRunner $http,
        private McpClient $mcp,
    ) {}

    /**
     * As ferramentas que vão ao modelo.
     *
     * @return list<array{name: string, description: string, schema: array<string, mixed>}>
     */
    public function tools(?string $assistantId): array
    {
        $tools = array_map(
            static fn (array $t) => ['name' => $t['name'], 'description' => $t['description'], 'schema' => $t['schema']],
            $this->copilot->tools(),
        );
        foreach ($this->load($assistantId) as $name => $entry) {
            $tools[] = ['name' => $name, 'description' => $entry['description'], 'schema' => $entry['schema']];
        }

        return $tools;
    }

    /**
     * Executa uma ferramenta. Ferramenta que altera dados lança {@see ToolApprovalRequired} em vez de rodar: quem
     * decide é a pessoa, na tela.
     *
     * @param  array<string, mixed>  $input
     * @param  list<array<string, mixed>>  $proposals
     */
    public function execute(string $name, array $input, ?string $assistantId, array &$proposals): mixed
    {
        $entry = $this->load($assistantId)[$name] ?? null;
        if ($entry === null) {
            return $this->copilot->execute($name, $input, $proposals);
        }
        if (! $entry['readOnly']) {
            throw new ToolApprovalRequired($entry['summary'], [
                'tool' => $name,
                'title' => $entry['title'],
                'kind' => $entry['kind'],
                'input' => $input,
            ]);
        }

        return $this->run($entry, $input);
    }

    /**
     * Roda uma ferramenta já confirmada pela pessoa (ou que nunca precisou de confirmação).
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function runApproved(string $name, array $input, ?string $assistantId): array
    {
        $entry = $this->load($assistantId)[$name] ?? null;
        if ($entry === null) {
            return ['erro' => 'Ferramenta indisponível.'];
        }

        return $this->run($entry, $input);
    }

    /** O que a pessoa precisa saber de uma ferramenta antes de confirmar. @return array<string, mixed>|null */
    public function describe(string $name, ?string $assistantId): ?array
    {
        $entry = $this->load($assistantId)[$name] ?? null;

        return $entry === null ? null : [
            'name' => $name,
            'title' => $entry['title'],
            'description' => $entry['description'],
            'kind' => $entry['kind'],
            'readOnly' => $entry['readOnly'],
        ];
    }

    /**
     * @param  array<string, mixed>  $entry
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    private function run(array $entry, array $input): array
    {
        if ($entry['kind'] === 'CUSTOM') {
            return $this->http->run($entry['tool'], $input);
        }
        try {
            return $this->mcp->call($entry['server'], $entry['mcpTool']->name, $input);
        } catch (McpException $e) {
            return ['erro' => 'O servidor externo não respondeu: '.$e->getMessage()];
        }
    }

    /**
     * As ferramentas de fora do Orvya, pelo nome que o modelo usa. Lidas uma vez por execução.
     *
     * @return array<string, array<string, mixed>>
     */
    private function load(?string $assistantId): array
    {
        if ($this->extra !== null) {
            return $this->extra;
        }
        if ($assistantId === null) {
            return $this->extra = [];
        }
        $entries = [];
        foreach ($this->customTools->forModel($assistantId) as $t) {
            $readOnly = CustomToolService::readOnly($t['tool']);
            $entries[$t['name']] = [
                'kind' => 'CUSTOM',
                'title' => $t['tool']->title,
                'description' => $t['description'],
                'schema' => $t['schema'],
                'readOnly' => $readOnly,
                'summary' => 'Chamar «'.$t['tool']->title.'» ('.$t['tool']->httpMethod.'), que altera dados no sistema do escritório.',
                'tool' => $t['tool'],
            ];
        }
        foreach ($this->mcpServers->forModel($assistantId) as $t) {
            $entries[$t['name']] = [
                'kind' => 'MCP',
                'title' => $t['server']->name.' › '.$t['tool']->name,
                'description' => $t['description'],
                'schema' => $t['schema'],
                'readOnly' => $t['tool']->readOnly,
                'summary' => 'Executar «'.$t['tool']->name.'» no servidor «'.$t['server']->name.'», que pode alterar dados.',
                'server' => $t['server'],
                'mcpTool' => $t['tool'],
            ];
        }

        return $this->extra = $entries;
    }
}
