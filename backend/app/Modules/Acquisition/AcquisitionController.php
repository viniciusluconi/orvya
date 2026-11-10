<?php

namespace App\Modules\Acquisition;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use App\Core\Services\SessionService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Rotas públicas de consentimento e origem do cadastro (acquisition.controller.ts). */
#[PublicRoute]
class AcquisitionController extends Controller
{
    public function __construct(private AcquisitionService $acquisition, private SessionService $sessions) {}

    public function csrf(Request $request)
    {
        return ['csrfToken' => $this->sessions->ensureCsrf($request)];
    }

    public function current(Request $request)
    {
        $payload = $this->acquisition->current($request);
        if ($payload === null) {
            return new Response('', 200, ['Cache-Control' => 'no-store']);
        }

        return new JsonResponse($payload, 200, ['Cache-Control' => 'no-store'], self::JSON_FLAGS);
    }

    public function update(Request $request)
    {
        return $this->acquisition->update($request, $this->body(Schemas::update()));
    }

    public function stage(Request $request)
    {
        $this->acquisition->stage($request, $this->body(Schemas::stage())['stage']);

        return ['ok' => true];
    }
}
