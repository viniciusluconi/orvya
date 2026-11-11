<?php

namespace App\Core\Shared;

use App\Core\Support\Js;

/**
 * Variáveis dos modelos de documento (packages/shared/src/documentVariables.ts): escritas direto no arquivo .docx e no
 * nome do documento gerado, com a sintaxe `${Nome_da_variavel}`. O nome aceita acentos e "/" (ex.: `${CPF/CNPJ_pessoa}`).
 */
final class DocumentVariables
{
    public const DOCUMENT_VARIABLE_GROUPS = [
        [
            'title' => 'Escritório e outros',
            'variables' => [
                ['label' => 'Nome', 'name' => 'Nome_escritório'],
                ['label' => 'CPF/CNPJ', 'name' => 'CPF/CNPJ_escritório'],
                ['label' => 'OAB', 'name' => 'OAB_escritório'],
                ['label' => 'CCM', 'name' => 'CCM_escritório'],
                ['label' => 'Email', 'name' => 'Email_escritório'],
                ['label' => 'Telefone', 'name' => 'Telefone_escritório'],
                ['label' => 'Site', 'name' => 'Site_escritório'],
                ['label' => 'Endereço', 'name' => 'Endereço_escritório'],
                ['label' => 'Logo', 'name' => 'Logo_escritório', 'hint' => 'Imagem do logotipo do escritório'],
                ['label' => 'Local (cidade/UF do escritório)', 'name' => 'Local'],
                ['label' => 'Data atual', 'name' => 'Data_atual'],
                ['label' => 'Data atual por extenso', 'name' => 'Data_atual_extenso', 'hint' => 'Ex.: 26 de setembro de 2026'],
            ],
        ],
        [
            'title' => 'Pessoa — informações pessoais',
            'variables' => [
                ['label' => 'Nome', 'name' => 'Nome_pessoa'],
                ['label' => 'Nome fantasia', 'name' => 'Nome_fantasia_pessoa'],
                ['label' => 'Tratamento', 'name' => 'Tratamento_pessoa'],
                ['label' => 'Data de nascimento', 'name' => 'Data_nasc_pessoa'],
                ['label' => 'Estado civil', 'name' => 'Estado_civil_pessoa'],
                ['label' => 'Nacionalidade', 'name' => 'Nacionalidade_pessoa'],
                ['label' => 'Naturalidade', 'name' => 'Naturalidade_pessoa'],
                ['label' => 'Profissão/Cargo', 'name' => 'Profissao_pessoa'],
                ['label' => 'Empresa', 'name' => 'Empresa_pessoa'],
                ['label' => 'Atividade econômica', 'name' => 'Atv_economica_pessoa'],
                ['label' => 'Nome do pai', 'name' => 'Nome_pai_pessoa'],
                ['label' => 'Nome da mãe', 'name' => 'Nome_mae_pessoa'],
                ['label' => 'Email', 'name' => 'Email_pessoa'],
                ['label' => 'Telefone', 'name' => 'Telefone_pessoa'],
                ['label' => 'Site', 'name' => 'Site_pessoa'],
                ['label' => 'Comentários', 'name' => 'Comentarios_pessoa'],
            ],
        ],
        [
            'title' => 'Pessoa — endereço',
            'variables' => [
                ['label' => 'Rua', 'name' => 'Rua_pessoa'],
                ['label' => 'Número', 'name' => 'Numero_pessoa'],
                ['label' => 'Complemento', 'name' => 'Complemento_pessoa'],
                ['label' => 'Bairro', 'name' => 'Bairro_pessoa'],
                ['label' => 'Cidade', 'name' => 'Cidade_pessoa'],
                ['label' => 'Estado', 'name' => 'Estado_pessoa'],
                ['label' => 'CEP', 'name' => 'CEP_pessoa'],
                ['label' => 'País', 'name' => 'Pais_pessoa'],
            ],
        ],
        [
            'title' => 'Pessoa — documentação',
            'variables' => [
                ['label' => 'CPF/CNPJ', 'name' => 'CPF/CNPJ_pessoa'],
                ['label' => 'RG', 'name' => 'RG_pessoa', 'hint' => 'Só o número'],
                ['label' => 'CTPS', 'name' => 'CTPS_pessoa', 'hint' => 'Só o número'],
                ['label' => 'PIS', 'name' => 'PIS_pessoa'],
                ['label' => 'Título de eleitor', 'name' => 'Titulo_eleitor_pessoa', 'hint' => 'Só o número'],
                ['label' => 'CNH', 'name' => 'CNH_pessoa', 'hint' => 'Só o número'],
                ['label' => 'Inscrição estadual', 'name' => 'IE_pessoa'],
            ],
        ],
        [
            'title' => 'Processo',
            'variables' => [
                ['label' => 'Ficha', 'name' => 'Ficha_processo'],
                ['label' => 'Título', 'name' => 'Titulo_processo'],
                ['label' => 'Tipo', 'name' => 'Tipo_processo'],
                ['label' => 'Número', 'name' => 'Numero_processo'],
                ['label' => 'Tribunal/Órgão', 'name' => 'Tribunal_processo'],
                ['label' => 'Juízo', 'name' => 'Juizo_processo'],
                ['label' => 'Classe', 'name' => 'Classe_processo'],
                ['label' => 'Assunto', 'name' => 'Assunto_processo'],
                ['label' => 'Grau', 'name' => 'Grau_processo'],
                ['label' => 'Valor da causa', 'name' => 'Valor_causa_processo'],
                ['label' => 'Data da distribuição', 'name' => 'Data_distribuicao_processo'],
                ['label' => 'Responsável', 'name' => 'Responsavel_processo'],
                ['label' => 'Polo ativo', 'name' => 'Polo_ativo', 'hint' => 'Nomes separados por vírgula e "e"'],
                ['label' => 'Qualificação do polo ativo', 'name' => 'Qualificacao_polo_ativo'],
                ['label' => 'Polo passivo', 'name' => 'Polo_passivo', 'hint' => 'Nomes separados por vírgula e "e"'],
                ['label' => 'Qualificação do polo passivo', 'name' => 'Qualificacao_polo_passivo'],
                ['label' => 'Terceiros interessados', 'name' => 'Terceiros_interessados'],
            ],
        ],
        [
            'title' => 'Atendimento',
            'variables' => [
                ['label' => 'Assunto', 'name' => 'Assunto_atendimento'],
                ['label' => 'Pessoas do atendimento', 'name' => 'Pessoas_atendidas'],
                ['label' => 'Primeira anotação', 'name' => 'Primeiro_registro_atendimento'],
            ],
        ],
        [
            'title' => 'Responsável pelo documento',
            'variables' => [
                ['label' => 'Nome', 'name' => 'Nome_responsavel'],
                ['label' => 'Email', 'name' => 'Email_responsavel'],
            ],
        ],
    ];

