<?php

namespace App\Modules\Efi;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use Illuminate\Support\Carbon;

/** Conta Efí pela API Pix (doc 11 §11.10): certificado, saldo e extrato da conta financeira credenciada. */
#[RequireOffice('financial.access')]
class EfiAccountController extends Controller
{
    public function __construct(private EfiAccountService $svc) {}

    private static function requireAdmin(): void
    {
        if (! Ctx::member()->isAdmin) {
            throw Errors::forbidden('Somente administradores podem alterar o certificado da conta.');
        }
    }

    public function certificate(string $accountId)
    {
        return $this->svc->certificate($accountId);
    }

    #[HttpCode(200)]
    public function upload(string $accountId)
    {
        self::requireAdmin();

        return $this->svc->uploadCertificate($accountId, $this->uploaded('file', 64 * 1024));
    }

    #[HttpCode(200)]
    public function test(string $accountId)
    {
        self::requireAdmin();

        return $this->svc->testCertificate($accountId);
    }

    #[HttpCode(204)]
    public function remove(string $accountId)
    {
        self::requireAdmin();
        $this->svc->removeCertificate($accountId);
    }

    public function balance(string $accountId)
    {
        return $this->svc->balance($accountId, $this->query(Schemas::freshQuery())['fresh']);
    }

    public function statement(string $accountId)
    {
        return $this->svc->statement($accountId, $this->query(Schemas::statementQuery()));
    }

    #[HttpCode(200)]
    public function sync(string $accountId)
    {
        return $this->svc->syncNow($accountId);
    }

    public function export(string $accountId)
    {
        $csv = $this->svc->exportCsv($accountId, $this->query(Schemas::statementQuery()));

        return Http::sendFile($csv, 'extrato-efi-'.Carbon::now('America/Sao_Paulo')->format('Y-m-d').'.csv', Http::CSV);
    }

    public function line(string $accountId, string $lineId)
    {
        return $this->svc->line($accountId, $lineId);
    }

    public function receipt(string $accountId, string $lineId)
    {
        $pdf = $this->svc->receipt($accountId, $lineId);
        $name = 'comprovante-'.preg_replace('/[^a-zA-Z0-9_-]/', '', $lineId).'.pdf';
        $response = Http::sendFile($pdf, $name, Http::PDF);
        $response->headers->set('Content-Disposition', "inline; filename*=UTF-8''".rawurlencode($name));

        return $response;
    }
}
