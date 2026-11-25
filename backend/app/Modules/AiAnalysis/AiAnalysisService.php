<?php

namespace App\Modules\AiAnalysis;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\RateLimitService;
use App\Core\Shared\Permissions;
use App\Models\AiAnalysis;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\MattersService;
use App\Modules\Reviews\Ai\AnthropicService;
use Illuminate\Support\Carbon;

/**
 * Pedidos de análise com IA do escritório (docs/modulos/analise-ia.md).
 *
 * - Disponível quando a análise está ligada e pronta no Orvya (Super Admin › Integrações › IA dos escritórios), o
 *   escritório tem a funcionalidade `aiAnalysis` e um administrador a ligou em Configurações › Escritório.
 * - Cada pedido confere se a pessoa vê o item: publicação (perfil com acesso a publicações), processo e andamento
 *   (visibilidade do processo) e documento (a mesma da lista de documentos).
 * - O mesmo item sem mudança devolve a análise pronta ou a que está em andamento, sem nova chamada ao modelo; "Refazer"
 *   pede outra. Tetos diários (Orvya e escritório) e limite de pedidos por pessoa protegem o gasto.
 * - Nada é feito sozinho: o resultado é sugestão. Prazos e tarefas só nascem quando a pessoa salva, e a explicação ao
 *   cliente só vai para o portal quando quem pode editar o processo revisa e publica.
 */
class AiAnalysisService
{
    public const KINDS = ['PUBLICATION', 'MATTER_SUMMARY', 'MOVEMENT_CLIENT', 'DOCUMENT'];

    /** Pedidos por pessoa na janela (análises novas; as reaproveitadas não contam). */
    public const RATE_MAX = 40;

    public const RATE_WINDOW = 600;

    public const FEATURE = 'aiAnalysis';

    public function __construct(
        private AiAnalysisSettings $settings,
        private JobsService $jobs,
        private RateLimitService $rate,
        private AuditService $audit,
        private MattersService $matters,
        private AnthropicService $ai,
    ) {}

    /** O Orvya oferece a análise a este escritório (ligada, pronta e com a funcionalidade): o administrador pode ligá-la. */
    public function offeredTo(?string $tenantId, ?bool $flag = null): bool
    {
        return $tenantId !== null && ($flag ?? FeatureAccess::enabled(self::FEATURE, $tenantId)) && $this->settings->ready();
    }

    public static function officeEnabled(string $tenantId): bool
    {
        return (bool) Tenant::admin()->where('id', $tenantId)->value('aiAnalysisEnabled');
    }

    private function assertAvailable(): void
    {
        $tenantId = Ctx::tenantId();
        if (! FeatureAccess::enabled(self::FEATURE, $tenantId)) {
            throw Errors::forbidden('A análise com IA ainda não está disponível para este escritório.', 'FEATURE_DISABLED');
        }
        if (! $this->settings->ready()) {
            throw Errors::forbidden('A análise com IA está indisponível no momento. Tente de novo mais tarde.', 'FEATURE_DISABLED');
        }
        if (! self::officeEnabled($tenantId)) {
            throw Errors::forbidden('A análise com IA está desligada. Um administrador pode ligá-la em Configurações › Escritório.', 'AI_ANALYSIS_OFF');
        }
    }

    /**
     * Situação para Configurações › Escritório.
     *
     * @return array{offered: bool, enabled: bool, canManage: bool}
     */
    public function officeSettings(): array
    {
        $tenantId = Ctx::tenantId();

        return ['offered' => $this->offeredTo($tenantId), 'enabled' => self::officeEnabled($tenantId), 'canManage' => Ctx::member()->isAdmin];
    }

    /** @return array{offered: bool, enabled: bool, canManage: bool} */
    public function saveOfficeSettings(bool $enabled): array
    {
        $tenantId = Ctx::tenantId();
        if (! Ctx::member()->isAdmin) {
            throw Errors::forbidden('Só um administrador do escritório pode ligar ou desligar a análise com IA.');
        }
        if ($enabled && ! $this->offeredTo($tenantId)) {
            throw Errors::forbidden('A análise com IA ainda não está disponível para este escritório.', 'FEATURE_DISABLED');
        }
        $before = self::officeEnabled($tenantId);
        if ($before !== $enabled) {
            Tenant::admin()->where('id', $tenantId)->update(['aiAnalysisEnabled' => $enabled, 'updatedAt' => Carbon::now()]);
            $this->audit->log(['action' => 'office.aiAnalysis.update', 'entity' => 'Tenant', 'entityId' => $tenantId, 'before' => ['aiAnalysisEnabled' => $before], 'after' => ['aiAnalysisEnabled' => $enabled]]);
        }

        return $this->officeSettings();
    }

