<?php

namespace App\Modules\Superadmin;

use App\Core\Database\DatabaseControl;
use App\Core\Errors\Errors;
use Illuminate\Database\Connection;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Str;
use Throwable;

/** Teste e comparação de conexões (database-probe.ts). */
class DatabaseProbe
{
    public static function identifier(string $name): string
    {
        return '"'.str_replace('"', '""', $name).'"';
    }

    /** @return list<string> */
    public static function publicTables(Connection $db): array
    {
        return array_map(static fn ($r) => $r->name, $db->select("SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename"));
    }

    /** Não inclui valores de conexão nem a mensagem original do driver em respostas e logs. */
    public static function databaseConnectionError(Throwable $error): string
    {
        $message = $error->getMessage();
        if (preg_match('/password authentication failed|28P01/i', $message)) {
            return 'Usuário ou senha não aceitos pelo banco.';
        }
        if (preg_match('/database ".*" does not exist|3D000/i', $message)) {
            return 'O banco informado não existe neste servidor.';
        }
        if (preg_match('/SSL|certificate|TLS/i', $message)) {
            return 'Não foi possível validar a conexão TLS. Confira o certificado e o endereço do servidor.';
        }
        if (preg_match('/permission denied for database|42501/i', $message)) {
            return 'O usuário não tem acesso ao banco informado.';
        }

        return 'Não foi possível conectar. Confira endereço, porta, credenciais, certificado e liberação de rede.';
    }

    /** @param array<string, mixed> $c */
    public function client(array $c, string $role): Connection
    {
        return self::named(DatabaseControl::connectionConfig($c, $role, DatabaseControl::certificatePath($c)), $role);
    }

    /** @param array<string, mixed> $config */
    private static function named(array $config, string $role): Connection
    {
        $name = 'probe_'.$role.'_'.Str::random(8);
        config(["database.connections.$name" => $config]);

        return Database::connection($name);
    }

    public static function close(?Connection $db): void
    {
        if ($db) {
            $name = $db->getName();
            Database::purge($name);
            config(["database.connections.$name" => null]);
        }
    }

