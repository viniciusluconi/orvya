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
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Ferramentas do assistente do atende.orvya.net (Libredesk), uma rota por ferramenta (AtendeTools). Agem como a pessoa
 * identificada pelos cabeçalhos que o Libredesk acrescenta (AtendeIdentity), nunca por um argumento do modelo. Respondem
 * 200 com `ok`: o Libredesk entrega o corpo ao modelo, que lê `erro` como orientação. Sem o hash do token na configuração,
 * respondem 404, como se não existissem.
 */
#[PublicRoute]
#[SkipCsrf]
class AtendeToolsController extends Controller
{
    private const CALLS_PER_MINUTE = 240;

    private const NOT_IDENTIFIED = 'A identidade da pessoa ainda não foi confirmada nesta conversa. Peça o e-mail que ela usa para entrar no Orvya, use identificar_pessoa e depois confirmar_codigo com o código que ela receber. Até lá, ajude só com a central de ajuda.';

    public function __construct(private SupportTools $tools, private RateLimitService $rate) {}

    /** As definições para cadastrar no Libredesk: nome, descrição e parâmetros (JSON Schema). */
    public function index(Request $request): JsonResponse
    {
        $this->guard($request);

        return $this->reply(['ferramentas' => AtendeTools::definitions()]);
    }

    public function call(Request $request, string $name): JsonResponse
    {
        $this->guard($request);
        if (! in_array($name, AtendeTools::names(), true)) {
            throw Errors::notFound('Ferramenta desconhecida.');
        }
        $this->rate->hit('atende-tools', self::CALLS_PER_MINUTE, 60);
        $body = self::rawBody($request);
        $arguments = is_array($body) ? array_filter($body, static fn ($value, $key) => is_string($key) && is_string($value), ARRAY_FILTER_USE_BOTH) : [];
        try {
            $identity = AtendeIdentity::fromRequest($request) ?? throw new SupportToolDenied('O atendimento não informou quem é o contato desta conversa. Ofereça passar para a equipe.');
            if (in_array($name, AtendeTools::IDENTITY, true)) {
                return $this->reply(['ok' => true, 'resultado' => match ($name) {
                    'identificar_pessoa' => $identity->sendCode($arguments['email'] ?? ''),
                    'confirmar_codigo' => $identity->confirmCode($arguments['codigo'] ?? ''),
                    default => $identity->forget(),
                }]);
            }
            $userId = $identity->userId();
            if ($userId === null) {
                return $this->reply(['ok' => false, 'identificacao_necessaria' => true, 'erro' => self::NOT_IDENTIFIED]);
            }

            return $this->reply(['ok' => true, 'resultado' => $this->tools->run($name, ['cliente' => $userId] + $arguments)]);
        } catch (SupportToolDenied $e) {
            return $this->reply(['ok' => false, 'erro' => $e->getMessage()]);
        } catch (AppError $e) {
            return $this->reply(['ok' => false, 'erro' => AppAsPerson::errorText($e->getMessage(), $e->details)]);
        } catch (Throwable $e) {
            Log::error($e);

            return $this->reply(['ok' => false, 'erro' => 'O Orvya não concluiu a operação por uma falha interna. Consulte a situação antes de tentar de novo, porque parte dela pode ter sido feita.']);
        }
    }

    private function guard(Request $request): void
    {
        $hash = (string) config('orvya.atende_tools_token_hash');
        if ($hash === '') {
            throw Errors::notFound('Recurso não encontrado.');
        }
        if (! hash_equals($hash, hash('sha256', (string) $request->bearerToken()))) {
            throw Errors::unauthenticated('Não autenticado.');
        }
    }

    /** @param array<string, mixed> $data */
    private function reply(array $data): JsonResponse
    {
        return new JsonResponse($data, 200, ['Cache-Control' => 'no-store, private'], self::JSON_FLAGS);
    }
}
