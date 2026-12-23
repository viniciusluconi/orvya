# Base jurídica do Assistente

Conhecimento jurídico comum a todos os escritórios, versionado, que o Assistente segue ao redigir e analisar peças.
Implantado em 11/12/2026 (versão 2.8.0). Arquivo da versão 1: `backend/resources/captain/base-juridica-v1.md`
(cópia fiel do arquivo recebido, sem nenhuma mudança no conteúdo).

## Onde fica

| Peça | Arquivo |
| --- | --- |
| Tabelas `LegalKnowledgeVersion` e `LegalKnowledgeSection`; colunas novas em `Tenant` e `Document`; versão 1 | `backend/database/migrations/2026_12_11_200000_captain_legal_base.php` |
| Divisão em trechos (um por "##"), "(verificar)", núcleo, avisos de dados pessoais | `backend/app/Modules/Captain/LegalBase/LegalBaseParser.php` |
| Núcleo, busca textual, montagem do prompt, `buscar_base_juridica` | `backend/app/Modules/Captain/LegalBase/LegalBaseService.php` |
| Dados do escritório (bloco 0.1) e troca dos `{{...}}` | `backend/app/Modules/Captain/LegalBase/OfficeProfile.php` |
| Super Admin › Assistente › Base jurídica | `LegalBaseAdmin.php`, `LegalBaseController.php`, `frontend/.../superadmin/pages/captain/LegalBaseTab.tsx` |
| Documento limpo e metadados do .docx | `backend/app/Modules/Documents/CleanDocument.php` |
| Configurações › Escritório › Peças e assinaturas | `PUT /office/legal`, `frontend/.../admin/OfficeLegalCard.tsx` |

## Hierarquia no prompt

1. Mensagem atual da pessoa.
2. Orientações do assistente do escritório (instruções, diretrizes, limites, situações) e respostas aprovadas.
3. Base jurídica.
4. Modelos de documento.

O texto da ordem está em `LegalBaseService::HIERARCHY`. As regras do Orvya (dados, ferramentas, confirmações,
segredo de justiça) valem sempre.

## Como o prompt é montado

- **Parte fixa, com cache de 1 hora** (igual para todos os escritórios): regras do Copilot e do chat, hierarquia,
  adaptação ao Orvya e o núcleo (Partes 0 e 1, seção 5.7 e Anexo D; o YAML vazio da 0.1 vira uma indicação do bloco
  do escritório). Por isso a lista de títulos de atividade saiu da descrição de `propor_atividade` e foi para a parte
  que muda: as ferramentas ficaram iguais entre escritórios com as mesmas permissões.
- **Parte que muda**: data da versão da base e ordem de reconfirmar na fonte oficial; dados do escritório
  preenchidos (campo vazio = perguntar); trechos achados pela busca textual (português, sem acento, título com peso
  maior), com os `{{...}}` já trocados; data de hoje, quem pergunta, títulos e orientações do escritório.
- O prompt do sistema vai em blocos separados por `OfficeLlmClient::CACHE_BREAK`; a gravação de 1 hora é cobrada
  pelo dobro da entrada (`OfficePolicy::cost`, `cacheWrite1hTokens`).
- Orçamentos (Super Admin › Assistente › Base jurídica): pergunta comum 6.000 tokens, análise profunda 24.000,
  triagem de publicações 2.000; "base inteira na análise profunda" desligada.
- Entram: o chat, "Perguntar ao Assistente" e a triagem de publicações. Não entram: reescrever texto, resumo de
  processo e as execuções do Playground.

## Publicar uma versão nova

1. Super Admin › Assistente › Base jurídica › Enviar nova versão: escolha o .md (títulos "# PARTE N" e "## N.N").
2. Confira a pré-visualização: data, trechos, itens "(verificar)", tamanho e avisos de dados pessoais. Se o arquivo
   não tiver o quadro "Versão | x, de dd/mm/aaaa", informe a data da base.
3. Salvar como nova versão: ela fica guardada, ainda sem valer.
4. Ativar (na lista de versões): vale a partir da próxima pergunta, em todos os escritórios.
5. Para desfazer: "Voltar para a versão N" no cartão da versão ativa.

Versão salva não muda; para corrigir, envia-se outra.

## Versão 2 (23/12/2026)

`backend/resources/captain/base-juridica-v2.md`: a versão 1 com as correções da revisão de dezembro de 2026, nos mesmos
139 trechos. Não entra sozinha: a versão 1 vale até alguém enviar e ativar a nova pelo passo a passo acima.

