<?php

namespace App\Modules\WhatsApp;

use App\Models\WhatsAppTemplate;
use Illuminate\Support\Str;

/**
 * Lê os parâmetros de um modelo da Meta (cabeçalho, corpo e botões) e monta os `components` do envio. Chaves dos
 * parâmetros: header.<nome|n>, body.<nome|n> e button.<índice>.
 */
final class TemplateSchema
{
    /** Informações que a equipe preenche num modelo (o editor usa os nomes; a Meta recebe {{1}}, {{2}}…). */
    public const VARIABLES = [
        'nome' => ['label' => 'Nome da pessoa', 'example' => 'Maria'],
        'escritorio' => ['label' => 'Escritório', 'example' => 'Silva Advogados'],
        'plano' => ['label' => 'Plano', 'example' => 'Profissional'],
        'remetente' => ['label' => 'Quem envia (equipe)', 'example' => 'Ana'],
        // Mensagens automáticas (avisos da assinatura): preenchidas pelo servidor.
        'valor' => ['label' => 'Valor da fatura', 'example' => 'R$ 189,90'],
        'vencimento' => ['label' => 'Vencimento da fatura', 'example' => '20/11/2026'],
        'data' => ['label' => 'Data (fim do teste ou suspensão)', 'example' => '25/11/2026'],
        // Campanhas (modelos de Marketing que a equipe envia): digitadas em Enviar modelo a cada campanha.
        'campanha' => ['label' => 'Nome da campanha', 'example' => 'Black November'],
        'oferta' => ['label' => 'Oferta da campanha', 'example' => '50% OFF no anual e 20% no mensal'],
        'preco' => ['label' => 'Preço a partir de', 'example' => 'R$ 59,50/mês'],
        'prazo' => ['label' => 'Fim da oferta', 'example' => '30/11'],
        'cupom' => ['label' => 'Código do cupom', 'example' => 'BLACK10'],
        'codigo' => ['label' => 'Código de verificação', 'example' => '483920'],
    ];

    public const CATEGORY_LABELS = ['AUTHENTICATION' => 'Autenticação', 'UTILITY' => 'Utilidade', 'MARKETING' => 'Marketing'];

    public const STATUS_LABELS = [
        'APPROVED' => 'Aprovado', 'PENDING' => 'Em análise', 'REJECTED' => 'Rejeitado', 'PAUSED' => 'Pausado', 'DISABLED' => 'Desativado',
        'IN_APPEAL' => 'Em recurso', 'PENDING_DELETION' => 'Excluindo', 'DELETED' => 'Excluído', 'LIMIT_EXCEEDED' => 'Limite excedido',
        'LOCKED' => 'Bloqueado', 'ARCHIVED' => 'Arquivado',
    ];

    public const QUALITY_LABELS = ['GREEN' => 'Alta', 'YELLOW' => 'Média', 'RED' => 'Baixa', 'UNKNOWN' => 'Sem avaliação'];

    public const REJECTION_LABELS = [
        'ABUSIVE_CONTENT' => 'Conteúdo abusivo', 'INCORRECT_CATEGORY' => 'Categoria incorreta', 'INVALID_FORMAT' => 'Formato inválido',
        'SCAM' => 'Suspeita de golpe', 'TAG_CONTENT_MISMATCH' => 'Conteúdo não corresponde à categoria', 'PROMOTIONAL' => 'Conteúdo promocional',
    ];

    /** @return array<string, mixed>|null */
    public static function component(WhatsAppTemplate $t, string $type): ?array
    {
        foreach ((array) ($t->components ?? []) as $c) {
            if (is_array($c) && strtoupper((string) ($c['type'] ?? '')) === $type) {
                return $c;
            }
        }

        return null;
    }

