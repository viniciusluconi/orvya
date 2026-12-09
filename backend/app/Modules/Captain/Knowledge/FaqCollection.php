<?php

namespace App\Modules\Captain\Knowledge;

/**
 * As FAQs reunidas de um documento ao longo das chamadas ao modelo: guarda a ordem, descarta a pergunta repetida e
 * avisa quando o teto do documento foi atingido.
 */
final class FaqCollection
{
    /** @var list<array{question: string, answer: string}> */
    private array $faqs = [];

    /** @var array<string, true> */
    private array $seen = [];

    /**
     * Acrescenta o que veio de uma chamada.
     *
     * @param  list<array{question: string, answer: string}>  $faqs
     * @return bool o teto do documento foi atingido (não peça mais ao modelo)
     */
    public function addAll(array $faqs): bool
    {
        foreach ($faqs as $faq) {
            $fingerprint = self::fingerprint($faq['question']);
            if (isset($this->seen[$fingerprint])) {
                continue;
            }
            $this->seen[$fingerprint] = true;
            $this->faqs[] = $faq;
            if (count($this->faqs) >= FaqGenerator::MAX_FAQS) {
                return true;
            }
        }

        return false;
    }

    /** @return list<array{question: string, answer: string}> */
    public function all(): array
    {
        return $this->faqs;
    }

    /** Duas perguntas com as mesmas palavras são a mesma pergunta. */
    private static function fingerprint(string $question): string
    {
        $normalized = mb_strtolower(trim($question));
        $normalized = (string) preg_replace('/[^\p{L}\p{N} ]+/u', '', $normalized);

        return (string) preg_replace('/\s+/u', ' ', $normalized);
    }
}
