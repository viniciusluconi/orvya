<?php

namespace App\Modules\Ical;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use Symfony\Component\HttpFoundation\Response;

/** Feed iCal por usuário (ical.controller.ts). */
class IcalController extends Controller
{
    public function __construct(private IcalService $svc) {}

    #[PublicRoute]
    #[SkipCsrf]
    public function feed(string $token)
    {
        return new Response($this->svc->feed($token), 200, [
            'Content-Type' => Http::ICS,
            'Content-Disposition' => 'inline; filename="orvya.ics"',
            'Cache-Control' => 'private, max-age=300',
        ]);
    }
}