    /** @return list<string> nomes ou números dos {{...}} na ordem em que aparecem, sem repetir */
    public static function placeholders(?string $text): array
    {
        preg_match_all('/\{\{\s*([a-z0-9_]+)\s*\}\}/i', (string) $text, $m);

        return array_values(array_unique($m[1] ?? []));
    }

    /** @return list<array{key: string, component: string, name: string, label: string, index?: int, url?: string, kind?: string}> */
    public static function parameters(WhatsAppTemplate $t): array
    {
        $params = [];
        $auth = $t->category === 'AUTHENTICATION';
        foreach ((array) ($t->components ?? []) as $c) {
            if (! is_array($c)) {
                continue;
            }
            $type = strtoupper((string) ($c['type'] ?? ''));
            $format = strtoupper((string) ($c['format'] ?? 'TEXT'));
            if ($type === 'HEADER' && $format === 'TEXT') {
                foreach (self::placeholders($c['text'] ?? '') as $p) {
                    $params[] = ['key' => "header.{$p}", 'component' => 'header', 'name' => $p, 'label' => 'Cabeçalho {{'.$p.'}}'];
                }
            }
            if ($type === 'HEADER' && in_array($format, ['IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION'], true)) {
                $params[] = ['key' => 'header.media', 'component' => 'header', 'name' => 'media', 'kind' => strtolower($format), 'label' => 'Cabeçalho com '.match ($format) {
                    'IMAGE' => 'imagem', 'VIDEO' => 'vídeo', 'DOCUMENT' => 'documento', default => 'localização'
                }];
            }
            if ($type === 'BODY') {
                $found = self::placeholders($c['text'] ?? '');
                // Na criação, o corpo do modelo de autenticação não tem texto (a Meta usa o texto padrão com {{1}}).
                if (! $found && $auth) {
                    $found = ['1'];
                }
                foreach ($found as $p) {
                    $params[] = ['key' => "body.{$p}", 'component' => 'body', 'name' => $p, 'label' => 'Corpo {{'.$p.'}}'];
                }
            }
            if ($type === 'BUTTONS') {
                foreach (array_values((array) ($c['buttons'] ?? [])) as $i => $b) {
                    if (! is_array($b)) {
                        continue;
                    }
                    $bt = strtoupper((string) ($b['type'] ?? ''));
                    $kind = match (true) {
                        $bt === 'URL' && str_contains((string) ($b['url'] ?? ''), '{{') => 'url',
                        $bt === 'OTP' => 'url', // autenticação: a Meta guarda o "Copiar código" como botão URL
                        $bt === 'COPY_CODE' => 'copy_code',
                        default => null,
                    };
                    if ($kind) {
                        $params[] = ['key' => "button.{$i}", 'component' => 'button', 'name' => (string) $i, 'index' => $i, 'kind' => $kind, 'label' => 'Botão "'.($kind === 'copy_code' ? TemplateBuilder::COPY_CODE_TEXT : ($b['text'] ?? 'Link')).'"', 'url' => (string) ($b['url'] ?? '')];
                    }
                }
            }
        }

        return $params;
    }

