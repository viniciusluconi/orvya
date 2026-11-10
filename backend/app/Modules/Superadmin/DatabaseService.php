<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Database\DatabaseControl;
use App\Core\Database\DatabaseRuntime;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Support\Network;
use App\Models\Session;
use Illuminate\Database\Connection;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/** Cadastro de conexões e troca de banco; não cria, altera ou exclui instâncias na conta AWS. */
class DatabaseService
{
    /** Carga sem a linha `SET transaction_timeout`, inexistente antes do PostgreSQL 17. */
    public const RESTORE_DUMP_SCRIPT = 'set -o pipefail; pg_restore --no-owner --no-acl --file=- "$1" | sed \'1,60{/^SET transaction_timeout = 0;$/d}\' | psql -X -q -v ON_ERROR_STOP=1 --single-transaction';

    /** Prazo para os processos confirmarem a troca antes de liberar a saída manual. */
    public const SWITCH_DEADLINE_MS = 900000;

    private const TOOL_TIMEOUT_S = 3000;

    private const TRANSFER_TIMEOUT_S = 3300;

    public function __construct(
        private AuditService $audit,
        private JobsService $jobs,
        private RateLimitService $rate,
        private DatabaseProbe $probe,
        private DatabaseRuntime $runtime,
    ) {}

    private static function now(): string
    {
        return Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z');
    }

    private static function running(array $s): bool
    {
        return ! empty($s['operation']) && ! in_array($s['operation']['status'], ['DONE', 'FAILED'], true);
    }

    private static function runtimeConfig(string $name = 'pgsql'): array
    {
        return config("database.connections.$name");
    }

    private static function sameDatabase(array $c): bool
    {
        $u = self::runtimeConfig();

        return $c['host'] === strtolower((string) $u['host']) && (int) $c['port'] === (int) ($u['port'] ?: 5432) && $c['database'] === $u['database'];
    }

    public static function connectionView(array $c, bool $active): array
    {
        return [
            'id' => $c['id'], 'name' => $c['name'], 'engine' => $c['engine'], 'host' => $c['host'], 'port' => $c['port'], 'database' => $c['database'],
            'sslMode' => $c['sslMode'], 'appUser' => $c['appUser'], 'adminUser' => $c['adminUser'], 'ownerUser' => $c['ownerUser'] ?? null,
            'hasAppPassword' => ! empty($c['appPassword']), 'hasAdminPassword' => ! empty($c['adminPassword']), 'hasOwnerPassword' => ! empty($c['ownerPassword']),
            'hasCaCertificate' => ! empty($c['caCertificate']), 'active' => $active, 'updatedAt' => $c['updatedAt'], 'lastTest' => $c['lastTest'] ?? null,
        ];
    }

    private function idle(array $s): void
    {
        if (self::running($s)) {
            throw Errors::conflict('DATABASE_BUSY', 'Aguarde a operação de banco de dados terminar antes de alterar as conexões.');
        }
    }

    private static function &get(array &$s, string $id): array
    {
        foreach ($s['connections'] as &$c) {
            if ($c['id'] === $id) {
                return $c;
            }
        }
        throw Errors::notFound('Conexão não encontrada.');
    }

    private function active(array $s, array $c): bool
    {
        return self::sameDatabase($c) || ($s['selection']['connection']['id'] ?? null) === $c['id'];
    }

