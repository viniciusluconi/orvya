<?php

/**
 * Substitutos de teste para módulos de outras áreas (Subscription, Plans, Asaas), usados somente enquanto
 * o módulo real ainda não existe nesta árvore: nenhum deles entra no código da aplicação. Cada classe só é declarada
 * se a verdadeira não for encontrada, e reproduz o comportamento original no que os fluxos de acesso consomem.
 */

namespace App\Modules\Subscription {
    if (! class_exists(BillingUtil::class)) {
        class BillingUtil
        {
            public static function isPermanentlyFreePlan(mixed $plan): bool
            {
                $monthly = $plan?->prices?->firstWhere('cycle', 'MONTHLY');

                return (bool) $plan?->isActive && $monthly && (float) $monthly->value === 0.0 && ($monthly->promoValue === null || (float) $monthly->promoValue === 0.0);
            }
        }
    }
}

namespace App\Modules\Plans {
    if (! class_exists(CommercialOffer::class)) {
        class CommercialOffer
        {
            public static function commercialOffer(): array
            {
                return ['signupEnabled' => true, 'trialEnabled' => true, 'trialDays' => 10, 'trialPlanCode' => 'VIP'];
            }
        }
    }
}

namespace App\Modules\Asaas {
    if (! class_exists(AsaasClient::class)) {
        class AsaasClient
        {
            public function __construct(private string $apiKey, public string $baseUrl = '') {}

            public static function forEnvironment(string $apiKey, string $env): self
            {
                return new self($apiKey, $env);
            }

            public static function checkKeyEnvironment(string $apiKey, string $env): void
            {
                if ($env === 'SANDBOX' && str_starts_with($apiKey, '$aact_prod_')) {
                    throw new \App\Core\Errors\AppError(422, 'ASAAS_ENV_MISMATCH', 'Chave de produção usada no ambiente Sandbox');
                }
                if ($env === 'PRODUCTION' && str_starts_with($apiKey, '$aact_hmlg_')) {
                    throw new \App\Core\Errors\AppError(422, 'ASAAS_ENV_MISMATCH', 'Chave de Sandbox usada no ambiente de Produção');
                }
            }

            public function test(): array
            {
                return ['ok' => true];
            }
        }
    }
}
