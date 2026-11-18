<?php

namespace Tests\Feature;

use App\Core\Support\WhatwgUrl;
use App\Core\Validation\JsonList;
use App\Core\Validation\JsonShape;
use ReflectionMethod;
use Tests\TestCase;

/**
 * Paridade de contrato com o original, sem Node no CI.
 *
 * `tests/Fixtures/zod-parity/schemas.json` traz, para uma amostra estratificada dos corpora da revisão funcional
 * (docs/historico/portabilidade/REVISAO_FUNCIONAL.md), a resposta dos schemas zod ORIGINAIS (zod 4.6.7). Cada caso roda aqui no `Schema`
 * PHP equivalente e precisa dar o mesmo resultado: aceitação, dado transformado, caminhos e mensagens próprias.
 * As mensagens padrão do zod em inglês valem como iguais às padrão em português (REV-024).
 * Divergências conhecidas e aceitas ficam em `accepted.json`, com o motivo; uma entrada que deixou de divergir
 * também falha, para a lista não envelhecer.
 *
 * Congelado em 18/11/2026: as fixtures registram os schemas do original na época do porte, e o gerador (que dependia
 * da cópia do código original em review/) saiu do produto e ficou na tag `arquivo/porte-revisao-2026-11-18`. O teste
 * segue protegendo o comportamento portado; contrato novo se testa contra o `packages/shared` atual, não contra o
 * original.
 */
class ParidadeContratosTest extends TestCase
{
    private const DIR = __DIR__.'/../Fixtures/zod-parity';

    private const DEFAULT_EN = '/^(Too (small|big)|Invalid (input|option|string|discriminator|key|value|email|URL|UUID|ISO|number)|Unrecognized key)/';

    public function test_schemas_php_respondem_como_o_zod_original(): void
    {
        // A fixture é decodificada como a API decodifica o corpo: `{}` e `[]` distintos (REV-016).
        $cases = JsonShape::decode((string) file_get_contents(self::DIR.'/schemas.json'));
        $accepted = json_decode((string) file_get_contents(self::DIR.'/accepted.json'), true);
        $this->assertGreaterThan(4000, count($cases));

        $unexpected = [];
        $stale = [];
        foreach ($cases as $case) {
            $actual = self::runCase($case);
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
