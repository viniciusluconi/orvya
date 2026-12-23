# Plano — Assistente e Copilot no Orvya

Substituição do assistente de IA anterior do Orvya pelo módulo **Captain/Copilot** do Chatwoot, portado para a
stack do Orvya (PHP/Laravel + React) e com os nomes do Chatwoot: o módulo é **Captain**, o painel
que ajuda quem atende é o **Copilot**.

O inventário, a tabela de equivalência, o modelo de dados novo e a ordem de execução estão em
[`captain-migracao.md`](captain-migracao.md). Este arquivo acompanhou o andamento, encerrado em
09/12/2026.

## Regras que valem para todas as etapas

- O trabalho é conferido na instalação de testes (`http://127.0.0.1:8088`), nunca em `app.orvya.net`.
- O frontend foi formatado pelo prettier (`pnpm format`) em 08/12/2026. Nenhuma verificação confere isso
  desde então, e parte dos arquivos já saiu do formato: não rode `pnpm format` junto com outra mudança.
- O código oficial do Chatwoot é só referência de leitura.
- Um motor de IA só: a **API da Anthropic** com **uma chave global**, em
  Super Admin › Assistente › Configurações.
- Embeddings rodam **no servidor**, em container próprio (TEI com `multilingual-e5-small`), porque
  a Anthropic não oferece embeddings e nenhuma outra chave pode ser exigida.
- Texto para o usuário final **não cita tecnologia** (LLM, Claude, Anthropic, embeddings, pgvector,
  API). "Assistente" e "Copilot" podem aparecer.
- As ferramentas do Assistente **só leem** e respeitam as permissões de quem pergunta. Qualquer ação
  que crie ou altere dados passa por **confirmação explícita na interface**.
- Processos em segredo de justiça ficam sempre de fora.
- Sem migração de dados do assistente antigo.
- A base de conhecimento indexa a **FAQ** (pergunta e resposta), não trechos do documento: é o que o
  Captain do Chatwoot faz, e é o que torna a base revisável pela equipe.
- Cada etapa termina com a instalação de pé.
- O nome antigo do assistente não aparece em nenhum arquivo do repositório: identificadores, classes
  CSS, prompts, comentários, histórico de mudanças e testes foram renomeados para `Captain`.

## Andamento

| #   | Etapa                                                            | Situação                                                                                                                                                                             |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Inventário e documento de migração                               | **Feito**                                                                                                                                                                            |
| 2   | Motor único (chave de API da Anthropic)                          | **Feito** — ver `captain-migracao.md` §6.1                                                                                                                                           |
| 3   | pgvector e container de embeddings                               | **Feito** — ver `captain-migracao.md` §6.2                                                                                                                                           |
| 4   | Base de conhecimento (assistentes, documentos, FAQs, cenários)   | **Feito** — ver `captain-migracao.md` §6.4                                                                                                                                           |
| 5   | Ferramentas, execução retomável e Playground                     | **Feito** — ver `captain-migracao.md` §6.5                                                                                                                                           |
| 6   | Painel admin e recursos do plano Assistente                         | **Feito** — ver `captain-migracao.md` §6.6                                                                                                                                           |
| 7   | Telas do Assistente e do Copilot no app do escritório               | **Feito** — ver `captain-migracao.md` §6.7                                                                                                                                           |
| 8   | Nome antigo removido do código (`grep -ri` do nome antigo vazio) | **Feito** — ver `captain-migracao.md` §6.8                                                                                                                                           |
| 9   | Ícones, rosto e layout do Chatwoot                               | **Feito** — ver `captain-migracao.md` §6.9                                                                                                                                           |
| 10  | Verificação e aplicação na instalação                            | **Feito** — pint, phpstan, typecheck, lint de tokens, prettier e build passam, e as suítes rodaram: 1540 testes no backend e 902 no frontend, todos passando (ver §6.10 da migração) |
| 11  | Documentação e resumo final                                      | **Feito**                                                                                                                                                                            |

No ar desde a versão 2.5.0, de 09/12/2026 — ver `captain-migracao.md` §6.11.

## O que quem cuida da plataforma precisa preencher

- **Super Admin › Assistente › Configurações › Chave de API do Claude.** Sem ela o Assistente fica
  indisponível. Alternativa: `ANTHROPIC_API_KEY` no `.env`.
- Na mesma tela: as rotas de modelo (modelo e inteligência de cada tipo de pedido), a conversão em
  créditos, a franquia padrão (créditos por mês, documentos e assistentes) e os preços dos modelos.
- Por plano, em Super Admin › Assistente › App dos escritórios: liga/desliga, créditos por mês e os
  tetos de **documentos** e **assistentes** da base de conhecimento.
- Não há cobrança acima da franquia: acabados os créditos, o Assistente para até o dia 1º.