    /**
     * Pede a análise de um item (ou devolve a que serve).
     *
     * @param  array{kind: string, id: string, refresh?: bool}  $input
     * @return array<string, mixed>
     */
    public function request(array $input): array
    {
        $this->assertAvailable();
        $kind = $input['kind'];
        $subject = $this->subject($kind, $input['id']);
        $latest = $this->latestRow($kind, $subject['columns']);
        if ($latest && in_array($latest->status, ['QUEUED', 'RUNNING'], true)) {
            return $this->view($latest, $subject);
        }
        if ($latest && $latest->status === 'DONE' && $latest->inputHash === $subject['hash'] && ! ($input['refresh'] ?? false)) {
            return $this->view($latest, $subject);
        }
        $tenantId = Ctx::tenantId();
        if ($this->settings->overBudget()) {
            throw Errors::rule('AI_BUDGET', 'O limite diário de uso da análise com IA no Orvya foi atingido. Tente de novo amanhã.');
        }
        if ($this->settings->officeOverBudget($tenantId)) {
            throw Errors::rule('AI_OFFICE_BUDGET', 'O limite diário de uso da análise com IA do escritório foi atingido. Tente de novo amanhã.');
        }
        $this->rate->hit('ai-analysis:user:'.Ctx::userId(), self::RATE_MAX, self::RATE_WINDOW);
        $task = $this->settings->task($kind);
        $row = AiAnalysis::query()->create($subject['columns'] + [
            'tenantId' => $tenantId,
            'kind' => $kind,
            'status' => 'QUEUED',
            'inputHash' => $subject['hash'],
            'model' => $task['model'],
            'effort' => $task['effort'],
            'requestedById' => Ctx::userId(),
        ]);
        $this->jobs->enqueue(AiAnalysisRunner::JOB, ['analysisId' => $row->id], [
            'jobId' => 'ai-analysis-'.$row->id,
            'attempts' => 2,
            'backoff' => ['type' => 'exponential', 'delay' => 15000],
        ]);
        $this->audit->log(['action' => 'aiAnalysis.request', 'entity' => 'AiAnalysis', 'entityId' => $row->id, 'after' => ['kind' => $kind, 'subjectId' => $input['id'], 'model' => $task['model']]]);

        return $this->view($row, $subject);
    }

    /**
     * A análise mais recente do item, com a indicação de que o item mudou depois dela.
     *
     * @return array{analysis: array<string, mixed>|null}
     */
    public function latest(string $kind, string $id): array
    {
        $this->assertAvailable();
        $subject = $this->subject($kind, $id);
        $row = $this->latestRow($kind, $subject['columns']);

        return ['analysis' => $row ? $this->view($row, $subject) : null];
    }

    /** @return array<string, mixed> */
    public function get(string $id): array
    {
        $this->assertAvailable();
        $row = $this->find($id);

        return $this->view($row, $this->subject($row->kind, self::subjectId($row)));
    }

    /** @return array<string, mixed> */
    public function feedback(string $id, ?string $value): array
    {
        $this->assertAvailable();
        $row = $this->find($id);
        $subject = $this->subject($row->kind, self::subjectId($row));
        if ($row->status !== 'DONE') {
            throw Errors::rule('AI_ANALYSIS_NOT_DONE', 'A análise ainda não terminou.');
        }
        $row->update(['feedback' => $value, 'feedbackById' => $value === null ? null : Ctx::userId()]);

        return $this->view($row, $subject);
    }