    /**
     * Palpite do que é cada parâmetro: a correspondência guardada ao criar o modelo, o nome do parâmetro e o texto em
     * volta ("Olá, {{1}}" = nome). Serve para preencher a gaveta de envio com o que se sabe da pessoa.
     *
     * @return array<string, string>
     */
    public static function guess(WhatsAppTemplate $t): array
    {
        $map = [];
        $hint = is_array($t->variables) ? $t->variables : [];
        foreach (self::parameters($t) as $p) {
            if (isset($hint[$p['key']]) && is_string($hint[$p['key']])) {
                $map[$p['key']] = $hint[$p['key']];

                continue;
            }
            if ($t->category === 'AUTHENTICATION') {
                $map[$p['key']] = 'codigo';

                continue;
            }
            // Fora da autenticação, o botão Copiar código leva o cupom da campanha.
            if (($p['kind'] ?? null) === 'copy_code') {
                $map[$p['key']] = 'cupom';

                continue;
            }
            if ($p['component'] === 'button' || isset($p['kind'])) {
                continue;
            }
            if (isset(self::VARIABLES[$p['name']])) {
                $map[$p['key']] = $p['name'];

                continue;
            }
            $text = (string) (self::component($t, strtoupper($p['component']))['text'] ?? '');
            $before = Str::lower(Str::ascii(Str::before($text, '{{'.$p['name'].'}}')));
            $before = mb_substr(rtrim($before, " \t\"'*:_~"), -40);
            $var = match (true) {
                (bool) preg_match('/(^|[\s.!?,])(ola|oi|prezad[oa]|car[oa]|bom dia|boa tarde|boa noite),?$/', $before) => 'nome',
                (bool) preg_match('/(escritorio|empresa|conta)$/', $before) => 'escritorio',
                (bool) preg_match('/plano$/', $before) => 'plano',
                (bool) preg_match('/(equipe|atendente|por)$/', $before) => 'remetente',
                (bool) preg_match('/\b(cupom|cupons|coupon)\b[^.!?]{0,60}$/', $before) => 'cupom',
                // No Marketing, "código" é o do cupom (o de verificação só sai em Autenticação e fica mascarado).
                (bool) preg_match('/\b(codigo|code|token|otp)\b[^.!?]{0,60}$/', $before) => $t->category === 'MARKETING' ? 'cupom' : 'codigo',
                default => null,
            };
            if ($var) {
                $map[$p['key']] = $var;
            }
        }

        return $map;
    }

    /**
     * Components do envio (POST /{phone-number-id}/messages, type=template), com um valor por parâmetro e, nas mensagens
     * automáticas, o payload de cada botão de resposta rápida (sem ele, a Meta devolve o texto do botão).
     *
     * @param  array<string, string>  $values  chave do parâmetro => valor
     * @param  array<int, string>  $quickReplies  índice do botão => payload
     * @return list<array<string, mixed>>
     */
    public static function components(WhatsAppTemplate $t, array $values, array $quickReplies = []): array
    {
        $named = strtoupper((string) $t->parameterFormat) === 'NAMED';
        $groups = ['header' => [], 'body' => []];
        $buttons = [];
        foreach (self::parameters($t) as $p) {
            if (($p['kind'] ?? null) !== null && $p['component'] === 'header') {
                continue; // cabeçalho com arquivo: a gaveta não envia (TemplatesService::blocked)
            }
            $value = self::clean($values[$p['key']] ?? null, $p['component'] === 'button' ? 2000 : 500);
            if ($p['component'] === 'button') {
                $buttons[] = ($p['kind'] ?? 'url') === 'copy_code' && $t->category !== 'AUTHENTICATION'
                    ? ['type' => 'button', 'sub_type' => 'copy_code', 'index' => (string) $p['index'], 'parameters' => [['type' => 'coupon_code', 'coupon_code' => mb_substr($value, 0, TemplateBuilder::COUPON_MAX)]]]
                    : ['type' => 'button', 'sub_type' => 'url', 'index' => (string) $p['index'], 'parameters' => [['type' => 'text', 'text' => $value]]];

                continue;
            }
            $param = ['type' => 'text', 'text' => $value];
            if ($named && ! ctype_digit($p['name'])) {
                $param['parameter_name'] = $p['name'];
            }
            $groups[$p['component']][] = $param;
        }
        foreach (array_values((array) (self::component($t, 'BUTTONS')['buttons'] ?? [])) as $i => $b) {
            if (is_array($b) && strtoupper((string) ($b['type'] ?? '')) === 'QUICK_REPLY' && isset($quickReplies[$i]) && $quickReplies[$i] !== '') {
                $buttons[] = ['type' => 'button', 'sub_type' => 'quick_reply', 'index' => (string) $i, 'parameters' => [['type' => 'payload', 'payload' => mb_substr($quickReplies[$i], 0, 256)]]];
            }
        }
        usort($buttons, static fn ($a, $b) => (int) $a['index'] <=> (int) $b['index']);
        $out = [];
        foreach (['header', 'body'] as $type) {
            if ($groups[$type]) {
                $out[] = ['type' => $type, 'parameters' => $groups[$type]];
            }
        }

        return array_merge($out, $buttons);
    }

