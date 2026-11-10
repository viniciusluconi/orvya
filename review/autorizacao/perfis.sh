#!/usr/bin/env bash
# Matriz de perfis no Silva (escritas sem efeito: as que deveriam passar usam corpo inválido e param em 422).
source /root/orvya-php/review/lib.sh
c() { grep -o 'HTTP [0-9]*$'; }
TL_COLAB=$(sql "SELECT id FROM \"TaskList\" WHERE \"ownerId\"='cmw9u1jum4hxl07pfguoqk9zs' LIMIT 1")
TASK_BY_COORD=cmw9wz6x6p60f9eqyyp7e2lss  # tarefa REV-aut2 criada pelo coordenador (lixeira restaurável)
MATTER_BY_COORD=$(sql "SELECT id FROM \"Matter\" WHERE \"tenantId\"='cmw9u1jse4hwe07pfocpviihi' AND visibility='PUBLIC' AND \"createdById\"='cmw9u1jri4hwd07pfpwkhhj0c' AND \"responsibleId\"='cmw9u1jri4hwd07pfpwkhhj0c' AND \"deletedAt\" IS NULL LIMIT 1")
echo "tarefa do coordenador=$TASK_BY_COORD processo do coordenador=$MATTER_BY_COORD"
for u in colaborador@silva.demo supervisionado@silva.demo autonomo@silva.demo; do
  use "$u"; echo "== $u"
  for p in /honoraries /expenses /billing/summary /financial/accounts /financial/entries /office /office/members /publications /reports/matters/count; do printf '   GET %-40s %s\n' "$p" "$(req GET "$p" | c)"; done
  printf '   %-44s %s\n' "POST DEADLINE (corpo incompleto)" "$(req POST /activities '{"type":"DEADLINE","title":"REV-x"}' | tr '\n' ' ' | grep -o '"code":"[A-Z_]*"\|HTTP [0-9]*' | tr '\n' ' ')"
  printf '   %-44s %s\n' "PUT tarefa do coordenador (vazio)" "$(req PUT /activities/$TASK_BY_COORD '{}' | tr '\n' ' ' | grep -o '"code":"[A-Z_]*"\|HTTP [0-9]*' | tr '\n' ' ')"
  printf '   %-44s %s\n' "DELETE tarefa do coordenador" "$(req DELETE /activities/$TASK_BY_COORD | tr '\n' ' ' | grep -o '"code":"[A-Z_]*"\|HTTP [0-9]*' | tr '\n' ' ')"
  printf '   %-44s %s\n' "PUT processo do coordenador (vazio)" "$(req PUT /matters/$MATTER_BY_COORD '{}' | tr '\n' ' ' | grep -o '"code":"[A-Z_]*"\|HTTP [0-9]*' | tr '\n' ' ')"
  printf '   %-44s %s\n' "POST /workflows (admin.access, vazio)" "$(req POST /workflows '{}' | c)"
  printf '   %-44s %s\n' "POST /holidays (admin.access, vazio)" "$(req POST /holidays '{}' | c)"
done
