<?php

namespace App\Modules\Captain\Knowledge;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\CaptainAssistant;
use App\Models\CaptainDocument;
use App\Models\CaptainResponse;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * As FAQs da base de conhecimento: a pergunta e a resposta que o Assistente procura por semelhança.
 *
 * Como no Captain do Chatwoot, o que a busca compara é a FAQ, não pedaços do documento. Escrita à mão, a FAQ já nasce
 * aprovada; gerada a partir de um documento, nasce esperando aprovação. O vetor é o de "pergunta: resposta", o mesmo
 * texto que o Chatwoot embute, e é regravado sempre que a pergunta ou a resposta muda.
 */
class ResponseService
{
    public const STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

    public function __construct(private Embeddings $embeddings, private AuditService $audit) {}

    /** Texto que vai para o modelo de embeddings (igual ao do Chatwoot: "pergunta: resposta"). */
    public static function embeddedText(string $question, string $answer): string
    {
        return $question.': '.$answer;
    }

    /** O literal que a coluna `vector` aceita. @param list<float> $vector */
    public static function vectorLiteral(array $vector): string
    {
        return '['.implode(',', array_map(static fn (float $v) => rtrim(rtrim(sprintf('%.6F', $v), '0'), '.'), $vector)).']';
    }

    /** @return array<string, mixed> */
    public static function view(CaptainResponse $r, ?string $documentTitle = null): array
    {
        return [
            'id' => $r->id,
            'assistantId' => $r->assistantId,
            'question' => $r->question,
            'answer' => $r->answer,
            'status' => $r->status,
            'source' => $r->source,
            'documentId' => $r->documentId,
            'documentTitle' => $documentTitle,
            'edited' => $r->edited,
            'approvedAt' => $r->approvedAt?->toIso8601String(),
            'createdAt' => $r->createdAt?->toIso8601String(),
        ];
    }

    /**
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function list(string $assistantId, array $filters): array
    {
        if (CaptainAssistant::query()->where('id', $assistantId)->doesntExist()) {
            throw Errors::notFound('Assistente não encontrado.');
        }
        $q = CaptainResponse::query()->where('assistantId', $assistantId);
        if (isset($filters['status'])) {
            $q->where('status', $filters['status']);
        }
        if (isset($filters['documentId'])) {
            $q->where('documentId', $filters['documentId']);
        }
        $term = isset($filters['q']) ? trim((string) $filters['q']) : '';
        if ($term !== '') {
            $like = '%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $term).'%';
            $q->where(static fn ($w) => $w->whereRaw(Db::textLike('question'), [$like])->orWhereRaw(Db::textLike('answer'), [$like]));
        }
        $total = (clone $q)->count();
        $page = max(1, (int) ($filters['page'] ?? 1));
        $perPage = min(100, max(1, (int) ($filters['perPage'] ?? 25)));
        $rows = $q->orderByDesc('createdAt')->orderBy('id')
            ->forPage($page, $perPage)->get();
        $titles = $this->documentTitles($rows->pluck('documentId')->filter()->unique()->all());

        return [
            'items' => $rows->map(static fn (CaptainResponse $r) => self::view($r, $titles[$r->documentId] ?? null))->all(),
            'total' => $total,
            'page' => $page,
            'perPage' => $perPage,
            'counts' => $this->counts($assistantId),
        ];
    }

    /** @return array{pending: int, approved: int, rejected: int} */
    public function counts(string $assistantId): array
    {
        $rows = CaptainResponse::query()->where('assistantId', $assistantId)
            ->selectRaw('status, count(*) as n')->groupBy('status')->pluck('n', 'status')->all();

        return [
            'pending' => (int) ($rows['PENDING'] ?? 0),
            'approved' => (int) ($rows['APPROVED'] ?? 0),
            'rejected' => (int) ($rows['REJECTED'] ?? 0),
        ];
    }

    /**
     * @param  list<string>  $ids
     * @return array<string, string>
     */
    private function documentTitles(array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        return CaptainDocument::query()->whereIn('id', $ids)->pluck('title', 'id')->all();
    }

    public function find(string $id): CaptainResponse
    {
        return CaptainResponse::query()->where('id', $id)->first()
            ?? throw Errors::notFound('Pergunta não encontrada.');
    }

