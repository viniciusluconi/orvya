# Ambiente do revisor de fluxos: jars próprios para não colidir com outros revisores.
source /root/orvya-php/review/lib.sh
JARDIR=/root/orvya-php/review/fluxos/.jars
mkdir -p "$JARDIR"
MP=http://127.0.0.1:18025/api/v1
# mail_last_id <email> : ID do último e-mail para o destinatário
mail_last_id() { curl -s -G "$MP/search" --data-urlencode "query=to:$1" --data-urlencode limit=1 | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d["messages"][0]["ID"] if d["messages"] else "")'; }
mail_text() { curl -s "$MP/message/$1" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d["Subject"]);print(d["Text"])'; }
mail_html() { curl -s "$MP/message/$1" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d["HTML"])'; }