    /** Texto aceito pela Meta num parâmetro: sem quebras de linha, tabulações ou espaços em sequência, nunca vazio. */
    public static function clean(?string $value, int $max = 500): string
    {
        $v = trim((string) preg_replace('/\s+/u', ' ', (string) $value));

        return $v === '' ? '-' : mb_substr($v, 0, $max);
    }

    /**
     * Texto como a pessoa recebeu (cabeçalho de texto e corpo com os valores do envio), para a linha do tempo. Código
     * sai mascarado: o histórico nunca guarda o que abre uma conta.
     *
     * @param  array<string, string>  $values
     */
    public static function render(WhatsAppTemplate $t, array $values): string
    {
        $guess = self::guess($t);
        $fill = static fn (?string $text, string $component) => (string) preg_replace_callback('/\{\{\s*([a-z0-9_]+)\s*\}\}/i', static function ($m) use ($component, $values, $t, $guess) {
            $key = "{$component}.{$m[1]}";
            if ($t->category === 'AUTHENTICATION' || ($guess[$key] ?? null) === 'codigo') {
                return '••••••';
            }

            return array_key_exists($key, $values) ? self::clean($values[$key]) : $m[0];
        }, (string) $text);
        $header = self::component($t, 'HEADER');
        $title = $header && strtoupper((string) ($header['format'] ?? 'TEXT')) === 'TEXT' && trim((string) ($header['text'] ?? '')) !== '' ? '*'.$fill($header['text'], 'header').'*' : null;

        return trim(implode("\n\n", array_filter([$title, $fill(self::component($t, 'BODY')['text'] ?? '', 'body')])));
    }

    /**
     * O que o modelo enviado mostra além do texto (guardado em `interactive` da mensagem): o arquivo do cabeçalho, o
     * rodapé e os botões, com o link já completo, o telefone e o código do cupom. Sem `values` (mensagem antiga), o
     * link com variável fica sem endereço. O código de verificação nunca é guardado.
     *
     * @param  array<string, string>|null  $values  campos preenchidos no envio (`button.<n>` completa o link e o cupom)
     * @return array{type: 'template', media?: string, footer?: string, buttons?: list<array{kind: string, title: string, url?: string, phone?: string, code?: string}>}
     */
    public static function sent(WhatsAppTemplate $t, ?array $values = null): array
    {
        $header = self::component($t, 'HEADER');
        $format = $header ? strtoupper((string) ($header['format'] ?? 'TEXT')) : 'TEXT';
        $footer = trim((string) (self::component($t, 'FOOTER')['text'] ?? ''));
        $buttons = [];
        foreach (array_values((array) (self::component($t, 'BUTTONS')['buttons'] ?? [])) as $i => $b) {
            if (! is_array($b)) {
                continue;
            }
            $type = strtoupper((string) ($b['type'] ?? ''));
            $title = mb_substr(trim((string) ($b['text'] ?? '')), 0, 60);
            $value = trim((string) ($values["button.{$i}"] ?? ''));
            $button = match ($type) {
                'URL' => ['kind' => 'url', 'title' => $title !== '' ? $title : 'Abrir link'] + self::buttonUrl((string) ($b['url'] ?? ''), $value),
                'PHONE_NUMBER' => ['kind' => 'phone', 'title' => $title !== '' ? $title : 'Ligar'] + (is_string($b['phone_number'] ?? null) && $b['phone_number'] !== '' ? ['phone' => mb_substr($b['phone_number'], 0, 30)] : []),
                'COPY_CODE' => ['kind' => 'copy', 'title' => TemplateBuilder::COPY_CODE_TEXT] + ($value !== '' && $t->category !== 'AUTHENTICATION' ? ['code' => mb_substr($value, 0, TemplateBuilder::COUPON_MAX)] : []),
                'OTP' => ['kind' => 'copy', 'title' => TemplateBuilder::COPY_CODE_TEXT],
                'QUICK_REPLY' => ['kind' => 'reply', 'title' => $title],
                default => $title !== '' ? ['kind' => 'other', 'title' => $title] : null,
            };
            if ($button) {
                $buttons[] = $button;
            }
        }

        return array_filter([
            'type' => 'template',
            'media' => in_array($format, ['IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION'], true) ? strtolower($format) : null,
            'footer' => $footer !== '' ? mb_substr($footer, 0, 60) : null,
            'buttons' => $buttons ?: null,
        ], static fn ($v) => $v !== null);
    }

