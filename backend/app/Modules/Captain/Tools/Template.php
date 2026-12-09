<?php

namespace App\Modules\Captain\Tools;

/**
 * Substituição de `{{ caminho }}` no endereço, no corpo e na resposta de uma ferramenta própria do escritório.
 *
 * O Chatwoot usa Liquid (laços, filtros, condicionais). Aqui o que se precisa é montar um endereço e um corpo com os
 * valores que o modelo preencheu, e escolher campos da resposta — então a substituição é só isso, sem linguagem de
 * programação dentro do template. É menos superfície para errar e é o que o escritório consegue escrever: quem monta a
 * ferramenta não é programador.
 *
 * `{{ a.b }}` desce no array. O valor é escapado conforme o lugar: `url` codifica para a URL, `json` escapa para
 * dentro de uma string JSON, `text` entra como está.
 */
final class Template
{
    public const URL = 'url';

    public const JSON = 'json';

    public const TEXT = 'text';

    /**
     * @param  array<string, mixed>  $values
     */
    public static function render(string $template, array $values, string $escape = self::TEXT): string
    {
        return (string) preg_replace_callback('/\{\{\s*([\w.]+)\s*\}\}/', static function (array $m) use ($values, $escape): string {
            $value = self::lookup($values, $m[1]);

            return self::escape($value, $escape);
        }, $template);
    }

    public static function hasPlaceholders(string $template): bool
    {
        return preg_match('/\{\{\s*[\w.]+\s*\}\}/', $template) === 1;
    }

    /** Os nomes citados num template, para conferir se existem antes de salvar. @return list<string> */
    public static function placeholders(string $template): array
    {
        preg_match_all('/\{\{\s*([\w.]+)\s*\}\}/', $template, $matches);

        return array_values(array_unique($matches[1] ?? []));
    }

    /** @param array<string, mixed> $values */
    private static function lookup(array $values, string $path): mixed
    {
        $current = $values;
        foreach (explode('.', $path) as $part) {
            if (! is_array($current) || ! array_key_exists($part, $current)) {
                return null;
            }
            $current = $current[$part];
        }

        return $current;
    }

    private static function escape(mixed $value, string $escape): string
    {
        if ($value === null) {
            return '';
        }
        if (is_bool($value)) {
            $value = $value ? 'true' : 'false';
        }
        if (is_array($value)) {
            // Lista ou objeto no meio de um texto só faz sentido como JSON.
            $json = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $value = $json === false ? '' : $json;
        }
        $text = (string) $value;

        return match ($escape) {
            self::URL => rawurlencode($text),
            // Sem as aspas: o template é que as põe em volta do lugar.
            self::JSON => trim((string) json_encode($text, JSON_UNESCAPED_UNICODE), '"'),
            default => $text,
        };
    }
}