    public function overview(): array
    {
        $s = DatabaseControl::read();
        $u = self::runtimeConfig();
        $current = collect($s['connections'])->first(static fn ($c) => self::sameDatabase($c));
        $selected = ($s['selection']['revision'] ?? null) === DatabaseControl::revision() ? $s['selection']['connection'] : null;
        $members = $this->runtime->members();
        $persistent = (bool) config('orvya.database_control_dir');
        $worker = (bool) array_filter($members, static fn ($m) => $m['role'] === 'worker' && $m['revision'] === DatabaseControl::revision());
        $paused = $this->jobs->isPaused();
        $tools = $this->toolsAvailable();
        $reason = ! $persistent ? 'A troca requer um diretório persistente compartilhado entre a API e os serviços em segundo plano. A equipe responsável pela instalação deve configurar DATABASE_CONTROL_DIR.'
            : (! $worker ? 'O serviço em segundo plano precisa estar conectado para executar uma migração ou troca.'
                : ($paused && ! self::running($s) ? 'O processamento em segundo plano está pausado. Aguarde a recuperação do serviço ou peça à equipe responsável pela instalação para retomar a fila.' : null));

        return [
            'current' => [
                'name' => $selected['name'] ?? $current['name'] ?? 'Banco da instalação', 'host' => $u['host'], 'port' => (int) ($u['port'] ?: 5432), 'database' => $u['database'],
                'engine' => $selected['engine'] ?? $current['engine'] ?? (preg_match('/\.rds\.amazonaws\.com(?:\.cn)?$/D', (string) $u['host']) ? 'RDS_POSTGRES' : 'POSTGRES'),
                'sslMode' => $selected['sslMode'] ?? ($u['sslmode'] ?? 'prefer'), 'connectionId' => $selected['id'] ?? $current['id'] ?? null,
            ],
            'connections' => array_map(static fn ($c) => self::connectionView($c, self::sameDatabase($c)), $s['connections']),
            'operation' => ! empty($s['operation']) ? self::operationView($s['operation']) : null,
            'capabilities' => ['persistentControl' => $persistent, 'canTransfer' => ! $reason, 'canCopy' => ! $reason && $tools && ! empty(self::runtimeConfig('owner')['password']), 'reason' => $reason],
        ];
    }

    private static function operationView(array $o): array
    {
        $view = array_intersect_key($o, array_flip(['id', 'targetId', 'targetName', 'mode', 'status', 'message', 'startedAt']));
        if (! empty($o['finishedAt'])) {
            $view['finishedAt'] = $o['finishedAt'];
        }

        return $view;
    }

    public function save(array $input, ?string $id = null): array
    {
        return DatabaseControl::update(function (array &$s) use ($input, $id) {
            $this->idle($s);
            $old = $id ? self::get($s, $id) : null;
            if (! $id && count($s['connections']) >= 100) {
                throw Errors::rule('DATABASE_CONNECTION_LIMIT', 'O limite é de 100 conexões cadastradas.');
            }
            $changedHost = $old && ($old['host'] !== $input['host'] || (int) $old['port'] !== (int) $input['port'] || $old['database'] !== $input['database']);
            if ($old && $changedHost && $this->active($s, $old)) {
                throw Errors::conflict('DATABASE_ACTIVE_PROTECTED', 'Para trocar o servidor ou banco em uso, cadastre uma nova conexão de destino.');
            }
            $c = array_merge($input, ['id' => $old['id'] ?? (string) Str::uuid(), 'updatedAt' => self::now(), 'lastTest' => null]);
            if (! array_key_exists('caCertificate', $input) && isset($old['caCertificate'])) {
                $c['caCertificate'] = $old['caCertificate'];
            }
            foreach (['app', 'admin', 'owner'] as $role) {
                $key = "{$role}Password";
                $keep = ! $changedHost && $old && ($old["{$role}User"] ?? null) === ($input["{$role}User"] ?? null) ? ($old[$key] ?? null) : null;
                $value = ! empty($input[$key]) ? $input[$key] : $keep;
                if ($value === null) {
                    unset($c[$key]);
                } else {
                    $c[$key] = $value;
                }
            }
            if (empty($c['ownerUser'])) {
                unset($c['ownerPassword']);
            }
            foreach ($s['connections'] as $other) {
                if ($other['id'] !== $c['id'] && mb_strtolower($other['name']) === mb_strtolower($c['name'])) {
                    throw Errors::field('name', 'Já existe uma conexão com este nome.');
                }
            }
            if (! empty($c['caCertificate'])) {
                DatabaseControl::certificatePath($c);
            }
            $this->audit->log(array_filter(['action' => $old ? 'database.connection.update' : 'database.connection.create', 'entity' => 'DatabaseConnection', 'entityId' => $c['id'], 'before' => $old ? self::connectionView($old, $this->active($s, $old)) : null, 'after' => self::connectionView($c, $this->active($s, $c))], static fn ($v) => $v !== null) + ['tenantId' => null]);
            if ($old) {
                foreach ($s['connections'] as $i => $existing) {
                    if ($existing['id'] === $id) {
                        $s['connections'][$i] = $c;
                    }
                }
            } else {
                $s['connections'][] = $c;
            }

            return self::connectionView($c, self::sameDatabase($c));
        });
    }