    /** @return array{url?: string} endereço do botão de link (com a variável completada), só http(s) */
    private static function buttonUrl(string $url, string $value): array
    {
        if (str_contains($url, '{{')) {
            if ($value === '') {
                return [];
            }
            // A Meta completa o link com o valor como veio no envio.
            $url = (string) preg_replace_callback('/\{\{\s*[a-z0-9_]+\s*\}\}/i', static fn () => $value, $url);
        }

        return preg_match('#^https?://[^\s<>"]+$#i', $url) && mb_strlen($url) <= 2000 ? ['url' => $url] : [];
    }

    /**
     * Texto de exemplo do modelo com as variáveis trocadas pelos exemplos (prévia nas telas).
     *
     * @return array{header: string|null, media: string|null, body: string, footer: string|null, buttons: list<array{type: string, text: string, url?: string}>}
     */
    public static function preview(WhatsAppTemplate $t): array
    {
        $examples = array_map(static fn ($v) => $v['example'], self::VARIABLES);
        $hint = self::guess($t);
        $fill = static fn (?string $text, string $prefix) => (string) preg_replace_callback('/\{\{\s*([a-z0-9_]+)\s*\}\}/i', static function ($m) use ($examples, $hint, $prefix, $t) {
            $var = $hint["{$prefix}.{$m[1]}"] ?? $m[1];

            return $examples[$var] ?? ($t->category === 'AUTHENTICATION' ? $examples['codigo'] : '{{'.$m[1].'}}');
        }, (string) $text);
        $header = self::component($t, 'HEADER');
        $format = $header ? strtoupper((string) ($header['format'] ?? 'TEXT')) : null;
        $buttons = [];
        foreach ((array) (self::component($t, 'BUTTONS')['buttons'] ?? []) as $b) {
            if (is_array($b)) {
                $type = strtoupper((string) ($b['type'] ?? ''));
                // A Meta guarda o Copiar código com o texto em inglês; o WhatsApp mostra "Copiar código".
                $buttons[] = ['type' => $type, 'text' => $type === 'COPY_CODE' ? TemplateBuilder::COPY_CODE_TEXT : (string) ($b['text'] ?? '')] + (isset($b['url']) && is_string($b['url']) ? ['url' => $b['url']] : []);
            }
        }
        $body = (string) (self::component($t, 'BODY')['text'] ?? '');
        if ($t->category === 'AUTHENTICATION' && $body === '') {
            $body = '*{{1}}* é seu código de verificação.';
        }

        return [
            'header' => $format === 'TEXT' ? $fill($header['text'] ?? '', 'header') : null,
            'media' => $format && $format !== 'TEXT' ? strtolower($format) : null,
            'body' => $fill($body, 'body'),
            'footer' => isset(self::component($t, 'FOOTER')['text']) ? (string) self::component($t, 'FOOTER')['text'] : null,
            'buttons' => $buttons,
        ];
    }
}
