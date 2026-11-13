<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Models\Contact;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

/**
 * Cobertura do RLS no banco aplicado (intenção de rls-coverage.test.ts e rls-pending.test.ts): toda tabela com
 * "tenantId" ou tem RLS ativo e forçado com política por escritório, ou fica sem nenhum privilégio para o papel de
 * runtime (orvya_app). As sondas rodam pelo próprio papel de runtime, em todas as tabelas, e não só nas que têm teste.
 */
class RlsCoberturaTest extends TestCase
{
    /**
     * Tabelas com "tenantId" acessadas só por caminhos administrativos (orvya_admin), sem RLS e fechadas para o runtime
     * pelo `rls.sql`. Entrar ou sair desta lista é decisão de segurança: o teste falha para obrigar a revisão.
     */
    private const ADMIN_ONLY = [
        'CouponRedemption', 'OutboundMessage', 'PlatformInvoice', 'PublicCollectionUse', 'PublicLookupEvent',
        'ReconciliationItem', 'Session', 'Subscription', 'SupportAction', 'SupportOutreach', 'WebhookEvent',
    ];

    /** Catálogos com linhas globais ("tenantId" nulo) legíveis por todos os escritórios. */
    private const GLOBAL_REFERENCE = ['Holiday', 'StakeholderRole'];

    private static function runtimeRole(): string
    {
        return (string) config('database.connections.pgsql.username');
    }

    /** @return array<string, object> tabelas do schema public com a coluna "tenantId", pelo nome */
    private static function tenantTables(): array
    {
        $rows = Database::connection('owner')->select(<<<'SQL'
            SELECT c.oid, c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                   has_table_privilege(?, c.oid, 'SELECT') AS can_select, has_table_privilege(?, c.oid, 'INSERT') AS can_insert,
                   has_table_privilege(?, c.oid, 'UPDATE') AS can_update, has_table_privilege(?, c.oid, 'DELETE') AS can_delete
            FROM pg_class c
            JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenantId' AND NOT a.attisdropped
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
            ORDER BY c.relname
            SQL, array_fill(0, 4, self::runtimeRole()));

        return collect($rows)->keyBy('relname')->all();
    }

    /** Políticas que valem para o papel de runtime (sem papel = PUBLIC). @return list<object> */
    private static function runtimePolicies(int $oid): array
    {
        return Database::connection('owner')->select(<<<'SQL'
            SELECT p.polname, p.polcmd::text AS cmd, p.polpermissive AS permissive,
                   pg_get_expr(p.polqual, p.polrelid) AS using_expr, pg_get_expr(p.polwithcheck, p.polrelid) AS check_expr
            FROM pg_policy p
            WHERE p.polrelid = ? AND (p.polroles = '{0}' OR (SELECT oid FROM pg_roles WHERE rolname = ?) = ANY (p.polroles))
            SQL, [$oid, self::runtimeRole()]);
    }

    private static function isTenantExpr(?string $expr): bool
    {
        return $expr !== null && str_contains($expr, '"tenantId"') && str_contains($expr, "current_setting('app.tenant_id'");
    }

    public function test_toda_tabela_com_tenant_id_tem_rls_forcado_com_politica_por_escritorio_ou_fica_fechada(): void
    {
        $tables = self::tenantTables();
        $this->assertGreaterThan(60, count($tables), 'a consulta de catálogo não encontrou as tabelas de escritório');
        $closed = [];
        $problems = [];
        foreach ($tables as $name => $t) {
            $anyPrivilege = $t->can_select || $t->can_insert || $t->can_update || $t->can_delete;
            if (! $anyPrivilege) {
                $closed[] = $name;

                continue;
            }
            if (! $t->rls || ! $t->forced) {
                $problems[] = "$name: RLS ".($t->rls ? 'ativo' : 'inativo').', '.($t->forced ? 'forçado' : 'não forçado');
            }
            $isolation = array_values(array_filter(self::runtimePolicies((int) $t->oid), static fn ($p) => $p->polname === 'tenant_isolation'));
            if (count($isolation) !== 1) {
                $problems[] = "$name: sem política tenant_isolation para o runtime";

                continue;
            }
            [$p] = $isolation;
            if ($p->cmd !== '*' || ! $p->permissive || ! self::isTenantExpr($p->using_expr) || ! self::isTenantExpr($p->check_expr)) {
                $problems[] = "$name: tenant_isolation precisa ser FOR ALL, com USING e WITH CHECK por app.tenant_id ({$p->cmd}; {$p->using_expr}; {$p->check_expr})";
            }
        }
        $this->assertSame([], $problems);
        $this->assertSame(self::ADMIN_ONLY, $closed, 'tabela com tenantId sem privilégio para o runtime fora da lista revisada (ou o contrário)');
    }

    public function test_outras_politicas_do_runtime_so_leem_o_catalogo_global(): void
    {
        $extra = [];
        foreach (self::tenantTables() as $name => $t) {
            foreach (self::runtimePolicies((int) $t->oid) as $p) {
                if ($p->polname === 'tenant_isolation') {
                    continue;
                }
                $extra[$name] = $p;
                // Política permissiva a mais amplia o acesso (OR): só leitura, e só das linhas sem escritório.
                $this->assertSame('r', $p->cmd, "$name.{$p->polname} não pode valer para escrita");
                $this->assertContains($p->using_expr, [
                    '("tenantId" IS NULL)',
                    "((\"tenantId\" IS NULL) OR (\"tenantId\" = current_setting('app.tenant_id'::text, true)))",
                ], "$name.{$p->polname}");
            }
        }
        $this->assertEqualsCanonicalizing(self::GLOBAL_REFERENCE, array_keys($extra));
    }

