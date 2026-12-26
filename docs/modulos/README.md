# Módulos do backend

Cada módulo fica em `backend/app/Modules/<Nome>`, registrado em `backend/app/Core/Modules.php`. O `routes.php` lista as rotas (todas sob `/api/v1`), o `Schemas.php` valida a entrada e o `<Nome>Module.php`, quando existe, declara jobs e rotinas. As telas ficam em `frontend/apps/web/src/modules`.

## Escritório

| Módulo | O que faz |
| --- | --- |
| `Workspace` | Área de trabalho: resumo, agenda e lembretes de quem entrou |
| `Contacts` | Contatos: cadastro, importação e exportação, mescla de repetidos e avisos ao cliente |
| `Matters` | Processos e casos: partes, andamentos, relatórios, ações em lote e documentos do tribunal |
| `Consultations` | Atendimentos: cadastro, anotações, encerramento, reabertura e conversão em processo |
| `Activities` | Agenda: prazos, tarefas, audiências, listas, filas de equipe, feriados e recorrência |
| `Workflows` | Fluxos de trabalho: conjuntos de atividades com prazos encadeados |
| `Publications` | Publicações: pesquisas por nome e OAB, tratamento, vínculo com processo e importação |
| `Monitors` | Monitoramento de processos e busca por número ou OAB |
| `Documents` | Documentos, links e modelos com variáveis |
| `DocEditor` | Edição de .docx no visualizador, pelo ONLYOFFICE |
| `Odsign` | Assinatura digital pela conta ODSign do escritório ([detalhes](odsign.md)) |
| `Calculations` | Atualização de débitos e índices econômicos |
| `Rgps` | Cálculos previdenciários e a lista Meus cálculos ([detalhes](calculos-previdenciarios.md)) |
| `Billing` | Honorários, despesas reembolsáveis e o resumo deles |
| `Financial` | Contas, categorias, lançamentos, faturas e fluxo de caixa |
| `Charges` | Provedores de cobrança do escritório e a cópia local das cobranças |
| `Asaas` | Cobranças pelo Asaas do escritório e os webhooks do Asaas |
| `Efi` | Cobranças, extrato e certificado da Efí |
| `Dashboards` | Painéis de produtividade, estratégia e comparação |
| `Reports` | Exportações e impressões dos relatórios |
| `Messages` | Mensagens ao cliente e os modelos delas |
| `Comments` | Comentários e quem acompanha cada registro |
| `History` | Histórico de alterações e volta a um valor anterior |
| `Tags` | Etiquetas |
| `SavedViews` | Visões salvas das listagens |
| `Search` | Busca geral e sugestões dos campos de escolha |
| `Trash` | Lixeira: restauração e expurgo depois do prazo |
| `Ical` | Agenda em formato iCal, por endereço com token |
| `Portal` | Portal do cliente |
| `Captain` | Assistente: conversa, base de conhecimento, triagem de publicações, ferramentas e [base jurídica](../captain-base-juridica.md) |

## Conta, equipe e plano

| Módulo | O que faz |
| --- | --- |
| `Auth` | Cadastro, login (senha, Google e Apple), convites, sessões e troca de escritório |
| `Me` | Perfil, foto, preferências e exclusão da conta |
| `Office` | Dados do escritório, membros, equipes e logotipo |
| `Alerts` | Avisos no sino, por e-mail e no celular; eventos ao vivo |
| `Tenants` | Criação do escritório e limites do plano; usado pelos outros módulos, sem rotas |
| `Plans` | Catálogo de planos, preços e adicionais |
| `Coupons` | Cupons de desconto |
| `Subscription` | Assinatura do escritório: teste, contratação, troca de plano, faturas, cobrança de atraso e conciliação |

## Plataforma

| Módulo | O que faz |
| --- | --- |
| `Superadmin` | Painel: escritórios, usuários, equipe, integrações, comunicados, retenção, servidor e troca de versão |
| `SearchApi` | Buscas judiciais: configuração, saúde dos tribunais e rotinas que chamam o engine |
| `Email` | Envio, devoluções, descadastro e contatos do provedor de e-mail |
| `Marketing` | Origem dos cadastros, visitas do site e conversões de anúncios enviadas pelo servidor |
| `PublicSite` | API do site público ([detalhes](site-externo.md)) |
| `PublicTools` | Busca pública pela OAB, usada pelo site; sem rotas próprias |
| `SupportMcp` | Ferramentas para o assistente do atendimento ([detalhes](atendimento.md)); desligadas sem o token |
| `Repository` | Git pelo painel, com o executor do perfil `review`; ferramenta de desenvolvimento |
| `Install` | Instalação inicial em `/install` |
| `Health` | Situação do serviço, configurações públicas e acompanhamento de jobs |