    public function remove(string $id): array
    {
        DatabaseControl::update(function (array &$s) use ($id) {
            $this->idle($s);
            $c = self::get($s, $id);
            if ($this->active($s, $c)) {
                throw Errors::conflict('DATABASE_ACTIVE_PROTECTED', 'Esta conexão está em uso ou selecionada para ativação. Troque o banco antes de remover seu cadastro.');
            }
            $this->audit->log(['action' => 'database.connection.delete', 'entity' => 'DatabaseConnection', 'entityId' => $id, 'before' => self::connectionView($c, false), 'tenantId' => null]);
            $s['connections'] = array_values(array_filter($s['connections'], static fn ($x) => $x['id'] !== $id));
        });

        return ['removed' => true];
    }

    /** @param list<string> $roles */
    public function removeCredentials(string $id, array $roles): array
    {
        return DatabaseControl::update(function (array &$s) use ($id, $roles) {
            $this->idle($s);
            $c = &self::get($s, $id);
            if ($this->active($s, $c)) {
                throw Errors::conflict('DATABASE_ACTIVE_PROTECTED', 'Não é possível remover credenciais de uma conexão em uso. Troque o banco primeiro.');
            }
            $before = self::connectionView($c, false);
            foreach ($roles as $role) {
                unset($c["{$role}Password"]);
            }
            $c['lastTest'] = null;
            $c['updatedAt'] = self::now();
            $this->audit->log(['action' => 'database.credentials.remove', 'entity' => 'DatabaseConnection', 'entityId' => $id, 'before' => $before, 'after' => self::connectionView($c, false), 'tenantId' => null]);

            return self::connectionView($c, false);
        });
    }

    public function test(string $id): array
    {
        $this->rate->hit('database:test:'.Ctx::get()->userId, 10, 60);
        $s = DatabaseControl::read();
        $this->idle($s);
        $c = self::get($s, $id);
        $result = $this->probe->test($c);
        DatabaseControl::update(function (array &$next) use ($id, $c, $result) {
            $this->idle($next);
            $current = &self::get($next, $id);
            if ($current['updatedAt'] !== $c['updatedAt']) {
                throw Errors::conflict('DATABASE_CHANGED', 'A conexão foi alterada durante o teste. Teste novamente.');
            }
            $current['lastTest'] = $result;
            $this->audit->log(['action' => 'database.connection.test', 'entity' => 'DatabaseConnection', 'entityId' => $id, 'after' => ['connected' => $result['connected'], 'ready' => $result['ready']], 'tenantId' => null]);
        });

        return $result;
    }

