<?php

namespace App\Modules\Marketing;

use App\Core\Database\Db;
use App\Modules\Subscription\TrialMessagesService;
use Illuminate\Database\Connection;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Pontos de emissão do funil (cadastro, teste, processos importados, primeira publicação tratada, pagamentos). Cada
 * chamada roda depois do commit da transação aberta (ou na hora, sem transação) e nunca devolve erro a quem chamou:
 * uma falha aqui não interrompe cadastro, importação, tratamento nem pagamento. Os marcos internos ficam em
 * "TenantAttribution"; a saída de conversões para as plataformas de anúncio entra por aqui também, desligada por padrão.
 */
final class MarketingEvents
{
    /** Executa depois do commit da transação aberta na conexão do escritório ou na administrativa. */
    public static function afterCommit(callable $fn): void
    {
        $safe = static function () use ($fn): void {
            try {
                $fn();
            } catch (Throwable $e) {
                report($e);
            }
        };
        foreach ([Db::app(), Db::admin()] as $connection) {
            if ($connection instanceof Connection && $connection->transactionLevel() > 0) {
                $connection->afterCommit($safe);

                return;
            }
        }
        $safe();
    }

    private static function attribution(): AttributionService
    {
        return app(AttributionService::class);
    }

    private static function conversions(): ConversionsService
    {
        return app(ConversionsService::class);
    }

    /** Cadastro concluído (e-mail ou Google): o registro da origem já foi gravado na provisão. */
    public static function signup(string $tenantId, bool $trial): void
    {
        self::afterCommit(static function () use ($tenantId, $trial) {
            $now = Carbon::now();
            // E-mail de boas-vindas com os três passos do teste (importar, tratar a primeira publicação, convidar).
            app(TrialMessagesService::class)->welcome($tenantId);
            self::conversions()->record($tenantId, 'cadastro', $tenantId, null, $now);
            if ($trial) {
                self::attribution()->milestone($tenantId, 'trialStartedAt', $now);
                self::conversions()->record($tenantId, 'teste_iniciado', $tenantId, null, $now);
            }
        });
    }

    /** Importação de boas-vindas concluída (uma vez por escritório), com o número de processos importados. */
    public static function imported(string $tenantId, int $matters): void
    {
        self::afterCommit(static function () use ($tenantId, $matters) {
            $now = Carbon::now();
            if (self::attribution()->milestone($tenantId, 'importedAt', $now, ['importedMatters' => max(0, $matters)])) {
                self::conversions()->record($tenantId, 'processos_importados', $tenantId, null, $now);
            }
        });
    }

    /** Uma publicação do escritório foi tratada; só a primeira conta como marco e como conversão. */
    public static function publicationTreated(string $tenantId, ?Carbon $at = null): void
    {
        $at ??= Carbon::now();
        self::afterCommit(static function () use ($tenantId, $at) {
            if (self::attribution()->milestone($tenantId, 'firstTreatedAt', $at)) {
                self::conversions()->record($tenantId, 'publicacao_tratada', $tenantId, null, $at);
            }
        });
    }

    /**
     * Fatura da assinatura paga. `$first` quando nenhuma outra fatura do escritório estava paga (primeiro pagamento,
     * a conversão principal, com valor); as seguintes da assinatura são renovações. O valor é o pago, em centavos.
     */
    public static function invoicePaid(string $tenantId, string $invoiceId, int $valueCents, Carbon $paidAt, bool $first, string $kind = 'SUBSCRIPTION'): void
    {
        self::afterCommit(static function () use ($tenantId, $invoiceId, $valueCents, $paidAt, $first, $kind) {
            if ($first) {
                self::attribution()->milestone($tenantId, 'firstPaidAt', $paidAt, ['firstPaidCents' => max(0, $valueCents)]);
                self::conversions()->record($tenantId, 'pagamento_1', $invoiceId, max(0, $valueCents), $paidAt, $invoiceId);
            } elseif ($kind === 'SUBSCRIPTION') {
                self::conversions()->record($tenantId, 'renovacao', $invoiceId, max(0, $valueCents), $paidAt, $invoiceId);
            }
        });
    }
}
