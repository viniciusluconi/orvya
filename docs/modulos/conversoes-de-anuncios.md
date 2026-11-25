# Conversões de anúncios (Google Ads, Meta e Microsoft Ads)

Medição das campanhas pelo servidor, sem pixel, sem cookie e sem script de terceiros, como descreve a seção 4.9 da
Política de Privacidade (versão 2026-11-18). Módulo `backend/app/Modules/Marketing`; tela em Super Admin ›
Integrações › Conversões de anúncios (`AdsConversionsPanel.tsx`). Tudo nasce desligado, e ligar um destino exige a
data de publicação da Política.

## Do clique ao evento

1. **Site** (orvya.net, fora deste repositório): o script das páginas lê da URL `utm_*`, `gclid`, `gbraid`, `wbraid`,
   `fbclid`, `msclkid`, `parceiro`, `indicacao` e `cupom`, acrescenta `lp`, `src` e `ts` (página de entrada, domínio
   de referência e momento da chegada) e leva tudo nos links `data-app` para o app, como "Comece grátis"
   ([site externo](site-externo.md)).
2. **App** (`frontend/apps/web/src/lib/origin.ts`): `captureOrigin()` guarda a origem só em memória na primeira página
   (`SignupPage.tsx`, `LoginPage.tsx`, `CheckoutPage.tsx`). Ela vai no corpo do cadastro por e-mail e na ida ao Google
   (`GoogleSignIn.tsx`). As regras ficam em `packages/shared/src/origin.ts`, iguais às do servidor
   (`App\Core\Shared\Origin`).
3. **Servidor**:
   - `AuthService` saneia a origem e a guarda cifrada no `PendingSignup` até o código do e-mail.
   - Na confirmação, `provisionOffice` → `AttributionService::recordSignup` grava em `TenantAttribution`, com os
     identificadores de clique, os `utm*`, `landingPage`, `referrerDomain` e `arrivedAt`. O cadastro pelo Google
     passa por `GoogleAuthService::takeOrigin`.
   - No checkout, a origem do link vai para `PlatformInvoice.origin`.
4. **Eventos** (`MarketingEvents`, depois do commit; nunca interrompem o fluxo):

| Evento | Quando | Valor | Nome padrão da ação de conversão | ID na conta 404-317-3603 |
|---|---|---|---|---|
| `cadastro` | conta criada | — (a ação usa o padrão, R$ 20) | Orvya - Cadastro | 7914971468 |
| `teste_iniciado` | início do teste grátis | — | Orvya - Início do teste | 7914971471 |
| `processos_importados` | importação de boas-vindas concluída | — | Orvya - Importação de processos | 7914971474 |
| `publicacao_tratada` | primeira publicação tratada | — | Orvya - Primeira publicação tratada | 7914971477 |
| `pagamento_1` | primeira fatura paga | valor pago, BRL | Orvya - Primeiro pagamento | 7914971480 |
| `renovacao` | faturas seguintes da assinatura | valor pago, BRL | Orvya - Renovação | 7914971483 |

No arquivo vale o **nome exato** da ação; na API, o ID (`customers/4043173603/conversionActions/<ID>`). Os dois ficam
em Super Admin › Integrações › Conversões de anúncios (`GlobalSetting` `marketing.conversions`) e mudam sem novo
deploy. Nomes salvos antes de 24/11/2026 ("Orvya - Teste iniciado", "Orvya - Processos importados") eram os padrões
antigos e não existem na conta: confira os nomes na tela. A ação antiga "Inscrição" (7909519405) não recebe nada.

5. **Saída** (`ConversionsService::record`): uma linha em `MarketingConversion` por escritório, evento, referência e
   destino (chave única, então reenvio nunca duplica).
   - **Google Ads** recebe só com clique. Vale o primeiro na ordem do Google: `gclid`, depois `wbraid`, depois
     `gbraid`, sempre um só. O clique de um link do checkout tem prioridade nos pagamentos.
   - **Microsoft Ads** recebe com `msclkid`; a **Meta**, com `fbclid` (ou sem clique, se configurado).
   - Destino desligado: a linha nasce `DISABLED` e nunca sai.

