# Plano do app iOS

Levantamento feito no código do web e do servidor (versão 2.15.0) em 22/12/2026. A referência de telas, regras e visual é
o app web deste repositório.

## O que o levantamento mostrou

- O app Orvya já está na App Store do Brasil: versão 1.0.14, para iPhone e iPad, iOS 17 ou mais. A versão nova precisa ter
  número maior, manter o iPad (a loja recusa a atualização que o remove) e aceitar o iOS 17.
- O servidor já tem o que o iPhone precisa: entrada por senha, Apple e Google, aparelho para avisos e exclusão de conta.
- A sessão termina depois de 12 horas sem uso, mesmo com "Manter conectado". O app funciona assim, com aviso claro e o
  e-mail já preenchido; a solução é uma mudança pequena no servidor, descrita no fim.
- Os avisos trazem endereços do web (`/app/...`). O app traduz cada um para a própria tela.
- Alguns textos vindos do servidor falam de assinatura, plano, aba e banco de dados, ou citam serviços de terceiros. O app
  troca esses textos por outros, neutros.

## Telas

### Entram na primeira versão

| Área | Telas |
| --- | --- |
| Acesso | Entrada (senha, Apple, Google), recuperar a senha com código, Face ID, acesso bloqueado, conta sem escritório |
| Início | Números do dia, financeiro e cobranças, calendário, atividades de hoje com visões, filas da equipe, prazos um a um, avisos da plataforma, menu Adicionar |
| Agenda e atividades | Lista, semana e mês, filtros, detalhe, criar e editar tarefa, evento, prazo e audiência, registro, repetição, concluir, cancelar, reagendar, trocar responsável, anexos, excluir |
| Publicações | Lista com visões e filtros, detalhe com destaques, vincular processo, criar atividades e concluir, dispensar, não é do escritório, seleção múltipla, nomes pesquisados |
| Processos | Lista, visões e filtros, detalhe (visão geral, andamentos, publicações, atividades, documentos, financeiro, comentários), criar e editar por partes, andamento manual, recursos, apensos, etiquetas, seguir |
| Atendimentos | Lista, filtros, detalhe com anotações, criar e editar, de quem é a vez, transformar em processo |
| Pessoas (Contatos) | Lista, filtros, detalhe com todas as seções, criar e editar pessoa física e jurídica, duplicados no cadastro, mensagens, ligar, WhatsApp e e-mail |
| Documentos | Lista, filtros, abrir no visualizador do iPhone, enviar (arquivos, fotos, câmera), link, gerar a partir de modelo, editar, excluir |
| Assinatura digital | Lista por situação, detalhe, acompanhar e anular |
| Financeiro | Lançamentos, detalhe, criar e editar, dar baixa, faturas, honorários, despesas, cobranças com segunda via e compartilhamento, nova cobrança |
| Assistente | Conversas, perguntas com resposta em tempo real, fontes, documentos, confirmação de alterações, anexos |
| Notificações | Lista por categoria, lidas e importantes, avisos no iPhone, sugestão de audiência |
| Painéis | Visão geral, gestão, estatísticas pessoais, comparativo e análise de atividades |
| Perfil | Dados, foto, senha, celular, contas conectadas, avisos por tipo, fuso, calendário, acessos, excluir conta |
| Configurações | Dados do escritório, usuários e acessos, equipes, etiquetas, feriados, assistente |
| Busca geral e Suporte | Busca em tudo que o web busca; contato e ajuda |

### Ficam para depois

Criar e reordenar visões salvas, ações em lote de processos e contatos, importação de planilhas, juntar contatos
duplicados, lixeira, fluxo de caixa e configuração de contas, montagem de documento para assinatura, conectar o Google
pelo app, editor de texto formatado de documentos, cálculos, relatórios para impressão, fluxos de trabalho e a busca
automática de processos.

### Fora do app

Painel de superadministrador, Portal do Cliente, cadastro de escritório, compra de plano ou de créditos (sem preço, botão
ou link de compra) e as páginas de integração.

## Decisões

| Assunto | Decisão |
| --- | --- |
| Base | Expo SDK 58, React Native 0.88, React 19.3, TypeScript 6. Versões conferidas pelo `expo-doctor` |
| Pastas | `mobile/src` comum às plataformas; `mobile/ios` com o projeto nativo; `mobile/android` só com o LEIA-ME |
| Reaproveitamento | `packages/shared` (tipos, validações, permissões, datas), `packages/tokens` (cores e medidas) e os desenhos dos ícones de `packages/ui`, direto da fonte. As funções de data e formatação do web foram para `packages/shared` |
| Navegação | Cinco abas (Início, Agenda, Processos, Publicações e Mais); detalhes em pilha, com gesto de voltar; formulários e filtros em folhas |
| Visual | Fonte Inter do próprio web, ícones Lucide do catálogo do web, azul de `packages/tokens`, só tema claro, como o web |
| Sessão | O identificador da sessão fica no Keychain, só neste aparelho; Face ID opcional para abrir o app |
| Dados | Cada tela tem carregamento, vazio, erro e sem conexão. Nada do escritório é gravado no aparelho além do cache temporário de arquivos abertos |
| Permissões | As mesmas regras do web, de `packages/shared`, mais o que a API devolve em cada registro |
| Documentos | Visualizador nativo do iOS; nenhuma tela usa navegador embutido |

## Testes e envio

- Testes automáticos do cliente da API, da sessão, das regras e das telas, com dados fictícios.
- O app é conferido contra o servidor real em ambiente local, com a base de demonstração.
- O workflow `App móvel` roda tipos, lint, testes e build de iOS só quando `mobile/` ou os pacotes compartilhados mudam.
- O envio ao TestFlight consulta a última versão e o último build e usa números maiores. Vai só para teste interno: nada
  segue para revisão nem para a App Store.

## Mudanças propostas no servidor

Todas aditivas. O app funciona sem elas; só melhoram com a publicação.

1. Sessão do app que não termina em 12 horas sem uso quando a pessoa escolhe manter o acesso.
2. Conta criada só com a Apple poder ser excluída sem definir senha antes.
3. Conectar a conta Google pelo próprio app.
4. Textos dos avisos sem nome de serviço de terceiros, porque aparecem na tela bloqueada.
