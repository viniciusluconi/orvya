# Notificações push do app do iPhone

O app do iPhone (`net.orvya.app`, pacote `OrvyaKit/Sources/OrvyaKit/Push/`) recebe no celular os mesmos avisos da área de notificações do app web, pelo APNs da Apple. Sem a chave do APNs no servidor, nada é enfileirado nem enviado, sem erro.

## Aparelhos

Rotas do módulo Me (`backend/app/Modules/Me`), com o cookie de sessão e o `X-CSRF-Token`. Só a sessão do escritório: a do portal recebe 404, e a impersonação também (os avisos da pessoa iriam para o celular de quem opera).

| Rota | Efeito |
| --- | --- |
| `POST /api/v1/me/devices` com `{"token": "<hex 64–200>", "environment": "production" \| "sandbox", "platform": "IOS", "appVersion": "1.0.0 (7)"}` | Cria ou atualiza pelo token (guardado em minúsculas): passa ao usuário e à sessão atuais e atualiza `lastSeenAt`. 204 |
| `DELETE /api/v1/me/devices/{token}` | Remove o token, se for de quem pede. 204 também quando não existe ou é de outra pessoa |

A tabela `PushDevice` é global, como `Session`, e fechada ao papel de runtime do escritório (`database/sql/rls.sql`). O aparelho sai com a sessão que o registrou: na exclusão da sessão, pela chave estrangeira; na revogação (logout, revogação em Meu perfil › Sessões, troca de senha, painel, remoção do vínculo), pelo gatilho `Session_revoked_push_devices`, que cobre todos os caminhos que gravam `revokedAt`. No envio, só valem aparelhos cuja sessão segue sem revogação e dentro do prazo absoluto.

## Envio

`PushService::queue(tenantId, userId, alertIds, scope)` é chamado ao lado do `alert.created` nos três pontos que gravam avisos: `AlertsService` (`notify` e `notifyInTransaction`, depois do commit), os avisos em lote dos processos (`MattersService::createAlerts`) e as faturas vencidas (`BillsService::markOverdue`, `prefKey` `financial`). Dentro de transação, o job só entra na fila depois do commit; sem aparelho registrado, não há job.

O job `push.alert.send` (registrado no `AlertsModule`) relê os avisos pela conexão administrativa e envia só os que:

- ainda existem, não foram lidos e têm até 6 horas (fila parada não manda aviso velho); no máximo 10 por job, os mais recentes;
- são de um vínculo ativo, fora do portal, com usuário ativo, e com acesso ao processo (andamentos, pelo `movementMatterId`, e avisos de processo que abrem o processo) ou à atividade, reconferidos por `MailService::recipientHasAccess`, como o e-mail;
- têm a preferência ligada na área de notificações e no celular: `inApp[prefKey] !== false` e `push[prefKey] !== false` (andamento sem `prefKey` usa `movements`).

Respostas do APNs: 200 conta como enviado; 410 `Unregistered` e 400 `BadDeviceToken`/`DeviceTokenNotForTopic` apagam o aparelho; 429, 5xx e token do provedor expirado fazem o job tentar de novo (até 5 vezes, espera exponencial). Na nova tentativa, quem já recebeu ganha o mesmo push, que substitui o anterior (`apns-collapse-id` é o id do aviso).

## Payload

O app depende exatamente destes nomes:

```json
{
  "aps": {
    "alert": { "title": "Novo andamento recebido", "body": "Novos andamentos em João Pereira x Banco Horizonte" },
    "sound": "default",
    "badge": 4,
    "thread-id": "MOVEMENT"
  },
  "alertId": "cmogd7h8i0077lw08j3k4l5z6",
  "tenantId": "cm…",
  "link": "/app/matters/cm…?tab=events&movementId=cm…",
  "movementMatterId": "cm…"
}
```

- `title` é o do aviso (até 120 caracteres); `body`, o texto do aviso cortado em 180 caracteres. Andamento leva texto genérico com o título do processo ("Novo andamento em …" ou "Novos andamentos em …"), sem o conteúdo, que ficaria na tela bloqueada.
- `badge`: não lidas do usuário somando os escritórios com vínculo ativo.
- `thread-id`: a categoria do aviso. `link` e `movementMatterId` são os do aviso (nulos quando ele não tem): o app abre o mesmo destino da web.

Cabeçalhos: `apns-topic` (o `APNS_TOPIC`), `apns-push-type: alert`, `apns-priority: 10` e `apns-collapse-id`. O host é `api.push.apple.com` ou `api.sandbox.push.apple.com`, pelo `environment` do aparelho.

## Preferências

O canal `push` fica em `UserPreference.notificationPrefs.push`, ligado por padrão (`NotificationPrefs::pushEnabled` e `pushPrefEnabled` em `frontend/packages/shared/src/notification-prefs.ts`). Em Meu perfil › Notificações, a coluna **Celular** liga e desliga o push de cada aviso; fica indisponível quando o aviso não vai à área de notificações. Os e-mails diários da agenda não têm push.

## Configuração

| Variável | Conteúdo |
| --- | --- |
| `APNS_KEY_ID` | Key ID da chave Apple Push Notifications service (APNs) |
| `APNS_KEY_P8` | Conteúdo do `.p8` (o PEM inteiro, com quebras reais ou `\n`, ou o mesmo em base64) |
| `APNS_TEAM_ID` | Equipe da conta Apple (padrão `X23B5MZ5FB`) |
| `APNS_TOPIC` | Bundle id do app (padrão `net.orvya.app`) |

Sem `APNS_KEY_ID` ou `APNS_KEY_P8` (ou com um `.p8` que não abre), o push fica desligado. A chave nunca vai para o repositório: só para o `.env` do servidor.

O `ApnsClient` usa o curl do PHP com HTTP/2 e assina o JWT ES256 com `openssl_sign` (a assinatura DER vira r‖s de 64 bytes). É singleton: no worker do Horizon, a conexão HTTP/2 e o JWT (renovado a cada 40 minutos) passam de um job para o outro.

### Criar a chave

1. Em developer.apple.com › Certificates, Identifiers & Profiles › Keys, crie uma chave com Apple Push Notifications service (APNs), ambiente Sandbox & Production e escopo Team. Anote o Key ID: o `.p8` só pode ser baixado uma vez.
2. Defina `APNS_KEY_ID` e `APNS_KEY_P8` no `.env` do servidor e publique a versão com o push.