    public function transfer(string $id, array $input): array
    {
        $overview = $this->overview();
        if (! $overview['capabilities']['canTransfer']) {
            throw Errors::rule('DATABASE_RUNTIME_NOT_READY', $overview['capabilities']['reason']);
        }
        if ($input['mode'] === 'COPY_AND_SWITCH' && ! $overview['capabilities']['canCopy']) {
            throw Errors::rule('DATABASE_COPY_UNAVAILABLE', 'A cópia requer as ferramentas PostgreSQL e a credencial de manutenção da origem.');
        }
        if ($this->jobs->isPaused()) {
            throw Errors::conflict('DATABASE_QUEUE_PAUSED', 'O processamento em segundo plano está pausado. Retome a fila antes de iniciar a transferência.');
        }
        $op = DatabaseControl::update(function (array &$s) use ($id, $input) {
            $this->idle($s);
            $c = self::get($s, $id);
            if ($input['confirmName'] !== $c['name']) {
                throw Errors::field('confirmName', 'Digite o nome da conexão de destino para confirmar.');
            }
            if ($input['mode'] === 'COPY_AND_SWITCH' && self::sameDatabase($c)) {
                throw Errors::conflict('DATABASE_ALREADY_ACTIVE', 'Escolha outro banco para copiar os dados.');
            }
            if (empty($c['appPassword']) || empty($c['adminPassword'])) {
                throw Errors::rule('DATABASE_CREDENTIALS_MISSING', 'Preencha as senhas da aplicação e da administração.');
            }
            if (empty($c['ownerUser']) || empty($c['ownerPassword'])) {
                throw Errors::rule('DATABASE_OWNER_REQUIRED', 'Informe a credencial de manutenção do destino: ela aplica as atualizações do banco a cada publicação.');
            }
            $operation = ['id' => (string) Str::uuid(), 'targetId' => $id, 'targetName' => $c['name'], 'mode' => $input['mode'], 'status' => 'QUEUED', 'message' => 'Aguardando o serviço em segundo plano iniciar a operação.', 'startedAt' => self::now()];
            $this->audit->log(['action' => 'database.transfer.request', 'entity' => 'DatabaseConnection', 'entityId' => $id, 'after' => $operation, 'tenantId' => null]);
            $s['operation'] = array_merge($operation, ['queueWasPaused' => false, 'actorId' => Ctx::get()->userId, 'actorSessionId' => Ctx::get()->sessionId]);

            return $operation;
        });
        try {
            $this->jobs->enqueue('database.transfer', ['operationId' => $op['id']], ['attempts' => 1, 'jobId' => "database-{$op['id']}", 'timeout' => self::TRANSFER_TIMEOUT_S + 300]);
        } catch (Throwable) {
            $this->progress($op['id'], 'FAILED', 'Não foi possível agendar a operação. Nenhum banco foi alterado.');
            throw Errors::upstream('O serviço em segundo plano está indisponível. Tente novamente.');
        }

        return $op;
    }

    private function toolsAvailable(): bool
    {
        foreach (['pg_dump', 'pg_restore', 'psql'] as $tool) {
            try {
                if (! Process::timeout(3)->run([$tool, '--version'])->successful()) {
                    return false;
                }
            } catch (Throwable) {
                return false;
            }
        }

        return true;
    }

    private function progress(string $id, string $status, string $message): void
    {
        DatabaseControl::update(static function (array &$s) use ($id, $status, $message) {
            if (($s['operation']['id'] ?? null) !== $id) {
                throw Errors::conflict('DATABASE_OPERATION_CHANGED', 'A operação de banco foi alterada.');
            }
            $s['operation']['status'] = $status;
            $s['operation']['message'] = $message;
            if ($status === 'FAILED') {
                $s['operation']['finishedAt'] = self::now();
                $s['operation']['resumeQueue'] = ! empty($s['operation']['maintenance']) && empty($s['operation']['queueWasPaused']);
                $s['operation']['maintenance'] = false;
            }
        });
    }

    private function drain(string $id): void
    {
        $deadline = microtime(true) + 60;
        while (microtime(true) < $deadline) {
            // O próprio worker está ocupado neste job: confirma presença aqui para constar da barreira.
            $this->runtime->heartbeat('worker');
            $members = $this->runtime->members();
            $ready = $members && ! array_filter($members, static fn ($m) => $m['operationId'] !== $id || $m['requests'] !== 0);
            if ($ready && $this->jobs->counts()['active'] <= 1) {
                return;
            }
            usleep(500_000);
        }
        throw Errors::conflict('DATABASE_DRAIN_TIMEOUT', 'Existem tarefas ou acessos em andamento. Aguarde e tente novamente.');
    }

