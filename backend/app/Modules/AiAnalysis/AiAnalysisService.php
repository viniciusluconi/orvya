<?php

namespace App\Modules\AiAnalysis;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\RateLimitService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\AiAnalysis;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\AiAnalysis\Credits\AiCreditsService;
use App\Modules\AiAnalysis\Credits\AiCreditsSettings;
use App\Modules\Documents\DocumentsService;
use App\Modules\Matters\MattersService;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Pedidos de análise com IA do escritório (docs/modulos/analise-ia.md).
 *
 * - Disponível quando a análise está ligada e pronta no Orvya (Super Admin › Integrações › IA dos escritórios), o
 *   escritório tem a funcionalidade `aiAnalysis` e um administrador a ligou em Configurações › Escritório.
 * - Cada pedido confere se a pessoa vê o item: publicação (perfil com acesso a publicações), processo e andamento
 *   (visibilidade do processo) e documento (a mesma da lista de documentos).
 * - O mesmo item sem mudança devolve a análise pronta ou a que está em andamento, sem nova chamada ao modelo; "Refazer"
 *   pede outra. Tetos diários (Orvya e escritório) e limite de pedidos por pessoa protegem o gasto.
 * - Nada é feito sozinho: o resultado é sugestão. Prazos e tarefas só nascem quando a pessoa salva, a minuta só vira
 *   documento do processo quando a pessoa salva, e a explicação ao cliente só vai para o portal quando quem pode editar
 *   o processo revisa e publica.
 * - Segredo de justiça no processo e cliente que pediu para não usar IA bloqueiam a análise (fase 4).
 * - Provedor e modelo por tarefa (Super Admin): a OpenAI só atende o escritório com a funcionalidade
 *   `aiAnalysisOpenAi` e a integração pronta; senão, a tarefa usa o Claude Opus 5.5, sem erro para o escritório.
 * - Com a funcionalidade `aiCredits`, o pedido novo debita os créditos da tarefa junto com a gravação da análise; sem
 *   saldo, nada é gravado nem enfileirado (docs/modulos/creditos-ia.md).
 */
class AiAnalysisService
{
    public const KINDS = ['PUBLICATION', 'MATTER_SUMMARY', 'MOVEMENT_CLIENT', 'DOCUMENT', 'DRAFT', 'DOCUMENT_REVIEW', 'CASE_LAW'];

    /** Análises feitas sob pedido com opções (minuta, pesquisa): cada uma é um retrato, sem "desatualizada". */
    public const SNAPSHOT_KINDS = ['DRAFT', 'CASE_LAW'];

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
        private DocumentsService $documents,
        private AiCreditsService $credits,
        private AiCreditsSettings $creditSettings,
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
     * Situação para Configurações › Escritório, com os provedores de IA que recebem os dados do escritório (para o aviso
     * ao ligar).
     *
     * @return array{offered: bool, enabled: bool, canManage: bool, providers: list<string>}
     */
    public function officeSettings(): array
    {
        $tenantId = Ctx::tenantId();

        return ['offered' => $this->offeredTo($tenantId), 'enabled' => self::officeEnabled($tenantId), 'canManage' => Ctx::member()->isAdmin, 'providers' => $this->settings->providersFor($tenantId)];
    }

    /** @return array{offered: bool, enabled: bool, canManage: bool, providers: list<string>} */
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
     * @param  array{kind: string, id: string, refresh?: bool, options?: array<string, mixed>}  $input
     * @return array<string, mixed>
     */
    public function request(array $input): array
    {
        $this->assertAvailable();
        $kind = $input['kind'];
        $options = $this->options($kind, (array) ($input['options'] ?? []));
        $subject = $this->subject($kind, $input['id'], $options);
        if ($subject['blocked'] !== null) {
            throw Errors::rule('AI_BLOCKED', $subject['blocked']);
        }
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
        // Modelo da OpenAI só no escritório liberado e com a integração pronta; senão, o Claude Opus 5.5.
        $task = $this->settings->taskFor($kind, $tenantId);
        // Créditos: o custo fixo da tarefa sai junto com a gravação; sem saldo, nada fica gravado.
        $credits = AiCreditsService::active($tenantId) ? $this->creditSettings->cost($kind) : 0;
        $row = Db::tx(function () use ($subject, $tenantId, $kind, $options, $task, $credits) {
            $row = AiAnalysis::query()->create($subject['columns'] + [
                'tenantId' => $tenantId,
                'kind' => $kind,
                'status' => 'QUEUED',
                'inputHash' => $subject['hash'],
                'options' => $options ?: new \stdClass,
                'model' => $task['model'],
                'effort' => $task['effort'],
                'requestedById' => Ctx::userId(),
                'creditsCharged' => 0,
            ]);
            $this->credits->charge($row, $credits);

            return $row;
        });
        try {
            $this->jobs->enqueue(AiAnalysisRunner::JOB, ['analysisId' => $row->id], [
                'jobId' => 'ai-analysis-'.$row->id,
                'attempts' => 2,
                'backoff' => ['type' => 'exponential', 'delay' => 15000],
                'timeout' => AiAnalysisRunner::jobTimeout($kind),
            ]);
        } catch (Throwable $e) {
            // Sem fila, a análise não roda: os créditos voltam e a análise termina com o motivo.
            $this->credits->refund($row);
            $row->update(['status' => 'FAILED', 'errorMessage' => 'A fila da análise com IA está indisponível. Tente de novo em instantes.', 'finishedAt' => Carbon::now()]);

            throw $e;
        }
        $this->audit->log(['action' => 'aiAnalysis.request', 'entity' => 'AiAnalysis', 'entityId' => $row->id, 'after' => ['kind' => $kind, 'subjectId' => $input['id'], 'model' => $task['model'], 'credits' => $credits]]);

        return $this->view($row, $subject);
    }

