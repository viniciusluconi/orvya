# App do Orvya

App do escritório em React Native (Expo SDK 58, TypeScript). Nesta etapa, só iPhone e iPad. As telas, as regras e o
visual seguem o app web deste repositório; o levantamento e as decisões estão em [PLANO.md](PLANO.md).

## Pastas

| Pasta                         | O que tem                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/app`                     | Endereços das telas (Expo Router). Arquivos curtos, que só apontam para a tela                                      |
| `src/features`                | Telas, consultas e regras de cada área                                                                              |
| `src/components`, `src/theme` | Componentes visuais e tema, com as cores e medidas de `frontend/packages/tokens`; o guia é o [VISUAL.md](VISUAL.md) |
| `src/lib`                     | Cliente da API, sessão, erros, datas, arquivos e navegação                                                          |
| `ios`                         | Projeto nativo do iPhone, gerado de `app.config.ts`                                                                 |
| `android`                     | Reservada para a próxima etapa                                                                                      |
| `simulador`                   | Servidor de mentira, dados fictícios e roteiros do app no simulador                                                 |
| `test`                        | Servidor de mentira e testes das telas                                                                              |

Tipos, validações, permissões, datas e ícones vêm de `frontend/packages` (nomes em `aliases.json`), sem cópia: mudou lá,
mudou aqui.

## Desenvolver

```bash
cd mobile
npm ci
npm run typecheck && npm run lint && npm test && npm run test:scripts
npx expo run:ios            # Mac com Xcode 26; EXPO_PUBLIC_ORVYA_URL troca o servidor
```

Sem Mac, a prévia no navegador mostra as telas com o servidor local do `docker compose`. Alertas, menus e gestos do iPhone
são imitados:

```bash
npx expo start --web --port 8081
node scripts/previa.mjs     # http://localhost:8090
```

### Endereços das telas

Uma tela na pasta `(folha)` abre como folha do iPhone, e na `(cheia)`, na tela inteira; o nome da pasta não aparece no
endereço. Avisos e links do servidor chegam com os endereços do web (`/app/...`), e `src/lib/links.ts` traduz cada um.

### Projeto nativo

Mudou `app.config.ts`, um ícone (também os de `assets/menus`, que aparecem nos menus do iPhone) ou uma biblioteca nativa: rode
`npx expo prebuild --platform ios --no-install --clean`, confira a diferença em `ios/` e versione.

## Simulador e capturas

`simulador/rodar.sh` abre o app no simulador, percorre `simulador/roteiros` (Maestro) e guarda as capturas: no iPhone e no iPad,
nos temas claro e escuro, com a troca de tema e de posição com o app aberto. Roda no
workflow **App móvel** do GitHub, a cada mudança num PR, e em **iOS – Capturas no simulador** do Codemagic, à mão; as
imagens ficam no resultado da execução. As respostas são de `simulador/dados.json`, gravadas da base de demonstração, que
é fictícia:

```bash
GRAVAR=simulador/dados.json node scripts/previa.mjs   # percorra as telas do roteiro em http://localhost:8090
```

## Enviar ao TestFlight

O envio vale só para teste interno: o build sai marcado para não poder ir à revisão nem à App Store. A versão e o build são
sempre maiores que os últimos do App Store Connect.

**Pelo GitHub Actions** (o caminho em uso, sem custo), com os segredos abaixo:

- criar a tag `ios-v<versão>` (ex.: `ios-v2.0.0`) num código que já passou pelo simulador no PR;
- em **Actions › App móvel › Run workflow**, marcar "Enviar ao TestFlight" (disponível com o arquivo na `main`). Se o código já
  passou pelo simulador no PR, desmarque "Passar pelo simulador antes": ele leva meia hora.

Os Macs com chip Apple às vezes não saem da fila, e o GitHub desiste em 15 minutos. Nesse caso, em **Run workflow**, escolha
`macos-26-intel` em **Mac**: leva três vezes o tempo, mas começa na hora.

A etiqueta `ensaio-testflight` num PR monta e assina o app do mesmo jeito, sem enviar. Segredos, em **Settings › Secrets
and variables › Actions**:

| Segredo                                              | O que é                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`   | Chave da API do App Store Connect: ID, emissor e o texto do arquivo `.p8` |
| `IOS_DIST_CERT_P12_BASE64`, `IOS_DIST_CERT_PASSWORD` | Certificado de distribuição (`.p12` em base64) e a senha dele             |

O perfil da App Store vem da Apple, com essa chave; o segredo `IOS_APPSTORE_PROFILE_BASE64` só vale quando ela não responde.
Ele precisa ter **Push Notifications**. Com **Sign in with Apple** no perfil, o botão "Continuar com a Apple" aparece
sozinho no envio seguinte; sem ela, o app sai sem o botão.

**Pelo Codemagic** (gasta minutos da conta): app `orvya_ios`, **Start new build**, a branch e o workflow **iOS – TestFlight**,
descritos em `codemagic.yaml`. A chave da Apple fica na integração `Orvya ASC` da equipe, e a chave do certificado, no
grupo de variáveis `orvya_ios`; o certificado e o perfil vêm direto da Apple. **iOS – Situação na Apple** diz, em um
minuto, se o último envio já foi processado, quem o recebe e o que o perfil permite.

A partir de abril de 2027, a Apple só aceita envios feitos com o Xcode 27.
