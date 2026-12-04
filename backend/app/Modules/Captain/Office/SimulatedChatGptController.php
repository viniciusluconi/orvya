<?php

namespace App\Modules\Captain\Office;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\RedirectResponse;

/**
 * Endpoints do provedor OAuth simulado do "Continuar com ChatGPT". Só respondem quando o modo simulado está ativo;
 * com um client ID real configurado, devolvem 404 como se não existissem.
 */
class SimulatedChatGptController extends Controller
{
    public function __construct(private SimulatedChatGptProvider $provider) {}

    /** Autorização simulada: valida client ID, redirect_uri e PKCE, e volta com `code` e `state`. */
    #[PublicRoute]
    public function authorize(Request $request): RedirectResponse
    {
        if (! ChatGptOAuth::simulated()) {
            throw Errors::notFound();
        }
        try {
            $location = $this->provider->authorize($request->query->all());
        } catch (OfficeLlmException $e) {
            throw Errors::rule('CAPTAIN_CHATGPT_OAUTH', $e->getMessage());
        }

        return new RedirectResponse($location, 302, [
            'Cache-Control' => 'no-store',
            'Referrer-Policy' => 'no-referrer',
        ]);
    }

    /** Token simulado (authorization_code ou refresh_token), sem chamada externa. */
    #[PublicRoute]
    #[SkipCsrf]
    public function token(Request $request): JsonResponse
    {
        if (! ChatGptOAuth::simulated()) {
            throw Errors::notFound();
        }
        $input = self::rawBody($request);
        try {
            $tokens = $this->provider->token(is_array($input) ? $input : []);
        } catch (OfficeLlmException $e) {
            throw Errors::rule('CAPTAIN_CHATGPT_OAUTH', $e->getMessage());
        }

        return new JsonResponse($tokens, 200, ['Cache-Control' => 'no-store', 'Pragma' => 'no-cache']);
    }
}