    /**
     * A análise mais recente do item, com a indicação de que o item mudou depois dela e, no item bloqueado (segredo de
     * justiça, cliente que não quer IA), o motivo para a tela mostrar no lugar do botão.
     *
     * @return array{analysis: array<string, mixed>|null, blockedReason: ?string}
     */
    public function latest(string $kind, string $id): array
    {
        $this->assertAvailable();
        $subject = $this->subject($kind, $id);
        $row = $this->latestRow($kind, $subject['columns']);

        return ['analysis' => $row ? $this->view($row, $subject) : null, 'blockedReason' => $subject['blocked']];
    }

    /**
     * Salva a minuta pronta como documento do processo (documento padrão, editável e exportável em Word e PDF). Salvar
     * de novo devolve o mesmo documento enquanto ele existir.
     *
     * @return array{analysis: array<string, mixed>, document: array<string, mixed>}
     */
    public function saveDraftDocument(string $id): array
    {
        $this->assertAvailable();
        $row = $this->find($id);
        if ($row->kind !== 'DRAFT' || $row->status !== 'DONE' || ! is_array($row->result)) {
            throw Errors::rule('AI_ANALYSIS_NOT_DONE', 'A minuta ainda não terminou.');
        }
        $subject = $this->subject($row->kind, self::subjectId($row));
        $result = $row->result;
        $saved = is_string($result['savedDocumentId'] ?? null) ? $result['savedDocumentId'] : null;
        if ($saved !== null && Document::query()->where('id', $saved)->whereNull('deletedAt')->exists()) {
            return ['analysis' => $this->view($row, $subject), 'document' => $this->documents->get($saved)];
        }
        $title = (string) ($result['title'] ?? 'Minuta');
        $document = $this->documents->createDraft([
            'description' => mb_substr('Minuta com IA: '.$title, 0, 500),
            'contentHtml' => (string) ($result['html'] ?? ''),
            'matterId' => $row->matterId,
        ]);
        $row->update(['result' => ['savedDocumentId' => $document['id']] + $result]);
        $this->audit->log(['action' => 'aiAnalysis.draftSaved', 'entity' => 'AiAnalysis', 'entityId' => $row->id, 'after' => ['documentId' => $document['id']]]);

        return ['analysis' => $this->view($row, $subject), 'document' => $document];
    }

    /**
     * Opções do pedido, conferidas: o tipo, as orientações, até 5 documentos legíveis que a pessoa vê e o modelo do
     * escritório (minuta); a pergunta (jurisprudência). As demais tarefas não têm opções.
     *
     * @param  array<string, mixed>  $o
     * @return array<string, mixed>
     */
    private function options(string $kind, array $o): array
    {
        if ($kind === 'DRAFT') {
            $type = is_string($o['type'] ?? null) && isset(AiPrompts::DRAFT_TYPES[$o['type']]) ? $o['type'] : null;
            if ($type === null) {
                throw Errors::field('options.type', 'Escolha o tipo de documento.');
            }
            $ids = array_values(array_unique(array_filter((array) ($o['documentIds'] ?? []), static fn ($v) => is_string($v) && $v !== '')));
            if (count($ids) > AiAnalysisContext::MAX_DRAFT_DOCUMENTS) {
                throw Errors::field('options.documentIds', 'Escolha até '.AiAnalysisContext::MAX_DRAFT_DOCUMENTS.' documentos.');
            }
            foreach ($ids as $docId) {
                $d = Document::query()->where('id', $docId)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere(Ctx::member()))->first();
                if (! $d) {
                    throw Errors::field('options.documentIds', 'Documento não encontrado.');
                }
                if (AiAnalysisContext::documentFormat($d) === null) {
                    throw Errors::field('options.documentIds', "\"{$d->description}\": a IA lê PDF, Word (DOCX), texto e documentos criados no Orvya.");
                }
                $blocked = AiAnalysisGuard::reason($d->matterId, $d->contactId);
                if ($blocked !== null) {
                    throw Errors::rule('AI_BLOCKED', $blocked);
                }
            }
            $templateId = Js::truthy($o['templateId'] ?? null) ? (string) $o['templateId'] : null;
            if ($templateId !== null && ! DocumentTemplate::query()->where('id', $templateId)->exists()) {
                throw Errors::field('options.templateId', 'Modelo não encontrado.');
            }

            return ['type' => $type, 'instructions' => trim(mb_substr((string) ($o['instructions'] ?? ''), 0, 4000)), 'documentIds' => $ids, 'templateId' => $templateId];
        }
        if ($kind === 'CASE_LAW') {
            $question = trim((string) ($o['question'] ?? ''));
            if (mb_strlen($question) < 10) {
                throw Errors::field('options.question', 'Escreva a pergunta com ao menos 10 caracteres.');
            }

            return ['question' => mb_substr($question, 0, 1000)];
        }

