<?php

namespace App\Core\Validation;

use App\Core\Support\Js;
use App\Core\Support\WhatwgUrl;
use Closure;

/**
 * Esquema de validação com a mesma semântica do Zod 4 usado no Orvya original:
 * valores padrão, transformações, coerção, remoção de chaves desconhecidas e mensagens por campo.
 * O validador nativo do Laravel não transforma nem normaliza valores, o que mudaria os dados gravados.
 * Veja os construtores em Z. Cada método devolve uma cópia: os esquemas podem ser compartilhados.
 */
final class Schema
{
    private string $kind;

    /** @var array<string, mixed> */
    private array $def;

    /** @var list<array<string, mixed>> */
    private array $checks = [];

    private string|Closure|null $error = null;

    /** @param array<string, mixed> $def */
    public function __construct(string $kind, array $def = [], string|Closure|null $error = null)
    {
        $this->kind = $kind;
        $this->def = $def;
        $this->error = $error;
    }

    // ---------- API pública ----------

    public function parse(mixed $value): mixed
    {
        $r = $this->safeParse($value);
        if (! $r['success']) {
            throw $r['error'];
        }

        return $r['data'];
    }

    /** @return array{success: bool, data?: mixed, error?: ZodError} */
    public function safeParse(mixed $value): array
    {
        [$out, $issues] = $this->run($value);
        if ($issues !== []) {
            return ['success' => false, 'error' => new ZodError(array_values($issues))];
        }

        return ['success' => true, 'data' => $out === Undefined::get() ? null : $out];
    }

    // ---------- Encadeamento ----------

    public function optional(): self
    {
        return new self('optional', ['inner' => $this]);
    }

    public function nullable(): self
    {
        return new self('nullable', ['inner' => $this]);
    }

    public function nullish(): self
    {
        return $this->optional()->nullable();
    }

    public function default(mixed $value): self
    {
        return new self('default', ['inner' => $this, 'value' => $value]);
    }

    /** O callback recebe null quando o valor está ausente. Para devolver ausência, retorne Z::undefined(). */
    public function transform(callable $fn): self
    {
        return new self('pipe', ['in' => $this, 'out' => new self('transform', ['fn' => $fn])]);
    }

    public function pipe(self $next): self
    {
        return new self('pipe', ['in' => $this, 'out' => $next]);
    }

    public function or(self $other): self
    {
        return new self('union', ['options' => [$this, $other]]);
    }

    public function and(self $other): self
    {
        return new self('intersection', ['left' => $this, 'right' => $other]);
    }

    /** @param string|array{error?: string|Closure, message?: string, path?: list<string|int>, abort?: bool}|null $params */
    public function refine(callable $fn, string|array|null $params = null): self
    {
        $p = self::params($params);

        return $this->withCheck(['type' => 'refine', 'fn' => $fn, 'error' => $p['error'], 'path' => $p['path'] ?? null, 'abort' => $p['abort'] ?? false]);
    }

    /** O callback recebe ($valor, $ctx); use $ctx->addIssue(['message' => ..., 'path' => [...]]). */
    public function superRefine(callable $fn): self
    {
        return $this->withCheck(['type' => 'super', 'fn' => $fn]);
    }

    // ---------- Texto ----------

    public function trim(): self
    {
        return $this->withCheck(['type' => 'overwrite', 'fn' => static fn ($v) => is_string($v) ? Js::trim($v) : $v]);
    }

    public function toLowerCase(): self
    {
        return $this->withCheck(['type' => 'overwrite', 'fn' => static fn ($v) => is_string($v) ? mb_strtolower($v, 'UTF-8') : $v]);
    }

    public function toUpperCase(): self
    {
        return $this->withCheck(['type' => 'overwrite', 'fn' => static fn ($v) => is_string($v) ? mb_strtoupper($v, 'UTF-8') : $v]);
    }