    /** Página pública da tabela, aberta pelo "Ver variáveis". */
    public const TEMPLATE_VARIABLES_HREF = '/variaveis-dos-modelos';

    /** Logotipo do escritório: imagem, só vale no arquivo (no nome do arquivo gerado, não). */
    public const LOGO_VARIABLE = 'Logo_escritório';

    public const CUSTOM_VARIABLE_NAME_MAX = 60;

    public const CUSTOM_VARIABLES_MAX = 30;

    public const CUSTOM_VARIABLE_LABEL_MAX = 80;

    public const CUSTOM_VARIABLE_VALUE_MAX = 2000;

    /** `${…}` num texto (nome do arquivo gerado do modelo ou título do documento gerado). */
    private const TITLE_TOKEN = '/\$\{([^{}]*)\}/u';

    /** O `\s` do JavaScript: em PCRE sem UCP, `\s` só cobre ASCII. */
    private const JS_SPACE = '\s\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}';

    /** @var array<string, true>|null */
    private static ?array $names = null;

    /** Nomes aceitos nos modelos (qualquer outro `${…}` é recusado no envio e na geração), como conjunto. @return array<string, true> */
    public static function documentVariableNames(): array
    {
        if (self::$names === null) {
            self::$names = [];
            foreach (self::DOCUMENT_VARIABLE_GROUPS as $group) {
                foreach ($group['variables'] as $variable) {
                    self::$names[$variable['name']] = true;
                }
            }
        }

        return self::$names;
    }

