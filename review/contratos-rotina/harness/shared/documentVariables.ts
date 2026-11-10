// Origem: viniciusluconi/orvya, develop @ 3cf8ee725d7e207e34e8d90ce2894561ddd2ceb1.
/**
 * Variáveis dos modelos de documento, escritas direto no arquivo .docx e, desde
 * 03/10/2026, também no nome do documento gerado (desde 05/10/2026, o campo "Nome do arquivo
 * gerado" do modelo; o título do modelo é só o nome dele na lista). Sintaxe `${Nome_da_variavel}`;
 * o nome aceita acentos e "/" (ex.: `${CPF/CNPJ_pessoa}`). Os grupos são os da página "Variáveis
 * disponíveis"; `hint` completa a explicação quando o rótulo não basta.
 */

export type DocumentVariable = { label: string; name: string; hint?: string };
export type DocumentVariableGroup = {
  title: string;
  variables: DocumentVariable[];
};

export const DOCUMENT_VARIABLE_GROUPS: DocumentVariableGroup[] = [
  {
    title: "Escritório e outros",
    variables: [
      { label: "Nome", name: "Nome_escritório" },
      { label: "CPF/CNPJ", name: "CPF/CNPJ_escritório" },
      { label: "OAB", name: "OAB_escritório" },
      { label: "CCM", name: "CCM_escritório" },
      { label: "Email", name: "Email_escritório" },
      { label: "Telefone", name: "Telefone_escritório" },
      { label: "Site", name: "Site_escritório" },
      { label: "Endereço", name: "Endereço_escritório" },
      {
        label: "Logo",
        name: "Logo_escritório",
        hint: "Imagem do logotipo do escritório",
      },
      { label: "Local (cidade/UF do escritório)", name: "Local" },
      { label: "Data atual", name: "Data_atual" },
      {
        label: "Data atual por extenso",
        name: "Data_atual_extenso",
        hint: "Ex.: 26 de setembro de 2026",
      },
    ],
  },
  {
    title: "Pessoa — informações pessoais",
    variables: [
      { label: "Nome", name: "Nome_pessoa" },
      { label: "Nome fantasia", name: "Nome_fantasia_pessoa" },
      { label: "Tratamento", name: "Tratamento_pessoa" },
      { label: "Data de nascimento", name: "Data_nasc_pessoa" },
      { label: "Estado civil", name: "Estado_civil_pessoa" },
      { label: "Nacionalidade", name: "Nacionalidade_pessoa" },
      { label: "Naturalidade", name: "Naturalidade_pessoa" },
      { label: "Profissão/Cargo", name: "Profissao_pessoa" },
      { label: "Empresa", name: "Empresa_pessoa" },
      { label: "Atividade econômica", name: "Atv_economica_pessoa" },
      { label: "Nome do pai", name: "Nome_pai_pessoa" },
      { label: "Nome da mãe", name: "Nome_mae_pessoa" },
      { label: "Email", name: "Email_pessoa" },
      { label: "Telefone", name: "Telefone_pessoa" },
      { label: "Site", name: "Site_pessoa" },
      { label: "Comentários", name: "Comentarios_pessoa" },
    ],
  },
  {
    title: "Pessoa — endereço",
    variables: [
      { label: "Rua", name: "Rua_pessoa" },
      { label: "Número", name: "Numero_pessoa" },
      { label: "Complemento", name: "Complemento_pessoa" },
      { label: "Bairro", name: "Bairro_pessoa" },
      { label: "Cidade", name: "Cidade_pessoa" },
      { label: "Estado", name: "Estado_pessoa" },
      { label: "CEP", name: "CEP_pessoa" },
      { label: "País", name: "Pais_pessoa" },
    ],
  },
  {
    title: "Pessoa — documentação",
    variables: [
      { label: "CPF/CNPJ", name: "CPF/CNPJ_pessoa" },
      { label: "RG", name: "RG_pessoa", hint: "Só o número" },
      { label: "CTPS", name: "CTPS_pessoa", hint: "Só o número" },
      { label: "PIS", name: "PIS_pessoa" },
      {
        label: "Título de eleitor",
        name: "Titulo_eleitor_pessoa",
        hint: "Só o número",
      },
      { label: "CNH", name: "CNH_pessoa", hint: "Só o número" },
      { label: "Inscrição estadual", name: "IE_pessoa" },
    ],
  },
  {
    title: "Processo",
    variables: [
      { label: "Ficha", name: "Ficha_processo" },
      { label: "Título", name: "Titulo_processo" },
      { label: "Tipo", name: "Tipo_processo" },
      { label: "Número", name: "Numero_processo" },
      { label: "Tribunal/Órgão", name: "Tribunal_processo" },
      { label: "Juízo", name: "Juizo_processo" },
      { label: "Classe", name: "Classe_processo" },
      { label: "Assunto", name: "Assunto_processo" },
      { label: "Grau", name: "Grau_processo" },
      { label: "Valor da causa", name: "Valor_causa_processo" },
      { label: "Data da distribuição", name: "Data_distribuicao_processo" },
      { label: "Responsável", name: "Responsavel_processo" },
      {
        label: "Polo ativo",
        name: "Polo_ativo",
        hint: 'Nomes separados por vírgula e "e"',
      },
      { label: "Qualificação do polo ativo", name: "Qualificacao_polo_ativo" },
      {
        label: "Polo passivo",
        name: "Polo_passivo",
        hint: 'Nomes separados por vírgula e "e"',
      },
      {
        label: "Qualificação do polo passivo",
        name: "Qualificacao_polo_passivo",
      },
      { label: "Terceiros interessados", name: "Terceiros_interessados" },
    ],
  },
  {
    title: "Atendimento",
    variables: [
      { label: "Assunto", name: "Assunto_atendimento" },
      { label: "Pessoas do atendimento", name: "Pessoas_atendidas" },
      { label: "Primeira anotação", name: "Primeiro_registro_atendimento" },
    ],
  },
  {
    title: "Responsável pelo documento",
    variables: [
      { label: "Nome", name: "Nome_responsavel" },
      { label: "Email", name: "Email_responsavel" },
    ],
  },
];

