<?php

namespace App\Modules\Signatures;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Shared\Schemas\Signatures as Schemas;
use Throwable;

/** Certificado do selo no painel (signatures.controller.ts › SignatureCertificateController). */
#[RequirePlatformAreas('PLATFORM')]
class SignatureCertificateController extends Controller
{
    public function __construct(
        private AuditService $audit,
        private RateLimitService $rate,
        private Pades $pades,
    ) {}

    #[RequirePlatform('platform.read')]
    public function status()
    {
        try {
            return ['connected' => true, ...$this->pades->health()];
        } catch (Throwable) {
            return ['connected' => false, 'certificateReady' => false, 'message' => 'Serviço PAdES indisponível. Confira a configuração do servidor.'];
        }
    }

    #[RequirePlatform('platform.write')]
    public function install()
    {
        $input = $this->body(Schemas::certificate());
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        try {
            $health = $this->pades->installCertificate((string) base64_decode($input['certificate']), $input['password']);
            $this->audit->log([
                'action' => 'signature.certificate.install',
                'entity' => 'Platform',
                'after' => ['subject' => $health['certificateSubject'] ?? null, 'isTest' => $health['certificateIsTest'] ?? null],
            ]);

            return ['connected' => true, ...$health];
        } catch (PadesRejectedError $e) {
            throw Errors::rule($e->errorCode, $e->getMessage());
        } catch (Throwable) {
            throw Errors::upstream('Não foi possível instalar o certificado no serviço PAdES.');
        }
    }
}