    /** Handler do job `database.transfer`. */
    public function runTransfer(string $id): void
    {
        $state = DatabaseControl::read();
        if (($state['operation']['id'] ?? null) !== $id || $state['operation']['status'] !== 'QUEUED') {
            throw Errors::conflict('DATABASE_OPERATION_CHANGED', 'Esta operação não está mais disponível.');
        }
        $mode = $state['operation']['mode'];
        $target = self::get($state, $state['operation']['targetId']);
        $queueWasPaused = $this->jobs->isPaused();
        $members = $this->runtime->members();
        $switched = false;
        $dest = null;
        $timedOut = false;
        $deadline = microtime(true) + self::TRANSFER_TIMEOUT_S;
        $checkDeadline = static function () use ($deadline, &$timedOut) {
            if (microtime(true) >= $deadline) {
                $timedOut = true;
                throw new RuntimeException('Tempo limite da transferência.');
            }
        };
        try {
            $test = $this->probe->test($target);
            if (! $test['connected'] || array_filter($test['checks'], static fn ($c) => ! $c['ok'])) {
                throw Errors::rule('DATABASE_CHECK_FAILED', 'O destino não passou na verificação. Teste a conexão e corrija os itens indicados.');
            }
            if ($mode === 'COPY_AND_SWITCH' && ! $test['empty']) {
                throw Errors::rule('DATABASE_TARGET_NOT_EMPTY', 'A cópia exige um banco vazio. Nenhum dado existente será sobrescrito.');
            }
            if ($mode === 'SWITCH' && ! $test['ready']) {
                throw Errors::rule('DATABASE_COPY_REQUIRED', 'O destino precisa conter uma cópia válida desta instalação.');
            }
            // Pausa antes de gravar a manutenção: se a gravação falhar, o catch retoma a fila.
            $this->jobs->pause();
            $requiredRoles = array_values(array_unique(array_filter(array_column($members, 'role'), static fn ($r) => $r !== 'cli')));
            $runnerId = $this->runtime->id();
            DatabaseControl::update(static function (array &$s) use ($id, $runnerId, $queueWasPaused, $requiredRoles) {
                if (($s['operation']['id'] ?? null) !== $id || $s['operation']['status'] !== 'QUEUED') {
                    throw Errors::conflict('DATABASE_OPERATION_CHANGED', 'Operação alterada.');
                }
                $s['operation'] = array_merge($s['operation'], ['status' => 'DRAINING', 'message' => 'Pausando acessos e aguardando as tarefas em andamento.', 'maintenance' => true, 'runnerId' => $runnerId, 'queueWasPaused' => $queueWasPaused, 'requiredRoles' => $requiredRoles]);
            });
            $this->drain($id);
            $this->progress($id, $mode === 'COPY_AND_SWITCH' ? 'COPYING' : 'VALIDATING', 'Preparando a validação e protegendo os dados de origem.');
            $dest = $this->probe->client($target, 'admin');
            $owner = Db::owner();
            $identity = 'SELECT current_database() AS name,inet_server_addr()::text AS host,inet_server_port() AS port';
            if (json_encode(Db::admin()->select($identity)) !== json_encode($owner->select($identity))) {
                throw Errors::rule('DATABASE_SOURCE_CREDENTIAL_MISMATCH', 'A credencial de manutenção da origem aponta para outro banco ou servidor. Confira a configuração da instalação.');
            }
            $owner->transaction(function () use ($owner, $id, $mode, &$target, $dest, $state, &$switched, $checkDeadline) {
                $owner->statement("SET LOCAL lock_timeout = '5s'");
                $tables = array_values(array_diff(DatabaseProbe::publicTables(Db::admin()), ['Session', 'AuditLog']));
                if ($tables) {
                    // SHARE permite pg_dump, mas impede gravações tardias em dados de negócio.
                    $owner->statement('LOCK TABLE '.implode(',', array_map(static fn ($t) => 'public.'.DatabaseProbe::identifier($t), $tables)).' IN SHARE MODE');
                }
                if ($mode === 'COPY_AND_SWITCH') {
                    $this->progress($id, 'COPYING', 'Copiando os dados para o destino. O banco de origem permanece intacto.');
                    $this->copyDatabase($target);
                }
                $this->progress($id, 'VALIDATING', 'Comparando os dados e conferindo a segurança da nova conexão.');
                $ready = $this->probe->test($target);
                if (! $ready['ready']) {
                    throw Errors::rule('DATABASE_CHECK_FAILED', 'A cópia não passou na verificação de estrutura e permissões. A origem foi mantida.');
                }
                DatabaseProbe::verifyDatabaseCopy(Db::admin(), $dest, ['app' => $target['appUser'], 'admin' => $target['adminUser']], $checkDeadline);
                $checkDeadline();
                $target['lastTest'] = $ready;
                $same = self::sameDatabase($target);
                if (! $same) {
                    $this->resetSessions($dest, $state['operation'], $id, $target['id']);
                }
                $activate = ['action' => 'database.transfer.activate', 'entity' => 'DatabaseConnection', 'entityId' => $target['id'], 'after' => ['operationId' => $id, 'mode' => $mode], 'tenantId' => null];
                $this->audit->log($activate);
                if (! $same) {
                    $this->audit->log($activate, $dest->getName());
                }
                $this->runtime->markManaged();
                $checkDeadline();
                DatabaseControl::update(function (array &$s) use ($id, $target, $ready, &$switched) {
                    if (($s['operation']['id'] ?? null) !== $id || $s['operation']['status'] !== 'VALIDATING') {
                        throw Errors::conflict('DATABASE_OPERATION_CHANGED', 'Operação alterada.');
                    }
                    self::setLastTest($s, $target['id'], $ready);
                    $s['operation']['previousSelection'] = $s['selection'] ?? null;
                    $s['operation']['switchingAt'] = self::now();
                    $s['selection'] = ['revision' => (string) Str::uuid(), 'connection' => $target];
                    $s['operation']['status'] = 'SWITCHING';
                    $s['operation']['message'] = 'Reconectando a API e os serviços em segundo plano ao novo banco.';
                    $switched = true;
                });
            });
        } catch (Throwable $e) {
            if (! $switched) {
                $message = $timedOut ? 'O tempo limite da transferência foi atingido. A origem foi mantida. Prepare uma cópia externa e valide o destino antes de tentar novamente.' : ($e instanceof AppError ? $e->getMessage() : 'A operação falhou. A conexão de origem foi mantida. Confira as permissões de manutenção, os certificados e as ferramentas PostgreSQL.');
                $this->progress($id, 'FAILED', $message);
                if (! $queueWasPaused) {
                    $this->jobs->resume();
                }
                $this->audit->log(['action' => 'database.transfer.failed', 'entity' => 'DatabaseConnection', 'entityId' => $target['id'], 'after' => ['operationId' => $id, 'message' => $message], 'tenantId' => null]);
            }
            // Nunca colocar mensagens do driver (com URLs e segredos) em failedReason da fila.
            throw new RuntimeException('A operação de banco não foi concluída. Consulte Banco de dados no painel.');
        } finally {
            DatabaseProbe::close($dest);
        }
    }

