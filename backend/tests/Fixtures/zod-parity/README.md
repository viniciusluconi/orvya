# Fixtures de paridade com o original

Usadas por `tests/Feature/ParidadeContratosTest.php`. O teste roda só em PHP; estas fixtures guardam a resposta do original.

| Arquivo | Conteúdo |
| --- | --- |
| `schemas.json` | Casos de entrada de cada schema e a resposta dos schemas **zod originais** (zod 4.6.7). É uma amostra estratificada dos corpora da revisão funcional (até 4 casos por schema e campo, um de cada resultado distinto), mais todos os casos que divergiam antes das correções da fase 7, para que qualquer defeito corrigido que volte faça o teste falhar. |
| `urls.json` | URLs e o resultado de `new URL()` do Node 22 (parser WHATWG), referência do `WhatwgUrl::canParse`. |
| `accepted.json` | Divergências conhecidas e aceitas, com o motivo. Uma entrada que deixa de divergir também faz o teste falhar. |

**Regenerar** (com Node 22 no host, na raiz do `orvya-php`): `python3 scripts/tools/zod-parity/generate.py`. O gerador usa o harness da revisão em `review/contratos-rotina/harness`, que contém a cópia dos schemas originais e o zod do lockfile original. Para listar as divergências depois de regenerar:

```bash
docker compose exec -T -e ZOD_PARITY_DUMP=/tmp/zod-parity.txt app php artisan test tests/Feature/ParidadeContratosTest.php
```

Cada divergência nova deve ser corrigida no `Schema`. Só se for intencional, registre-a em `accepted.json` com o motivo.
