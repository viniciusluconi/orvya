# Android

O aplicativo Android do Orvya vem depois do iOS. Esta pasta guarda o lugar do projeto nativo.

O código do app (telas, regras e componentes) já é comum às duas plataformas e fica em `mobile/src`. Quando a etapa do
Android começar, o projeto nativo sai da mesma configuração (`mobile/app.config.ts`):

```bash
cd mobile
npx expo prebuild --platform android
```

O que falta decidir ou preparar antes disso:

- identificador do app (`net.orvya.android`, já declarado em `infra/nginx/well-known/assetlinks.json`) e a chave de assinatura;
- entrada com o Google pelo fluxo do Android, que o servidor já oferece (`auth/google/start?app=android` e `auth/google/app/exchange`);
- avisos pelo serviço de notificações do Android, que o servidor também já oferece (`me/devices` com `platform: ANDROID`);
- revisão visual das telas no Android (barra de navegação, botão voltar, folhas).
