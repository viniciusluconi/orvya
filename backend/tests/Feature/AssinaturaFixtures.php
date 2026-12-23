<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Models\PlatformInvoice;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasGateway;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\AsaasUpstreamError;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\BillingUtil as B;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Provedor simulado em que o teste escolhe o que falha: `antes` derruba a chamada sem chegar ao provedor; `depois`
 * deixa a operação valer e perde a resposta. Como o Asaas, recusa cobrança com vencimento no passado.
 */
class ProvedorRoteiro extends SimulatedAsaasGateway
{
    /** @var array<string, list<Closure>> */
    public static array $antes = [];

    /** @var array<string, list<Closure>> */
    public static array $depois = [];

    /** @var list<string> */
    public static array $chamadas = [];

    public static function limpar(): void
    {
        self::$antes = self::$depois = self::$chamadas = [];
    }

    private function roteiro(string $metodo, Closure $chamar): mixed
    {
        self::$chamadas[] = $metodo;
        if (! empty(self::$antes[$metodo])) {
            array_shift(self::$antes[$metodo])();
        }
        $r = $chamar();
        if (! empty(self::$depois[$metodo])) {
            array_shift(self::$depois[$metodo])();
        }

        return $r;
    }

    public function createSubscription(array $input): array
    {
        return $this->roteiro('createSubscription', fn () => parent::createSubscription($input));
    }

    public function updateSubscription(string $id, array $input): array
    {
        return $this->roteiro('updateSubscription', fn () => parent::updateSubscription($id, $input));
    }

    public function findSubscriptionByExternalReference(string $ref): ?array
    {
        return $this->roteiro('findSubscription', fn () => parent::findSubscriptionByExternalReference($ref));
    }

    public function createPayment(array $input): array
    {
        return $this->roteiro('createPayment', function () use ($input) {
            if (strcmp((string) $input['dueDate'], B::todaySP()) < 0) {
                throw new AppError(422, 'ASAAS_invalid_dueDate', 'Data de vencimento inválida.', ['status' => 400]);
            }

            return parent::createPayment($input);
        });
    }

    public function updatePayment(string $id, array $input): array
    {
        return $this->roteiro('updatePayment', fn () => parent::updatePayment($id, $input));
    }

    public function payWithCreditCard(string $id, #[\SensitiveParameter] array $input): array
    {
        return $this->roteiro('payWithCreditCard', fn () => parent::payWithCreditCard($id, $input));
    }

    public function deletePayment(string $id): void
    {
        $this->roteiro('deletePayment', fn () => parent::deletePayment($id));
    }
}

class AsaasRoteiro extends AsaasService
{
    public function platform(?string $reference = null): AsaasGateway
    {
        return new ProvedorRoteiro(Redis::connection(), $this->ns().':platform', config('orvya.app_url').'/app/plan');
    }
}

/** Assinatura da plataforma com o provedor sob controle do teste. */
trait AssinaturaFixtures
{
    use PlanosFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        ProvedorRoteiro::limpar();
        $this->app->instance(AsaasService::class, $this->app->make(AsaasRoteiro::class));
    }

    protected function tearDown(): void
    {
        ProvedorRoteiro::limpar();
        Carbon::setTestNow();
        parent::tearDown();
    }

    protected static function semRede(): Closure
    {
        return static fn () => throw AsaasUpstreamError::make('Sem resposta do provedor.', null, network: true);
    }

    protected function remota(array $t): array
    {
        return $this->gateway()->getSubscription($this->sub($t)->asaasSubscriptionId);
    }

    /** Próxima fatura em aberto da recorrência. */
    protected function aberta(array $t): ?PlatformInvoice
    {
        return PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'SUBSCRIPTION')->where('status', 'PENDING')->orderBy('dueDate')->first();
    }

    protected function evento(array $payment, string $type): string
    {
        $saved = app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => $type, 'payment' => $payment]], ['inline' => 'await']);

        return WebhookEvent::admin()->findOrFail($saved['id'])->status;
    }

    /** Leva a fatura (local e no provedor) e o período para um vencimento no passado, como quem deixou a renovação vencer. */
    protected function vencer(array $t, PlatformInvoice $inv, int $dias): string
    {
        $due = B::addDaysIso(B::todaySP(), -$dias);
        $this->gateway()->mutateSilently($inv->asaasPaymentId, ['dueDate' => $due]);
        $inv->update(['dueDate' => B::dateOf($due)]);
        $inicio = B::dateOf(B::addDaysIso($due, -30));
        PlatformInvoice::admin()->where('id', $t['first'])->update(['dueDate' => $inicio]);
        $this->sub($t)->update(['currentPeriodStart' => $inicio, 'currentPeriodEnd' => B::dateOf($due)]);
        $this->evento(['status' => 'OVERDUE'] + $this->gateway()->getPayment($inv->asaasPaymentId), 'PAYMENT_OVERDUE');

        return $due;
    }
}
