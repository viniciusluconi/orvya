<?php

namespace App\Modules\Superadmin\System;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Models\AppRelease;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\File;

/**
 * Troca de versão do aplicativo, na ordem da gaveta Alterar versão: as notas da versão (um campo só) são geradas e
 * salvas no CHANGELOG.md antes (ReleaseChangelog, pelo executor de revisões), depois vêm o commit e o envio ao GitHub
 * e só então o pedido de troca. O painel não tem acesso ao Docker: grava o pedido em deploy/requests da pasta
 * compartilhada e o agente no servidor (scripts/deploy-agent.sh, via systemd) faz o build, recria todos os contêineres
 * com a nova versão e devolve situação e log em deploy/status. Em falha, o agente volta à versão anterior.
 */
class ReleaseService
{
    public const SEMVER = '/^\d{1,4}\.\d{1,4}\.\d{1,4}$/';

    public const STATUS_LABEL = ['PENDING' => 'Aguardando o agente', 'RUNNING' => 'Em andamento', 'SUCCESS' => 'Concluída', 'FAILED' => 'Falhou (revertida)', 'CANCELED' => 'Cancelada'];

    public const ACTIVE = ['PENDING', 'RUNNING'];

    /** Notas salvas no CHANGELOG.md para a próxima versão: {version, notes, savedAt, savedBy}. */
    public const NOTES_DRAFT = 'system.release.notes';

    public function __construct(protected HostBridge $bridge, protected AuditService $audit, protected SettingsService $settings) {}

    public function dir(string $sub = ''): string
    {
        return $this->bridge->dir('deploy'.($sub !== '' ? '/'.$sub : ''));
    }

    public function currentVersion(): string
    {
        return trim((string) config('orvya.app_version')) ?: '1.0.0';
    }

    public function agentInstalled(): bool
    {
        return is_file($this->dir('agent-installed'));
    }

    /** Formato MAIOR.MENOR.CORREÇÃO e maior que a versão em execução. */
    public function validateVersion(string $version): string
    {
        $current = $this->currentVersion();
        if (! preg_match(self::SEMVER, $version)) {
            throw Errors::field('version', 'Use o formato MAIOR.MENOR.CORREÇÃO (ex.: 1.0.3).');
        }
        if (version_compare($version, $current, '<=')) {
            throw Errors::field('version', "A nova versão deve ser maior que a atual ({$current}).");
        }

        return $version;
    }

    /** Versão ainda não publicada: maior que a em execução e sem troca concluída. */
    public function unpublished(string $version): bool
    {
        return version_compare($version, $this->currentVersion(), '>')
            && ! AppRelease::admin()->where('version', $version)->where('status', 'SUCCESS')->exists();
    }

    /**
     * Notas salvas no CHANGELOG.md para a próxima versão, enquanto ela não é publicada (a gaveta volta com elas).
     *
     * @return array{version: string, notes: string, savedAt: string|null, savedBy: string|null}|null
     */
    public function notesDraft(): ?array
    {
        $this->settings->invalidate(self::NOTES_DRAFT);
        $draft = $this->settings->get(self::NOTES_DRAFT);
        if (! is_array($draft) || ! is_string($draft['version'] ?? null) || ! preg_match(self::SEMVER, $draft['version']) || ! $this->unpublished($draft['version'])) {
            return null;
        }

        return ['version' => $draft['version'], 'notes' => (string) ($draft['notes'] ?? ''), 'savedAt' => $draft['savedAt'] ?? null, 'savedBy' => $draft['savedBy'] ?? null];
    }

    /** Executor: registra as notas que acabaram de ser gravadas no CHANGELOG.md. */
    public function saveNotesDraft(string $version, string $notes): array
    {
        $draft = ['version' => $version, 'notes' => trim($notes), 'savedAt' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'savedBy' => Ctx::get()->userName];
        $this->settings->set(self::NOTES_DRAFT, $draft, Ctx::get()->userId);

        return $draft;
    }

    public function request(string $version, string $notes): array
    {
        $current = $this->currentVersion();
        $this->validateVersion($version);
        $notes = trim($notes);
        if ($notes === '') {
            throw Errors::field('notes', 'Informe as notas da versão.');
        }
        // Salvas no CHANGELOG.md (e no commit), as notas da publicação são as mesmas.
        $draft = $this->notesDraft();
        if ($draft && $draft['version'] === $version && $draft['notes'] !== $notes) {
            throw Errors::field('notes', 'As notas mudaram depois de salvas no CHANGELOG.md. Salve de novo antes de publicar.');
        }
        $this->sync();
        try {
            $release = Db::adminTx(fn () => AppRelease::admin()->create([
                'version' => $version,
                'previousVersion' => $current,
                'notes' => $notes,
                'changes' => [],
                'status' => 'PENDING',
                'requestedById' => Ctx::userId(),
            ]));
        } catch (QueryException $e) {
            if (($e->errorInfo[0] ?? null) === '23505') {
                throw Errors::conflict('RELEASE_IN_PROGRESS', 'Já existe uma troca de versão em andamento.');
            }
            throw $e;
        }

        File::ensureDirectoryExists($this->dir('requests'));
        // A entrada vai junto para o agente, que só a acrescenta se ela ainda não estiver no CHANGELOG.md (notas
        // salvas sem o executor de revisões no ar).
        File::put($this->dir("requests/{$release->id}.changelog.md"), $this->changelogEntry($release));
        // O arquivo .version é o gatilho do agente: escrito por último, depois do changelog.
        File::put($this->dir("requests/{$release->id}.version"), $version."\n");
        $this->audit->log(['action' => 'system.release.request', 'entity' => 'AppRelease', 'entityId' => $release->id, 'tenantId' => null, 'before' => ['version' => $current], 'after' => ['version' => $version]]);

        return $this->present($release->refresh());
    }