    /** `${Nome}`: o texto que o botão "Copiar" põe na área de transferência. */
    public static function variableToken(string $name): string
    {
        return '${'.$name.'}';
    }

    /** Variável que vale no título: as da lista, menos o logotipo. */
    private static function isTitleVariable(string $name): bool
    {
        return isset(self::documentVariableNames()[$name]) && $name !== self::LOGO_VARIABLE;
    }

    /** O título tem alguma variável `${…}`. */
    public static function hasTitleVariables(string $title): bool
    {
        return (bool) preg_match('/\$\{[^{}]*\}/u', $title);
    }

    /** Variáveis do título que não valem (inexistentes ou o logotipo), como foram escritas. @return list<string> */
    public static function invalidTitleVariables(string $title): array
    {
        $invalid = [];
        preg_match_all(self::TITLE_TOKEN, $title, $matches, PREG_SET_ORDER);
        foreach ($matches as $match) {
            if (! self::isTitleVariable(Js::trim($match[1]))) {
                $invalid[$match[0]] = true;
            }
        }

        return array_keys($invalid);
    }

    /** Mensagem do campo "Nome do arquivo gerado" do modelo com variáveis que não valem. @param list<string> $invalid */
    public static function invalidTitleVariablesMessage(array $invalid): string
    {
        $logo = self::variableToken(self::LOGO_VARIABLE);
        $unknown = array_values(array_filter($invalid, static fn (string $token) => preg_replace('/['.self::JS_SPACE.']+/u', '', $token) !== $logo));
        $parts = [];
        if (count($unknown) === 1) {
            $parts[] = "A variável {$unknown[0]} não existe.";
        } elseif (count($unknown) > 1) {
            $parts[] = 'As variáveis '.implode(', ', $unknown).' não existem.';
        }
        if (count($unknown) < count($invalid)) {
            $parts[] = 'O logotipo não pode ir no nome do arquivo.';
        }

        return implode(' ', $parts);
    }

    /**
     * Título com as variáveis trocadas pelos valores do documento: variável sem valor some (com o separador que sobrar no
     * começo ou no fim, como em "Procuração - "), espaços e quebras de linha viram um espaço só. `${…}` que não é variável
     * de título fica como está.
     *
     * @param  array<string, string>  $values
     */
    public static function resolveTitleVariables(string $title, array $values): string
    {
        $out = (string) preg_replace_callback(self::TITLE_TOKEN, static function (array $match) use ($values) {
            $name = Js::trim($match[1]);

            return self::isTitleVariable($name) ? (string) ($values[$name] ?? '') : $match[0];
        }, $title);
        $out = (string) preg_replace('/['.self::JS_SPACE.']+/u', ' ', $out);
        $edge = '['.self::JS_SPACE.'\-–—|·,:\/]+';

        return (string) preg_replace("/^$edge|$edge$/Du", '', $out);
    }

    /** Nome aceito como variável própria: até 60 caracteres, sem chaves nem quebras de linha. */
    public static function isCustomVariableName(string $name): bool
    {
        $length = Js::length($name);
        if ($length === 0 || $length > self::CUSTOM_VARIABLE_NAME_MAX || isset(self::documentVariableNames()[$name]) || preg_match('/[{}]/', $name)) {
            return false;
        }
        foreach (mb_str_split($name) as $char) {
            $code = mb_ord($char);
            if ($code < 32 || $code === 127) {
                return false;
            }
        }

        return true;
    }

    /** Variáveis próprias gravadas no modelo (`[{ name, label }]`), ignorando itens malformados. @return list<array{name: string, label: string}> */
    public static function readCustomVariables(mixed $value): array
    {
        if (! is_array($value) || ! array_is_list($value)) {
            return [];
        }
        $out = [];
        foreach ($value as $item) {
            if (is_array($item) && is_string($item['name'] ?? null) && is_string($item['label'] ?? null)) {
                $out[] = ['name' => $item['name'], 'label' => $item['label']];
            }
        }

        return $out;
    }
}
