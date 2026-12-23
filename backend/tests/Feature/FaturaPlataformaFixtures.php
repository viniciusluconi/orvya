<?php

namespace Tests\Feature;

use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasGateway;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\AsaasUpstreamError;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

require_once __DIR__.'/PlanosFixtures.php';

/** Provedor simulado que perde a resposta (`depois`) ou não recebe a chamada (`antes`) quando o teste pede. */
class ProvedorFatura extends SimulatedAsaasGateway
{
    /** @var array<string, bool> método => derruba a próxima chamada antes de chegar ao provedor */
    public static array $antes = [];

    /** @var array<string, bool> método => a operação vale no provedor, mas a próxima resposta se perde */
    public static array $depois = [];

    private function cair(string $metodo, bool $chegou): void
    {
        $falhas = $chegou ? self::$depois : self::$antes;
        if (! empty($falhas[$metodo])) {
            if ($chegou) {
                self::$depois[$metodo] = false;
            } else {
                self::$antes[$metodo] = false;
            }
            throw AsaasUpstreamError::make('Sem resposta do provedor.', null, network: true);
        }
    }

    public function createPayment(array $input): array
    {
        $this->cair('createPayment', false);
        $r = parent::createPayment($input);
        $this->cair('createPayment', true);

        return $r;
    }

    public function refund(string $id, array $input): array
    {
        $this->cair('refund', false);
        $r = parent::refund($id, $input);
        $this->cair('refund', true);

        return $r;
    }
}

class AsaasFatura extends AsaasService
{
    public function platform(?string $reference = null): AsaasGateway
    {
        return new ProvedorFatura(Redis::connection(), $this->ns().':platform', config('orvya.app_url').'/app/plan');
    }
}

/** Faturas da plataforma com o provedor simulado e os eventos entregues pelo teste. */
trait FaturaPlataformaFixtures
{
    use PlanosFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        ProvedorFatura::$antes = ProvedorFatura::$depois = [];
        $this->app->instance(AsaasService::class, $this->app->make(AsaasFatura::class));
    }

    protected function tearDown(): void
    {
        ProvedorFatura::$antes = ProvedorFatura::$depois = [];
        Carbon::setTestNow();
        parent::tearDown();
    }

    protected static function emDias(int $dias): string
    {
        return B::addDaysIso(B::todaySP(), $dias);
    }

    /** @param ?Carbon $em quando o provedor criou o evento, para simular a entrega atrasada */
    protected function evento(array $payment, string $type, ?Carbon $em = null): string
    {
        $data = $em ? ['dateCreated' => $em->copy()->setTimezone('America/Sao_Paulo')->format('Y-m-d H:i:s')] : [];
        $saved = app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => $type, 'payment' => $payment] + $data], ['inline' => 'await']);

        return WebhookEvent::admin()->findOrFail($saved['id'])->status;
    }

    protected function fatura(string $id): PlatformInvoice
    {
        return PlatformInvoice::admin()->findOrFail($id);
    }

    protected function renovacao(array $t): PlatformInvoice
    {
        return PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'SUBSCRIPTION')->where('status', 'PENDING')->orderBy('dueDate')->firstOrFail();
    }

    /** Cobrança avulsa emitida pelo Super Admin. */
    protected function avulsa(array $t, array $campos = []): TestResponse
    {
        if (! $this->tenantRow($t)->document) {
            $this->tenantRow($t)->update(['document' => '52998224725']);
        }

        return $t['sa']['client']->post('/superadmin/invoices', $campos + ['operationId' => (string) Str::uuid(), 'tenantId' => $t['tenant']->id, 'value' => '500.00', 'dueDate' => self::emDias(3), 'description' => 'Implantação', 'billingType' => 'PIX']);
    }

    /** Deixa a fatura vencida há `dias` dias, no provedor e aqui, com o aviso de vencimento entregue. */
    protected function vencer(string $id, int $dias): void
    {
        $inv = $this->fatura($id);
        $due = self::emDias(-$dias);
        $this->gateway()->mutateSilently($inv->asaasPaymentId, ['dueDate' => $due, 'status' => 'OVERDUE']);
        $inv->update(['dueDate' => B::dateOf($due)]);
        $this->assertSame('PROCESSED', $this->evento($this->gateway()->getPayment($inv->asaasPaymentId), 'PAYMENT_OVERDUE'));
    }

    /** O provedor gera a cobrança seguinte da recorrência, com o valor e a descrição que a assinatura tem lá. */
    protected function gerarRenovacao(array $t, string $due): PlatformInvoice
    {
        $gw = $this->gateway();
        $s = $this->sub($t);
        $remote = $gw->getSubscription($s->asaasSubscriptionId);
        $id = $gw->createPayment(['customer' => $s->asaasCustomerId, 'billingType' => 'PIX', 'value' => $remote['value'], 'dueDate' => $due, 'description' => $remote['description']])['id'];
        $gw->mutateSilently($id, ['subscription' => $s->asaasSubscriptionId, 'externalReference' => "sub:{$s->id}"]);
        $this->evento($gw->getPayment($id), 'PAYMENT_CREATED');

        return PlatformInvoice::admin()->where('asaasPaymentId', $id)->firstOrFail();
    }

    protected function pagar(PlatformInvoice $inv): void
    {
        $this->gateway()->mutateSilently($inv->asaasPaymentId, ['status' => 'RECEIVED', 'paymentDate' => B::todaySP(), 'clientPaymentDate' => B::todaySP()]);
        $this->assertSame('PROCESSED', $this->evento($this->gateway()->getPayment($inv->asaasPaymentId), 'PAYMENT_RECEIVED'));
    }

    /** @return array{0: string, 1: string, 2: int} situação da assinatura, do escritório e etapa da régua */
    protected function situacao(array $t): array
    {
        $s = $this->sub($t);

        return [$s->status, $this->tenantRow($t)->status, $s->dunningStage];
    }

    /** @return list<string> */
    protected function emails(array $t, string $modelo = '%'): array
    {
        return OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'like', $modelo)->orderBy('createdAt')->pluck('template')->all();
    }
}
