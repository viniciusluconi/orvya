<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/**
 * Credenciamento do provedor de cobrança da conta financeira e emissão de boleto/PIX (doc 06 §A.11, §A.12.2).
 * `accounts/{id}/charge-provider` é a rota neutra; `accounts/{id}/asaas` permanece como sinônimo.
 */
#[RequireOffice('financial.access')]
class TenantAsaasController extends Controller
{
    public function __construct(private TenantAsaasService $svc) {}

    private static function requireAdmin(): void
    {
        if (! Ctx::member()->isAdmin) {
            throw Errors::forbidden('Somente administradores podem credenciar contas para emitir cobranças.');
        }
    }

    private static function requireInterest(?string $provider, ?array $settings): void
    {
        if ($provider === 'EFI') {
            Schemas::requireEfiInterest($settings['interestPct'] ?? 0);
        }
    }

    /** Sem juros no pedido, valem os já salvos na conta, que podem ser de quando o limite era outro. */
    private function requireConnectInterest(string $id, array $b): void
    {
        $settings = $b['settings'] ?? null;
        if ($b['provider'] === 'EFI' && ! isset($settings['interestPct'])) {
            $current = $this->svc->view($id);
            // Credenciada em outro provedor, a conta é recusada por isso em connect().
            $settings = $current['enabled'] && $current['provider'] !== 'EFI' ? null : $current['settings'];
        }
        self::requireInterest($b['provider'], $settings);
    }

    public function view(string $id)
    {
        return $this->svc->view($id);
    }

    #[HttpCode(200)]
    public function test(string $id)
    {
        $b = $this->body(Schemas::chargeConnect());
        self::requireAdmin();

        return $this->svc->test($id, $b);
    }

    #[HttpCode(200)]
    public function connect(string $id)
    {
        $b = $this->body(Schemas::connectBody());
        self::requireAdmin();
        $this->requireConnectInterest($id, $b);

        return $this->svc->connect($id, $b);
    }

    public function connectPut(string $id)
    {
        $b = $this->body(Schemas::connectBody());
        self::requireAdmin();
        $this->requireConnectInterest($id, $b);

        return $this->svc->connect($id, $b);
    }

    public function settings(string $id)
    {
        $b = $this->body(Schemas::chargeAccountSettings());
        self::requireAdmin();
        self::requireInterest($this->svc->view($id)['provider'], $b);

        return $this->svc->updateSettings($id, $b);
    }

    #[HttpCode(200)]
    public function verify(string $id)
    {
        self::requireAdmin();

        return $this->svc->verifyWebhook($id);
    }

    #[HttpCode(204)]
    public function disconnect(string $id)
    {
        self::requireAdmin();
        $this->svc->disconnect($id);
    }

    private function cancelCharge(string $kind, string $id): void
    {
        $this->svc->cancelCharge($kind, $id);
        app(ChargeSlipArchive::class)->cancel([$this->svc->getCharge($kind, $id)['chargeExternalId']]);
    }

    // --- emissão (lançamento / fatura); `asaas-charge` é sinônimo de `charge` (doc 06 §A.12.2) ---

    public function chargeEntry(string $id)
    {
        return $this->svc->charge('entry', $id, $this->body(Schemas::charge()));
    }

    public function getEntry(string $id)
    {
        return $this->svc->getCharge('entry', $id);
    }

    #[HttpCode(204)]
    public function cancelEntry(string $id)
    {
        $this->cancelCharge('entry', $id);
    }

    #[HttpCode(200)]
    public function simulateEntry(string $id)
    {
        return $this->svc->simulate('entry', $id, $this->body(Schemas::simulatePayment())['event']);
    }

    public function chargeBill(string $id)
    {
        return $this->svc->charge('bill', $id, $this->body(Schemas::charge()));
    }

    public function getBill(string $id)
    {
        return $this->svc->getCharge('bill', $id);
    }

    #[HttpCode(204)]
    public function cancelBill(string $id)
    {
        $this->cancelCharge('bill', $id);
    }

    #[HttpCode(200)]
    public function simulateBill(string $id)
    {
        return $this->svc->simulate('bill', $id, $this->body(Schemas::simulatePayment())['event']);
    }
}
