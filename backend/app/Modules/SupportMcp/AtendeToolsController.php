<?php

namespace App\Modules\SupportMcp;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Ferramentas do assistente do atende.orvya.net (Libredesk), uma rota por ferramenta (AtendeTools). Agem como a pessoa
 * identificada pelos cabeçalhos que o servidor do Libredesk acrescenta (AtendeIdentity), nunca por um argumento do modelo.
 * Respondem 200 com `ok`: o Libredesk entrega o corpo ao modelo, que segue `orientacao` e lê `erro`. Sem o hash do token na
 * configuração, respondem 404, como se não existissem.
 */
#[PublicRoute]
#[SkipCsrf]
class AtendeToolsController extends Controller
{
    /** Limite de todas as conversas juntas; os de cada ação ficam nas ferramentas. */
    public const LIMIT = 'atende-tools';

    private const CALLS_PER_MINUTE = 240;

    private const MAX_INPUT = 2000;

    private const NOT_IDENTIFIED = 'A identidade da pessoa ainda não foi confirmada nesta conversa.';

    private const IDENTIFY = 'Peça o e-mail que ela usa para entrar no Orvya, use orvya_identificar_pessoa e depois orvya_confirmar_codigo com o código que ela receber. Até lá, ajude só com dúvidas gerais.';

    private const ON_ERROR = 'Explique à pessoa com as suas palavras, sem inventar outro motivo, e peça o que faltar. Se as ferramentas não resolvem, passe para a equipe.';

    public function __construct(private AtendeTools $tools, private RateLimitService $rate, private AuditService $audit) {}