    /**
     * Tabelas de plataforma com dados de pessoas (atendimento do suporte do Orvya, WhatsApp, o assistente: códigos de
     * identidade, ações e uso da IA; e as mensagens automáticas: consentimentos e envios): nenhum privilégio para o
     * runtime dos escritórios, inclusive na sequência do `seq`; só o papel administrativo acessa.
     */
    public function test_tabelas_do_atendimento_ficam_fechadas_para_o_runtime(): void
    {
        $role = self::runtimeRole();
        $admin = (string) config('database.connections.admin.username');
        foreach (['SupportContact', 'SupportConversation', 'SupportMessage', 'WhatsAppTemplate', 'SupportVerification', 'SupportAction', 'SupportAiCall', 'SupportConsent', 'SupportOutreach'] as $table) {
            foreach (['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as $privilege) {
                $this->assertFalse((bool) Database::connection('owner')->selectOne('SELECT has_table_privilege(?, ?, ?) AS ok', [$role, "public.\"$table\"", $privilege])->ok, "$role $privilege $table");
                $this->assertTrue((bool) Database::connection('owner')->selectOne('SELECT has_table_privilege(?, ?, ?) AS ok', [$admin, "public.\"$table\"", $privilege])->ok, "$admin $privilege $table");
            }
        }
        $this->assertFalse((bool) Database::connection('owner')->selectOne('SELECT has_sequence_privilege(?, ?, ?) AS ok', [$role, 'public."SupportMessage_seq_seq"', 'USAGE'])->ok);
        $this->expectException(QueryException::class);
        Db::app()->select('SELECT 1 FROM "SupportMessage" LIMIT 1');
    }

    public function test_papel_de_runtime_nao_ignora_o_rls(): void
    {
        $role = Database::connection('owner')->selectOne('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ?', [self::runtimeRole()]);
        $this->assertFalse((bool) $role->rolsuper);
        $this->assertFalse((bool) $role->rolbypassrls);
        // O dono da tabela só se sujeita ao RLS com FORCE; o runtime não pode ser dono de nada.
        $owned = Database::connection('owner')->select("SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner = (SELECT oid FROM pg_roles WHERE rolname = ?)", [self::runtimeRole()]);
        $this->assertSame([], $owned);
        $this->assertSame(self::runtimeRole(), Db::app()->selectOne('SELECT current_user AS u')->u);
    }

    public function test_runtime_so_le_e_altera_linhas_do_proprio_escritorio_em_todas_as_tabelas(): void
    {
        ['tenant' => $a, 'user' => $userA] = $this->createTenantWithOwner();
        ['tenant' => $b, 'user' => $userB] = $this->createTenantWithOwner();
        // Garante linha de outro escritório ao menos nas tabelas centrais; as demais usam o que a suíte já gravou.
        Contact::admin()->create(['tenantId' => $b->id, 'kind' => 'PERSON', 'name' => 'Contato de B', 'createdById' => $userB->id]);
        $tables = array_filter(self::tenantTables(), static fn ($t) => $t->can_select);
        $foreignRows = 0;
        $leaks = [];
        foreach ($tables as $name => $t) {
            $sql = sprintf('SELECT count(*) AS n FROM "%s" WHERE "tenantId" IS NOT NULL AND "tenantId" <> ?', $name);
            $foreignRows += (int) Database::connection('admin')->selectOne($sql, [$a->id])->n;
            $seen = (int) Ctx::runAsTenant($a->id, static fn () => Db::app()->selectOne($sql, [$a->id])->n);
            if ($seen !== 0) {
                $leaks[] = "$name: $seen linha(s) de outro escritório visíveis";
            }
            $none = (int) Ctx::run(new RequestCtx('sem-escritorio'), static fn () => Db::app()->selectOne(sprintf('SELECT count(*) AS n FROM "%s" WHERE "tenantId" IS NOT NULL', $name))->n);
            if ($none !== 0) {
                $leaks[] = "$name: $none linha(s) visíveis sem escritório no contexto";
            }
        }
        $this->assertGreaterThan(0, $foreignRows, 'sonda vazia: nenhuma linha de outro escritório no banco');
        $this->assertSame([], $leaks);

        // Escrita: UPDATE e DELETE de linhas de B, com o contexto de A, não alcançam nada. Tudo numa transação desfeita,
        // para que uma falha de RLS não apague dados de outros testes.
        $writes = [];
        Ctx::runAsTenant($a->id, function () use ($tables, $b, &$writes) {
            Db::app()->beginTransaction();
            try {
                foreach ($tables as $name => $t) {
                    if ($t->can_update) {
                        $n = Db::app()->update(sprintf('UPDATE "%s" SET "tenantId" = "tenantId" WHERE "tenantId" = ?', $name), [$b->id]);
                        $n === 0 || $writes[] = "UPDATE $name: $n";
                    }
                    if ($t->can_delete) {
                        Db::app()->statement('SAVEPOINT rls_probe');
                        try {
                            $n = Db::app()->delete(sprintf('DELETE FROM "%s" WHERE "tenantId" = ?', $name), [$b->id]);
                            $n === 0 || $writes[] = "DELETE $name: $n";
                        } finally {
                            Db::app()->statement('ROLLBACK TO SAVEPOINT rls_probe');
                        }
                    }
                }
            } finally {
                Db::app()->rollBack();
            }
        });
        $this->assertSame([], $writes);
        $this->assertSame(1, Contact::admin()->where('tenantId', $b->id)->count());
    }
}
