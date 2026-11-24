# Cálculos previdenciários (RGPS) — Fábrica de Cálculos

Nova tela inicial de **Cálculos** com as calculadoras em cards: **Atualização judicial** (o cálculo de débitos que já
existia, [calculos.md](calculos.md)), **RGPS Benefícios**, **RGPS Atrasados**, **RGPS Utilidades** e **Meus cálculos**.
As calculadoras RGPS usam a API pública da **Fábrica de Cálculos**, plataforma mantida pelo Tribunal Regional Federal da
3ª Região (TRF3) e integrada à PDPJ-br; as utilidades que não dependem da Fábrica rodam no próprio Orvya.

Tudo nasce escondido e desligado: a tela nova só aparece com a chave `features.rgpsCalculations` do `/auth/me`
(Super Admin › Funcionalidades), e as calculadoras da Fábrica só calculam com a integração ligada e com a chave de API
(Super Admin › Integrações › Fábrica de Cálculos). Sem a funcionalidade, `/app/calculos` continua sendo a lista de
cálculos de atualização.

## Análise da Fábrica de Cálculos (24/11/2026)

Portal: `https://fabrica-de-calculos.app.trf3.jus.br/`. O catálogo ativo tem quatro ferramentas:

| Card | Endereço | O que faz |
| --- | --- | --- |
| RGPS Benefícios | `/tc` | Tempo de contribuição (períodos, concomitância, conversão de especial, carência, qualidade de segurado), análise de todos os benefícios e regras da EC 103/2019 (cumpridos, não cumpridos, reafirmação da DER do Tema 995/STJ, regras progressivas) e RMI por marco temporal, com descartes. Importa a contagem do INSS (RDCTC) e o CNIS. |
| RGPS Atrasados | `/atrasados` | Liquidação de benefícios devidos menos pagos, com correção pelo Manual de Cálculos da JF, juros, SELIC da EC 113/2021, prescrição, honorários (faixas do art. 85 do CPC), multa, outros débitos, acordo, alçada e renúncia, Temas 1.207 e 1.050/STJ e acumulação do art. 24, § 2º, da EC 103. |
| RGPS Utilidades | `/rgps-utils` | Pesquisa normativa de tempo especial (Decretos 53.831/64, 83.080/79, 2.172/97 e 3.048/99), soma de tempo, conversor especial, prescrição e intervalo, simuladores de tempo (TC) e de renda (RMA), segmentador de PDF e extrator por expressões regulares. |
| Meus Cálculos | `/arquivos-online` | Cálculos salvos na nuvem da Fábrica, pastas, grupos e links de compartilhamento; abre os arquivos `.calc` nas calculadoras. |

A documentação deles cita ainda RPPS Benefícios, RGPS RVT (revisão da vida toda) e Cálculos Cíveis, que não estão no
catálogo ativo do portal e não entraram aqui.

**APIs** (OpenAPI em `/docs-api`, contrato 1.5.33): cálculos de tempo (`/rgps/api/v1/calculos-tempo`, por grupos, a
partir de PrevJud ou de arquivo `.calc`), de RMI (`/calculos-rmi`, por fundamento, desvinculada, assíncrona) e de
atrasados (`/calculos-atrasados` e `/valor-causa`); leitura de documentos (`/documentos/{cnis,carta,rdctc,pap,prevjud}/ler`
e `/arquivo-calc/ler`); pesquisa de enquadramentos de tempo especial; fundamentos e marcos temporais; e as tabelas
públicas de índices (`/indices/api/v1/{limites,reajuste,tabela,tabua-mortalidade,...}`). Os cálculos e as leituras
exigem o cabeçalho `x-api-key`; as consultas de referência e as tabelas de índices são públicas. Respostas no envelope
da PDPJ-br (`status`, `code`, `messages`, `result`), com o demonstrativo em PDF (`demonstrativoPdf`, base64) e o
permalink do cálculo quando pedidos.

**Cotas** (`/docs-api/limites`): classe Judiciário isenta; Institucional 120 cálculos por minuto; **Público (advocacia)
30 cálculos por minuto por chave**. Só os POST contam; GET não tem limite. Excedido, responde 429 com `Retry-After`.

**Termos de Uso** (versão de 28/07/2026), pontos que decidiram a forma da integração:

- 1.8: o código-fonte é aberto sob CC BY-NC-ND 4.0 para a comunidade (**uso comercial vedado, sem obras derivadas**):
  o código da Fábrica não pode ser copiado nem adaptado no Orvya.
- 1.4 e 1.7: o resultado é estimativa, sem caráter oficial, e não pode ser apresentado como oficial; marcas, brasões e
  identidade visual do Judiciário não podem ser usados.
- 3.2: a chave de API é pessoal, sigilosa e intransferível, concedida mediante pedido (classe e escopos definidos na
  análise), e pode ser revogada a qualquer tempo.
- 3.4: o que se envia às APIs é processado nos servidores da Fábrica; vale o dever de enviar só o necessário (LGPD).

