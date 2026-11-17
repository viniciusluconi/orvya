<?php

namespace App\Modules\WhatsApp;

use App\Models\WhatsAppTemplate;
use App\Modules\Support\Outreach\OutreachJourneys;

/**
 * Monta o corpo de criação e edição de modelo (POST /{waba}/message_templates e POST /{template-id}) a partir do
 * formulário do painel (porte do ODSign).
 *
 * - Utilidade e Marketing: cabeçalho de texto opcional (até 1 variável), corpo (até 20 variáveis), rodapé opcional e
 *   até 3 botões (resposta rápida, link fixo em https e, só no Marketing, um Copiar código com o cupom). No editor as
 *   variáveis têm nome ({{nome}}); na Meta viram parâmetros numerados ({{1}}, {{2}}…), e a correspondência fica
 *   guardada no modelo (coluna `variables`; o Copiar código fica como `button.<índice>` => cupom). Marketing pede um
 *   botão de resposta para a pessoa parar de receber ("Parar promoções").
 * - Autenticação: texto padrão da Meta ("{{1}} é seu código de verificação."), aviso de segurança opcional, validade
 *   do código no rodapé e o botão "Copiar código". Os códigos do Orvya continuam pelo SMS+: o modelo só é criado.
 */
final class TemplateBuilder
{
    public const LANGUAGES = ['pt_BR' => 'Português (Brasil)', 'en_US' => 'Inglês (EUA)', 'es' => 'Espanhol'];

    /** Categorias que o painel cria. */
    public const CATEGORIES = ['UTILITY', 'MARKETING', 'AUTHENTICATION'];

    /** reply: resposta rápida; url: link fixo (https); copy_code: copia o cupom (só Marketing, um por modelo). */
    public const BUTTON_TYPES = ['reply', 'url', 'copy_code'];

    /** Texto do Copiar código: a Meta não deixa mudar, e o WhatsApp mostra assim em português. */
    public const COPY_CODE_TEXT = 'Copiar código';

    /** Tamanho máximo do cupom no Copiar código (limite da Meta). */
    public const COUPON_MAX = 20;

    public const CODE_TTL_MINUTES = 10;

    /**
     * Regras da Meta para o texto (erros por campo; vazio = ok).
     *
     * @param  array<string, mixed>  $data
     * @return array<string, string>
     */
    public static function problems(array $data): array
    {
        if (! in_array($data['category'] ?? '', ['UTILITY', 'MARKETING'], true)) {
            return [];
        }
        $errors = [];
        if (trim((string) ($data['body'] ?? '')) === '') {
            $errors['body'] = 'Escreva o texto da mensagem.';
        }
        $buttons = self::buttons($data);
        $urls = array_filter($buttons, static fn ($b) => $b['type'] === 'url');
        $codes = array_filter($buttons, static fn ($b) => $b['type'] === 'copy_code');
        if (count($buttons) > 3) {
            $errors['buttons'] = 'Use no máximo 3 botões: com mais, o WhatsApp esconde parte deles.';
        } elseif (count($urls) > 2) {
            $errors['buttons'] = 'A Meta aceita no máximo 2 botões de link.';
        } elseif ($codes && ($data['category'] ?? '') !== 'MARKETING') {
            $errors['buttons'] = 'O botão Copiar código só existe em modelos de Marketing.';
        } elseif (count($codes) > 1) {
            $errors['buttons'] = 'A Meta aceita só 1 botão Copiar código por modelo.';
        } elseif (count(array_unique(array_map(static fn ($b) => mb_strtolower($b['text']), $buttons))) < count($buttons)) {
            $errors['buttons'] = 'Cada botão precisa de um texto diferente.';
        } else {
            foreach ($urls as $b) {
                if (! preg_match('#^https://[^\s{}]+$#', $b['url'])) {
                    $errors['buttons'] = 'O link do botão precisa começar com https:// e não pode ter variáveis.';
                    break;
                }
            }
        }
        $stop = array_filter($buttons, static fn ($b) => $b['type'] === 'reply' && OutreachJourneys::buttonAction($b['text']) === 'stop');
        if (! isset($errors['buttons']) && ($data['category'] ?? '') === 'MARKETING' && ! $stop) {
            $errors['buttons'] = 'Modelos de Marketing precisam de um botão de resposta para a pessoa parar de receber (ex.: Parar promoções).';
        }
        $known = array_keys(array_filter(TemplateSchema::VARIABLES, static fn ($v, $k) => $k !== 'codigo', ARRAY_FILTER_USE_BOTH));
        foreach (['header' => 1, 'body' => 20] as $field => $max) {
            $text = trim((string) ($data[$field] ?? ''));
            if ($text === '') {
                continue;
            }
            preg_match_all('/\{\{\s*([a-z0-9_]+)\s*\}\}/i', $text, $m);
            $vars = $m[1];
            if (substr_count($text, '{{') !== count($vars) || substr_count($text, '}}') !== count($vars)) {
                $errors[$field] = 'Confira as chaves: cada variável fica entre {{ e }}.';
            } elseif ($unknown = array_diff(array_unique(array_map('strtolower', $vars)), $known)) {
                $errors[$field] = 'Variável desconhecida: {{'.implode('}}, {{', $unknown).'}}. Use os botões de variável.';
            } elseif (count($vars) > $max) {
                $errors[$field] = $field === 'header' ? 'O cabeçalho aceita no máximo 1 variável.' : 'Use no máximo 20 variáveis.';
            } elseif ($field === 'body' && (preg_match('/^\s*\{\{/', $text) || preg_match('/\}\}[\s.!?…]*$/u', $text))) {
                $errors[$field] = 'A Meta não aceita variável no começo ou no fim do texto: comece e termine com texto.';
            } elseif (preg_match('/\}\}\s*\{\{/', $text)) {
                $errors[$field] = 'Separe as variáveis com texto (a Meta não aceita duas variáveis seguidas).';
            } elseif ($field === 'body' && $vars && mb_strlen(trim((string) preg_replace('/\{\{[^}]+\}\}/', '', $text))) < count($vars) * 10) {
                $errors[$field] = 'Texto curto demais para a quantidade de variáveis: a Meta recusa modelos assim.';
            }
        }
        if (str_contains((string) ($data['footer'] ?? ''), '{{')) {
            $errors['footer'] = 'O rodapé não aceita variáveis.';
        }

        return $errors;
    }