    /**
     * Grava a explicação revisada e, com $publish, publica no Portal do Cliente (só uma explicação por andamento fica
     * publicada). Exige poder editar o processo, como o compartilhamento de andamentos.
     *
     * @return array<string, mixed>
     */
    public function saveClientText(string $id, string $text, bool $publish): array
    {
        $this->assertAvailable();
        $row = $this->find($id);
        if ($row->kind !== 'MOVEMENT_CLIENT') {
            throw Errors::rule('AI_ANALYSIS_KIND', 'Só a explicação de andamento vai para o Portal do Cliente.');
        }
        if ($row->status !== 'DONE') {
            throw Errors::rule('AI_ANALYSIS_NOT_DONE', 'A explicação ainda não terminou.');
        }
        $subject = $this->subject($row->kind, self::subjectId($row));
        $this->matters->getEditable((string) $subject['matter']->id);
        $text = trim($text);
        if ($publish && $text === '') {
            throw Errors::field('text', 'Escreva a explicação antes de publicar.');
        }
        $wasPublished = $row->publishedAt !== null;
        $changes = ['clientText' => $text];
        if ($publish) {
            AiAnalysis::query()->where('kind', 'MOVEMENT_CLIENT')->where('movementId', $row->movementId)->where('id', '!=', $row->id)->whereNotNull('publishedAt')
                ->update(['publishedAt' => null, 'publishedById' => null, 'updatedAt' => Carbon::now()]);
            $changes += ['publishedAt' => Carbon::now(), 'publishedById' => Ctx::userId()];
        }
        $row->update($changes);
        if ($publish || $wasPublished) {
            $this->audit->log(['action' => $publish ? 'aiAnalysis.publish' : 'aiAnalysis.clientText', 'entity' => 'AiAnalysis', 'entityId' => $row->id, 'after' => ['movementId' => $row->movementId, 'chars' => mb_strlen($text)]]);
        }

        return $this->view($row, $subject);
    }

    /** Tira a explicação do Portal do Cliente. @return array<string, mixed> */
    public function unpublish(string $id): array
    {
        $this->assertAvailable();
        $row = $this->find($id);
        $subject = $this->subject($row->kind, self::subjectId($row));
        if ($row->kind !== 'MOVEMENT_CLIENT' || $row->publishedAt === null) {
            return $this->view($row, $subject);
        }
        $this->matters->getEditable((string) $subject['matter']->id);
        $row->update(['publishedAt' => null, 'publishedById' => null]);
        $this->audit->log(['action' => 'aiAnalysis.unpublish', 'entity' => 'AiAnalysis', 'entityId' => $row->id, 'after' => ['movementId' => $row->movementId]]);

        return $this->view($row, $subject);
    }

    private function find(string $id): AiAnalysis
    {
        $row = AiAnalysis::query()->where('id', $id)->first();
        if (! $row) {
            throw Errors::notFound('Análise não encontrada.');
        }

        return $row;
    }

    private static function subjectId(AiAnalysis $a): string
    {
        return (string) match ($a->kind) {
            'PUBLICATION' => $a->publicationId,
            'MATTER_SUMMARY' => $a->matterId,
            'MOVEMENT_CLIENT' => $a->movementId,
            'DOCUMENT' => $a->documentId,
        };
    }

    /** @param  array<string, string|null>  $columns */
    private function latestRow(string $kind, array $columns): ?AiAnalysis
    {
        $key = match ($kind) {
            'PUBLICATION' => 'publicationId', 'MATTER_SUMMARY' => 'matterId', 'MOVEMENT_CLIENT' => 'movementId', 'DOCUMENT' => 'documentId',
        };

        return AiAnalysis::query()->where('kind', $kind)->where($key, $columns[$key])->orderByDesc('createdAt')->orderByDesc('id')->first();
    }

