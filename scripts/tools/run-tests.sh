#!/bin/sh
# Executa cada arquivo de teste em um processo próprio (um erro fatal não derruba os demais) e resume o resultado.
# Uso dentro do contêiner: sh /tools/run-tests.sh [padrão]   (ex.: sh /tools/run-tests.sh Matters)
cd /var/www/html || exit 1
pattern="${1:-}"
pass=0; fail=0; failed=""
for f in tests/Feature/*${pattern}*Test.php tests/Unit/*${pattern}*Test.php; do
  [ -f "$f" ] || continue
  out=$(php artisan test "$f" 2>&1)
  line=$(printf '%s\n' "$out" | grep -E 'Tests:' | tail -1 | sed 's/\x1b\[[0-9;]*m//g')
  if printf '%s' "$line" | grep -q 'failed' || [ -z "$line" ]; then
    fail=$((fail + 1)); failed="$failed $f"
    printf 'FALHA  %-48s %s\n' "$(basename "$f")" "${line:-erro fatal}"
    printf '%s\n' "$out" | sed 's/\x1b\[[0-9;]*m//g' | grep -E 'FAILED|Fatal|Error|Exception' | head -6
  else
    pass=$((pass + 1))
    printf 'OK     %-48s %s\n' "$(basename "$f")" "$line"
  fi
done
echo "ARQUIVOS: $pass ok, $fail com falha"
[ "$fail" -eq 0 ]
