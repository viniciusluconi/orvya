<?php

namespace App\Modules\Captain\Knowledge;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;

/**
 * Embeddings pelo serviço `embeddings` do compose (Text Embeddings Inference da Hugging Face, modelo
 * multilingual-e5-small), que roda no próprio servidor: a Anthropic não oferece embeddings e nenhuma outra chave de
 * API pode ser exigida.
 *
 * O modelo corta em 512 tokens (`truncate`) e devolve vetores normalizados (`normalize`), que é o que a distância de
 * cosseno do pgvector espera. Os textos vão em lotes, porque o serviço aceita um número limitado por requisição.
 */
class EmbeddingClient implements Embeddings
{
    public function dimensions(): int
    {
        return (int) config('orvya.captain.embeddings.dimensions');
    }

    public function embedPassages(array $texts): array
    {
        $prefix = (string) config('orvya.captain.embeddings.passage_prefix');

        return $this->embed(array_values($texts), $prefix);
    }

    public function embedQuery(string $text): array
    {
        $prefix = (string) config('orvya.captain.embeddings.query_prefix');

        return $this->embed([$text], $prefix)[0];
    }

    /**
     * O prefixo do modelo e5 («passage: », «query: ») entra depois da conferência: um texto vazio prefixado deixaria
     * de parecer vazio e sairia do Orvya à toa.
     *
     * @param  list<string>  $texts
     * @return list<list<float>>
     */
    private function embed(array $texts, string $prefix): array
    {
        foreach ($texts as $i => $text) {
            if (trim($text) === '') {
                throw new EmbeddingException('REQUEST', "O texto {$i} está vazio: não há o que indexar.");
            }
        }
        $inputs = array_map(static fn (string $text) => $prefix.$text, $texts);
        $batch = max(1, (int) config('orvya.captain.embeddings.batch'));
        $out = [];
        foreach (array_chunk($inputs, $batch) as $part) {
            foreach ($this->request($part) as $vector) {
                $out[] = $vector;
            }
        }
        if (count($out) !== count($inputs)) {
            throw new EmbeddingException('UPSTREAM', 'O serviço de embeddings devolveu uma quantidade de vetores diferente da pedida.');
        }

        return $out;
    }

    /**
     * @param  list<string>  $inputs
     * @return list<list<float>>
     */
    private function request(array $inputs): array
    {
        $url = rtrim((string) config('orvya.captain.embeddings.url'), '/').'/embed';
        $timeout = (int) config('orvya.captain.embeddings.timeout');
        try {
            $r = Http::timeout($timeout)->retry(2, 500, throw: false)
                ->post($url, ['inputs' => $inputs, 'truncate' => true, 'normalize' => true]);
        } catch (ConnectionException) {
            throw new EmbeddingException('UPSTREAM', 'O serviço de embeddings não respondeu. Tente de novo.');
        }
        if (! $r->successful()) {
            throw new EmbeddingException($r->status() >= 500 ? 'UPSTREAM' : 'REQUEST',
                'O serviço de embeddings recusou o pedido (HTTP '.$r->status().').');
        }
        $body = $r->json();
        if (! is_array($body)) {
            throw new EmbeddingException('UPSTREAM', 'A resposta do serviço de embeddings veio fora do formato.');
        }
        $expected = $this->dimensions();
        $out = [];
        foreach ($body as $vector) {
            if (! is_array($vector) || count($vector) !== $expected) {
                throw new EmbeddingException('UPSTREAM', 'O serviço de embeddings devolveu um vetor de outro tamanho: o modelo configurado não é o esperado.');
            }
            $out[] = array_map(static fn ($v) => (float) $v, array_values($vector));
        }

        return $out;
    }
}
