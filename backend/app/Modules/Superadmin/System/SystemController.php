<?php

namespace App\Modules\Superadmin\System;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Logging\RecentErrors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Git\GitHubService;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use App\Modules\Superadmin\OverviewService;
use Illuminate\Support\Facades\Artisan;

/**
 * Sistema no Painel do Super Admin (área Operação): uso do servidor ao vivo, ações predefinidas (sem terminal),
 * últimos erros, troca de versão com histórico e os detalhes da VPS (nome do host e DNS). Ler exige
 * platform.ops.read; agir, platform.ops.write.
 */
#[RequirePlatformAreas('OPERATIONS')]
class SystemController extends Controller
{
    public const ACTIONS = [
        'clear-cache' => 'Limpar cache',
        'restart-workers' => 'Reiniciar workers',
        'retry-failed' => 'Reprocessar tarefas com falha',
    ];

    public function __construct(
        private SystemInfo $info,
        private ReleaseService $releases,
        private HostAgent $host,
        private RecentErrors $errors,
        private AuditService $audit,
    ) {}

    #[RequirePlatform('platform.ops.read')]
    public function panel()
    {
        $this->releases->sync();
        $ai = app(AnthropicService::class);
        $github = app(GitHubService::class);

        return [
            'version' => [
                'current' => $this->releases->currentVersion(),
                'gitSha' => substr((string) config('orvya.git_sha'), 0, 7) ?: null,
            ] + $this->info->details(),
            'deployAgent' => $this->releases->agentInstalled(),
            'hostAgent' => $this->host->installed(),
            'actions' => array_map(static fn ($k, $label) => ['key' => $k, 'label' => $label], array_keys(self::ACTIONS), self::ACTIONS),
            'errors' => $this->errors->list(),
            'releases' => $this->releases->history(),
            'active' => $this->releases->active(),
            'releaseNotes' => $this->releases->notesDraft(),
            'ai' => ['usable' => $ai->usable(), 'model' => $ai->modelLabel()],
            'executor' => ['available' => app(ExecutorStatus::class)->get()['available']],
            'github' => ['enabled' => $github->enabled(), 'configured' => $github->configured()],
        ];
    }

    /** Amostra de CPU, RAM, disco e rede consultada periodicamente pelo Painel. */
    #[RequirePlatform('platform.ops.read')]
    public function resources()
    {
        return $this->info->resources();
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function action(string $action)
    {
        if (! isset(self::ACTIONS[$action])) {
            throw Errors::notFound('Ação desconhecida.');
        }
        app(RateLimitService::class)->hit('sa:system-action:'.Ctx::userId(), 20, 600);
        $detail = null;
        switch ($action) {
            case 'clear-cache':
                // Caches de configuração, rotas e visões deste contêiner e o cache da aplicação (banco 1 do Redis, separado das filas).
                Artisan::call('optimize:clear');
                $detail = 'Caches de configuração, rotas, visões e da aplicação limpos.';
                break;
            case 'restart-workers':
                // O Horizon termina as tarefas em andamento e sai; o Docker o sobe de novo com o código atual.
                Artisan::call('horizon:terminate');
                Artisan::call('queue:restart');
                $detail = 'Os workers terminam as tarefas em andamento e reiniciam.';
                break;
            case 'retry-failed':
                $n = app(OverviewService::class)->retryFailed('orvya')['retried'];
                $detail = "$n tarefa(s) reenfileirada(s).";
                break;
        }
        if ($action !== 'retry-failed') {
            $this->audit->log(['action' => 'system.action.'.$action, 'entity' => 'System', 'entityId' => $action, 'tenantId' => null]);
        }

        return ['message' => self::ACTIONS[$action].': '.$detail];
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function clearErrors()
    {
        $this->errors->clear();
        $this->audit->log(['action' => 'system.errors.clear', 'entity' => 'System', 'entityId' => 'errors', 'tenantId' => null]);

        return ['cleared' => true];
    }

    /** Pedido de troca de versão, depois de as notas serem salvas no CHANGELOG.md e do commit e envio. */
    #[RequirePlatform('platform.ops.write')]
    public function release()
    {
        $input = $this->body(SystemSchemas::release());

        return $this->releases->request(trim($input['version']), $input['notes']);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function cancelRelease(string $id)
    {
        return $this->releases->cancel($id);
    }

    /** Consulta leve usada pelo Painel durante a troca de versão (a API pode ficar fora do ar por instantes). */
    #[RequirePlatform('platform.ops.read')]
    public function releaseStatus()
    {
        $this->releases->sync();

        return ['version' => $this->releases->currentVersion(), 'active' => $this->releases->active()];
    }

    /** Pede ao executor de revisões as notas da versão, geradas com a IA a partir do histórico do repositório. */
    #[RequirePlatform('platform.ops.write')]
    public function releaseNotes()
    {
        $input = $this->body(SystemSchemas::releaseNotes());

        return app(AdminTaskService::class)->enqueue('release.notes', array_filter($input, static fn ($v) => $v !== null && $v !== ''));
    }

    /**
     * Salva as notas no CHANGELOG.md da instalação, pelo executor de revisões (que tem o repositório), antes do commit,
     * do envio ao GitHub e da troca de versão.
     */
    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function saveReleaseNotes()
    {
        $input = $this->body(SystemSchemas::saveReleaseNotes());

        return app(AdminTaskService::class)->enqueue('release.changelog', [
            'version' => $this->releases->validateVersion(trim($input['version'])),
            'notes' => $input['notes'],
        ]);
    }

    #[RequirePlatform('platform.ops.read')]
    public function releaseNotesTask(string $id)
    {
        $task = app(AdminTaskService::class)->get($id);
        if (! in_array($task['kind'], ['release.notes', 'release.changelog'], true)) {
            throw Errors::notFound();
        }

        return $task;
    }

    #[RequirePlatform('platform.ops.read')]
    public function vps()
    {
        return ['vps' => $this->info->vps(), 'agent' => ['installed' => $this->host->installed(), 'maxDns' => HostAgent::MAX_DNS], 'requests' => $this->host->requests()];
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function hostname()
    {
        app(RateLimitService::class)->hit('sa:host:'.Ctx::userId(), 10, 60);
        $host = $this->host->normalizeHostname($this->body(SystemSchemas::hostname())['hostname']);
        $id = $this->host->request('hostname', $host);
        $this->audit->log(['action' => 'system.host.hostname', 'entity' => 'System', 'entityId' => 'hostname', 'tenantId' => null, 'after' => ['hostname' => $host]]);

        return ['id' => $id, 'message' => "Pedido enviado ao servidor: nome do host → {$host}."];
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function dns()
    {
        app(RateLimitService::class)->hit('sa:host:'.Ctx::userId(), 10, 60);
        $servers = $this->host->normalizeDns($this->body(SystemSchemas::dns())['servers']);
        $id = $this->host->request('dns', implode(' ', $servers));
        $this->audit->log(['action' => 'system.host.dns', 'entity' => 'System', 'entityId' => 'dns', 'tenantId' => null, 'after' => ['servers' => $servers]]);

        return ['id' => $id, 'message' => 'Pedido enviado ao servidor: DNS → '.implode(', ', $servers).'.'];
    }
}