    /**
     * Corpo do POST de criação e a correspondência parâmetro => variável.
     *
     * @param  array<string, mixed>  $data
     * @return array{payload: array<string, mixed>, variables: array<string, string>}
     */
    public static function build(array $data): array
    {
        $components = self::components($data);

        return [
            'payload' => ['name' => $data['name'], 'language' => $data['language'], 'category' => $data['category']]
                + ($data['category'] === 'AUTHENTICATION' ? ['message_send_ttl_seconds' => min(900, max(30, self::minutes($data) * 60))] : [])
                + ['components' => $components['components']],
            'variables' => $components['variables'],
        ];
    }

    private static function minutes(array $data): int
    {
        return (int) ($data['codeExpirationMinutes'] ?? 0) ?: self::CODE_TTL_MINUTES;
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array{components: list<array<string, mixed>>, variables: array<string, string>}
     */
    public static function components(array $data): array
    {
        if (($data['category'] ?? '') === 'AUTHENTICATION') {
            return ['variables' => ['body.1' => 'codigo', 'button.0' => 'codigo'], 'components' => [
                ['type' => 'BODY', 'add_security_recommendation' => (bool) ($data['securityRecommendation'] ?? true)],
                ['type' => 'FOOTER', 'code_expiration_minutes' => self::minutes($data)],
                ['type' => 'BUTTONS', 'buttons' => [['type' => 'OTP', 'otp_type' => 'COPY_CODE', 'text' => trim((string) ($data['buttonText'] ?? '')) ?: 'Copiar código']]],
            ]];
        }
        $components = [];
        $variables = [];
        if ($header = trim((string) ($data['header'] ?? ''))) {
            [$text, $vars] = self::positional($header);
            $c = ['type' => 'HEADER', 'format' => 'TEXT', 'text' => $text];
            if ($vars) {
                $c['example'] = ['header_text' => array_map(static fn ($v) => self::example($v), $vars)];
                foreach ($vars as $i => $v) {
                    $variables['header.'.($i + 1)] = $v;
                }
            }
            $components[] = $c;
        }
        [$text, $vars] = self::positional(trim((string) ($data['body'] ?? '')));
        $c = ['type' => 'BODY', 'text' => $text];
        if ($vars) {
            $c['example'] = ['body_text' => [array_map(static fn ($v) => self::example($v), $vars)]];
            foreach ($vars as $i => $v) {
                $variables['body.'.($i + 1)] = $v;
            }
        }
        $components[] = $c;
        if ($footer = trim((string) ($data['footer'] ?? ''))) {
            $components[] = ['type' => 'FOOTER', 'text' => $footer];
        }
        $buttons = [];
        foreach (self::buttons($data) as $i => $b) {
            if ($b['type'] === 'copy_code') {
                // O exemplo vai para a análise da Meta; no envio, o cupom digitado pela equipe.
                $buttons[] = ['type' => 'COPY_CODE', 'example' => self::example('cupom')];
                $variables["button.{$i}"] = 'cupom';

                continue;
            }
            $buttons[] = $b['type'] === 'reply' ? ['type' => 'QUICK_REPLY', 'text' => $b['text']] : ['type' => 'URL', 'text' => $b['text'], 'url' => $b['url']];
        }
        if ($buttons) {
            $components[] = ['type' => 'BUTTONS', 'buttons' => $buttons];
        }

        return ['components' => $components, 'variables' => $variables];
    }

    /**
     * Botões do formulário na ordem da Meta: links e Copiar código primeiro (na ordem do formulário), respostas rápidas
     * depois (a Meta recusa os grupos misturados).
     *
     * @param  array<string, mixed>  $data
     * @return list<array{type: string, text: string, url: string}>
     */
    public static function buttons(array $data): array
    {
        $list = [];
        foreach ((array) ($data['buttons'] ?? []) as $b) {
            $type = is_array($b) ? (string) ($b['type'] ?? '') : '';
            $text = $type === 'copy_code' ? self::COPY_CODE_TEXT : (is_array($b) ? trim((string) ($b['text'] ?? '')) : '');
            if (in_array($type, self::BUTTON_TYPES, true) && $text !== '') {
                $list[] = ['type' => $type, 'text' => $text, 'url' => $type === 'url' ? trim((string) ($b['url'] ?? '')) : ''];
            }
        }
        usort($list, static fn ($a, $b) => ($a['type'] === 'reply') <=> ($b['type'] === 'reply'));

        return $list;
    }

    /**
     * {{nome}} … {{escritorio}} => {{1}} … {{2}} (cada ocorrência ganha o próximo número).
     *
     * @return array{0: string, 1: list<string>}
     */
    public static function positional(string $text): array
    {
        $vars = [];
        $out = preg_replace_callback('/\{\{\s*([a-z0-9_]+)\s*\}\}/i', static function ($m) use (&$vars) {
            $vars[] = strtolower($m[1]);

            return '{{'.count($vars).'}}';
        }, $text);

        return [(string) $out, $vars];
    }

    private static function example(string $variable): string
    {
        return TemplateSchema::VARIABLES[$variable]['example'] ?? $variable;
    }

    /**
     * Formulário a partir de um modelo existente (duplicar ou editar). Null quando o modelo tem recursos que o editor
     * não monta (arquivo no cabeçalho, botão de telefone, link com variável, marketing…): edite no WhatsApp Manager.
     *
     * @return array<string, mixed>|null
     */
    public static function form(WhatsAppTemplate $t): ?array
    {
        $base = ['name' => $t->name, 'language' => $t->language, 'category' => $t->category];
        if ($t->category === 'AUTHENTICATION') {
            $body = TemplateSchema::component($t, 'BODY') ?? [];
            $footer = TemplateSchema::component($t, 'FOOTER') ?? [];
            $button = TemplateSchema::component($t, 'BUTTONS')['buttons'][0] ?? [];
            preg_match('/(\d+)/', (string) ($footer['text'] ?? ''), $m);

            return $base + [
                'securityRecommendation' => (bool) ($body['add_security_recommendation'] ?? mb_substr_count((string) ($body['text'] ?? ''), '.') > 1),
                'codeExpirationMinutes' => (int) ($footer['code_expiration_minutes'] ?? ($m[1] ?? self::CODE_TTL_MINUTES)),
                'buttonText' => (string) ($button['text'] ?? 'Copiar código'),
                'header' => '', 'body' => '', 'footer' => '', 'buttons' => [],
            ];
        }
        if (! in_array($t->category, ['UTILITY', 'MARKETING'], true)) {
            return null;
        }
        $hint = is_array($t->variables) ? $t->variables : [];
        $named = static fn (string $prefix, string $text) => (string) preg_replace_callback('/\{\{\s*([a-z0-9_]+)\s*\}\}/i', static fn ($m) => '{{'.($hint["{$prefix}.{$m[1]}"] ?? (ctype_digit($m[1]) ? 'variavel_'.$m[1] : $m[1])).'}}', $text);
        $header = TemplateSchema::component($t, 'HEADER');
        $format = $header ? strtoupper((string) ($header['format'] ?? 'TEXT')) : null;
        if ($format && $format !== 'TEXT') {
            return null;
        }
        $buttons = [];
        foreach ((array) (TemplateSchema::component($t, 'BUTTONS')['buttons'] ?? []) as $b) {
            $type = strtoupper((string) ($b['type'] ?? ''));
            $url = (string) ($b['url'] ?? '');
            $kind = match (true) {
                $type === 'QUICK_REPLY' => 'reply',
                $type === 'URL' && ! str_contains($url, '{{') => 'url',
                $type === 'COPY_CODE' => 'copy_code',
                default => null,
            };
            if (! $kind) {
                return null;
            }
            $buttons[] = ['type' => $kind, 'text' => $kind === 'copy_code' ? self::COPY_CODE_TEXT : (string) ($b['text'] ?? ''), 'url' => $kind === 'url' ? $url : ''];
        }
        if (count($buttons) > 3) {
            return null;
        }

        return $base + [
            'header' => $format === 'TEXT' ? $named('header', (string) ($header['text'] ?? '')) : '',
            'body' => $named('body', (string) (TemplateSchema::component($t, 'BODY')['text'] ?? '')),
            'footer' => (string) (TemplateSchema::component($t, 'FOOTER')['text'] ?? ''),
            'buttons' => $buttons,
            'securityRecommendation' => true,
            'codeExpirationMinutes' => self::CODE_TTL_MINUTES,
            'buttonText' => 'Copiar código',
        ];
    }
}