/** Nomes aceitos nos modelos (qualquer outro `${…}` é recusado no envio e na geração). */
export const DOCUMENT_VARIABLE_NAMES: ReadonlySet<string> = new Set(
  DOCUMENT_VARIABLE_GROUPS.flatMap((group) =>
    group.variables.map((variable) => variable.name),
  ),
);

/** Página pública da tabela (`src/app/variaveis-dos-modelos`), aberta pelo "Ver variáveis". */
export const TEMPLATE_VARIABLES_HREF = "/variaveis-dos-modelos";

/** `${Nome}`: o texto que o botão "Copiar" põe na área de transferência. */
export function variableToken(name: string): string {
  return `\${${name}}`;
}

/** Logotipo do escritório: imagem, só vale no arquivo (no nome do arquivo gerado, não). */
export const LOGO_VARIABLE = "Logo_escritório";

/** `${…}` num texto (nome do arquivo gerado do modelo ou título do documento gerado). */
const TITLE_TOKEN = /\$\{([^{}]*)\}/g;

/** Variável que vale no título: as da lista, menos o logotipo. */
function isTitleVariable(name: string): boolean {
  return DOCUMENT_VARIABLE_NAMES.has(name) && name !== LOGO_VARIABLE;
}

/** O título tem alguma variável `${…}`. */
export function hasTitleVariables(title: string): boolean {
  return /\$\{[^{}]*\}/.test(title);
}

/** Variáveis do título que não valem (inexistentes ou o logotipo), como foram escritas. */
export function invalidTitleVariables(title: string): string[] {
  const invalid = new Set<string>();
  for (const match of title.matchAll(TITLE_TOKEN))
    if (!isTitleVariable(match[1].trim())) invalid.add(match[0]);
  return Array.from(invalid);
}

/** Mensagem do campo "Nome do arquivo gerado" do modelo com variáveis que não valem. */
export function invalidTitleVariablesMessage(invalid: string[]): string {
  const logo = variableToken(LOGO_VARIABLE);
  const unknown = invalid.filter((token) => token.replace(/\s+/g, "") !== logo);
  const parts: string[] = [];
  if (unknown.length === 1) parts.push(`A variável ${unknown[0]} não existe.`);
  else if (unknown.length > 1)
    parts.push(`As variáveis ${unknown.join(", ")} não existem.`);
  if (unknown.length < invalid.length)
    parts.push("O logotipo não pode ir no nome do arquivo.");
  return parts.join(" ");
}

/**
 * Título com as variáveis trocadas pelos valores do documento: variável sem valor
 * some (com o separador que sobrar no começo ou no fim, como em "Procuração - "), espaços e
 * quebras de linha viram um espaço só. `${…}` que não é variável de título fica como está.
 */
export function resolveTitleVariables(
  title: string,
  values: ReadonlyMap<string, string>,
): string {
  return title
    .replace(TITLE_TOKEN, (token, raw: string) => {
      const name = raw.trim();
      return isTitleVariable(name) ? (values.get(name) ?? "") : token;
    })
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|·,:/]+|[\s\-–—|·,:/]+$/g, "");
}

/**
 * Variáveis próprias do modelo (pedido de 05/10/2026): `${Nome}` no arquivo .docx com nome fora
 * da lista. O administrador dá um título a cada uma ao salvar o modelo, e o texto é pedido ao
 * gerar o documento (vazio fica em branco). Só no arquivo .docx; o nome do arquivo gerado não as
 * aceita.
 */
export type TemplateCustomVariable = { name: string; label: string };

export const CUSTOM_VARIABLE_NAME_MAX = 60;
export const CUSTOM_VARIABLES_MAX = 30;
export const CUSTOM_VARIABLE_LABEL_MAX = 80;
export const CUSTOM_VARIABLE_VALUE_MAX = 2000;

/** Nome aceito como variável própria: até 60 caracteres, sem chaves nem quebras de linha. */
export function isCustomVariableName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= CUSTOM_VARIABLE_NAME_MAX &&
    !DOCUMENT_VARIABLE_NAMES.has(name) &&
    !/[{}]/.test(name) &&
    Array.from(name).every((char) => {
      const code = char.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
  );
}

/** Variáveis próprias gravadas no modelo (`[{ name, label }]`), ignorando itens malformados. */
export function readCustomVariables(value: unknown): TemplateCustomVariable[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: Partial<TemplateCustomVariable> | null) =>
    typeof item?.name === "string" && typeof item.label === "string"
      ? [{ name: item.name, label: item.label }]
      : [],
  );
}

