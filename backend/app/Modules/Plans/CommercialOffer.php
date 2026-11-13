<?php

namespace App\Modules\Plans;

use App\Models\GlobalSetting;
use App\Models\Plan;

/** Oferta comercial divulgada (plans/commercial-offer.ts). */
final class CommercialOffer
{
    /** Plano da avaliação gratuita quando `signup.trialPlanCode` não está gravado (o semeado no catálogo inicial). */
    public const DEFAULT_TRIAL_PLAN_CODE = 'PROFISSIONAL';

    /**
     * Mesmas configurações e o mesmo plano de avaliação do provisionamento do escritório; a política de avaliação
     * anunciada não vem do cadastro de cada plano. Lê pela conexão administrativa (dentro de `Db::adminTx`, a mesma transação).
     *
     * @return array<string, mixed>
     */
    public static function commercialOffer(): array
    {
        $settings = GlobalSetting::admin()->whereIn('key', ['signup.enabled', 'signup.trialEnabled', 'signup.trialDays', 'signup.trialPlanCode'])->get()->pluck('value', 'key')->all();
        $code = $settings['signup.trialPlanCode'] ?? null;
        $plan = Plan::admin()->where('code', is_string($code) ? $code : self::DEFAULT_TRIAL_PLAN_CODE)->first();
        $signupEnabled = ($settings['signup.enabled'] ?? null) === true;
        $days = $settings['signup.trialDays'] ?? null;
        $trialDays = is_int($days) || is_float($days) ? $days : ($plan?->trialDays ?? 0);

        return [
            'signupEnabled' => $signupEnabled,
            'trialEnabled' => $signupEnabled && ($settings['signup.trialEnabled'] ?? null) !== false && (bool) $plan?->isActive && $trialDays > 0,
            'trialDays' => $trialDays,
            'trialPlanCode' => $plan?->code,
            'cardRequiredForTrial' => false,
            'automaticPaidTrialConversion' => false,
            'renewal' => 'AUTOMATIC',
            'paymentMethods' => ['PIX', 'BOLETO', 'CREDIT_CARD'],
            'timezone' => config('orvya.commercial_timezone'),
            'billingExplanation' => 'Sem cartão no cadastro. A contratação é feita em Plano de uso. Planos pagos têm renovação automática mensal ou anual, conforme o ciclo escolhido; o anual é cobrado pelo total anual. Cancele a renovação na assinatura. Os dados de cartão são informados no Asaas.',
        ];
    }
}
