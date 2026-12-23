<?php

namespace Tests\Feature;

use App\Core\Support\WhatwgUrl;
use App\Core\Validation\JsonList;
use App\Core\Validation\JsonShape;
use Illuminate\Support\Carbon;
use ReflectionMethod;
use Tests\TestCase;

/**
 * Compatibilidade dos contratos PHP com as fixtures do Zod.
 *
 * `tests/Fixtures/zod-parity/schemas.json` traz as respostas de referência dos schemas Zod 4.6.7. Cada caso roda aqui no `Schema`
 * PHP equivalente e precisa dar o mesmo resultado: aceitação, dado transformado, caminhos e mensagens próprias.
 * As mensagens padrão do zod em inglês valem como iguais às padrão em português (REV-024).
 * Divergências conhecidas e aceitas ficam em `accepted.json`, com o motivo; uma entrada que deixou de divergir
 * também falha, para a lista não envelhecer.
 */
class ParidadeContratosTest extends TestCase
{
    private const DIR = __DIR__.'/../Fixtures/zod-parity';

    private const DEFAULT_EN = '/^(Too (small|big)|Invalid (input|option|string|discriminator|key|value|email|URL|UUID|ISO|number)|Unrecognized key)/';

    /**
     * Schemas retirados da API, sem equivalente PHP: o catálogo de flags e suas rotas de exceção; os checklists e os
     * comentários das atividades (migration `2026_11_29_100000_remove_checklists_comments_linked_activities`).
     */
    private const REMOVED_SCHEMAS = ['featureFlagCreateSchema', 'featureFlagUpdateSchema', 'featureFlagOverrideSchema', 'checklistSchema', 'commentSchema'];

    /** Campos retirados da API, que o zod original ainda devolvia: o vínculo entre atividades (a mesma migration). */
    private const REMOVED_FIELDS = ['parentActivityId'];

    /**
     * Campos retirados de schemas estritos, que recusam chave desconhecida: saem também da entrada do caso, para o
     * restante continuar comparado. `apiKey` saiu das fontes da API de busca em 04/12/2026.
     */
    private const REMOVED_STRICT_FIELDS = ['searchApiSourceUpdateSchema' => ['apiKey']];

    /**
     * Campos novos do PHP, que o zod original não conhecia: o filtro por etiquetas das listas (Fase 1 do CRM, 12/2026),
     * que vem vazio por padrão. Saem só do resultado do PHP, e só quando o zod não devolve o campo; o restante segue
     * comparado.
     */
    private const ADDED_FIELDS = ['contactsQuery' => ['tagIds'], 'matterFiltersSchema' => ['tagIds'], 'matterSearchSchema' => ['tagIds'], 'consultationListQuerySchema' => ['tagIds']];

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_schemas_php_respondem_como_o_zod_original(): void
    {
        // As fixtures saíram do zod em 2026: os padrões que dependem do dia (o ano dos feriados) valem para aquele ano.
        Carbon::setTestNow('2026-12-01T12:00:00Z');
        // A fixture é decodificada como a API decodifica o corpo: `{}` e `[]` distintos (REV-016).
        $cases = JsonShape::decode((string) file_get_contents(self::DIR.'/schemas.json'));
        $accepted = json_decode((string) file_get_contents(self::DIR.'/accepted.json'), true);
        $this->assertGreaterThan(4000, count($cases));

        $unexpected = [];
        $stale = [];
        foreach ($cases as $case) {
            if (in_array($case['ts'], self::REMOVED_SCHEMAS, true)) {
                continue;
            }
            $case = self::withoutRemovedFields($case);
            if ($case === null) {
                continue;
            }
            $actual = self::withoutAddedFields(self::runCase($case), $case);
            $diverges = self::key($case['expected'] instanceof \stdClass ? [] : $case['expected'], null) !== self::key($actual, $case['expected']);
            $id = $case['id'];
            if ($diverges && ! isset($accepted[$id])) {
                $unexpected[] = sprintf('%s %s [%s] %s → zod %s | php %s', $id, $case['ts'], $case['name'], self::short($case['input']), self::short($case['expected']), self::short($actual));
            } elseif (! $diverges && isset($accepted[$id])) {
                $stale[] = "$id ({$accepted[$id]})";
            }
        }

        if (($dump = getenv('ZOD_PARITY_DUMP')) !== false && $dump !== '') {
            file_put_contents($dump, implode("\n", $unexpected)); // para classificar ao regenerar as fixtures
        }
        $this->assertSame([], $unexpected, count($unexpected)." divergências novas em relação ao zod original:\n".implode("\n", array_slice($unexpected, 0, 40)));
        $this->assertSame([], $stale, "Casos de accepted.json que deixaram de divergir (remova-os):\n".implode("\n", $stale));
    }