    public function min(int|float $n, string|array|null $params = null): self
    {
        return $this->kind === 'number' ? $this->gte($n, $params) : $this->withCheck(['type' => 'min_length', 'value' => $n, 'error' => self::params($params)['error']]);
    }

    public function max(int|float $n, string|array|null $params = null): self
    {
        return $this->kind === 'number' ? $this->lte($n, $params) : $this->withCheck(['type' => 'max_length', 'value' => $n, 'error' => self::params($params)['error']]);
    }

    public function length(int $n, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'exact_length', 'value' => $n, 'error' => self::params($params)['error']]);
    }

    public function nonempty(string|array|null $params = null): self
    {
        return $this->min(1, $params);
    }

    public function regex(string $pattern, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'format', 'format' => 'regex', 'pattern' => $pattern, 'error' => self::params($params)['error']]);
    }

    public function email(string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'format', 'format' => 'email', 'pattern' => "/^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$/D", 'error' => self::params($params)['error']]);
    }

    public function uuid(string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'format', 'format' => 'uuid', 'pattern' => '/^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/D', 'error' => self::params($params)['error']]);
    }

    public function url(string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'url', 'error' => self::params($params)['error']]);
    }

    /** @param array{offset?: bool, local?: bool, precision?: int, message?: string, error?: string}|string|null $params */
    public function datetime(array|string|null $params = null): self
    {
        $options = is_array($params) ? $params : [];

        return $this->withCheck(['type' => 'format', 'format' => 'datetime', 'pattern' => self::datetimeRegex($options), 'error' => self::params($params)['error']]);
    }

    public function includes(string $needle, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'format', 'format' => 'includes', 'needle' => $needle, 'error' => self::params($params)['error']]);
    }

    public function startsWith(string $prefix, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'format', 'format' => 'starts_with', 'needle' => $prefix, 'error' => self::params($params)['error']]);
    }

    public function endsWith(string $suffix, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'format', 'format' => 'ends_with', 'needle' => $suffix, 'error' => self::params($params)['error']]);
    }

    // ---------- Números ----------

    public function int(string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'int', 'error' => self::params($params)['error']]);
    }

    public function gte(int|float $n, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'gte', 'value' => $n, 'inclusive' => true, 'error' => self::params($params)['error']]);
    }

    public function gt(int|float $n, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'gte', 'value' => $n, 'inclusive' => false, 'error' => self::params($params)['error']]);
    }

    public function lte(int|float $n, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'lte', 'value' => $n, 'inclusive' => true, 'error' => self::params($params)['error']]);
    }

    public function lt(int|float $n, string|array|null $params = null): self
    {
        return $this->withCheck(['type' => 'lte', 'value' => $n, 'inclusive' => false, 'error' => self::params($params)['error']]);
    }

    public function positive(string|array|null $params = null): self
    {
        return $this->gt(0, $params);
    }

    public function nonnegative(string|array|null $params = null): self
    {
        return $this->gte(0, $params);
    }

    public function negative(string|array|null $params = null): self
    {
        return $this->lt(0, $params);
    }

    public function nonpositive(string|array|null $params = null): self
    {
        return $this->lte(0, $params);
    }

    public function finite(): self
    {
        return $this;
    }

    // ---------- Objetos ----------

    public function strict(): self
    {
        return $this->withDef(['mode' => 'strict']);
    }

    public function strip(): self
    {
        return $this->withDef(['mode' => 'strip']);
    }

    public function passthrough(): self
    {
        return $this->withDef(['mode' => 'passthrough']);
    }

    /** @param array<string, self> $shape */
    public function extend(array $shape): self
    {
        return $this->withDef(['shape' => array_merge($this->def['shape'], $shape)]);
    }

    public function merge(self $other): self
    {
        return $this->withDef(['shape' => array_merge($this->def['shape'], $other->def['shape'])]);
    }

    /** @param list<string> $keys */
    public function pick(array $keys): self
    {
        return $this->withDef(['shape' => array_intersect_key($this->def['shape'], array_flip($keys))]);
    }

    /** @param list<string> $keys */
    public function omit(array $keys): self
    {
        return $this->withDef(['shape' => array_diff_key($this->def['shape'], array_flip($keys))]);
    }

    /** @param list<string>|null $keys todas as chaves quando omitido */
    public function partial(?array $keys = null): self
    {
        $shape = [];
        foreach ($this->def['shape'] as $key => $schema) {
            $shape[$key] = $keys === null || in_array($key, $keys, true) ? $schema->optional() : $schema;
        }

        return $this->withDef(['shape' => $shape]);
    }

    /** @return array<string, self> */
    public function shape(): array
    {
        return $this->def['shape'] ?? [];
    }

    /** O elemento de um esquema de lista. */
    public function element(): self
    {
        return $this->def['element'];
    }

    // ---------- Execução interna ----------

    /** @return array{0: mixed, 1: list<array<string, mixed>>} */
    public function run(mixed $value): array
    {
        [$out, $issues, $aborted] = $this->parseSelf($value);

        return $this->checks === [] ? [$out, $issues] : $this->runChecks($out, $issues, $aborted);
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseSelf(mixed $v): array
    {
        return match ($this->kind) {
            'string' => is_string($v) ? [$v, [], false] : $this->typeError('string', $v),
            'number' => $this->parseNumber($v),
            'boolean' => is_bool($v) ? [$v, [], false] : $this->typeError('boolean', $v),
            'null' => $v === null ? [$v, [], false] : $this->typeError('null', $v),
            'undefined' => $v === Undefined::get() ? [$v, [], false] : $this->typeError('undefined', $v),
            'any' => [JsonShape::plain($v), [], false],
            'literal', 'enum' => $this->parseValues($v),
            'array' => $this->parseArray($v),
            'object' => $this->parseObject($v),
            'record' => $this->parseRecord($v),
            'union' => $this->parseUnion($v),
            'discriminated' => $this->parseDiscriminated($v),
            'intersection' => $this->parseIntersection($v),
            'optional' => $this->parseOptional($v),
            'nullable' => $v === null ? [null, [], false] : $this->inner($this->def['inner'], $v),
            'default' => $v === Undefined::get() ? [self::defaultValue($this->def['value']), [], false] : $this->inner($this->def['inner'], $v),
            'pipe' => $this->parsePipe($v),
            'transform' => $this->parseTransform($v),
        };
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function inner(self $schema, mixed $v): array
    {
        [$out, $issues] = $schema->run($v);

        return [$out, $issues, self::aborted($issues)];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseOptional(mixed $v): array
    {
        $inner = $this->def['inner'];
        if ($v === Undefined::get()) {
            // zod 4.6.7 (`$ZodOptional`): a ausência só chega ao esquema interno quando ele substitui o valor (`default`);
            // nos demais casos continua ausente, sem rodar transformações. Se o interno falhar, o resultado é `undefined`.
            if ($inner->optin() !== 'defaulted') {
                return [$v, [], false];
            }
            [$out, $issues] = $inner->run($v);

            return [$issues === [] ? $out : $v, [], false];
        }

        return $this->inner($inner, $v);
    }

    /** `_zod.optin` do zod 4.6.7: 'defaulted' substitui a ausência, 'optional' a aceita, null a recusa. */
    public function optin(): ?string
    {
        return match ($this->kind) {
            'default' => 'defaulted',
            'optional' => $this->def['inner']->optin() === 'defaulted' ? 'defaulted' : 'optional',
            'nullable' => $this->def['inner']->optin(),
            'pipe' => $this->def['in']->optin(),
            'union' => (static function (array $options): ?string {
                $rungs = array_map(static fn (self $o) => $o->optin(), $options);

                return in_array('defaulted', $rungs, true) ? 'defaulted' : (array_filter($rungs) !== [] ? 'optional' : null);
            })($this->def['options']),
            default => null,
        };
    }

    public function acceptsUndefined(): bool
    {
        return match ($this->kind) {
            'optional', 'default' => true,
            'nullable' => $this->def['inner']->acceptsUndefined(),
            'pipe' => $this->def['in']->acceptsUndefined(),
            'union' => array_reduce($this->def['options'], static fn ($c, $o) => $c || $o->acceptsUndefined(), false),
            default => false,
        };
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseNumber(mixed $v): array
    {
        if ($this->def['coerce'] ?? false) {
            $v = $v === Undefined::get() ? NAN : Js::number($v);
        }
        if (! is_int($v) && ! is_float($v)) {
            return $this->typeError('number', $v);
        }
        if (is_float($v) && (is_nan($v) || is_infinite($v))) {
            return $this->typeError('number', $v, is_nan($v) ? 'NaN' : 'Infinity');
        }
        if (is_float($v) && floor($v) === $v && abs($v) <= 9007199254740991) {
            $v = (int) $v;
        }

        return [$v, [], false];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseValues(mixed $v): array
    {
        foreach ($this->def['values'] as $allowed) {
            if ($allowed === $v || ((is_int($allowed) || is_float($allowed)) && (is_int($v) || is_float($v)) && $allowed == $v)) {
                return [$v, [], false];
            }
        }
        $issue = ['code' => 'invalid_value', 'values' => $this->def['values'], 'input' => $v, 'path' => [], 'continue' => false];
        $issue['message'] = $this->message($issue);

        return [$v, [$issue], true];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseArray(mixed $v): array
    {
        if ($v instanceof JsonList) {
            $v = [];
        }
        if (! is_array($v) || ! array_is_list($v)) {
            return $this->typeError('array', $v);
        }
        $out = [];
        $issues = [];
        foreach ($v as $i => $item) {
            [$o, $errs] = $this->def['element']->run($item);
            array_push($issues, ...self::prefix($i, $errs));
            $out[] = $o === Undefined::get() ? null : $o;
        }

        return [$out, $issues, self::aborted($issues)];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseObject(mixed $v): array
    {
        if ($v instanceof \stdClass) {
            $v = (array) $v;
        }
        if (! is_array($v) || ($v !== [] && array_is_list($v))) {
            return $this->typeError('object', $v);
        }
        $out = [];
        $issues = [];
        foreach ($this->def['shape'] as $key => $schema) {
            $key = (string) $key;
            $input = array_key_exists($key, $v) ? $v[$key] : Undefined::get();
            [$o, $errs] = $schema->run($input);
            array_push($issues, ...self::prefix($key, $errs));
            if ($o !== Undefined::get()) {
                $out[$key] = $o;
            }
        }
        $mode = $this->def['mode'] ?? 'strip';
        if ($mode !== 'strip') {
            $unknown = array_diff(array_map('strval', array_keys($v)), array_map('strval', array_keys($this->def['shape'])));
            if ($mode === 'passthrough') {
                foreach ($unknown as $key) {
                    $out[$key] = JsonShape::plain($v[$key]);
                }
            } elseif ($unknown !== []) {
                $issue = ['code' => 'unrecognized_keys', 'keys' => array_values($unknown), 'input' => $v, 'path' => [], 'continue' => false];
                $issue['message'] = $this->message($issue);
                $issues[] = $issue;
            }
        }

        return [$out, $issues, self::aborted($issues)];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseRecord(mixed $v): array
    {
        if ($v instanceof \stdClass) {
            $v = (array) $v;
        }
        if (! is_array($v) || ($v !== [] && array_is_list($v))) {
            return $this->typeError('record', $v);
        }
        $out = [];
        $issues = [];
        foreach ($v as $key => $item) {
            $key = (string) $key;
            [$k, $keyErrors] = $this->def['key']->run($key);
            if ($keyErrors !== []) {
                $issue = ['code' => 'invalid_key', 'origin' => 'record', 'input' => $key, 'path' => [$key], 'continue' => false];
                $issue['message'] = $this->message($issue);
                $issues[] = $issue;

                continue;
            }
            [$o, $errs] = $this->def['value']->run($item);
            array_push($issues, ...self::prefix($key, $errs));
            $out[(string) $k] = $o === Undefined::get() ? null : $o;
        }

        return [$out === [] ? new \stdClass : $out, $issues, self::aborted($issues)];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseUnion(mixed $v): array
    {
        $results = [];
        foreach ($this->def['options'] as $option) {
            [$out, $issues] = $option->run($v);
            if ($issues === []) {
                return [$out, [], false];
            }
            $results[] = [$out, $issues];
        }
        $open = array_values(array_filter($results, static fn ($r) => ! self::aborted($r[1])));
        if (count($open) === 1) {
            return [$open[0][0], $open[0][1], false];
        }
        $issue = ['code' => 'invalid_union', 'input' => $v, 'path' => [], 'continue' => false];
        $issue['message'] = $this->message($issue);

        return [$v, [$issue], true];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseDiscriminated(mixed $v): array
    {
        $key = $this->def['key'];
        if ($v instanceof \stdClass) {
            $v = (array) $v;
        }
        if (is_array($v) && array_key_exists($key, $v)) {
            foreach ($this->def['options'] as $option) {
                $schema = $option->def['shape'][$key] ?? null;
                if ($schema && ($schema->run($v[$key])[1] === [])) {
                    return $this->inner($option, $v);
                }
            }
        } elseif (! is_array($v) || ($v !== [] && array_is_list($v))) {
            return $this->typeError('object', $v);
        }
        $options = [];
        foreach ($this->def['options'] as $option) {
            $discriminator = $option->def['shape'][$key] ?? null;
            foreach ($discriminator?->def['values'] ?? [] as $value) {
                $options[] = $value;
            }
        }
        $issue = ['code' => 'invalid_union', 'note' => 'No matching discriminator', 'options' => $options, 'input' => $v, 'path' => [$key], 'continue' => false];
        $issue['message'] = $this->message($issue);

        return [$v, [$issue], true];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseIntersection(mixed $v): array
    {
        [$left, $leftIssues] = $this->def['left']->run($v);
        [$right, $rightIssues] = $this->def['right']->run($v);
        $issues = array_merge($leftIssues, $rightIssues);
        $out = is_array($left) && is_array($right) ? array_merge($left, $right) : $right;

        return [$out, $issues, self::aborted($issues)];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parsePipe(mixed $v): array
    {
        [$left, $issues] = $this->def['in']->run($v);
        if ($issues !== []) {
            return [$left, $issues, true];
        }
        [$out, $next] = $this->def['out']->run($left);

        return [$out, $next, self::aborted($next)];
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function parseTransform(mixed $v): array
    {
        $ctx = new IssueCollector($v);
        // As funções portadas esperam `{}` e `[]` como array (formato anterior ao REV-016).
        $out = ($this->def['fn'])($v === Undefined::get() ? null : JsonShape::plain($v), $ctx);
        if ($this->def['preprocess'] ?? false) {
            // No zod, o que o preprocess devolve sem mexer segue como chegou: `{}` continua objeto (`Number({})` = NaN).
            $out = JsonShape::restore($out, $v);
        }

        return [$out, $ctx->issues, self::aborted($ctx->issues)];
    }

    /**
     * @param  list<array<string, mixed>>  $issues
     * @return array{0: mixed, 1: list<array<string, mixed>>}
     */
    private function runChecks(mixed $v, array $issues, bool $aborted): array
    {
        $aborted = $aborted || self::aborted($issues);
        if ($v instanceof JsonList) {
            $v = []; // o zod aplica os limites de tamanho também a uma lista recebida no lugar de texto
        }
        foreach ($this->checks as $check) {
            $isLength = in_array($check['type'], ['min_length', 'max_length', 'exact_length'], true);
            if ($isLength) {
                if (! is_string($v) && ! is_array($v)) {
                    continue;
                }
            } elseif ($aborted) {
                continue;
            }
            $before = count($issues);
            switch ($check['type']) {
                case 'overwrite':
                    $v = ($check['fn'])($v);
                    break;
                case 'min_length':
                case 'max_length':
                case 'exact_length':
                    $this->checkLength($check, $v, $issues);
                    break;
                case 'format':
                    $this->checkFormat($check, $v, $issues);
                    break;
                case 'url':
                    // zod 4.6.7: `URL.canParse(v.trim())`; se válido, o valor sai aparado e sem TAB/LF/CR.
                    $trimmed = Js::trim((string) $v);
                    if (! WhatwgUrl::canParse($trimmed)) {
                        $issues[] = $this->issue(['code' => 'invalid_format', 'format' => 'url', 'input' => $v, 'continue' => true], $check);
                    } else {
                        $v = str_replace(["\t", "\n", "\r"], '', $trimmed);
                    }
                    break;
                case 'int':
                    if (! is_int($v)) {
                        $issues[] = $this->issue(['code' => 'invalid_type', 'expected' => 'int', 'input' => $v, 'continue' => false], $check);
                    }
                    break;
                case 'gte':
                    if (! ($check['inclusive'] ? $v >= $check['value'] : $v > $check['value'])) {
                        $issues[] = $this->issue(['code' => 'too_small', 'origin' => 'number', 'minimum' => $check['value'], 'inclusive' => $check['inclusive'], 'input' => $v, 'continue' => true], $check);
                    }
                    break;
                case 'lte':
                    if (! ($check['inclusive'] ? $v <= $check['value'] : $v < $check['value'])) {
                        $issues[] = $this->issue(['code' => 'too_big', 'origin' => 'number', 'maximum' => $check['value'], 'inclusive' => $check['inclusive'], 'input' => $v, 'continue' => true], $check);
                    }
                    break;
                case 'refine':
                    if (! Js::truthy(($check['fn'])($v === Undefined::get() ? null : $v))) {
                        $issue = $this->issue(['code' => 'custom', 'input' => $v, 'continue' => ! $check['abort']], $check);
                        if ($check['path']) {
                            $issue['path'] = $check['path'];
                        }
                        $issues[] = $issue;
                    }
                    break;
                case 'super':
                    $ctx = new IssueCollector($v);
                    ($check['fn'])($v === Undefined::get() ? null : $v, $ctx);
                    array_push($issues, ...$ctx->issues);
                    break;
            }
            if (count($issues) > $before && ! $aborted) {
                $aborted = self::aborted(array_slice($issues, $before));
            }
        }

        return [$v, array_values($issues)];
    }

    /** @param list<array<string, mixed>> $issues */
    private function checkLength(array $check, mixed $v, array &$issues): void
    {
        $origin = is_string($v) ? 'string' : 'array';
        // O zod 4.6.7 mede strings em code points (`v4/core/checks.js`), não em unidades UTF-16 como `str.length`.
        $length = is_string($v) ? mb_strlen($v, 'UTF-8') : count($v);
        $n = $check['value'];
        if ($check['type'] === 'min_length' && $length < $n) {
            $issues[] = $this->issue(['code' => 'too_small', 'origin' => $origin, 'minimum' => $n, 'inclusive' => true, 'input' => $v, 'continue' => true], $check);
        } elseif ($check['type'] === 'max_length' && $length > $n) {
            $issues[] = $this->issue(['code' => 'too_big', 'origin' => $origin, 'maximum' => $n, 'inclusive' => true, 'input' => $v, 'continue' => true], $check);
        } elseif ($check['type'] === 'exact_length' && $length !== $n) {
            $issues[] = $this->issue(['code' => $length > $n ? 'too_big' : 'too_small', 'origin' => $origin, 'maximum' => $n, 'minimum' => $n, 'inclusive' => true, 'exact' => true, 'input' => $v, 'continue' => true], $check);
        }
    }

    /** @param list<array<string, mixed>> $issues */
    private function checkFormat(array $check, mixed $v, array &$issues): void
    {
        if (! is_string($v)) {
            return;
        }
        $ok = match ($check['format']) {
            'includes' => str_contains($v, $check['needle']),
            'starts_with' => str_starts_with($v, $check['needle']),
            'ends_with' => str_ends_with($v, $check['needle']),
            default => (bool) preg_match($check['pattern'], $v),
        };
        if (! $ok) {
            $issues[] = $this->issue(['code' => 'invalid_format', 'format' => $check['format'], 'pattern' => $check['pattern'] ?? null, 'needle' => $check['needle'] ?? null, 'input' => $v, 'continue' => true], $check);
        }
    }

    /** @return array{0: mixed, 1: list<array<string, mixed>>, 2: bool} */
    private function typeError(string $expected, mixed $v, ?string $received = null): array
    {
        $issue = ['code' => 'invalid_type', 'expected' => $expected, 'received' => $received, 'input' => $v, 'path' => [], 'continue' => false];
        $issue['message'] = $this->message($issue);

        return [$v, [$issue], true];
    }

    /** @return array<string, mixed> */
    private function issue(array $issue, array $check): array
    {
        $issue['path'] = [];
        // zod 4: sem mensagem no check, vale o erro declarado no construtor do esquema (`z.string({ error })`).
        $issue['message'] = self::resolve($check['error'] ?? null, $issue) ?? self::resolve($this->error, $issue) ?? Messages::for($issue);

        return $issue;
    }

    private function message(array $issue): string
    {
        return self::resolve($this->error, $issue) ?? Messages::for($issue);
    }

    private static function resolve(string|Closure|null $error, array $issue): ?string
    {
        if ($error === null) {
            return null;
        }
        if ($error instanceof Closure) {
            return $error($issue + ['undefined' => ($issue['input'] ?? null) === Undefined::get()]);
        }

        return $error;
    }

    /** @param list<array<string, mixed>> $issues */
    private static function aborted(array $issues): bool
    {
        foreach ($issues as $issue) {
            if (($issue['continue'] ?? false) !== true) {
                return true;
            }
        }

        return false;
    }

    /**
     * @param  list<array<string, mixed>>  $issues
     * @return list<array<string, mixed>>
     */
    private static function prefix(string|int $key, array $issues): array
    {
        foreach ($issues as &$issue) {
            array_unshift($issue['path'], $key);
        }

        return $issues;
    }

    /** @param string|array<string, mixed>|null $params @return array{error: string|Closure|null, path?: mixed, abort?: bool} */
    private static function params(string|array|null $params): array
    {
        if (is_array($params)) {
            return ['error' => $params['error'] ?? $params['message'] ?? null, 'path' => $params['path'] ?? null, 'abort' => $params['abort'] ?? false];
        }

        return ['error' => $params];
    }

    private static function defaultValue(mixed $value): mixed
    {
        return $value instanceof Closure ? $value() : $value;
    }

    private function withCheck(array $check): self
    {
        $copy = clone $this;
        $copy->checks[] = $check;

        return $copy;
    }

    private function withDef(array $def): self
    {
        $copy = clone $this;
        $copy->def = array_merge($copy->def, $def);

        return $copy;
    }

    private static function datetimeRegex(array $args): string
    {
        $date = '(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))';
        $hhmm = '(?:[01]\d|2[0-3]):[0-5]\d';
        $precision = $args['precision'] ?? null;
        $time = is_int($precision)
            ? ($precision === -1 ? $hhmm : ($precision === 0 ? "$hhmm:[0-5]\\d" : "$hhmm:[0-5]\\d\\.\\d{{$precision}}"))
            : "$hhmm(?::[0-5]\\d(?:\\.\\d+)?)?";
        $options = ['Z'];
        if ($args['local'] ?? false) {
            $options[] = '';
        }
        if ($args['offset'] ?? false) {
            $options[] = '([+-](?:[01]\d|2[0-3]):[0-5]\d)';
        }

        return '/^'.$date.'T(?:'.$time.'(?:'.implode('|', $options).'))$/D';
    }
}
