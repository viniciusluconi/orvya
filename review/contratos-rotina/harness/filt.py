import sys,re
# Filtra divergências já explicadas: entrada {} (vira [] em PHP) e strings com caracteres astrais (contagem de code points).
lines=open(sys.argv[1]).read().split('\n')
blocks=[]; i=0
while i < len(lines):
    if lines[i].startswith('DIVERGE'):
        blocks.append(lines[i:i+3]); i+=3
    else: i+=1
EMO='\U0001F600'
def samepat(b):
    n=lambda x: re.sub(r'must match pattern (/.*?/)[a-zA-Z]*"', r'must match pattern \1"', x.split(':',1)[1])
    return n(b[1])==n(b[2])
out=[b for b in blocks if not samepat(b) and EMO not in b[0] and not re.search(r': \{\}[,}]', b[0]) and 'received array' not in b[2]]
for b in out: print('\n'.join(b))
print(len(blocks), 'total;', len(out), 'restantes')
