<?php

namespace App\Modules\Captain\Knowledge;

/**
 * Embeddings da base de conhecimento do Assistente: transforma texto no vetor que a coluna `vector` guarda e que o
 * Postgres compara por distância de cosseno.
 *
 * Indexar e perguntar usam prefixos diferentes (é o que o modelo e5 espera), então são dois métodos e não um.
 * A implementação de verdade é {@see EmbeddingClient}; os testes usam {@see FakeEmbeddings}.
 */
interface Embeddings
{
    /** Dimensão dos vetores, igual à da coluna `vector` nas tabelas. */
    public function dimensions(): int;

    /**
     * Vetores dos trechos que vão para a base, na mesma ordem dos textos.
     *
     * @param  list<string>  $texts
     * @return list<list<float>>
     */
    public function embedPassages(array $texts): array;

    /** Vetor de uma pergunta, para procurar na base. */
    public function embedQuery(string $text): array;
}
