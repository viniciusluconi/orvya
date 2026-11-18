<?php

namespace App\Modules\Marketing;

use App\Core\Database\Db;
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
            if ($connection->transactionLevel() > 0) {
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

    /** Cadastro concluído (e-mail ou Google): o registro da origem já foi gravado na provisão. */
    public static function signup(string $tenantId, bool $trial): void
    {
        self::afterCommit(static function () use ($tenantId, $trial) {
            if ($trial) {
                self::attribution()->milestone($tenantId, 'trialStartedAt', Carbon::now());
            }
        });
    }

    /** Importação de boas-vindas concluída (uma vez por escritório), com o número de processos importados. */
    public static function imported(string $tenantId, int $matters): void
    {
        self::afterCommit(static fn () => self::attribution()->milestone($tenantId, 'importedAt', Carbon::now(), ['importedMatters' => max(0, $matters)]));
    }

    /** Uma publicação do escritório foi tratada; só a primeira conta como marco. */
    public static function publicationTreated(string $tenantId, ?Carbon $at = null): void
    {
        $at ??= Carbon::now();
        self::afterCommit(static fn () => self::attribution()->milestone($tenantId, 'firstTreatedAt', $at));
    }

    /**
     * Fatura da assinatura paga. `$first` quando nenhuma outra fatura do escritório estava paga (primeiro pagamento).
     * O valor é o pago (`value`, ou `netValue` sem ele), em centavos.
     */
    public static function invoicePaid(string $tenantId, string $invoiceId, int $valueCents, Carbon $paidAt, bool $first): void
    {
        self::afterCommit(static function () use ($tenantId, $valueCents, $paidAt, $first) {
            if ($first) {
                self::attribution()->milestone($tenantId, 'firstPaidAt', $paidAt, ['firstPaidCents' => max(0, $valueCents)]);
            }
        });
    }
}
