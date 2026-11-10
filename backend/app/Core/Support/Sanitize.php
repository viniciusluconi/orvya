<?php

namespace App\Core\Support;

use Dom\Element;
use Dom\HTMLDocument;
use Dom\Node;
use Dom\Text;

/** Sanitização de HTML rico do usuário antes de salvar, com a lista de permissões do Orvya original. */
final class Sanitize
{
    private const ALLOWED_TAGS = ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'span', 'mark', 'ul', 'ol', 'li', 'a', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'div'];

    private const ALLOWED_ATTRIBUTES = ['a' => ['href', 'target', 'rel'], 'span' => ['style'], 'mark' => ['style', 'data-color'], 'p' => ['style'], 'h2' => ['style'], 'h1' => ['style'], 'div' => ['style'], 'td' => ['colspan', 'rowspan'], 'th' => ['colspan', 'rowspan']];

    private const NON_TEXT_TAGS = ['script', 'style', 'textarea', 'option', 'noscript'];

    private const SELF_CLOSING = ['img', 'br', 'hr', 'area', 'base', 'basefont', 'input', 'link', 'meta'];

    private const ALLOWED_SCHEMES = ['http', 'https', 'mailto'];

    public static function cleanHtml(?string $html): string
    {
        return self::render($html ?? '', self::ALLOWED_TAGS);
    }

    public static function plainText(?string $html): string
    {
        return trim(self::render($html ?? '', []));
    }

    /** @param list<string> $allowedTags */
    private static function render(string $html, array $allowedTags): string
    {
        if ($html === '') {
            return '';
        }
        $doc = HTMLDocument::createFromString('<!doctype html><html><body>'.$html.'</body></html>', LIBXML_NOERROR);
        $body = $doc->body;
        if ($body === null) {
            return '';
        }
        $out = '';
        foreach ($body->childNodes as $child) {
            $out .= self::node($child, $allowedTags);
        }

        return $out;
    }

    /** @param list<string> $allowedTags */
    private static function node(Node $node, array $allowedTags): string
    {
        if ($node instanceof Text) {
            return self::escape($node->nodeValue ?? '');
        }
        if (! $node instanceof Element) {
            return '';
        }
        $tag = strtolower($node->localName);
        if (in_array($tag, self::NON_TEXT_TAGS, true)) {
            return '';
        }
        $inner = '';
        foreach ($node->childNodes as $child) {
            $inner .= self::node($child, $allowedTags);
        }
        if (! in_array($tag, $allowedTags, true)) {
            return $inner;
        }
        $attributes = self::attributes($node, $tag);
        if (in_array($tag, self::SELF_CLOSING, true)) {
            return "<$tag$attributes />";
        }

        return "<$tag$attributes>$inner</$tag>";
    }

    private static function attributes(Element $node, string $tag): string
    {
        $values = [];
        foreach ($node->attributes as $attribute) {
            $values[strtolower($attribute->name)] = $attribute->value;
        }
        if ($tag === 'a') {
            $values['target'] = '_blank';
            $values['rel'] = 'noopener noreferrer';
        }
        $allowed = self::ALLOWED_ATTRIBUTES[$tag] ?? [];
        $out = '';
        foreach ($values as $name => $value) {
            if (! in_array($name, $allowed, true)) {
                continue;
            }
            if ($name === 'href' && ($value === '' || self::naughtyHref($value))) {
                continue;
            }
            if ($name === 'style') {
                $value = self::style($value);
                if ($value === '') {
                    continue;
                }
            }
            $out .= ' '.$name.'="'.self::escape($value, true).'"';
        }

        return $out;
    }

    private static function naughtyHref(string $href): bool
    {
        $clean = preg_replace('/[\x00-\x20]+/u', '', $href) ?? '';
        $clean = preg_replace('/<!--.*?-->/s', '', $clean) ?? '';
        if (preg_match('/^([a-zA-Z][a-zA-Z0-9.\-+]*):/', $clean, $m)) {
            return ! in_array(strtolower($m[1]), self::ALLOWED_SCHEMES, true);
        }

        return false;
    }

    private static function style(string $style): string
    {
        $color = '/^#[0-9a-f]{3,8}$|^rgb\(/i';
        $rules = ['color' => $color, 'background-color' => $color, 'text-align' => '/^(left|right|center|justify)$/'];
        $kept = [];
        foreach (explode(';', $style) as $declaration) {
            $position = strpos($declaration, ':');
            if ($position === false) {
                continue;
            }
            $property = strtolower(trim(substr($declaration, 0, $position)));
            $value = trim(substr($declaration, $position + 1));
            if (isset($rules[$property]) && preg_match($rules[$property], $value)) {
                $kept[] = "$property:$value";
            }
        }

        return implode(';', $kept);
    }

    private static function escape(string $value, bool $attribute = false): string
    {
        $value = str_replace(['&', '<', '>'], ['&amp;', '&lt;', '&gt;'], $value);

        return $attribute ? str_replace('"', '&quot;', $value) : $value;
    }
}
