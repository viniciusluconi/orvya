<?php

namespace App\Modules\SupportMcp;

use stdClass;

/**
 * As ferramentas do assistente do atende.orvya.net (Libredesk), no formato de cadastro de lá: as do servidor MCP sem o
 * argumento `cliente` (a identidade vem dos cabeçalhos do Libredesk) e as que confirmam a identidade por código.
 */
final class AtendeTools
{
    public const IDENTITY = ['identificar_pessoa', 'confirmar_codigo', 'esquecer_identidade'];

    /** @return list<string> */
    public static function names(): array
    {
        return array_column(self::definitions(), 'name');
    }

    /** @return list<array{name: string, title: string, description: string, read_only: bool, parameters: array<string, mixed>}> */
    public static function definitions(): array
    {
        $identity = [
            self::tool('identificar_pessoa', 'Identificar a pessoa',
                'Manda um código de 6 dígitos ao e-mail que a pessoa usa para entrar no Orvya, para confirmar que a conta é dela. Use quando outra ferramenta responder que a identidade não foi confirmada: peça o e-mail, chame esta ferramenta e depois peça o código que chegou. Nunca peça a senha.',
                ['email' => ['type' => 'string', 'description' => 'E-mail que a pessoa usa para entrar no Orvya.']], ['email'], false),
            self::tool('confirmar_codigo', 'Confirmar o código',
                'Confere o código de 6 dígitos que a pessoa recebeu por e-mail. Confirmado, as outras ferramentas passam a agir na conta dela nesta conversa.',
                ['codigo' => ['type' => 'string', 'description' => 'Código de 6 dígitos, como a pessoa escreveu.']], ['codigo'], false),
            self::tool('esquecer_identidade', 'Esquecer a identificação',
                'Desliga a conversa da conta confirmada, quando a pessoa pede, diz que a conta não é dela ou quer tratar de outra conta.',
                [], [], false),
        ];
        $support = array_map(static function (array $tool): array {
            $schema = $tool['inputSchema'];
            unset($schema['properties']['cliente']);
            $schema['required'] = array_values(array_diff($schema['required'], ['cliente']));

            return ['name' => $tool['name'], 'title' => $tool['title'], 'description' => $tool['description'], 'read_only' => $tool['annotations']['readOnlyHint'], 'parameters' => $schema];
        }, ToolDefinitions::all());

        return [...$identity, ...$support];
    }

    /**
     * @param  array<string, array<string, mixed>>  $properties
     * @param  list<string>  $required
     * @return array{name: string, title: string, description: string, read_only: bool, parameters: array<string, mixed>}
     */
    private static function tool(string $name, string $title, string $description, array $properties, array $required, bool $readOnly): array
    {
        return [
            'name' => $name, 'title' => $title, 'description' => $description, 'read_only' => $readOnly,
            'parameters' => ['type' => 'object', 'properties' => $properties === [] ? new stdClass : $properties, 'required' => $required, 'additionalProperties' => false],
        ];
    }
}