    /**
     * O item, se a pessoa o vê, com as colunas da análise e a impressão digital da entrada.
     *
     * @return array{columns: array<string, string|null>, hash: string, matter: ?Matter}
     */
    private function subject(string $kind, string $id): array
    {
        $member = Ctx::member();
        switch ($kind) {
            case 'PUBLICATION':
                if (! Permissions::can($member, 'publications.access')) {
                    throw Errors::forbidden();
                }
                $p = Publication::query()->where('id', $id)->where('status', '!=', 'EXCLUDED')->first();
                if (! $p) {
                    throw Errors::notFound('Publicação não encontrada.');
                }
                $matter = $p->matterId ? $this->visibleMatter($p->matterId) : null;

                return [
                    'columns' => ['publicationId' => $p->id, 'matterId' => $matter?->id],
                    'hash' => AiAnalysisContext::hash($kind, $p->id, sha1($p->content), $p->publishedAt->toIso8601String(), $p->source, (string) $matter?->id, (string) $matter?->updatedAt?->toIso8601String()),
                    'matter' => $matter,
                ];
            case 'MATTER_SUMMARY':
                $matter = $this->matters->getVisible($id);
                $last = Movement::query()->where('matterId', $matter->id)->orderByDesc('createdAt')->orderByDesc('id')->first(['id', 'createdAt']);
                $movements = Movement::query()->where('matterId', $matter->id)->count();
                $publications = Publication::query()->where('matterId', $matter->id)->where('status', '!=', 'EXCLUDED')->count();

                return [
                    'columns' => ['matterId' => $matter->id],
                    'hash' => AiAnalysisContext::hash($kind, $matter->id, (string) $matter->updatedAt?->toIso8601String(), (string) $movements, (string) $last?->id, (string) $publications),
                    'matter' => $matter,
                ];
            case 'MOVEMENT_CLIENT':
                $mv = Movement::query()->where('id', $id)->first();
                if (! $mv) {
                    throw Errors::notFound('Andamento não encontrado.');
                }
                $matter = $this->matters->getVisible($mv->matterId);

                return [
                    'columns' => ['movementId' => $mv->id, 'matterId' => $matter->id],
                    'hash' => AiAnalysisContext::hash($kind, $mv->id, sha1($mv->contentHtml), $mv->occurredAt->toIso8601String(), (string) $matter->updatedAt?->toIso8601String()),
                    'matter' => $matter,
                ];
            case 'DOCUMENT':
                $d = Document::query()->where('id', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere($member))->first();
                if (! $d) {
                    throw Errors::notFound('Documento não encontrado.');
                }
                $format = AiAnalysisContext::documentFormat($d);
                if ($format === null) {
                    throw Errors::rule('AI_DOCUMENT_FORMAT', $d->kind === 'LINK' ? 'Um link não pode ser lido pela IA: anexe o arquivo.' : 'A leitura com IA aceita PDF, Word (DOCX), texto e documentos criados no Orvya.');
                }
                $maxMb = $this->settings->get()['maxDocumentMb'];
                if ($format !== 'standard' && (int) ($d->sizeBytes ?? 0) > $maxMb * 1024 * 1024) {
                    throw Errors::rule('AI_DOCUMENT_TOO_LARGE', "O documento tem mais de $maxMb MB, o limite da leitura com IA.");
                }

                return [
                    'columns' => ['documentId' => $d->id],
                    'hash' => AiAnalysisContext::hash($kind, $d->id, (string) $d->storageKey, (string) $d->sizeBytes, (string) $d->updatedAt?->toIso8601String(), sha1((string) $d->contentHtml)),
                    'matter' => null,
                ];
        }

        throw Errors::field('kind', 'Tipo de análise desconhecido.');
    }

    private function visibleMatter(string $id): ?Matter
    {
        try {
            return $this->matters->getVisible($id);
        } catch (AppError) {
            return null;
        }
    }

    /**
     * Análise para a tela: o resultado só quando pronta; na explicação ao cliente, o texto revisado, a publicação e se a
     * pessoa pode publicar.
     *
     * @param  array{columns: array<string, string|null>, hash: string, matter: ?Matter}  $subject
     * @return array<string, mixed>
     */
    public function view(AiAnalysis $a, array $subject): array
    {
        $names = User::admin()->whereIn('id', array_values(array_filter([$a->requestedById, $a->publishedById])))->pluck('name', 'id');
        $view = [
            'id' => $a->id,
            'kind' => $a->kind,
            'status' => $a->status,
            'result' => $a->status === 'DONE' ? $a->result : null,
            'errorMessage' => $a->status === 'FAILED' ? $a->errorMessage : null,
            'model' => $a->model,
            'modelLabel' => $this->ai->modelLabel($a->model),
            'stale' => $a->status === 'DONE' && $a->inputHash !== $subject['hash'],
            'feedback' => $a->feedback,
            'requestedByName' => $a->requestedById ? ($names[$a->requestedById] ?? null) : null,
            'createdAt' => $a->createdAt,
            'finishedAt' => $a->finishedAt,
        ];
        if ($a->kind === 'MOVEMENT_CLIENT') {
            $view += [
                'clientText' => $a->clientText,
                'publishedAt' => $a->publishedAt,
                'publishedByName' => $a->publishedById ? ($names[$a->publishedById] ?? null) : null,
                'canPublish' => $subject['matter'] !== null && Permissions::canEditRecord(Ctx::member(), $subject['matter']),
            ];
        }

        return $view;
    }
}