    /** @param array<string, mixed> $c @return array<string, mixed> */
    public function test(array $c): array
    {
        $checks = [];
        $add = static function (string $key, string $label, bool $ok, string $message) use (&$checks) {
            $checks[] = ['key' => $key, 'label' => $label, 'ok' => $ok, 'message' => $message];
        };
        $result = ['testedAt' => Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'connected' => false, 'ready' => false, 'empty' => false, 'version' => null, 'checks' => []];
        if (empty($c['appPassword']) || empty($c['adminPassword'])) {
            $add('credentials', 'Credenciais cadastradas', false, 'Cadastre as senhas da aplicação e da administração antes de testar a conexão.');
            $result['checks'] = $checks;

            return $result;
        }
        $app = $admin = $owner = null;
        try {
            $admin = $this->client($c, 'admin');
            $info = $admin->selectOne("SELECT current_setting('server_version') AS version, current_setting('transaction_read_only') AS readonly, coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()), false) AS tls");
            $result['connected'] = true;
            $result['version'] = $info->version;
            $tls = (bool) $info->tls;
            $add('connection', 'Conexão administrativa', true, 'Credenciais administrativas aceitas.');
            $add('postgres', 'Motor PostgreSQL', (int) $info->version >= 14, "PostgreSQL {$info->version}. A instalação requer PostgreSQL 14 ou superior.");
            $add('writable', 'Banco permite gravações', $info->readonly === 'off', $info->readonly === 'off' ? 'Destino aceita gravações.' : 'Este endereço aponta para um banco somente de leitura. Use o endpoint de escrita.');
            $add('tls', 'Proteção da conexão', $c['sslMode'] === 'disable' ? $c['engine'] === 'POSTGRES' : $tls, $tls ? 'Conexão criptografada.' : ($c['sslMode'] === 'disable' ? 'TLS desativado para este PostgreSQL.' : 'TLS é obrigatório para esta conexão.'));
            $tables = self::publicTables($admin);
            $result['empty'] = $tables === [];
            $app = $this->client($c, 'app');
            $role = $app->selectOne("SELECT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR
                pg_has_role(current_user, (SELECT oid FROM pg_roles WHERE rolname=?), 'MEMBER') OR
                EXISTS (SELECT 1 FROM pg_roles other WHERE (other.rolsuper OR other.rolbypassrls) AND pg_has_role(current_user,other.oid,'MEMBER')) OR
                EXISTS (SELECT 1 FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relkind IN ('r','p') AND pg_has_role(current_user,t.relowner,'MEMBER')))
                AS unsafe FROM pg_roles r WHERE r.rolname=current_user", [$c['adminUser']]);
            $add('app', 'Credenciais da aplicação', true, 'Credenciais da aplicação aceitas.');
            $add('roles', 'Isolamento entre escritórios', ! $role->unsafe, $role->unsafe ? 'O usuário da aplicação tem privilégios excessivos ou é proprietário de tabelas. Use um usuário restrito, separado do administrador.' : 'O usuário da aplicação não pode ignorar as regras de isolamento.');
            if (! $result['empty']) {
                $exists = ! array_diff(['InstallationState', 'User', 'Tenant', 'Session', 'GlobalSetting', '_prisma_migrations'], $tables);
                $add('schema', 'Estrutura da instalação', $exists, $exists ? 'Estrutura Orvya encontrada. Os dados serão comparados antes da troca.' : 'O destino contém tabelas, mas não possui a estrutura desta instalação.');
                if ($exists) {
                    $updates = (int) $admin->selectOne('SELECT count(*)::int AS count FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL')->count;
                    $add('updates', 'Atualizações da estrutura', $updates === 0, $updates ? 'Existem atualizações interrompidas ou em andamento. Conclua a manutenção da estrutura antes de usar o destino.' : 'Nenhuma atualização interrompida foi encontrada.');
                    $disabled = $admin->select("SELECT t.relname AS name FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
                        WHERE n.nspname='public' AND t.relkind IN ('r','p') AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=t.oid AND a.attname='tenantId' AND NOT a.attisdropped)
                        AND has_table_privilege(?,t.oid,'SELECT,INSERT,UPDATE,DELETE')
                        AND t.relname NOT IN ('Session','AuditLog','PlatformInvoice','Subscription','WebhookEvent','ReconciliationItem','OutboundMessage','Holiday','StakeholderRole')
                        AND (NOT t.relrowsecurity OR NOT t.relforcerowsecurity)", [$c['appUser']]);
                    $add('rls', 'Políticas de proteção dos dados', $disabled === [], $disabled ? 'Há tabelas sem proteção obrigatória por escritório. A troca está bloqueada.' : 'Proteção por escritório está ativada.');
                    if (! $admin->selectOne('SELECT id FROM "InstallationState" WHERE id = 1')) {
                        throw new \RuntimeException('InstallationState ausente');
                    }
                    $app->select('SELECT id FROM public."Contact" LIMIT 0');
                }
            } else {
                $add('schema', 'Destino vazio', true, 'Pode receber uma cópia dos dados da instalação.');
            }
            if (! empty($c['ownerUser']) && ! empty($c['ownerPassword'])) {
                try {
                    $owner = $this->client($c, 'owner');
                    $allowed = (bool) $owner->selectOne("SELECT (has_database_privilege(current_user,current_database(),'CREATE') AND has_schema_privilege(current_user,'public','CREATE')) AS allowed")->allowed;
                    $add('owner', 'Credencial de manutenção', $allowed, $allowed ? 'Acesso de manutenção aceito para preparar a estrutura do destino.' : 'O acesso de manutenção não pode criar a estrutura neste banco. Confira as permissões.');
                } catch (Throwable $e) {
                    $add('owner', 'Credencial de manutenção', false, self::databaseConnectionError($e));
                }
            }
            $result['ready'] = ! array_filter($checks, static fn ($x) => ! $x['ok']) && ! $result['empty'];
        } catch (Throwable $e) {
            $add('credentials', 'Conexão e permissões', false, self::databaseConnectionError($e));
        } finally {
            self::close($app);
            self::close($admin);
            self::close($owner);
        }
        $result['checks'] = $checks;

        return $result;
    }

