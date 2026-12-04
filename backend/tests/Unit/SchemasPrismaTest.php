<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

/**
 * O engine lê o banco com o próprio Prisma (`services/engine/prisma/schema.prisma`), cópia do schema do backend. Este
 * teste trava a divergência: todo model e enum do backend existe igual no engine, menos os que o engine não usa
 * (ENGINE_OMITS) e as relações de volta para eles. Mudou o schema do backend? Repita a mudança no do engine.
 */
class SchemasPrismaTest extends TestCase
{
    /** Models que o engine não lê: a integração com o ODSign, o atendimento (WhatsApp e caixas de website), o Captain, os aparelhos do push e o e-mail. */
    private const ENGINE_OMITS = [
        'OdsignConnection', 'OdsignOauthAttempt', 'OdsignEnvelope',
        'SupportConsent', 'SupportContact', 'SupportConversation', 'SupportMessage',
        'SupportOutreach', 'WhatsAppTemplate', 'PushDevice', 'EmailSuppression', 'EmailInbound',
        'SupportLabel', 'SupportConversationLabel', 'SupportNote', 'SupportInbox', 'SupportContactInbox',
        'CaptainAssistant', 'CaptainDocument', 'CaptainResponse', 'CaptainScenario', 'CaptainCustomTool', 'CaptainMcpServer', 'CaptainSession', 'CaptainAccount', 'CaptainUsage',
        'CaptainChat', 'CaptainChatMessage',
    ];

    /** @return array<string, list<string>> linhas de cada model e enum, sem comentários e com os espaços normalizados */
    private static function blocks(string $path): array
    {
        preg_match_all('/^(?:model|enum) (\w+) \{\n(.*?)^\}/ms', (string) file_get_contents($path), $matches, PREG_SET_ORDER);
        $out = [];
        foreach ($matches as [, $name, $body]) {
            $lines = array_map(static fn (string $l): string => (string) preg_replace('/\s+/', ' ', trim($l)), explode("\n", $body));
            $out[$name] = array_values(array_filter($lines, static fn (string $l): bool => $l !== '' && ! str_starts_with($l, '//')));
        }

        return $out;
    }

    /** Campo cujo tipo é um model que o engine não tem (a relação de volta não existe lá). */
    private static function pointsToOmitted(string $line): bool
    {
        $type = (string) preg_replace('/[\[\]?]/', '', explode(' ', $line)[1] ?? '');

        return in_array($type, self::ENGINE_OMITS, true);
    }

    public function test_schema_do_engine_acompanha_o_do_backend(): void
    {
        $engineSchema = dirname(__DIR__, 3).'/services/engine/prisma/schema.prisma';
        if (! is_file($engineSchema)) {
            $this->markTestSkipped('Sem o services/engine nesta cópia do repositório.');
        }
        $backend = self::blocks(dirname(__DIR__, 2).'/database/prisma/schema.prisma');
        $engine = self::blocks($engineSchema);
        $this->assertGreaterThan(100, count($backend), 'o schema do backend não foi lido');
        $this->assertSame([], array_values(array_diff(array_keys($engine), array_keys($backend))), 'model ou enum só no engine');
        foreach ($backend as $name => $lines) {
            if (in_array($name, self::ENGINE_OMITS, true)) {
                $this->assertArrayNotHasKey($name, $engine, "$name está no engine: tire-o de ENGINE_OMITS");

                continue;
            }
            $this->assertArrayHasKey($name, $engine, "$name falta em services/engine/prisma/schema.prisma");
            $expected = array_values(array_filter($lines, static fn (string $l): bool => ! self::pointsToOmitted($l)));
            $this->assertSame($expected, $engine[$name], "$name diverge entre os dois schema.prisma");
        }
    }
}