    private static function setLastTest(array &$s, string $targetId, array $ready): void
    {
        $c = &self::get($s, $targetId);
        $c['lastTest'] = $ready;
    }

    /** Uma cópia preparada não pode reativar tokens revogados: conserva só a sessão atual do operador. */
    private function resetSessions(Connection $dest, array $operation, string $id, string $targetId): void
    {
        $actor = ! empty($operation['actorSessionId']) ? Session::admin()->find($operation['actorSessionId']) : null;
        $now = Carbon::now();
        $dest->transaction(function () use ($dest, $actor, $operation, $id, $targetId, $now) {
            $dest->table('Session')->update(['revokedAt' => $now]);
            if ($actor && $actor->userId === ($operation['actorId'] ?? null) && ! $actor->revokedAt && $actor->expiresAt->gt($now) && $actor->absoluteExpiresAt->gt($now)) {
                $row = $actor->getAttributes();
                Session::upsertOne(['id' => $actor->id], $row, $row, $dest->getName());
            }
            $this->audit->log(['action' => 'database.sessions.reset', 'entity' => 'DatabaseConnection', 'entityId' => $targetId, 'after' => ['operationId' => $id], 'tenantId' => null], $dest->getName());
        });
    }

    /**
     * Fora de produção, `pg_dump`/`pg_restore` só aceitam servidores locais ou da rede interna:
     * homologação e testes não podem ler nem gravar em um banco real por engano.
     *
     * @param array<string, mixed> $target
     */
    public static function assertCopyAllowed(array $target): void
    {
        if (config('orvya.node_env') === 'production') {
            return;
        }
        foreach ([(string) self::runtimeConfig('owner')['host'], (string) $target['host']] as $host) {
            $resolved = filter_var($host, FILTER_VALIDATE_IP) ? $host : gethostbyname($host);
            $local = ! str_contains($host, '.') || (filter_var($resolved, FILTER_VALIDATE_IP) && Network::isInternalAddress($resolved));
            if (! $local || preg_match('/\.rds\.amazonaws\.com(?:\.cn)?$/iD', $host)) {
                throw Errors::rule('DATABASE_COPY_BLOCKED', 'Fora do ambiente de produção a cópia só pode usar bancos locais.');
            }
        }
    }

