# Matriz de cobertura

Gerada por `scripts/tools/coverage.mjs`: compara as rotas e jobs do código original com os registrados no Laravel. Estados: não iniciado, em implementação, implementado, validado ou bloqueado. "Validado" depende de testes executados e é definido em `docs/inventario/estados.json`.

**Removido:** acquisition (8 rotas), assistant (56 rotas), signatures (26 rotas), rotas avulsas em office (3), superadmin (3) e 17 models; não entram nos totais.

**Rotas:** 713 de 713 presentes; 0 com divergência de autorização ou status. **Jobs:** 59 de 59 registrados. **Models:** 109 de 109 gerados.

| Módulo | Rotas originais | Presentes | Divergências | Estado |
| --- | ---: | ---: | ---: | --- |
| acquisition | 8 | 0 | 0 | removido (decisão do usuário) |
| activities | 41 | 41 | 0 | implementado |
| alerts | 14 | 14 | 0 | implementado |
| asaas | 54 | 54 | 0 | implementado |
| assistant | 56 | 0 | 0 | removido (decisão do usuário) |
| auth | 26 | 26 | 0 | implementado |
| billing | 14 | 14 | 0 | implementado |
| calculations | 18 | 18 | 0 | implementado |
| consultations | 12 | 12 | 0 | implementado |
| contacts | 14 | 14 | 0 | implementado |
| coupons | 5 | 5 | 0 | implementado |
| dashboards | 5 | 5 | 0 | implementado |
| documents | 29 | 29 | 0 | implementado |
| efi | 11 | 11 | 0 | implementado |
| financial | 39 | 39 | 0 | implementado |
| health | 5 | 5 | 0 | implementado |
| ical | 1 | 1 | 0 | implementado |
| install | 7 | 7 | 0 | implementado |
| kanban | 8 | 8 | 0 | implementado |
| matters | 45 | 45 | 0 | implementado |
| me | 14 | 14 | 0 | implementado |
| monitors | 14 | 14 | 0 | implementado |
| office | 23 | 23 | 0 | implementado |
| ops | 74 | 74 | 0 | implementado |
| plans | 12 | 12 | 0 | implementado |
| portal | 8 | 8 | 0 | implementado |
| publications | 14 | 14 | 0 | implementado |
| reports | 3 | 3 | 0 | implementado |
| search | 5 | 5 | 0 | implementado |
| search-api | 25 | 25 | 0 | implementado |
| signatures | 26 | 0 | 0 | removido (decisão do usuário: assinatura digital descontinuada; dados em arquivo_descontinuado) |
| subscription | 58 | 58 | 0 | implementado |
| superadmin | 102 | 102 | 0 | implementado |
| workflows | 7 | 7 | 0 | implementado |
| workspace | 6 | 6 | 0 | implementado |

## Rotas ausentes (0)

Nenhum.

## Divergências de autorização ou status (0)

Nenhum.

## Rotas sem correspondente no original (2)

- `GET /events/authorize → Alerts\RealtimeController@authorize`
- `POST /internal/realtime/check → Alerts\RealtimeController@check`

## Jobs ausentes ou com agendamento diferente (0)

Nenhum.

## Models sem classe (0)

Nenhum.
