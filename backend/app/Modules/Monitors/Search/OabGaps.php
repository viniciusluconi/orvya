<?php

namespace App\Modules\Monitors\Search;

use App\Core\Shared\Validators;

/**
 * O que ficou de fora de uma busca por OAB que terminou (`onGaps` do provedor judicial), no texto que a pessoa lê na
 * busca. O resultado e a situação da busca não mudam. A mensagem cita os primeiros números; a lista completa fica em
 * `withoutParties`.
 */
final class OabGaps
{
    /** `errorCode` da busca concluída em que uma fonte falhou ou o prazo acabou antes do fim da leitura. */
    public const PARTIAL = 'SEARCH_PARTIAL';

    /** `errorCode` da busca lida por inteiro, mas com processos sem as duas partes identificadas. */
    public const WITHOUT_PARTIES = 'SEARCH_WITHOUT_PARTIES';

    private const NUMBERS_SHOWN = 5;

    /** @param list<string> $withoutParties */
    private function __construct(public readonly bool $incomplete, public readonly array $withoutParties) {}

    /** @param array<string, mixed> $gaps */
    public static function of(array $gaps): self
    {
        $numbers = is_array($gaps['withoutParties'] ?? null) ? $gaps['withoutParties'] : [];

        return new self(($gaps['incomplete'] ?? null) === true, array_values(array_unique(array_filter($numbers, is_string(...)))));
    }

    /** @param list<string> $previous números das leituras anteriores, que vêm primeiro */
    public function after(array $previous): self
    {
        return new self($this->incomplete, array_values(array_unique([...$previous, ...$this->withoutParties])));
    }

    /** @param list<string> $known processos que a pessoa já tem, fora do aviso */
    public function without(array $known): self
    {
        return new self($this->incomplete, array_values(array_diff($this->withoutParties, $known)));
    }

    /** A mesma lista, com a leitura original marcada como incompleta. */
    public function asIncomplete(): self
    {
        return new self(true, $this->withoutParties);
    }

    /** @return array{errorCode: ?string, errorMessage: ?string, withoutParties: list<string>} */
    public function fields(): array
    {
        $message = implode(' ', array_filter([$this->incomplete ? 'Uma das fontes não terminou a consulta, e a lista pode estar incompleta. Faça uma nova busca por esta OAB mais tarde para completar.' : null, $this->withoutPartiesMessage()]));

        return ['errorCode' => $this->incomplete ? self::PARTIAL : ($message !== '' ? self::WITHOUT_PARTIES : null), 'errorMessage' => $message !== '' ? $message : null, 'withoutParties' => $this->withoutParties];
    }

    public function withoutPartiesMessage(): ?string
    {
        $count = count($this->withoutParties);
        if ($count === 0) {
            return null;
        }
        $shown = implode(', ', array_map(Validators::formatCnj(...), array_slice($this->withoutParties, 0, self::NUMBERS_SHOWN)));
        if ($count === 1) {
            return "1 processo ficou fora da lista porque as fontes não informaram as duas partes: $shown. Para incluí-lo, busque pelo número.";
        }
        $more = $count - self::NUMBERS_SHOWN;

        return "$count processos ficaram fora da lista porque as fontes não informaram as duas partes: $shown".($more > 0 ? " e mais $more" : '').'. Para incluí-los, busque pelo número.';
    }
}