    /** Exige mesma instalação, migrations, estrutura, políticas e conteúdo antes da ativação. */
    public static function verifyDatabaseCopy(Connection $source, Connection $target, ?array $targetUsers = null, ?callable $checkDeadline = null): void
    {
        $checkDeadline ??= static fn () => null;
        $checkDeadline();
        $state = static fn (Connection $db) => $db->selectOne('SELECT "completedAt", "firstSuperAdminId" FROM "InstallationState" WHERE id = 1');
        $before = $state($source);
        $after = $state($target);
        if (! $before?->completedAt || ! $after?->completedAt || $before->firstSuperAdminId !== $after->firstSuperAdminId || $before->completedAt !== $after->completedAt) {
            throw Errors::rule('DATABASE_INSTALLATION_MISMATCH', 'O destino não contém uma cópia desta instalação. Copie os dados antes de trocar o banco.');
        }
        $reads = [
            'SELECT migration_name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
            "SELECT t.relname, a.attname, format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull, t.relrowsecurity, t.relforcerowsecurity FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid WHERE n.nspname='public' AND t.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY t.relname,a.attnum",
            "SELECT tablename,policyname,permissive,roles::text,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' ORDER BY tablename,policyname",
            "SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname",
            "SELECT t.relname,c.conname,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' ORDER BY t.relname,c.conname",
            "SELECT t.relname,g.tgname,pg_get_triggerdef(g.oid) AS definition FROM pg_trigger g JOIN pg_class t ON t.oid=g.tgrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND NOT g.tgisinternal ORDER BY t.relname,g.tgname",
            "SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS args,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind IN ('f','p') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') ORDER BY p.proname,args",
        ];
        foreach ($reads as $sql) {
            $checkDeadline();
            if (json_encode($source->select($sql)) !== json_encode($target->select($sql))) {
                throw Errors::rule('DATABASE_SCHEMA_MISMATCH', 'A estrutura, as atualizações ou as regras de segurança do destino diferem da origem.');
            }
        }
        if ($targetUsers) {
            $privileges = "SELECT t.relname, has_table_privilege(?,t.oid,'SELECT') AS can_select,has_table_privilege(?,t.oid,'INSERT') AS can_insert, has_table_privilege(?,t.oid,'UPDATE') AS can_update,has_table_privilege(?,t.oid,'DELETE') AS can_delete FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relkind IN ('r','p') ORDER BY t.relname";
            $sequencePrivileges = "SELECT t.relname, has_sequence_privilege(?,t.oid,'SELECT') AS can_select,has_sequence_privilege(?,t.oid,'USAGE') AS can_use, has_sequence_privilege(?,t.oid,'UPDATE') AS can_update FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relkind='S' ORDER BY t.relname";
            foreach (['app' => 'pgsql', 'admin' => 'admin'] as $role => $connection) {
                $sourceUser = config("database.connections.$connection.username");
                if (json_encode($source->select($privileges, array_fill(0, 4, $sourceUser))) !== json_encode($target->select($privileges, array_fill(0, 4, $targetUsers[$role])))) {
                    throw Errors::rule('DATABASE_PRIVILEGES_MISMATCH', 'Os usuários do destino têm permissões diferentes das exigidas pela instalação. Confira as concessões de acesso.');
                }
                if (json_encode($source->select($sequencePrivileges, array_fill(0, 3, $sourceUser))) !== json_encode($target->select($sequencePrivileges, array_fill(0, 3, $targetUsers[$role])))) {
                    throw Errors::rule('DATABASE_PRIVILEGES_MISMATCH', 'As permissões dos contadores internos do destino diferem da origem. Confira as concessões de acesso.');
                }
            }
        }
        $sequences = "SELECT sequencename,last_value::text,increment_by::text,min_value::text,max_value::text,cycle FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename";
        if (json_encode($source->select($sequences)) !== json_encode($target->select($sequences))) {
            throw Errors::rule('DATABASE_SEQUENCE_MISMATCH', 'Os contadores internos do destino diferem da origem. Prepare uma cópia completa antes de ativar.');
        }
        foreach (self::publicTables($source) as $table) {
            $checkDeadline();
            if (in_array($table, ['Session', 'AuditLog', '_prisma_migrations'], true)) {
                continue;
            }
            $sql = "SELECT count(*)::text AS count, coalesce(sum(('x'||substr(md5(to_jsonb(t)::text),1,16))::bit(64)::bigint::numeric),0)::text AS a, coalesce(sum(('x'||substr(md5(to_jsonb(t)::text),17,16))::bit(64)::bigint::numeric),0)::text AS b FROM public.".self::identifier($table).' t';
            if (json_encode($source->select($sql)) !== json_encode($target->select($sql))) {
                throw Errors::rule('DATABASE_DATA_MISMATCH', "A cópia está incompleta ou desatualizada ($table). Faça uma nova migração antes de trocar o banco.");
            }
        }
    }
}
