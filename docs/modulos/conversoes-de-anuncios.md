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

| Evento | Quando | Valor | Nome padrão da ação de conversão |
|---|---|---|---|
| `cadastro` | conta criada | — | Orvya - Cadastro |
| `teste_iniciado` | início do teste grátis | — | Orvya - Início do teste |
| `processos_importados` | importação de boas-vindas concluída | — | Orvya - Importação de processos |
| `publicacao_tratada` | primeira publicação tratada | — | Orvya - Primeira publicação tratada |
| `pagamento_1` | primeira fatura paga | valor pago, BRL | Orvya - Primeiro pagamento |
| `renovacao` | faturas seguintes da assinatura | valor pago, BRL | Orvya - Renovação |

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
  - `userData.userIdentifiers`, só com `gclid` e até 63 dias do clique: e-mail e celular em SHA-256, em hexadecimal
    minúsculo.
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
  credencial errada, 401; o limite é de 30 leituras por hora por IP.
- **Formato do Google:**
  - primeira linha `Parameters:TimeZone=America/Sao_Paulo`;
  - colunas `Google Click ID,GBRAID,WBRAID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID`;
  - hora em `aaaa-mm-dd hh:mm:ss` no fuso da primeira linha;
  - `Order ID` = o ID da linha, o mesmo `transactionId` da API.
- **Repetição:** a primeira leitura marca as pendentes como `SENT`. As já lidas se repetem por 7 dias, caso uma
  importação falhe, e o Google descarta a repetida pelo `Order ID`.
- **Amostra:** `?amostra=1` devolve o arquivo com uma linha de exemplo (gclid `TESTE_ORVYA_123`), sem ler nem marcar a
  fila.
- **Limitação:** a importação por arquivo do Google é a "legada", com frequência máxima diária, e as conversões
  otimizadas para leads por arquivo só existem nos arquivos do Google Ads Data Manager. Por isso a API é o caminho
  recomendado.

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
  - `validateOnly` e o arquivo com `Order ID` e amostra;
  - o cadastro vindo de anúncio de ponta a ponta.

  `tests/Feature/MarketingTest.php` cobre o arquivo, a Meta, a oposição e a data da Política.

## O que configurar no Google (dono da conta)

1. **Google Ads** (conta 404-317-3603), em Metas › Conversões › Resumo › Nova ação de conversão › Importar ›
   "Conversões de cliques". Crie as seis ações com os nomes exatos da tabela acima e anote o ID de cada uma.
   - Origem: "Website (Import from clicks)", tipo `UPLOAD_CLICKS`.
   - Contagem: **Todas**. Com gbraid ou wbraid, o Google recusa ações de contagem "Uma".
   - Janela de clique: 90 dias.
   - Valor: o enviado em cada conversão, nos dois pagamentos.
   - Ação principal: a que deve orientar os lances (sugestão: Cadastro no começo; Primeiro pagamento quando houver
     volume).
2. **Conversões otimizadas** (Metas › Configurações): aceite os termos de dados do cliente e ligue as conversões
   otimizadas, que para web e para leads são uma só opção desde abril de 2026.
3. **Google Cloud:**
   - crie ou escolha um projeto e ative a Data Manager API;
   - crie uma conta de serviço e baixe a chave JSON;
   - no Google Ads, em Administrador › Acesso e segurança, adicione o e-mail da conta de serviço como usuário
     (padrão).
4. **Super Admin** › Integrações › Conversões de anúncios › Google Ads:
   - modo Data Manager API;
   - ID de cliente `4043173603`;
   - cole a chave JSON;
   - cole o ID de cada ação (`customers/4043173603/conversionActions/<ID>` ou só os números);
   - informe a data da Política (2026-11-18) e ligue;
   - salve e clique em "Testar no Google (validateOnly)".
5. **Ações recém-criadas** podem ser recusadas por algumas horas (`DESTINATION_TOO_RECENTLY_CREATED`). A fila tenta
   de novo sozinha.

O que muda na Política: nada. Os eventos, os dados e as exclusões enviados são os da seção 4.9. O `order_id` é o
identificador interno do evento, sem dado pessoal.
