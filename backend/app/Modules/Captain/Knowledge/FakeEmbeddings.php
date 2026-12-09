<?php

namespace App\Modules\Captain\Knowledge;

/**
 * Embeddings falsos dos testes: nenhum teste chama o serviço do modelo.
 *
 * O vetor é um saco de palavras: cada palavra do texto cai sempre na mesma posição do vetor, e o vetor sai
 * normalizado. Assim dois textos que falam das mesmas coisas ficam próximos e dois textos sem palavra em comum ficam
 * distantes — é o que a busca por semelhança precisa para ser conferida de verdade. Não é o modelo: sinônimo aqui não
 * aproxima nada, então quem testa escreve a pergunta com as palavras da FAQ.
 */
class FakeEmbeddings implements Embeddings
{
    /** @var list<array{kind: string, texts: list<string>}> */
    public array $calls = [];

    /** Palavras comuns demais para dizer de que o texto fala. */
    private const STOPWORDS = ['a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'com', 'para', 'por', 'ao', 'aos', 'um', 'uma', 'que', 'se', 'ou'];

    public function __construct(private int $dimensions = 384) {}

    public function dimensions(): int
    {
        return $this->dimensions;
    }

    public function embedPassages(array $texts): array
    {
        $this->calls[] = ['kind' => 'passage', 'texts' => array_values($texts)];

        return array_map(fn (string $t) => $this->vector($t), array_values($texts));
    }

    public function embedQuery(string $text): array
    {
        $this->calls[] = ['kind' => 'query', 'texts' => [$text]];

        return $this->vector($text);
    }

    /** @return list<float> */
    private function vector(string $text): array
    {
        $out = array_fill(0, $this->dimensions, 0.0);
        foreach (self::words($text) as $word) {
            $out[crc32($word) % $this->dimensions] += 1.0;
        }
        $norm = sqrt(array_sum(array_map(static fn (float $v) => $v * $v, $out)));
        if ($norm === 0.0) {
            // Texto sem palavra aproveitável: um vetor fixo, porque o cosseno não existe no vetor nulo.
            $out[0] = 1.0;

            return $out;
        }

        return array_map(static fn (float $v) => $v / $norm, $out);
    }

    /** @return list<string> */
    private static function words(string $text): array
    {
        $normalized = mb_strtolower(trim($text));
        $normalized = (string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', $normalized);
        $words = preg_split('/\s+/u', $normalized, -1, PREG_SPLIT_NO_EMPTY) ?: [];

        return array_values(array_filter($words, static fn (string $w) => mb_strlen($w) > 2 && ! in_array($w, self::STOPWORDS, true)));
    }
}
