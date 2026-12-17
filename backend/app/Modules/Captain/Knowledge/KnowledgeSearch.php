<?php

namespace App\Modules\Captain\Knowledge;

use App\Models\CaptainResponse;
use Illuminate\Support\Facades\Log;

/**
 * Busca na base de conhecimento: compara a pergunta de quem fala com as FAQs aprovadas do assistente pela distância de
 * cosseno do pgvector (operador `<=>`, índice HNSW), como o `nearest_neighbors` do Captain do Chatwoot.
 *
 * `MAX_DISTANCE` corta o que não tem a ver com a pergunta: sem ele a busca sempre devolve as cinco FAQs menos
 * distantes, por distantes que sejam, e o Assistente responde com o assunto errado.
 */
class KnowledgeSearch
{
    public const LIMIT = 5;

    /** Acima desta distância de cosseno (0 = igual, 1 = sem relação) a FAQ não entra na resposta. */
    public const MAX_DISTANCE = 0.45;

    public function __construct(private Embeddings $embeddings) {}

    /**
     * FAQs aprovadas mais próximas da pergunta, da mais próxima para a mais distante.
     *
     * @return list<array{id: string, question: string, answer: string, distance: float}>
     */
    public function search(string $assistantId, string $question, int $limit = self::LIMIT): array
    {
        $question = trim($question);
        if ($question === '') {
            return [];
        }
        try {
            $vector = $this->embeddings->embedQuery($question);
        } catch (EmbeddingException $e) {
            // Sem embeddings a busca não acontece; o Assistente responde sem a base em vez de falhar o pedido todo.
            Log::warning('Assistente: busca na base sem embeddings', ['mensagem' => $e->getMessage()]);

            return [];
        }
        $literal = ResponseService::vectorLiteral($vector);
        $rows = CaptainResponse::query()
            ->where('assistantId', $assistantId)
            ->where('status', 'APPROVED')
            ->whereNotNull('embedding')
            ->selectRaw('id, question, answer, embedding <=> ?::vector AS distance', [$literal])
            ->orderByRaw('embedding <=> ?::vector', [$literal])
            ->limit(max(1, $limit))
            ->get();

        $out = [];
        foreach ($rows as $row) {
            $distance = (float) $row->distance;
            if ($distance > self::MAX_DISTANCE) {
                continue;
            }
            $out[] = ['id' => $row->id, 'question' => $row->question, 'answer' => $row->answer, 'distance' => round($distance, 4)];
        }

        return $out;
    }

    /** Texto das FAQs encontradas, do jeito que vai para a ferramenta do Assistente. */
    public function formatted(string $assistantId, string $question, int $limit = self::LIMIT): array
    {
        $found = $this->search($assistantId, $question, $limit);
        if ($found === []) {
            return ['encontrado' => false, 'aviso' => 'A base de conhecimento do escritório não tem nada sobre isso.'];
        }

        return [
            'encontrado' => true,
            'respostas' => array_map(static fn (array $r) => ['pergunta' => $r['question'], 'resposta' => $r['answer']], $found),
        ];
    }
}
