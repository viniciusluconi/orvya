<?php

namespace App\Core\Database;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use Closure;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\Query\Grammars\PostgresGrammar;
use Throwable;

/**
 * Conexão PostgreSQL com o contexto de escritório aplicado antes de cada consulta.
 * Equivale ao `set_config('app.tenant_id', ...)` feito pelo Prisma: na conexão `pgsql` (papel orvya_app)
 * o RLS só enxerga as linhas do escritório do contexto. Sem contexto, nenhuma linha fica visível.
 */
class PgConnection extends PostgresConnection
{
    private ?string $appliedTenant = null;

    private bool $applying = false;

    protected function run($query, $bindings, Closure $callback)
    {
        $this->assertDatabaseAvailable((string) $query);
        $this->applyTenantContext();

        return parent::run($query, $bindings, $callback);
    }

    /**
     * Barreira da troca de banco do Super Admin (prisma.service.ts): com a seleção de outra geração, nada passa;
     * em manutenção (exceto na drenagem), só leituras e as escritas de Session e AuditLog.
     * As leituras cruas continuam liberadas: em SQL não há como separá-las das leituras de model, como o Prisma fazia.
     * Fora da barreira: a conexão de manutenção (`owner`) e as de verificação e cópia do destino (`probe_*`, criadas
     * por DatabaseProbe), que no original eram clientes próprios, fora do `$use` do PrismaService.
     */
    private function assertDatabaseAvailable(string $query): void
    {
        $name = (string) $this->getName();
        if ($name === 'owner' || str_starts_with($name, 'probe_')) {
            return;
        }
        try {
            $state = DatabaseControl::read();
        } catch (Throwable) {
            // Workers e comandos não passam pelo middleware HTTP.
            throw new AppError(503, 'DATABASE_CONTROL_UNAVAILABLE', 'A configuração do banco está temporariamente indisponível.');
        }
        $outdated = (($state['selection']['revision'] ?? null) ?: 'environment') !== DatabaseControl::revision();
        $operation = $state['operation'] ?? null;
        $maintenance = ! empty($operation['maintenance']) && ($operation['status'] ?? null) !== 'DRAINING';
        if (! $outdated && ! $maintenance) {
            return;
        }
        if (! $outdated) {
            $sql = ltrim($query);
            $read = preg_match('/^(select|show)\b/i', $sql) === 1;
            $allowed = preg_match('/^(insert\s+into|update|delete\s+from)\s+"(Session|AuditLog)"/i', $sql) === 1;
            if ($read || $allowed) {
                return;
            }
        }
        throw new AppError(503, 'DATABASE_MAINTENANCE', 'O banco está em manutenção. Aguarde a conclusão da troca.');
    }

    private function applyTenantContext(): void
    {
        if ($this->getName() !== 'pgsql' || $this->applying) {
            return;
        }
        $tenant = (string) Ctx::get()->tenantId;
        if ($tenant === $this->appliedTenant) {
            return;
        }
        $this->applying = true;
        try {
            $statement = $this->getPdo()->prepare("SELECT set_config('app.tenant_id', ?, false)");
            $statement->execute([$tenant]);
            $statement->closeCursor();
            $this->appliedTenant = $tenant;
        } finally {
            $this->applying = false;
        }
    }

    /** O rollback desfaz também o `set_config` feito dentro da transação. */
    public function rollBack($toLevel = null)
    {
        parent::rollBack($toLevel);
        $this->appliedTenant = null;
    }

    /** Commit recusado (FK diferida, por exemplo) também desfaz o `set_config` feito dentro da transação. */
    protected function handleCommitTransactionException(Throwable $e, $currentAttempt, $maxAttempts)
    {
        $this->appliedTenant = null;

        parent::handleCommitTransactionException($e, $currentAttempt, $maxAttempts);
    }

    public function setPdo($pdo)
    {
        $this->appliedTenant = null;

        return parent::setPdo($pdo);
    }

    protected function getDefaultQueryGrammar()
    {
        return new class($this) extends PostgresGrammar
        {
            public function getDateFormat()
            {
                return 'Y-m-d H:i:s.v';
            }
        };
    }
}