        return [];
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
            'DOCUMENT', 'DOCUMENT_REVIEW' => $a->documentId,
            'DRAFT', 'CASE_LAW' => $a->matterId,
        };
    }

    /** @param  array<string, string|null>  $columns */
    private function latestRow(string $kind, array $columns): ?AiAnalysis
    {
        $key = match ($kind) {
            'PUBLICATION' => 'publicationId', 'MATTER_SUMMARY', 'DRAFT', 'CASE_LAW' => 'matterId', 'MOVEMENT_CLIENT' => 'movementId', 'DOCUMENT', 'DOCUMENT_REVIEW' => 'documentId',
        };

        return AiAnalysis::query()->where('kind', $kind)->where($key, $columns[$key])->orderByDesc('createdAt')->orderByDesc('id')->first();
    }

    /**
     * O item, se a pessoa o vê, com as colunas da análise, a impressão digital da entrada (com as opções do pedido) e o
     * motivo do bloqueio da fase 4, quando houver.
     *
     * @param  array<string, mixed>  $options
     * @return array{columns: array<string, string|null>, hash: string, matter: ?Matter, blocked: ?string}
     */
    private function subject(string $kind, string $id, array $options = []): array
    {
        $member = Ctx::member();
        $opts = $options !== [] ? (string) json_encode($options, JSON_UNESCAPED_UNICODE) : '';
        switch ($kind) {
            case 'DRAFT':
            case 'CASE_LAW':
                $matter = $this->matters->getVisible($id);
                $last = Movement::query()->where('matterId', $matter->id)->orderByDesc('createdAt')->orderByDesc('id')->value('id');

                return [
                    'columns' => ['matterId' => $matter->id],
                    'hash' => AiAnalysisContext::hash($kind, $matter->id, (string) $matter->updatedAt?->toIso8601String(), (string) $last, $opts),
                    'matter' => $matter,
                    'blocked' => AiAnalysisGuard::reason($matter->id),
                ];
            case 'DOCUMENT_REVIEW':
                $d = Document::query()->where('id', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere($member))->first();
                if (! $d) {
                    throw Errors::notFound('Documento não encontrado.');
                }
                if (AiAnalysisContext::documentFormat($d) === null) {
                    throw Errors::rule('AI_DOCUMENT_FORMAT', $d->kind === 'LINK' ? 'Um link não pode ser revisado pela IA: anexe o arquivo.' : 'A revisão com IA aceita PDF, Word (DOCX), texto e documentos criados no Orvya.');
                }
                $matter = $d->matterId ? $this->visibleMatter($d->matterId) : null;

                return [
                    'columns' => ['documentId' => $d->id, 'matterId' => $matter?->id],
                    'hash' => AiAnalysisContext::hash($kind, $d->id, (string) $d->storageKey, (string) $d->sizeBytes, (string) $d->updatedAt?->toIso8601String(), sha1((string) $d->contentHtml), (string) $matter?->updatedAt?->toIso8601String()),
                    'matter' => $matter,
                    'blocked' => AiAnalysisGuard::reason($d->matterId, $d->contactId),
                ];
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
                    'blocked' => AiAnalysisGuard::reason($p->matterId),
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
                    'blocked' => AiAnalysisGuard::reason($matter->id),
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
                    'blocked' => AiAnalysisGuard::reason($matter->id),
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
                    'blocked' => AiAnalysisGuard::reason($d->matterId, $d->contactId),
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
     * @param  array{columns: array<string, string|null>, hash: string, matter: ?Matter, blocked: ?string}  $subject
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
            'modelLabel' => AiAnalysisSettings::modelLabel($a->model),
            'stale' => $a->status === 'DONE' && ! in_array($a->kind, self::SNAPSHOT_KINDS, true) && $a->inputHash !== $subject['hash'],
            'options' => in_array($a->kind, self::SNAPSHOT_KINDS, true) && is_array($a->options) ? $a->options : null,
            'feedback' => $a->feedback,
            'creditsCharged' => (int) $a->creditsCharged,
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