Os trechos cresceram, e o que não cabe no orçamento é pulado. A confirmação de ativar lista as seções que ficariam de fora
e o orçamento que resolve. **Antes de ativar**, ajuste em Super Admin › Assistente › Base jurídica:

| Orçamento | Com a versão 1 | Com a versão 2 | Por quê |
| --- | --- | --- | --- |
| Triagem de publicações | 2.000 | 5.000 | a seção 4.1 (contagem de prazos) passou de 1.742 para 4.441 tokens |
| Pergunta comum | 6.000 | 8.000 | as seções 4.1, 4.2 e 2.10, fixadas em Publicações, somam 7.241; a 7.5 e a 7.8 passam de 6.000 |

Testes: `BaseJuridicaVersao2Test` (divisão igual à da versão 1 e exemplos de prazo iguais aos do cálculo do sistema) e
`BaseJuridicaTest` (envio, ativação, volta e orçamentos).

## Documento limpo

Bloqueiam a geração de DOCX/PDF da peça que o Assistente escreve: colchetes de pendência e campos
entre colchetes (inclusive em caixa alta, como [COMARCA]), `${...}`, `{{...}}`, "XX" como marcador ("mov. XX",
"XX.X"; o inciso XX e o século XX passam), "R$ 0,00 (zero)", parágrafos que começam com NOTA:, OBS:, OBSERVAÇÃO:,
COMENTÁRIO:, PENDÊNCIA: ou ATENÇÃO:, "NÃO PROTOCOLAR", "CONFERIR ANTES DO PROTOCOLO" e MINUTA/RASCUNHO no começo do
parágrafo. "[...]" e "[sic]" passam. No chat, `gerar_documento` devolve a recusa com as pendências, e o Assistente corrige
antes de entregar. "Modelo em branco" (marcado pela pessoa ou pedido expressamente ao Assistente) libera os campos.

O documento feito de **modelo do escritório** não é bloqueado: os campos que ele deixa abertos saem como estão, para
completar no Word. Quando é o Assistente que o gera, cada pendência vira um aviso "Completar no Word" no chat.

Os .docx gerados saem sem título, assunto, descrição, palavras-chave e comentários do Word, com o escritório como autor.

## Variáveis do Anexo E e os campos do Orvya

| Variável da base | No Orvya |
| --- | --- |
| `Juizo_processo`, `Numero_processo`, `Polo_ativo`, `Polo_passivo`, `Qualificacao_polo_ativo`, `Data_atual_extenso`, `Valor_causa_processo` | Existem |
| Qualificação do cliente (`Nome_pessoa` … `Telefone_pessoa`) | Existem |
| `Valor_causa` | Não existe com esse nome (é `Valor_causa_processo`) |
| `Nome_devedor`, `RG_parte_re`, `CPF_parte_re`, `Endereco_parte_re` | Sem variável própria: o dado existe no contato do polo passivo, mas só há `Polo_passivo` e `Qualificacao_polo_passivo` |
| `Cidade_juizo`, `UF_juizo` | Sem variável: o dado está em Processos (foro e tribunal) |
| `CPF_preposto` | Sem variável de modelo; o Assistente recebe o CPF do preposto padrão de Peças e assinaturas |
| `WhatsApp` (autorizado no termo de acordo), `Endereco_citacao`, `Telefone_citacao`, `Endereco_1`, `Endereco_2` | Não existem |
| Acordo: `Valor_Total`, `Qtd_Parcelas`, `Valor_Parcela`, `Primeiro_Vencimento`, `Forma_pagamento` | Não existem |
| Contrato de honorários: `Objeto_contrato`, `Valor_honorarios_iniciais`, `Forma_pagamento_honorarios`, `Percentual_honorarios_exito`, `Compensacao_exito`, `Comarca_foro` | Não existem |
| `Nome_substabelecido`, `OAB_substabelecido` | Não existem |
| `Itens_pendentes`, `Mov_manifestacao_pendente`, `Mov_prevjud`, `Movs_diligencias`, `Mov_intimacao`, `Mov_resultado`, `Mov_citacao` | Não existem (os andamentos existem, sem variável) |
| `Valor_bloqueado`, `Valor_ordem`, `Documento_quitacao` | Não existem |
| `Data_base`, `Valor_debito_atualizado` e a tabela do cálculo | Sem variável: o dado existe em Cálculos |

Nenhum campo novo foi criado em Pessoas ou Processos. Sem a variável, o Assistente pede o dado no chat.
