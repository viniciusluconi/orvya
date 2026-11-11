<?php

namespace App\Modules\Tenants;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Models\GlobalSetting;
use App\Models\Membership;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Tenant;
use Illuminate\Support\Carbon;
use Normalizer;

/** Criação de escritório com assinatura, vínculo do titular e seed (instalação, cadastro e Super Admin). */
class TenantsService
{
    public function __construct(private TenantProvisioningService $provisioning) {}

    public static function slugify(string $name): string
    {
        $slug = Normalizer::normalize($name, Normalizer::FORM_D);
        $slug = preg_replace('/[\x{0300}-\x{036f}]/u', '', is_string($slug) ? $slug : $name);
        $slug = preg_replace('/[^a-z0-9]+/', '-', mb_strtolower((string) $slug, 'UTF-8'));
        $slug = preg_replace('/(^-|-$)/D', '', (string) $slug);
        $slug = substr((string) $slug, 0, 40);

        return $slug === '' || $slug === false ? 'escritorio' : $slug;
    }

    public function uniqueSlug(string $name): string
    {
        $base = self::slugify($name);
        $slug = $base;
        for ($i = 2; Tenant::admin()->where('slug', $slug)->exists(); $i++) {
            $slug = "$base-$i";
        }

        return $slug;
    }

    /**
     * Cria o escritório. Grava pela conexão administrativa: chame dentro de `Db::adminTx`, como no original.
     *
     * @param  array{name: string, document?: ?string, email?: ?string, planCode: string, cycle?: string, complimentary?: bool, trial?: bool, trialDays?: int, owner: array{userId: string, canAccessFinancial?: bool, canAccessHonoraries?: bool}}  $input
     */
    public function create(array $input): Tenant
    {
        $plan = Plan::admin()->where('code', $input['planCode'])->first();
        if (! $plan || ! $plan->isActive) {
            throw Errors::field('tenant.planCode', 'Selecione um plano.');
        }
        $complimentary = ! empty($input['complimentary']);
        $trial = $input['trial'] ?? ! $complimentary;
        $settingDays = GlobalSetting::admin()->where('key', 'signup.trialDays')->first()?->value;
        $trialEndsAt = $trial ? Carbon::now()->addMilliseconds((int) round(($input['trialDays'] ?? $settingDays ?? $plan->trialDays) * 86400000)) : null;
        $tenant = Tenant::admin()->create([
            'name' => $input['name'],
            'slug' => $this->uniqueSlug($input['name']),
            'document' => $input['document'] ?? null,
            'email' => $input['email'] ?? null,
            'status' => $trial ? 'TRIAL' : 'ACTIVE',
            'trialEndsAt' => $trialEndsAt,
            'ownerUserId' => $input['owner']['userId'],
        ]);
        Subscription::admin()->create([
            'tenantId' => $tenant->id,
            'planId' => $plan->id,
            'cycle' => $input['cycle'] ?? 'MONTHLY',
            'status' => $trial ? 'TRIAL' : 'ACTIVE',
            'isComplimentary' => $complimentary,
            'currentPeriodStart' => Carbon::now(),
            'currentPeriodEnd' => $trialEndsAt,
        ]);
        Membership::admin()->create([
            'tenantId' => $tenant->id,
            'userId' => $input['owner']['userId'],
            'profile' => 'COORDINATOR',
            'isAdmin' => true,
            'canAccessFinancial' => $input['owner']['canAccessFinancial'] ?? true,
            'canAccessHonoraries' => $input['owner']['canAccessHonoraries'] ?? true,
            'status' => 'ACTIVE',
            'acceptedAt' => Carbon::now(),
        ]);
        $this->provisioning->provision($tenant->id, $input['owner']['userId']);

        return $tenant;
    }

    /** @param array<string, mixed> $input */
    public function createStandalone(array $input): Tenant
    {
        return Db::adminTx(fn () => $this->create($input));
    }
}