    public function test_url_segue_o_parser_whatwg_do_node(): void
    {
        $cases = json_decode((string) file_get_contents(self::DIR.'/urls.json'), true);
        $this->assertGreaterThan(10000, count($cases));
        $wrong = [];
        foreach ($cases as $c) {
            if (WhatwgUrl::canParse($c['url']) !== $c['valid']) {
                $wrong[] = ($c['valid'] ? 'válida' : 'inválida').' no Node: '.json_encode($c['url'], JSON_UNESCAPED_UNICODE);
            }
        }
        $this->assertSame([], array_slice($wrong, 0, 40));
    }

    /**
     * Resposta do zod sem os campos retirados da API: some do dado aceito e das falhas. Um caso que só falhava num
     * campo retirado sai da comparação, porque o zod, sem o campo, teria aceitado com um dado que a fixture não guarda.
     *
     * @return array<string, mixed>|null
     */
    private static function withoutRemovedFields(array $case): ?array
    {
        $expected = $case['expected'];
        if (! is_array($expected)) {
            return $case;
        }
        $strict = self::REMOVED_STRICT_FIELDS[$case['ts']] ?? [];
        $fields = [...self::REMOVED_FIELDS, ...$strict];
        if (is_array($case['input'] ?? null)) {
            $case['input'] = array_diff_key($case['input'], array_flip($strict));
        }
        $removed = static fn (mixed $path) => in_array(explode('.', (string) $path)[0], $fields, true);
        if (($expected['success'] ?? null) === true && is_array($expected['data'] ?? null)) {
            foreach ($fields as $field) {
                unset($expected['data'][$field]);
            }
        } elseif (($expected['success'] ?? null) === false && is_array($expected['issues'] ?? null)) {
            $issues = array_values(array_filter($expected['issues'], static fn ($issue) => ! $removed(((array) $issue)['path'] ?? '')));
            if ($issues === [] && $expected['issues'] !== []) {
                return null;
            }
            $expected['issues'] = $issues;
        }
        $case['expected'] = $expected;

        return $case;
    }

    /** @param array<string, mixed> $actual @return array<string, mixed> */
    private static function withoutAddedFields(array $actual, array $case): array
    {
        $expected = $case['expected'];
        if (($actual['success'] ?? null) !== true || ! is_array($actual['data'] ?? null) || ! is_array($expected) || ! is_array($expected['data'] ?? null)) {
            return $actual;
        }
        foreach (self::ADDED_FIELDS[$case['ts']] ?? [] as $field) {
            if (! array_key_exists($field, $expected['data'])) {
                unset($actual['data'][$field]);
            }
        }

        return $actual;
    }

    /** @return array<string, mixed> */
    private static function runCase(array $case): array
    {
        [$class, $method] = explode('::', $case['php']);
        try {
            $reflection = new ReflectionMethod($class, $method);
            $schema = $reflection->invoke(null);
            $input = array_key_exists('input', $case) ? $case['input'] : [];
            $result = $schema->safeParse($input ?? []);
            $out = $result['success'] ? ['success' => true, 'data' => $result['data']] : ['success' => false, 'issues' => $result['error']->fieldErrors()];
        } catch (\Throwable $e) {
            $out = ['error' => get_class($e).': '.$e->getMessage()];
        }

        // Mesma serialização da resposta HTTP.
        return json_decode((string) json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE), true);
    }

    /** Forma comparável do resultado; com `$expected`, aplica a equivalência das mensagens padrão traduzidas. */
    private static function key(array $r, mixed $expected): string
    {
        if (isset($r['error'])) {
            return json_encode(['error', $r['error']]);
        }
        if ($r['success']) {
            return json_encode(['ok', self::norm($r['data'] ?? null)]);
        }
        $defaults = [];
        $zodIssues = is_array($expected) ? ($expected['issues'] ?? []) : [];
        foreach ($zodIssues as $issue) {
            $issue = (array) $issue;
            $defaults[$issue['path']][] = $issue['message'];
        }
        $issues = [];
        foreach ($r['issues'] as $issue) {
            $path = $issue['path'];
            $message = $issue['message'];
            if ($expected === null) {
                $message = preg_match(self::DEFAULT_EN, $message) ? '*' : $message;
            } elseif (isset($defaults[$path]) && ! in_array($message, $defaults[$path], true)
                && array_filter($defaults[$path], static fn ($m) => preg_match(self::DEFAULT_EN, $m)) !== []) {
                $message = '*';
            }
            $issues[] = [$path, $message];
        }
        sort($issues);

        return json_encode(['fail', $issues], JSON_UNESCAPED_UNICODE);
    }

    private static function norm(mixed $v): mixed
    {
        if ($v instanceof \stdClass || $v instanceof JsonList) {
            return 'EMPTY'; // `{}` e `[]` da fixture (a resposta HTTP não distingue o vazio do zod)
        }
        if (is_array($v)) {
            if ($v === []) {
                return 'EMPTY';
            }
            $out = array_map(self::norm(...), $v);
            if (! array_is_list($v)) {
                ksort($out);
            }

            return $out;
        }
        if (is_float($v) && floor($v) === $v && abs($v) < 1e15) {
            return (int) $v;
        }

        return $v;
    }

    private static function short(mixed $v): string
    {
        return mb_substr((string) json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 0, 300); // `{}` e `[]` como chegaram
    }
}
