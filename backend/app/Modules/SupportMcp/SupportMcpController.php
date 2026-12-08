<?php

namespace App\Modules\SupportMcp;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use stdClass;
use Throwable;

/**
 * Servidor MCP do atendimento (Streamable HTTP, sem sessão nem eventos): só as ferramentas de SupportTools. Sem o hash do
 * token na configuração, responde 404, como se não existisse.
 */
#[PublicRoute]
#[SkipCsrf]
class SupportMcpController extends Controller
{
    /** Revisões do protocolo aceitas na conexão, da mais nova para a mais antiga. */
    private const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

    private const CALLS_PER_MINUTE = 240;

    public function __construct(private SupportTools $tools, private RateLimitService $rate) {}

    public function handle(Request $request): JsonResponse|Response
    {
        $hash = (string) config('orvya.support_mcp_token_hash');
        if ($hash === '') {
            throw Errors::notFound('Recurso não encontrado.');
        }
        if (! hash_equals($hash, hash('sha256', (string) $request->bearerToken()))) {
            return new JsonResponse(['error' => ['code' => 'UNAUTHENTICATED', 'message' => 'Não autenticado.']], 401, ['WWW-Authenticate' => 'Bearer error="invalid_token"'], self::JSON_FLAGS);
        }
        $this->rate->hit('support-mcp', self::CALLS_PER_MINUTE, 60);

        $message = self::rawBody($request);
        $id = $message['id'] ?? null;
        $method = $message['method'] ?? null;
        $params = is_array($message['params'] ?? null) ? $message['params'] : [];
        if (! is_string($method)) {
            return $this->error($id, -32600, 'Pedido inválido.');
        }
        if ($id === null) {
            return new Response('', 202);
        }

        return match ($method) {
            'initialize' => $this->result($id, [
                'protocolVersion' => in_array($params['protocolVersion'] ?? null, self::VERSIONS, true) ? $params['protocolVersion'] : self::VERSIONS[0],
                'capabilities' => ['tools' => new stdClass],
                'serverInfo' => ['name' => 'Orvya Atendimento', 'version' => '1.0.0'],
            ]),
            'ping' => $this->result($id, new stdClass),
            'tools/list' => $this->result($id, ['tools' => ToolDefinitions::all()]),
            'tools/call' => $this->call($id, $params['name'] ?? null, $params['arguments'] ?? null),
            default => $this->error($id, -32601, 'Método não encontrado.'),
        };
    }

    private function call(mixed $id, mixed $name, mixed $arguments): JsonResponse
    {
        if (! in_array($name, array_column(ToolDefinitions::all(), 'name'), true)) {
            return $this->error($id, -32602, 'Ferramenta desconhecida.');
        }
        try {
            $text = json_encode($this->tools->run($name, is_array($arguments) ? $arguments : []), self::JSON_FLAGS | JSON_THROW_ON_ERROR);

            return $this->toolResult($id, $text, false);
        } catch (SupportToolDenied $e) {
            return $this->toolResult($id, $e->getMessage(), true);
        } catch (AppError $e) {
            return $this->toolResult($id, AppAsPerson::errorText($e->getMessage(), $e->details), true);
        } catch (Throwable $e) {
            Log::error($e);

            return $this->toolResult($id, 'O Orvya não concluiu a operação por uma falha interna. Consulte a situação antes de tentar de novo, porque parte dela pode ter sido feita.', true);
        }
    }

    private function toolResult(mixed $id, string $text, bool $isError): JsonResponse
    {
        return $this->result($id, ['content' => [['type' => 'text', 'text' => $text]], 'isError' => $isError]);
    }

    private function result(mixed $id, mixed $result): JsonResponse
    {
        return $this->json(['jsonrpc' => '2.0', 'id' => $id, 'result' => $result]);
    }

    private function error(mixed $id, int $code, string $message): JsonResponse
    {
        return $this->json(['jsonrpc' => '2.0', 'id' => $id, 'error' => ['code' => $code, 'message' => $message]]);
    }

    /** @param array<string, mixed> $data */
    private function json(array $data): JsonResponse
    {
        return new JsonResponse($data, 200, ['Cache-Control' => 'no-store, private'], self::JSON_FLAGS);
    }
}