**Ficam fora** (ao gravar e de novo ao enviar):
- o plano Interno, as cortesias, os escritórios `dev-` (demonstração e desenvolvimento) e os da equipe da plataforma
  (`AcquisitionReportService::isExcluded`);
- as ações de quem acessa como outra pessoa;
- quem se opôs em Meu perfil › Privacidade (`User.adMeasurementOptOutAt`, de quem fez o cadastro ou do dono). A
  oposição feita depois do evento e antes do envio deixa a linha `EXCLUDED`.

## Google Ads pela Data Manager API (padrão recomendado)

Desde 15/06/2026, o Google exige a [Data Manager API](https://developers.google.com/data-manager/api) para integrações
novas de conversões offline de clique e de conversões otimizadas para leads. A `UploadClickConversions` da Google Ads
API recusa projetos que não enviavam conversões entre dezembro de 2025 e junho de 2026, com
`CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE`. O token de desenvolvedor saiu em 09/09/2026, e a Data Manager API não
pede aprovação de nível de acesso.

**Requisição.** `GoogleAdsConversions` monta um evento por requisição, porque a API recusa a requisição inteira se um
evento falhar. O `GoogleAdsClient` faz o envio com `POST https://datamanager.googleapis.com/v1/events:ingest`:

- `destinations[0]`:
  - `operatingAccount`: `GOOGLE_ADS` com a conta 4043173603;
  - `loginAccount`: a mesma conta, ou a de administrador (MCC);
  - `productDestinationId`: o ID da ação de conversão do evento.
- `events[0]`:
  - `adIdentifiers`: um só identificador (`gclid`, `wbraid` ou `gbraid`);
  - `eventTimestamp`: em RFC 3339 com o fuso de Brasília, como `2026-11-23T18:24:44-03:00`, o mesmo instante do
    `aaaa-mm-dd hh:mm:ss-03:00` da Google Ads API;
  - `transactionId`: o ID da linha, ou seja, o `order_id`. O Google deduplica por ele dentro da ação de conversão;
  - `eventSource`: `WEB`;
  - `conversionValue` e `currency: BRL`, nos pagamentos;
  - `userData.userIdentifiers`, só com `gclid`, até 63 dias do clique e **só se ligado** na tela ("Enviar o e-mail e o
    celular…", desligado por padrão desde 25/11/2026): e-mail e celular em SHA-256, em hexadecimal minúsculo. Ligue só
    depois de ligar as conversões otimizadas para leads na conta do Google Ads; sem os termos aceitos, o Google recusa
    o evento (`DESTINATION_ACCOUNT_ENHANCED_CONVERSIONS_TERMS_NOT_SIGNED`).
- `encoding: HEX` e `validateOnly`.
- `consent.adUserData` só quando o Super Admin escolher. O padrão é não enviar: ele é opcional fora do Espaço Econômico
  Europeu, e mudar é decisão do responsável pelo tratamento.

**Padronização antes do hash** (guia de formatação do Google):
- e-mail sem espaços e em minúsculas; no `gmail.com` e no `googlemail.com`, também sem pontos e sem o `+sufixo`;
- celular em E.164 com o `+` (`45999999999` vira `+5545999999999`, por `Phone::e164`).
- Com `gbraid` ou `wbraid` sem `gclid`, o Google ignora os dados da pessoa, então eles não são enviados.

**Ritmo** (cron `marketing.conversions.google`, a cada 10 minutos, no Horizon, com uma rodada por vez):
- **Primeira tentativa:** 6 horas e 10 minutos depois do clique (`clickAt`, o momento da chegada). Antes disso, o
  Google recusa com `TOO_RECENT_CLICK`.
- **Sem resposta ou erro do servidor** (5xx, 408, 429, `UNAVAILABLE`, `INTERNAL`…): nova tentativa com espera
  crescente, de 15 min, 30 min, 1 h, 2 h, 4 h, 8 h e 16 h, até 8 tentativas. Erro que precisa de correção
  (credencial, acesso, dados) vai direto para `FAILED`. Depois de corrigir, "Reenviar falhas do Google" (ou
  `--reenviar`) as devolve à fila com o mesmo `order_id`.
- **Aceita:** a linha fica `SENT` com o `requestId`.
- **Processamento** (`requestStatus:retrieve`): consultado 30 min depois e então a cada até 1 h, por até 24 h.
  - `SUCCESS` (ou uma duplicada) preenche `confirmedAt`.
  - `TOO_RECENT_CLICK`, `DESTINATION_TOO_RECENTLY_CREATED` e `INTERNAL_ERROR` voltam à fila com a espera do Google.
  - `EXPIRED_CLICK` vira `EXPIRED`.
  - Os demais viram `FAILED`, com o motivo em português.
- **Janela:** 90 dias do clique. Fora dela, `EXPIRED`, também no cron diário `marketing.conversions.expire`.

**Credencial** (cifrada no `GlobalSetting` `marketing.conversions`; segredos nunca voltam à tela nem vão para os
registros, e o token de acesso fica cifrado no cache):
- **Conta de serviço** (recomendada): a chave JSON do Google Cloud. O servidor assina um JWT RS256 com o escopo
  `https://www.googleapis.com/auth/datamanager`. Não precisa de verificação de app OAuth.
- **Cliente OAuth:** ID, segredo e token de atualização no escopo `datamanager`. Um app externo em modo "Teste" tem
  token de atualização de só 7 dias.

**Teste sem gravar:** "Testar no Google (validateOnly)" na tela, ou `php artisan orvya:conversoes --testar`. Valida um
evento de exemplo por ação de conversão (gclid `TESTE_ORVYA_VALIDACAO`) e não grava nada no Google.

## Google Ads e Microsoft Ads por arquivo (sem API)

Para usar sem credencial de API. No Google, o modo "Arquivo" desliga a API: a mesma conversão não sai pelos dois
caminhos.

- **Endereço:** `GET https://app.orvya.net/api/v1/marketing/conversions/google-ads.csv` (ou `microsoft-ads.csv`), com
  usuário e senha (HTTP Basic) definidos na tela, a senha com ao menos 16 caracteres. Destino desligado responde 404;
  credencial errada, 401. Limite por IP: 30 falhas de senha e 240 leituras por hora (o Google busca o endereço várias
  vezes ao configurar cada conexão).
- **Arquivo por ação (Central de dados):** `…/google-ads.csv?evento=<evento>`, com `<evento>` = `cadastro`,
  `teste_iniciado`, `processos_importados`, `publicacao_tratada`, `pagamento_1` ou `renovacao` (evento desconhecido
  ou fora do envio: 404). A conexão HTTPS da Central de dados liga cada conexão a uma só ação de conversão e lê a
  primeira linha como cabeçalho, então este arquivo traz só as conversões do evento, com as colunas
  `Google Click ID,Conversion Time,Conversion Value,Conversion Currency,Order ID`, sem a linha de parâmetros e com a
  hora em ISO 8601 com o fuso (`2026-11-25T13:28:28-03:00`). Marca como `SENT` só as do evento; vale com `&amostra=1`.
- **Formato do Google** (modelo "conversões de cliques" da [importação por arquivo](https://support.google.com/google-ads/answer/7014069)):
  - primeira linha `Parameters:TimeZone=America/Sao_Paulo`;
  - colunas `Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID`, sem
    nenhuma a mais: o Google pede que o arquivo não tenha colunas fora do modelo, e o modelo não tem `GBRAID` nem
    `WBRAID` (até 25/11/2026 o arquivo saía com essas duas colunas);
  - hora em `aaaa-mm-dd hh:mm:ss` no fuso da primeira linha;
  - valor em branco nos eventos sem valor (a ação usa o valor padrão dela) e `BRL`;
  - `Order ID` = o ID da linha, o mesmo `transactionId` da API.
- **Só com gclid.** A conversão que chegou só com `wbraid` ou `gbraid` (iPhone) não cabe no modelo: fica na fila, com o
  motivo na tela, e sai pela Data Manager API se ela for ligada até 90 dias depois do clique.
- **Repetição:** a primeira leitura marca as pendentes como `SENT`. As já lidas se repetem por 7 dias, caso uma
  importação falhe, e o Google descarta a repetida pelo `Order ID`.
- **Amostra:** `?amostra=1` devolve o arquivo com uma linha de exemplo (gclid `TESTE_ORVYA_123`), sem ler nem marcar a
  fila.
- **Limitação:** a importação por arquivo do Google é a "legada". O Orvya grava cada evento na fila na hora, mas quem
  busca o arquivo é o Google, na frequência da programação (a ajuda não lista as opções; a diária é a conhecida). As
  conversões otimizadas para leads por arquivo só existem nos arquivos do Google Ads Data Manager. Por isso a API, que
  envia a cada 10 minutos, é o caminho recomendado.

## Operação

- **Tela** (Super Admin › Integrações › Conversões de anúncios):
  - configuração de cada destino, teste e resultado do último teste;
  - fila de envios com os filtros Todas, Pendências e Falhas, situação (na fila, enviada, confirmada, falhou, fora da
    janela, fora do envio, destino desligado), tentativas, próxima tentativa e a última resposta da plataforma.
- **Comando** (no contêiner do app):

```bash
php artisan orvya:conversoes
```

| Opção | O que faz |
|---|---|
| (nenhuma) | Resumo por plataforma e situação e os últimos envios. |
| `--erros` / `--pendentes` | Só as falhas / só a fila. |
| `--testar` | `validateOnly` com um evento de exemplo por ação de conversão. |
| `--validar` | `validateOnly` com as pendentes reais (a fila não muda). |
| `--previa=<id>` | Corpo do envio de uma linha, sem enviar (e-mail e celular só em hash). |
| `--enviar` | Roda agora a rodada do cron. |
| `--reenviar` | Devolve as falhas do Google à fila. |

- **Testes:** `tests/Feature/GoogleAdsConversionsTest.php` cobre:
  - padronização e hash, com os exemplos da documentação do Google;
  - formato da data, mapeamento e exclusões;
  - espera de 6 h e JWT da conta de serviço;
  - novas tentativas e consulta do processamento;
  - `validateOnly` e o arquivo com as colunas do modelo, `Order ID` e amostra;
  - o arquivo por ação (`?evento=`) da Central de dados: cabeçalho na primeira linha, hora com fuso e só as linhas do
    evento marcadas;
  - o cadastro vindo de anúncio de ponta a ponta, pela API e pelo arquivo (`?gclid=TESTE_ORVYA_123&utm_source=google&utm_medium=cpc`
    até as linhas "Orvya - Cadastro" e "Orvya - Início do teste" no CSV);
  - as exclusões no arquivo (demonstração, equipe, acesso como outra pessoa e oposição antes da leitura) e o e-mail e o
    celular desligados por padrão.

  `tests/Feature/MarketingTest.php` cobre o arquivo (usuário e senha, janela de 90 dias, wbraid e gbraid fora dele), a
  Meta, a oposição e a data da Política.

## O que configurar no Google (dono da conta)

1. **Google Ads** (conta 404-317-3603), em Metas › Conversões › Resumo › Nova ação de conversão › Importar ›
   "Conversões de cliques". As seis ações já existem desde 23/11/2026, com os nomes e IDs da tabela acima.
   - Origem: "Website (Import from clicks)", tipo `UPLOAD_CLICKS`.
   - Contagem: no arquivo (só gclid), "Uma" funciona. Para a API receber também os cliques do iPhone (wbraid e
     gbraid), a ação precisa contar **Todas**: com "Uma", o Google recusa
     (`ONE_PER_CLICK_CONVERSION_ACTION_NOT_PERMITTED_WITH_BRAID`). Cada evento do Orvya sai uma vez por conta, com
     `Order ID` único, então "Todas" não conta em dobro.
   - Janela de clique: 90 dias.
   - Valor: o enviado em cada conversão, nos dois pagamentos; no Cadastro, o padrão de R$ 20.
   - Ação principal: a que deve orientar os lances (hoje, Cadastro e Primeiro pagamento).
2. **Central de dados** (caminho sem API desde 25/11/2026: Uploads › Horários manda para Ferramentas › Central de
   dados): Conectar produto › HTTPS › Conversões › "medir conversões off-line" › escolher a ação › endereço
   `…/google-ads.csv?evento=<evento da ação>`, usuário e senha do arquivo. Uma conexão por ação (as seis, ou ao menos
   as principais). Em Mapear campos: `Conversion Time` → data/hora, `Order ID` → identificador de linhas,
   `Google Click ID` → gclid, `Conversion Value` e `Conversion Currency` → valor e moeda. O arquivo sem `?evento=` não
   serve aqui (a Central de dados só enxerga a coluna `Parameters_TimeZone_America_Sao_Paulo`).
   Programação antiga, para referência, em Metas › Conversões › Uploads › Programações › "+":
   - fonte HTTPS, endereço `https://app.orvya.net/api/v1/marketing/conversions/google-ads.csv`;
   - usuário e senha do arquivo (Super Admin › Integrações › Conversões de anúncios guarda só o hash; na produção, a
     cópia fica no `.env` do servidor, em `GOOGLE_ADS_CSV_USER` e `GOOGLE_ADS_CSV_PASSWORD`, só para consulta);
   - frequência: a menor que a tela oferecer;
   - ao salvar, o Google testa a conexão. Para conferir o formato antes, baixe `…/google-ads.csv?amostra=1` no
     navegador (pede o mesmo usuário e senha) e envie em Uploads com "Visualizar" (a linha de exemplo tem um gclid
     fictício, que o Google aponta como inválido). Não programe o endereço com `?amostra=1`.
Para trocar o arquivo pela API (envio a cada 10 minutos, com wbraid e gbraid), depois:

3. **Conversões otimizadas** (Metas › Configurações), só se for enviar o e-mail e o celular com hash: aceite os termos
   de dados do cliente e ligue as conversões otimizadas, que para web e para leads são uma só opção desde abril de
   2026. Em 25/11/2026 estão desligadas na conta, e o envio do e-mail e do celular fica desligado no Orvya.
4. **Google Cloud** (a Data Manager API não pede token de desenvolvedor):
   - crie ou escolha um projeto e ative a Data Manager API;
   - crie uma conta de serviço e baixe a chave JSON (ou use um cliente OAuth com token de atualização no escopo
     `https://www.googleapis.com/auth/datamanager`);
   - no Google Ads, em Administrador › Acesso e segurança, adicione o e-mail da conta de serviço como usuário
     (padrão).
5. **Super Admin** › Integrações › Conversões de anúncios › Google Ads:
   - modo Data Manager API;
   - ID de cliente `4043173603`;
   - cole a chave JSON;
   - confira o ID de cada ação (`customers/4043173603/conversionActions/<ID>` ou só os números);
   - confira a data da Política e ligue;
   - salve e clique em "Testar no Google (validateOnly)" (ou `php artisan orvya:conversoes --testar`).
   Ao ligar a API, o arquivo do Google responde 404: a mesma conversão não sai pelos dois caminhos. Desligue a
   programação do upload no Google Ads.
6. **Ações recém-criadas** podem ser recusadas por algumas horas (`DESTINATION_TOO_RECENTLY_CREATED`). A fila tenta
   de novo sozinha.

O que muda na Política: nada. Os eventos, os dados e as exclusões enviados são os da seção 4.9. O `order_id` é o
identificador interno do evento, sem dado pessoal.
