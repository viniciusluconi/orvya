# App do Orvya

App do escritório em React Native (Expo SDK 58, TypeScript), para iPhone, iPad, celulares e tablets Android. As telas, as regras e o
visual seguem o app web deste repositório; o levantamento e as decisões estão em [PLANO.md](PLANO.md).

## Pastas

| Pasta                         | O que tem                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/app`                     | Endereços das telas (Expo Router). Arquivos curtos, que só apontam para a tela                                      |
| `src/features`                | Telas, consultas e regras de cada área                                                                              |
| `src/components`, `src/theme` | Componentes visuais e tema, com as cores e medidas de `frontend/packages/tokens`; o guia é o [VISUAL.md](VISUAL.md) |
| `src/lib`                     | Cliente da API, sessão, erros, datas, arquivos e navegação                                                          |
| `ios`                         | Projeto nativo do iPhone, gerado de `app.config.ts`                                                                 |
| `android`                     | Projeto nativo do Android, também gerado de `app.config.ts`                                                         |
| `modules/orvya-android`       | O pouco de código nativo do Android escrito para o app: a lista suspensa e a capa dos apps recentes                 |
| `simulador`                   | Servidor de mentira, dados fictícios e roteiros do app no simulador                                                 |
| `test`                        | Servidor de mentira e testes das telas                                                                              |

Tipos, validações, permissões, datas e ícones vêm de `frontend/packages` (nomes em `aliases.json`), sem cópia: mudou lá,
mudou aqui.

## Desenvolver

```bash
cd mobile
npm ci
npm run typecheck && npm run lint && npm test && npm run test:android && npm run test:scripts
npx expo run:ios            # Mac com Xcode 26; EXPO_PUBLIC_ORVYA_URL troca o servidor
npx expo run:android        # SDK do Android, com um aparelho ou emulador ligado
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

No Android é igual, com `--platform android`; o que ele tem de próprio está em `plugins/android.js`.

## Android

O código das telas é um só. O que muda fica em arquivos com final `.android`, ao lado dos do iPhone, e em `src/android`:

- **Tema:** o Android não tem cor que troque sozinha. `src/theme/dynamicColor.android.ts` dá a cada par de cores um valor próprio,
  e `src/android/dressed.ts` põe a cor do tema de agora nos componentes das bibliotecas. Quem faz a ligação é o `metro.config.js`,
  só na montagem do Android. Um componente novo de uma biblioteca que receba cor ou estilo precisa entrar na lista de `dressed.ts`.
- **Barra, folhas, menus, relógio, toque:** `nativeBar`, `SheetFrame`, `NativeMenu`, `systemClock` e `PressScale`, em `src/components`.
- **Voltar:** o que se abre dentro de uma tela, sem ser folha nem menu, usa `useBackClose`.
- **Avisos:** o servidor manda só a identificação, e `src/features/notificacoes/androidNotices.ts` busca o texto e monta a
  notificação, também com o app fechado. Precisa do arquivo do Firebase; sem ele, o app funciona sem avisos.

`npm run test:android` roda os testes das telas na variante do Android, e os de `test/android`, o que só ela tem.

### Emulador e APK de teste

O workflow **App Android** monta o app e percorre os roteiros num celular, num tablet e num aparelho com Android 8, nos dois
temas (`simulador/rodar-android.sh`). As capturas e o APK ficam no resultado da execução. O `orvya-teste-aparelho.apk` fala com o
Orvya de verdade e tem outro identificador, `net.orvya.android.teste`: convive com o app da loja.

```bash
cd mobile/android && ./gradlew :app:assembleRelease -PorvyaTeste   # precisa de android/app/debug.keystore, que não é versionado
```

O arquivo do Firebase (`android/app/google-services.json`) nunca é versionado: no GitHub, vem do segredo
`FIREBASE_ANDROID_JSON`. A chave de envio da Google Play também não: o envio à loja ainda não está montado.

## Simulador e capturas

`simulador/rodar.sh` abre o app no simulador, percorre `simulador/roteiros` (Maestro) e guarda as capturas: no iPhone e no iPad,
com o aparelho no tema claro e no escuro, em que o app continua claro, e com a troca de posição com o app aberto. Roda no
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