## Método de integração

| Opção | Avaliação |
| --- | --- |
| Link ou iframe para o portal | Tira a pessoa do Orvya, sem vínculo com processos e pessoas; o iframe carrega script de terceiro (CLAUDE.md). Descartado. |
| Portar o código aberto da Fábrica | Vedado pela licença (não comercial, sem derivações). Descartado. |
| Reimplementar tudo no Orvya | Meses de trabalho e risco jurídico alto: dezenas de fundamentos, regras de transição, reajustes, tábuas e o Manual da JF, que a Fábrica mantém. O resultado divergiria do usado pela Justiça Federal. Descartado para as calculadoras completas. |
| **Telas do Orvya + API da Fábrica + utilidades próprias** | **Escolhido.** As telas, o salvamento, os vínculos, o histórico e os demonstrativos ficam no Orvya; o cálculo de tempo, benefícios, RMI, atrasados e valor da causa vem do mesmo motor que a Justiça Federal usa, pela API com chave; as utilidades aritméticas (soma de tempo, conversor, prescrição, simuladores, segmentador e extrator) foram escritas no Orvya a partir das regras, conferidas com a calculadora deles. |

Seguem as regras de integração externa do repositório: credencial cifrada em Super Admin › Integrações, chamada num
serviço próprio (`FabricaClient`), envio num job do Horizon com novas tentativas (`rgps.calculate`, `rgps.reading`), a
falha fica registrada no cálculo sem interromper nada, e a integração nasce desligada.

## Como funciona

1. A pessoa preenche a calculadora (ou importa o CNIS em PDF ou um arquivo `.calc` da Fábrica, lidos pela própria
   Fábrica) e salva: o rascunho fica no Orvya, com a entrada no contrato da Fábrica.
2. **Salvar e calcular** confere os campos obrigatórios no Orvya (sem gastar a cota) e põe o cálculo na fila
   (`QUEUED`). O job chama a Fábrica com `demonstrativo=true&permalink=true`; RGPS Benefícios chama o tempo e, com
   **Calcular também a RMI**, a RMI.
3. Concluído (`COMPUTED`), o Orvya guarda o resultado, as mensagens, os permalinks e os demonstrativos em PDF no
   armazenamento; a tela mostra totais, benefícios, RMI ou a liquidação, com **Baixar** e **Salvar em Documentos**
   (com o processo e a pessoa vinculados) e **Reabrir na Fábrica de Cálculos** pelo permalink.
4. Cota esgotada (429) ou Fábrica fora do ar: até 6 tentativas com espera crescente (10 s, 20 s, 40 s…). Dados
   recusados (400, 413, 422, 503 `DADOS_INDISPONIVEIS`), chave recusada ou última tentativa: o cálculo fica `FAILED`
   com a explicação e as mensagens da Fábrica.
5. Editar devolve o cálculo a rascunho; um resultado que chegue depois de uma edição é descartado (`runToken`).

**Meus cálculos** junta numa lista só os cálculos de atualização judicial e os previdenciários, com busca e filtro por
calculadora, respeitando a visibilidade por processo das duas listas.

## Rotas

`/api/v1` (escritório, plano com Cálculos e `rgpsCalculations` liberada):

- `GET rgps/status` — situação da integração para as telas;
- `GET rgps-calculations`, `POST rgps-calculations`, `GET|PUT|DELETE rgps-calculations/{id}`,
  `POST rgps-calculations/{id}/duplicate`, `POST rgps-calculations/{id}/run`,
  `GET rgps-calculations/{id}/pdf/{tempo|rmi|atrasados|alcada}`, `POST rgps-calculations/{id}/save-pdf/{parte}`;
- `GET saved-calculations` — Meus cálculos;
- `POST rgps/readings/{cnis|carta|rdctc|pap|prevjud|calc-tempo|calc-rmi|calc-atrasados}` (multipart `file`, até
  20 MB) e `GET rgps/readings/{id}` (só para quem enviou; o resultado fica 1 h no registro do job);
- `GET rgps/special-time` (termo, decretos, tipos, página; cache de 6 h) e `GET rgps/tables/{limites|reajuste}`
  (tabelas públicas; cache de 12 h);
- `POST rgps/pdf-split` (multipart `file` e `ranges`) — segmentador, feito pelo engine (`/v1/pdf/split`, pdf-lib),
  sem a Fábrica.

Super Admin (área Plataforma): `GET|PUT|DELETE superadmin/integrations/fabrica-calculos`,
`PUT superadmin/integrations/fabrica-calculos/enabled` e `POST superadmin/integrations/fabrica-calculos/test` (testa a
chave pela pesquisa de tempo especial, um GET que não gasta cota).

Telas: `/app/calculos` (cards), `/app/calculos/meus`, `/app/calculos/atualizacao` (lista de atualização judicial),
`/app/calculos/rgps/beneficios[/:id]`, `/app/calculos/rgps/atrasados[/:id]` (`?tipo=valor-causa` abre no valor da
causa) e `/app/calculos/rgps/utilidades?ferramenta=`.

