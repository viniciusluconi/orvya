<?php

namespace App\Modules\Signatures;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use App\Core\Http\ResponseCookies;
use App\Core\Services\SessionService;
use App\Core\Shared\Schemas\Signatures as Schemas;
use Symfony\Component\HttpFoundation\Cookie;

/** Rotas públicas do signatário (signatures.controller.ts › PublicSignaturesController). */
#[PublicRoute]
class PublicSignaturesController extends Controller
{
    private const EMAIL_PROOF_COOKIE = 'orvya_signature_email';

    public function __construct(private SigningService $service) {}

    private function proof(): ?string
    {
        $value = request()->cookies->get(self::EMAIL_PROOF_COOKIE);

        return is_string($value) ? $value : null;
    }

    public function verify()
    {
        return $this->service->verify($this->body(Schemas::verify()));
    }

    public function state(string $token)
    {
        return $this->service->state($token, $this->proof());
    }

    public function document(string $token)
    {
        return SignaturesController::pdf($this->service->document($token), true);
    }

    public function final(string $token)
    {
        return SignaturesController::pdf($this->service->final($token, SignaturesController::documentPosition(request()->query('position'))));
    }

    public function code(string $token)
    {
        $input = $this->body(Schemas::signerCode());
        $code = $input['code'] ?? null;
        $result = $this->service->code($token, $code);
        $path = "/api/v1/public/signatures/{$token}";
        if (isset($result['proof'], $result['proofExpiresAt'])) {
            ResponseCookies::queue(new Cookie(self::EMAIL_PROOF_COOKIE, $result['proof'], $result['proofExpiresAt'], $path, null, SessionService::secureCookies(), true, false, Cookie::SAMESITE_LAX));
        } elseif ($code === null || $code === '') {
            ResponseCookies::queue(new Cookie(self::EMAIL_PROOF_COOKIE, '', 1, $path, null, SessionService::secureCookies(), true, false, Cookie::SAMESITE_LAX));
        }

        return ['ok' => $result['ok'], 'verified' => $result['verified']];
    }

    public function sign(string $token)
    {
        return $this->service->sign($token, $this->body(Schemas::signerSign()), $this->proof());
    }

    public function refuse(string $token)
    {
        return $this->service->refuse($token, $this->body(Schemas::signerRefuse()), $this->proof());
    }

    public function photo(string $token)
    {
        return $this->service->photo($token, $this->body(Schemas::signerIdPhoto()), $this->proof());
    }
}