    public function cancel(string $id): array
    {
        $this->sync();
        $release = AppRelease::admin()->find($id) ?? throw Errors::notFound('Troca de versão não encontrada.');
        if ($release->status !== 'PENDING') {
            throw Errors::conflict('RELEASE_STARTED', 'Só é possível cancelar antes de o agente iniciar a troca.');
        }
        File::delete([$this->dir("requests/{$release->id}.version"), $this->dir("requests/{$release->id}.changelog.md")]);
        $release->update(['status' => 'CANCELED', 'finishedAt' => now()]);
        $this->audit->log(['action' => 'system.release.cancel', 'entity' => 'AppRelease', 'entityId' => $release->id, 'tenantId' => null, 'after' => ['version' => $release->version]]);

        return $this->present($release);
    }

    /** Lê a situação e o log escritos pelo agente para os pedidos em aberto. */
    public function sync(): void
    {
        foreach (AppRelease::admin()->whereIn('status', self::ACTIVE)->get() as $release) {
            $statusFile = $this->dir("status/{$release->id}.status");
            if (! is_file($statusFile)) {
                continue;
            }
            $status = strtoupper(trim((string) @file_get_contents($statusFile)));
            if (! in_array($status, ['RUNNING', 'SUCCESS', 'FAILED'], true)) {
                continue;
            }
            $log = @file_get_contents($this->dir("status/{$release->id}.log"));
            $release->fill([
                'status' => $status,
                'log' => $log === false ? $release->log : mb_substr($log, -200_000),
                'startedAt' => $release->startedAt ?? now(),
                'finishedAt' => $status === 'RUNNING' ? null : ($release->finishedAt ?? now()),
            ])->save();
            if ($status === 'SUCCESS') {
                // A versão informada aos aplicativos (avisos de atualização) acompanha a troca concluída.
                $this->settings->set(SettingsService::APP_VERSION_SETTING_KEY, ['version' => $release->version], $release->requestedById);
            }
            if ($status !== 'RUNNING') {
                $this->audit->log(['action' => 'system.release.result', 'entity' => 'AppRelease', 'entityId' => $release->id, 'tenantId' => null, 'after' => ['version' => $release->version, 'status' => $status, 'requestedById' => $release->requestedById]]);
            }
        }
    }

    public function active(): ?array
    {
        $release = AppRelease::admin()->whereIn('status', self::ACTIVE)->orderBy('createdAt', 'desc')->first();

        return $release ? $this->present($release) : null;
    }

    /** @return array<int, array<string, mixed>> */
    public function history(int $limit = 20): array
    {
        return AppRelease::admin()->with('requestedBy:id,name')->orderBy('createdAt', 'desc')->limit($limit)->get()
            ->map(fn (AppRelease $r) => $this->present($r))->values()->all();
    }

    /** Data de início da última troca concluída (base para gerar as notas da próxima). */
    public function lastSuccessAt(): ?Carbon
    {
        return AppRelease::admin()->where('status', 'SUCCESS')->orderBy('createdAt', 'desc')->value('createdAt');
    }

    public function present(AppRelease $r): array
    {
        $iso = static fn ($at) => $at ? Carbon::parse($at)->utc()->format('Y-m-d\TH:i:s.v\Z') : null;

        return [
            'id' => $r->id,
            'version' => $r->version,
            'previousVersion' => $r->previousVersion,
            'notes' => $r->notes,
            'changes' => is_array($r->changes) ? array_values($r->changes) : [],
            'status' => $r->status,
            'statusLabel' => self::STATUS_LABEL[$r->status] ?? $r->status,
            'log' => $r->log,
            'requestedBy' => $r->relationLoaded('requestedBy') ? $r->requestedBy?->name : null,
            'createdAt' => $iso($r->createdAt),
            'startedAt' => $iso($r->startedAt),
            'finishedAt' => $iso($r->finishedAt),
        ];
    }

    public function changelogEntry(AppRelease $release): string
    {
        return ReleaseChangelog::entry($release->version, $release->notes, Carbon::parse($release->createdAt));
    }
}