## Banco

Tabela `RgpsCalculation` (migração `2026_11_24_140000_create_rgps_calculations`), com RLS forçado por escritório
(`backend/database/sql/rls.sql`, inclusive a checagem de processo e pessoa do mesmo escritório) e a chave
`rgpsCalculations` em `FeatureFlag`, desligada. Situações: `DRAFT`, `QUEUED`, `RUNNING`, `COMPUTED`, `FAILED`. A entrada
fica em `input` (contrato da Fábrica) e as opções do Orvya em `options` (`calcularRmi`, `porGrupos`); o resumo da lista
em `summaryLabel` e `summaryValue` (maior RMI, total devido ou valor da causa).

## Utilidades do Orvya (regras conferidas na Fábrica)

Código em `frontend/packages/shared/src/calc/rgps/` (`time.ts`, `simulators.ts`, com testes):

- **Soma de tempo**: ano de 360 dias e mês de 30; intervalos `dd/mm/aaaa a dd/mm/aaaa` pelo DIAS360 do Excel
  (01/03/1990 a 01/04/1990 = 30 dias; 01/01/2000 a 31/12/2000 = 360); resultado como "1a 2m 15d".
- **Intervalo**: 360 US/NASD, 360 Excel, 360 Europeu ou dias corridos (28/02/2001 a 28/02/2002 = 360, 358, 360 e 365).
- **Conversor especial**: fator = tempo do destino ÷ tempo da origem (comum: 35 anos homem, 30 mulher), com duas casas;
  dias convertidos truncados (360 dias de comum para especial 25, homem: fator 0,71, 255 dias).
- **Prescrição**: corte = ajuizamento − dias de suspensão − prazo em meses; marco interruptivo anterior preserva as
  parcelas enquanto o prazo reiniciado (integral ou pela metade, para baixo, sem reduzir o original) não termina antes do
  ajuizamento. Mostra a memória; não calcula valores, decadência nem prescrição do fundo de direito.
- **Simulador TC** (aproximado): concomitância uma vez, com o prioritário e depois o de maior fator; conversão de
  especial em comum só até 13/11/2019 e de comum em especial só até 28/04/1995; carência por competência.
- **Simulador RMA**: índice proporcional do mês da DIB no primeiro reajuste e integral nos seguintes, com piso e teto
  das tabelas públicas da Fábrica; só DIB a partir de 07/1994, sem IRT nem revisões.
- **Segmentador PDF** (engine) e **extrator de padrões** (NB, CPF, CNPJ, NIT, CNJ, datas, competências, valores ou
  expressão própria), no navegador.

## Para liberar (decisões do dono)

1. Pedir a chave no portal da Fábrica (**Chave de API**, com login da PDPJ-br) e ler os Termos de Uso: a chave é
   pessoal e intransferível, e a classe (cota) é atribuída na análise. O uso da chave da plataforma pelos escritórios é
   decisão do dono.
2. Super Admin › Integrações › Fábrica de Cálculos: salvar a chave (ou `FABRICA_CALCULOS_API_KEY` no `.env`), **Testar
   conexão** e ligar.
3. Super Admin › Funcionalidades › **Cálculos previdenciários (RGPS)**: ligar para um escritório de teste e, depois,
   para todos.
4. Rede: o servidor precisa alcançar `fabrica-de-calculos.app.trf3.jus.br` (atrás de Akamai). Do servidor de
   desenvolvimento, em 24/11/2026, a conexão expirou; confira com `curl -sS https://fabrica-de-calculos.app.trf3.jus.br/info`
   de dentro do contêiner da API antes de ligar.
5. Rodar a migração e refazer a imagem do engine (segmentador de PDF).
6. Texto legal: os dados enviados (CNIS, períodos, salários e a identificação no demonstrativo) passam a ser
   processados pela Fábrica de Cálculos; a Política de Privacidade deve citar esse compartilhamento — proposta a cargo
   do dono.

## Pendências

- **Sem execução real**: a API da Fábrica só foi exercitada com `Http::fake` (`tests/Feature/RgpsCalculationsTest.php`);
  os contratos foram lidos da OpenAPI 1.5.33. Conferir um cálculo de cada tipo com a chave real.
- **Cota compartilhada**: com uma chave só, os escritórios dividem 30 cálculos por minuto; a fila absorve picos, e a
  classe Institucional (120/min) pode ser pedida à Fábrica.
- **Fora das telas**: descontos e acréscimos por competência, períodos de benefício mais vantajoso, encadeamentos
  configurados manualmente, descarte manual da RMI e RMI desvinculada seguem no envio quando vêm de um arquivo `.calc`,
  mas só são editáveis na Fábrica (pelo permalink).
- **RPPS, RVT e Cálculos Cíveis** da Fábrica não estão no catálogo ativo e não entraram.
- **Testes não executados**: escritos e ajustados conforme o modo desenvolvimento (CLAUDE.md); rodar os portões antes
  de publicar.
