<?php

namespace App\Modules\Support\Assistant;

use App\Core\Shared\Validators;

/**
 * Filtro de saída do assistente, sem modelo, aplicado antes de enviar qualquer resposta: o que não pode sair numa
 * mensagem de WhatsApp sai mascarado, mesmo que o modelo tenha escrito.
 *
 * - CPF e CNPJ completos e válidos (com ou sem pontuação);
 * - códigos de 6 dígitos soltos (a nota de 1 a 5 não é afetada);
 * - links com segredo: convite (/invite/), nova senha (/reset-password/), agenda (ical) e qualquer `token=`;
 * - sequências longas com cara de token ou chave (32+ caracteres sem espaço, com letras e números misturados).
 *
 * O histórico que vai ao modelo passa pelo mesmo filtro (`forModel`), menos os códigos de 6 dígitos: o único que a pessoa
 * digita aqui é o do e-mail, que a ferramenta confere.
 */
final class OutputFilter
{
    public const MASK = '••••••';

    public static function apply(string $text, bool $codes = true): string
    {
        // Links com segredo, inteiros (o endereço todo some, com o caminho e a consulta).
        $text = (string) preg_replace('~https?://\S*(?:/invite/|/reset-password/|/ical/|[?&](?:token|code|key)=)\S*~iu', '[link pessoal removido]', $text);
        $text = (string) preg_replace('~(?<![\w/])/(?:invite|reset-password)/[A-Za-z0-9._-]{8,}~u', '[link pessoal removido]', $text);

        // CPF (11) e CNPJ (14) completos e válidos.
        $text = (string) preg_replace_callback('~(?<![\d])(\d{3}\.?\d{3}\.?\d{3}-?\d{2}|\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2})(?![\d])~u', static function (array $m) {
            $digits = Validators::onlyDigits($m[1]);

            return (strlen($digits) === 11 && Validators::isValidCpf($digits)) || (strlen($digits) === 14 && Validators::isValidCnpj($digits)) ? '[documento oculto]' : $m[1];
        }, $text);

        // Códigos de 6 dígitos soltos, também no fim da frase ("é 482913."), mas não parte de valores, datas,
        // telefones, documentos ou protocolos (AT-261113-ABCDE).
        if ($codes) {
            $text = (string) preg_replace('~(?<![\w\-/.:,])\d{6}(?![\w\-])(?![/.:,]\w)~u', self::MASK, $text);
        }

        // Tokens e chaves: 32+ caracteres seguidos, misturando letras e números.
        return (string) preg_replace_callback('~(?<![\w/.\-])[A-Za-z0-9_\-]{32,}(?![\w/\-])(?![.:,]\w)~u', static fn (array $m) => preg_match('/\d/', $m[0]) && preg_match('/[A-Za-z]/', $m[0]) ? '[removido]' : $m[0], $text);
    }

    /** O que vai ao modelo (histórico da conversa): sem documentos, links pessoais nem tokens. */
    public static function forModel(string $text): string
    {
        return self::apply($text, false);
    }
}
