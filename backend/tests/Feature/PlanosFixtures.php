<?php

namespace Tests\Feature;

use App\Models\Plan;
use App\Models\PlanPrice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Asaas\AsaasGateway;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Tenants\TenantsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Tests\ApiClient;

/** Gateway simulado com falha programada, no lugar do `vi.spyOn(SimulatedAsaasGateway.prototype, ...)` da suíte original. */
class FalhaSimulatedGateway extends SimulatedAsaasGateway
{
    /** @var array<string, callable(): void> */
    public static array $falhas = [];

    private static function falhar(string $metodo): void
    {
        if (isset(self::$falhas[$metodo])) {
            $f = self::$falhas[$metodo];
            unset(self::$falhas[$metodo]);
            $f();
        }
    }

    public function updateSubscription(string $id, array $input): array
    {
        self::falhar('updateSubscription');

        return parent::updateSubscription($id, $input);
    }

    public function subscriptionPayments(string $id): array
    {
        self::falhar('subscriptionPayments');

        return parent::subscriptionPayments($id);
    }

    public function createSubscription(array $input): array
    {
        $resultado = parent::createSubscription($input);
        self::falhar('createSubscription');

        return $resultado;
    }

    public function listPayments(array $filter): array
    {
        return array_key_exists('listPayments', self::$falhas) ? [] : parent::listPayments($filter);
    }

    public function getPayment(string $id): ?array
    {
        self::falhar('getPayment');

        return parent::getPayment($id);
    }

    /** `payWithCreditCard`: falha antes do Asaas processar; `payWithCreditCard.depois`: processa e perde a resposta. */
    public function payWithCreditCard(string $id, #[\SensitiveParameter] array $input): array
    {
        self::falhar('payWithCreditCard');
        $resultado = parent::payWithCreditCard($id, $input);
        self::falhar('payWithCreditCard.depois');

        return $resultado;
    }
}

class AsaasServiceComFalha extends AsaasService
{
    public function platform(?string $reference = null): AsaasGateway
    {
        return new FalhaSimulatedGateway(Redis::connection(), $this->ns().':platform', config('orvya.app_url').'/app/plan');
    }
}

/** Fixtures dos testes de planos e assinaturas: escritório provisionado como no `helpers.ts`, em modo simulado (D-08). */
trait PlanosFixtures
{
    protected array $cliente = ['name' => 'Escritório Cobrança', 'cpfCnpj' => '52998224725', 'email' => 'financeiro@cobranca.teste'];

    /** @return array{client: ApiClient, user: User, tenant: Tenant, email: string} */
    protected function escritorio(string $planCode = 'INTERNO', array $opts = []): array
    {
        $email = 'owner-'.self::uid().'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Titular '.self::uid(), 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        $tenant = app(TenantsService::class)->createStandalone(['name' => 'Escritório '.self::uid(), 'planCode' => $planCode, 'complimentary' => true, 'owner' => ['userId' => $user->id]] + $opts);

        return ['client' => $this->clientFor($user->id, $tenant->id), 'user' => $user, 'tenant' => $tenant, 'email' => $email];
    }

    protected function sub(array $t): Subscription
    {
        return Subscription::admin()->where('tenantId', $t['tenant']->id)->firstOrFail();
    }

    protected function tenantRow(array $t): Tenant
    {
        return Tenant::admin()->findOrFail($t['tenant']->id);
    }

    protected function trial(string $planCode = 'INTERNO'): array
    {
        $t = $this->escritorio($planCode);
        $this->tenantRow($t)->update(['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->addDays(10)]);
        $this->sub($t)->update(['status' => 'TRIAL', 'isComplimentary' => false]);

        return $t;
    }

    protected function corpo(string $planCode = 'PROFISSIONAL', string $cycle = 'MONTHLY', string $billingType = 'PIX'): array
    {
        return ['planCode' => $planCode, 'cycle' => $cycle, 'billingType' => $billingType, 'customer' => $this->cliente];
    }

    /** Contrata e paga a 1ª fatura (simulado): assinatura e escritório ACTIVE. */
    protected function ativo(string $planCode = 'PROFISSIONAL', string $cycle = 'MONTHLY', string $billingType = 'PIX'): array
    {
        $t = $this->trial();
        $co = $t['client']->post('/subscription/checkout', $this->corpo($planCode, $cycle, $billingType));
        $co->assertOk();
        $sa = $this->createSuperAdmin();
        $sa['client']->post("/superadmin/invoices/{$co->json('invoice.id')}/simulate", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(202);

        return $t + ['sa' => $sa, 'first' => $co->json('invoice.id')];
    }

    protected function planoFixture(string $prefix, string $valor, ?string $promo = null): Plan
    {
        $plan = Plan::admin()->create(['code' => $prefix.'_'.strtoupper(self::uid()), 'name' => "Plano $prefix", 'maxUsers' => 10, 'monitoredLawsuits' => 0, 'publicationNames' => 0, 'storageBytes' => (string) (1024 ** 3), 'features' => new \stdClass]);
        PlanPrice::admin()->create(['planId' => $plan->id, 'cycle' => 'MONTHLY', 'value' => $valor, 'promoValue' => $promo]);

        return Plan::admin()->with('prices')->findOrFail($plan->id);
    }

    protected function gateway(): SimulatedAsaasGateway
    {
        return app(AsaasService::class)->simulatedPlatform();
    }
}