    /** Escrita à mão pela equipe: já entra aprovada. @param array<string, mixed> $input */
    public function create(string $assistantId, array $input): array
    {
        if (CaptainAssistant::query()->where('id', $assistantId)->doesntExist()) {
            throw Errors::notFound('Assistente não encontrado.');
        }
        $r = CaptainResponse::query()->create([
            'tenantId' => Ctx::tenantId(),
            'assistantId' => $assistantId,
            'question' => trim((string) $input['question']),
            'answer' => trim((string) $input['answer']),
            'status' => 'APPROVED',
            'source' => 'MANUAL',
            'approvedById' => Ctx::userId(),
            'approvedAt' => Carbon::now(),
        ]);
        $this->embed($r);
        $this->audit->log(['action' => 'captain.response.create', 'entity' => 'CaptainResponse', 'entityId' => $r->id]);

        return self::view($r->refresh());
    }

    /** @param array<string, mixed> $input */
    public function update(string $id, array $input): array
    {
        $r = $this->find($id);
        $patch = [];
        foreach (['question', 'answer'] as $field) {
            if (isset($input[$field])) {
                $value = trim((string) $input[$field]);
                if ($value !== $r->{$field}) {
                    $patch[$field] = $value;
                }
            }
        }
        if ($patch === []) {
            return self::view($r);
        }
        // `edited` protege a FAQ: a releitura do documento não apaga o que alguém corrigiu à mão.
        $patch['edited'] = true;
        $r->update($patch);
        $this->embed($r->refresh());
        $this->audit->log(['action' => 'captain.response.update', 'entity' => 'CaptainResponse', 'entityId' => $r->id]);

        return self::view($r->refresh());
    }

    public function approve(string $id): array
    {
        $r = $this->find($id);
        if ($r->status !== 'APPROVED') {
            $r->update(['status' => 'APPROVED', 'approvedById' => Ctx::userId(), 'approvedAt' => Carbon::now()]);
            // Reprovada antes e aprovada agora: pode estar sem vetor.
            $this->embed($r->refresh());
            $this->audit->log(['action' => 'captain.response.approve', 'entity' => 'CaptainResponse', 'entityId' => $r->id]);
        }

        return self::view($r->refresh());
    }

    public function reject(string $id): array
    {
        $r = $this->find($id);
        if ($r->status !== 'REJECTED') {
            $r->update(['status' => 'REJECTED', 'approvedById' => null, 'approvedAt' => null]);
            $this->audit->log(['action' => 'captain.response.reject', 'entity' => 'CaptainResponse', 'entityId' => $r->id]);
        }

        return self::view($r->refresh());
    }

    public function delete(string $id): void
    {
        $r = $this->find($id);
        $r->delete();
        $this->audit->log(['action' => 'captain.response.delete', 'entity' => 'CaptainResponse', 'entityId' => $id]);
    }

    /**
     * Grava o vetor da FAQ. Falha do serviço de embeddings não derruba a gravação da pergunta: a FAQ fica sem vetor e
     * {@see reembedMissing()} a pega depois, no job.
     */
    public function embed(CaptainResponse $r): bool
    {
        try {
            $vector = $this->embeddings->embedPassages([self::embeddedText($r->question, $r->answer)])[0];
        } catch (EmbeddingException $e) {
            Log::warning('Assistente: a FAQ ficou sem vetor', ['faq' => $r->id, 'mensagem' => $e->getMessage()]);

            return false;
        }
        $this->writeVector($r->id, $vector);

        return true;
    }

    /** @param list<float> $vector */
    private function writeVector(string $id, array $vector): void
    {
        CaptainResponse::query()->where('id', $id)
            ->update(['embedding' => self::vectorLiteral($vector), 'updatedAt' => Carbon::now()]);
    }

    /**
     * FAQs aprovadas que ficaram sem vetor (o serviço de embeddings estava fora do ar). Roda no job.
     *
     * @return int quantas foram gravadas
     */
    public function reembedMissing(int $limit = 100): int
    {
        $rows = CaptainResponse::query()->whereNull('embedding')->whereIn('status', ['APPROVED', 'PENDING'])
            ->orderBy('createdAt')->limit($limit)->get(['id', 'question', 'answer']);
        $done = 0;
        foreach ($rows as $r) {
            if ($this->embed($r)) {
                $done++;
            }
        }

        return $done;
    }
}
