#!/usr/bin/env bash
# Visibilidade dentro do escritório Silva: processos PRIVATE que o usuário não criou nem responde.
# Para cada perfil, tenta ler o processo e os itens ligados por várias rotas (detalhe, listas, busca, exportação).
source /root/orvya-php/review/lib.sh
PRIV_COORD=cmw9u1q094inp07pf58ljevoh   # PRIVATE, criado/resp. coordenador; atividades de outros membros dentro
PRIV_M044=cmw9u1m044i7807pfmvtjqvop    # PRIVATE, criado coordenador, resp. autônomo (CNJ 68655220420238260333)
PRIV_MJB=cmw9u1mjb4i9m07pfmq53wmr2     # PRIVATE, autônomo (CNJ 80186897720238260089), atendimento cmw9u1qkl4iqr07pffyuzor6r
PRIV_L9N=cmw9u1l9n4i4w07pffglfejy5     # PRIVATE, criado supervisionado, resp. autônomo (CNJ 26805981420238260336)
ACT_COLAB_IN_PRIV=cmw9u1rez4iup07pf8z2xfdnj   # EVENT do colaborador dentro de PRIV_COORD
ACT_TASK_M044=cmw9u1r0b4iss07pfxkq4umxf      # TASK resp. autônomo, criada pelo colaborador, em PRIV_M044
CONS_MJB=cmw9u1qkl4iqr07pffyuzor6r
HON_M044=cmw9u1ucq4j9l07pfgc6aumg1; EXP_M044=cmw9u1ud24j9o07pfxpbnztnh
PUB_L9N=cmw9u1uuu4jhc07pf0a5u7gks
code() { grep -o 'HTTP [0-9]*$'; }
has() { local r; r=$(req GET "$1"); local c; c=$(echo "$r" | code); local n; n=$(echo "$r" | grep -o "$2" | wc -l); printf '   %-70s %s  ocorrências(%s)=%s\n' "$1" "$c" "$2" "$n"; }
for u in ${USERS:-colaborador@silva.demo supervisionado@silva.demo autonomo@silva.demo}; do
  use "$u"; echo "== $u"
  for p in /matters/$PRIV_COORD /matters/$PRIV_M044 /matters/$PRIV_MJB /matters/$PRIV_L9N /activities/$ACT_COLAB_IN_PRIV /activities/$ACT_TASK_M044 /consultations/$CONS_MJB /honoraries/$HON_M044 /expenses/$EXP_M044 /publications/$PUB_L9N; do
    printf '   %-70s %s\n' "$p" "$(req GET "$p" | code)"
  done
  has "/search?q=68655220420238260333" 68655220420238260333
  has "/search?q=80186897720238260089" 80186897720238260089
  has "/search?q=26805981420238260336" 26805981420238260336
  has "/suggest?type=matters&q=6865522" "$PRIV_M044"
  has "/suggest?kind=matter&q=6865522" "$PRIV_M044"
  has "/matters/export?search=68655220420238260333" 68655220420238260333
  has "/matters/print?search=68655220420238260333" 68655220420238260333
  has "/activities?pageSize=200" "$ACT_TASK_M044"
  has "/activities?pageSize=200" "$ACT_COLAB_IN_PRIV"
  has "/activities/export" "Preparar relatório mensal"
  has "/workspace/calendar?from=2020-01-01&to=2030-12-31" "$ACT_COLAB_IN_PRIV"
  has "/dashboards/my-activities" "$ACT_COLAB_IN_PRIV"
  has "/movements?pageSize=200" "$PRIV_M044"
  has "/publications?pageSize=200" "$PRIV_L9N"
  has "/consultations?pageSize=200" "$CONS_MJB"
  has "/documents?pageSize=200" "$PRIV_L9N"
  has "/kanban/boards/cmw9u1jt54hxa07pfsfselmbs/summary" "$ACT_TASK_M044"
  has "/reports/matters/count" "count"
  has "/workspace/matters" "$PRIV_M044"
done