    /** As definições para cadastrar no Libredesk: nome, título, descrição e parâmetros (JSON Schema). */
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
        $identity = null;
        $userId = null;
        try {
            $this->rate->hit(self::LIMIT, self::CALLS_PER_MINUTE, 60);
            $input = self::input($request, $name);
            $identity = AtendeIdentity::fromRequest($request) ?? throw new SupportToolDenied('O atendimento não informou de quem é esta conversa. Ofereça passar para a equipe.');
            if ($name === AtendeTools::PUBLIC) {
                return $this->done($identity, $name, 'consulta', $this->tools->plans(), $input);
            }
            if (in_array($name, AtendeTools::IDENTITY, true)) {
                return $this->done($identity, $name, 'feito', match ($name) {
                    'orvya_identificar_pessoa' => $identity->sendCode($input['email'] ?? ''),
                    'orvya_confirmar_codigo' => $identity->confirmCode($input['codigo'] ?? ''),
                    default => $identity->forget(),
                }, $input);
            }
            $userId = $identity->userId();
            if ($userId === null) {
                $this->log($identity, $name, 'recusado', $input);

                return $this->reply(['ok' => false, 'identificacao_necessaria' => true, 'erro' => self::NOT_IDENTIFIED, 'orientacao' => self::IDENTIFY]);
            }
            $run = $this->tools->run($name, $userId, $input, $identity->conversationKey(), trim((string) $request->header('X-Libredesk-Message-UUID')));

            return $this->done($identity, $run['tool'], $run['outcome'], $run['result'], $input, $run['person']);
        } catch (SupportToolDenied $e) {
            return $this->failed($identity, $userId, $name, 'recusado', $e->getMessage(), $input ?? []);
        } catch (AppError $e) {
            return $this->failed($identity, $userId, $name, 'recusado', AppAsPerson::errorText($e->getMessage(), $e->details), $input ?? []);
        } catch (Throwable $e) {
            Log::error($e);

            return $this->failed($identity, $userId, $name, 'falha', 'O Orvya não concluiu a operação por uma falha interna. Consulte a situação antes de tentar de novo, porque parte dela pode ter sido feita.', $input ?? []);
        }
    }

    /**
     * Só os dados que a ferramenta declara, em texto: o `additionalProperties: false` vale também aqui.
     *
     * @return array<string, string>
     */
    private static function input(Request $request, string $name): array
    {
        $body = self::rawBody($request);
        $input = [];
        $known = (array) collect(AtendeTools::definitions())->firstWhere('name', $name)['parameters']['properties'];
        foreach (is_array($body) ? $body : [] as $key => $value) {
            if (! isset($known[$key])) {
                throw new SupportToolDenied('Dado desconhecido nesta ferramenta: '.mb_substr((string) $key, 0, 40).'. Mande só os que ela descreve.');
            }
            if (is_bool($value)) {
                $value = $value ? 'sim' : 'nao';
            }
            if ($value === null || $value === '') {
                continue;
            }
            if (! is_string($value) && ! is_int($value) && ! is_float($value)) {
                throw new SupportToolDenied("Mande $key como texto.");
            }
            $text = trim((string) $value);
            if (mb_strlen($text) > self::MAX_INPUT) {
                throw new SupportToolDenied("O dado $key passou de ".self::MAX_INPUT.' letras.');
            }
            if ($text !== '') {
                $input[$key] = $text;
            }
        }

        return $input;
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

    /**
     * @param  array<string, mixed>  $result
     * @param  array<string, string>  $input
     */
    private function done(AtendeIdentity $identity, string $name, string $outcome, array $result, array $input, ?SupportPerson $person = null): JsonResponse
    {
        $this->log($identity, $name, $outcome, $input, $person);
        $guidance = $result['orientacao'] ?? null;
        $full = $result[AtendeTools::FULL_TEXT] ?? null;
        unset($result['orientacao'], $result[AtendeTools::FULL_TEXT]);

        return $this->reply(['ok' => true, 'resultado' => AssistantView::of($result) + ($full !== null ? [AtendeTools::FULL_TEXT => $full] : [])] + ($guidance !== null ? ['orientacao' => $guidance] : []));
    }

    /** @param array<string, string> $input */
    private function failed(?AtendeIdentity $identity, ?string $userId, string $name, string $outcome, string $error, array $input): JsonResponse
    {
        $person = null;
        if ($userId !== null) {
            try {
                $person = SupportPerson::find($userId, null);
            } catch (SupportToolDenied) {
                // Sem pessoa atendida, o registro fica só com a conversa.
            }
        }
        $this->log($identity, $name, $outcome, $input, $person);

        return $this->reply(['ok' => false, 'erro' => $error, 'orientacao' => self::ON_ERROR]);
    }

    /**
     * Auditoria de cada chamada: conversa, pessoa, ferramenta e resultado. Dos dados, só os nomes e os ids: o que a pessoa
     * digitou (e-mail, código, valores, textos) não é gravado aqui.
     *
     * @param  array<string, string>  $input
     */
    private function log(?AtendeIdentity $identity, string $name, string $outcome, array $input, ?SupportPerson $person = null): void
    {
        $entry = [
            'action' => 'support.tool', 'entity' => $person ? 'User' : null, 'entityId' => $person?->user->id,
            'after' => [
                'ferramenta' => $name, 'resultado' => $outcome, 'conversa' => $identity?->conversation, 'contato_no_atendimento' => $identity?->contactId, 'dados_informados' => array_keys($input),
                'registros' => array_filter($input, static fn (string $value, string $key) => str_ends_with($key, '_id') && preg_match('/^[A-Za-z0-9_-]{1,120}$/D', $value), ARRAY_FILTER_USE_BOTH),
            ],
        ];
        try {
            $person ? $person->run(fn () => $this->audit->log($entry)) : $this->audit->log($entry + ['tenantId' => null]);
        } catch (Throwable $e) {
            // A ação já aconteceu: a falha do registro não pode virar "não concluiu" e levar a uma segunda tentativa.
            Log::error($e);
        }
    }

    /** @param array<string, mixed> $data */
    private function reply(array $data): JsonResponse
    {
        return new JsonResponse($data, 200, ['Cache-Control' => 'no-store, private'], self::JSON_FLAGS);
    }
}