    /** @return array<string, string> */
    private static function pgEnv(array $config, string $sslMode): array
    {
        return array_filter([
            'PGHOST' => (string) $config['host'], 'PGPORT' => (string) ($config['port'] ?: 5432), 'PGDATABASE' => (string) $config['database'],
            'PGUSER' => (string) $config['username'], 'PGPASSWORD' => (string) $config['password'], 'PGCONNECT_TIMEOUT' => '10', 'PGSSLMODE' => $sslMode,
            'PGSSLROOTCERT' => (string) ($config['sslrootcert'] ?? ''),
        ], static fn ($v) => $v !== '');
    }

    /** pg_dump e pg_restore recebem senhas por ambiente, nunca pela linha de comando. */
    private function copyDatabase(array $target): void
    {
        self::assertCopyAllowed($target);
        $dir = sys_get_temp_dir().'/orvya-database-'.Str::random(12);
        mkdir($dir, 0700, true);
        $dump = "$dir/transfer.dump";
        $targetOwner = $this->probe->client($target, 'owner');
        try {
            if (DatabaseProbe::publicTables($targetOwner)) {
                throw Errors::rule('DATABASE_TARGET_NOT_EMPTY', 'O destino deixou de estar vazio. A cópia foi cancelada.');
            }
            if ($target['appUser'] !== 'orvya_app' || $target['adminUser'] !== 'orvya_admin') {
                throw Errors::rule('DATABASE_ROLE_NAMES', 'A cópia automática requer os usuários orvya_app e orvya_admin no destino.');
            }
            $source = self::runtimeConfig('owner');
            Process::timeout(self::TOOL_TIMEOUT_S)->env(self::pgEnv($source, (string) ($source['sslmode'] ?? 'prefer')))->run(['pg_dump', '--format=custom', '--no-owner', '--no-acl', '--file', $dump])->throw();
            $destination = DatabaseControl::connectionConfig($target, 'owner', DatabaseControl::certificatePath($target));
            Process::timeout(self::TOOL_TIMEOUT_S)->env(self::pgEnv($destination, $target['sslMode']))->run(['bash', '-c', self::RESTORE_DUMP_SCRIPT, 'restore', $dump])->throw();
            // Reaplica grants e RLS da aplicação; pg_restore não importa ACLs de outra instalação.
            $sql = (string) file_get_contents(database_path('sql/rls.sql'));
            $targetOwner->transaction(static function () use ($targetOwner, $sql) {
                foreach (self::splitDatabaseSql($sql) as $statement) {
                    $targetOwner->unprepared($statement);
                }
            });
        } finally {
            DatabaseProbe::close($targetOwner);
            if (is_file($dump)) {
                @unlink($dump);
            }
            @rmdir($dir);
        }
    }

    /** Saída de uma ativação que não terminou: restaura a seleção anterior, depois do prazo e por ação de um operador. */
    private function abortSwitch(string $id): array
    {
        DatabaseControl::update(static function (array &$s) use ($id) {
            $op = $s['operation'] ?? null;
            if (($op['id'] ?? null) !== $id || $op['status'] !== 'SWITCHING' || empty($op['maintenance']) || ! array_key_exists('previousSelection', $op)) {
                throw Errors::conflict('DATABASE_RECOVERY_UNAVAILABLE', 'Esta operação não pode ser interrompida por esta ação.');
            }
            $started = Carbon::parse($op['switchingAt'] ?? $op['startedAt'])->getTimestampMs();
            if ((int) (microtime(true) * 1000) - $started < self::SWITCH_DEADLINE_MS) {
                throw Errors::conflict('DATABASE_OPERATION_RUNNING', 'Os serviços ainda estão se reconectando. Aguarde 15 minutos desde o início da ativação para retornar ao banco anterior.');
            }
            if ($op['previousSelection']) {
                $s['selection'] = $op['previousSelection'];
            } else {
                unset($s['selection']);
            }
            unset($s['operation']['previousSelection']);
            $s['operation'] = array_merge($s['operation'], ['status' => 'FAILED', 'finishedAt' => self::now(), 'maintenance' => false, 'resumeQueue' => empty($op['queueWasPaused']), 'rollback' => ['actorId' => Ctx::get()->userId], 'message' => 'A ativação não terminou no prazo. O banco anterior foi restaurado. Revise o destino antes de tentar novamente.']);
        });

        return ['recovered' => true];
    }

    /** Retoma uma operação abandonada antes da ativação; uma cópia parcial nunca é ativada. */
    public function recover(string $id): array
    {
        $members = $this->runtime->members();
        $s = DatabaseControl::read();
        $op = $s['operation'] ?? null;
        if (($op['id'] ?? null) === $id && $op['status'] === 'SWITCHING') {
            return $this->abortSwitch($id);
        }
        $unavailable = Errors::conflict('DATABASE_RECOVERY_UNAVAILABLE', 'Esta operação não pode ser interrompida por esta ação.');
        if (($op['id'] ?? null) !== $id || in_array($op['status'], ['DONE', 'FAILED', 'SWITCHING'], true)) {
            throw $unavailable;
        }
        if (! empty($op['runnerId']) && array_filter($members, static fn ($m) => $m['id'] === $op['runnerId'])) {
            throw Errors::conflict('DATABASE_OPERATION_RUNNING', 'O serviço responsável ainda está executando a operação. Aguarde a conclusão.');
        }
        $job = $this->jobs->find("database-$id");
        if ($job && ($job['state'] ?? null) === 'active') {
            throw Errors::conflict('DATABASE_OPERATION_RUNNING', 'A fila ainda considera a operação ativa. Aguarde a recuperação do serviço em segundo plano.');
        }
        if ($job) {
            $this->jobs->forget("database-$id");
        }
        $this->progress($id, 'FAILED', 'Operação interrompida. O banco de origem foi mantido. Uma cópia parcial do destino deve ser revisada antes de tentar novamente.');
        if (! empty($op['maintenance']) && empty($op['queueWasPaused'])) {
            $this->jobs->resume();
        }
        $this->audit->log(['action' => 'database.transfer.recover', 'entity' => 'DatabaseConnection', 'entityId' => $op['targetId'], 'after' => ['operationId' => $id], 'tenantId' => null]);

        return ['recovered' => true];
    }

    /** O SQL de RLS usa blocos $$ e comandos terminados ao final de linha. @return list<string> */
    public static function splitDatabaseSql(string $sql): array
    {
        $result = [];
        $current = '';
        $dollar = false;
        foreach (explode("\n", $sql) as $line) {
            if (str_starts_with(trim($line), '--') && ! $dollar) {
                continue;
            }
            $current .= $line."\n";
            if (substr_count($line, '$$') % 2) {
                $dollar = ! $dollar;
            }
            if (! $dollar && str_ends_with(trim($line), ';')) {
                $result[] = trim($current);
                $current = '';
            }
        }
        if (trim($current) !== '') {
            $result[] = trim($current);
        }

        return $result;
    }
}
