# Extrai texto aproximado (hex em TJ, WinAnsi) de PDFs simples gerados pelo pdfkit.
import re,zlib,sys
d=open(sys.argv[1],'rb').read()
out=b''
for m in re.finditer(rb'stream\r?\n(.*?)endstream',d,re.S):
    try: out+=zlib.decompress(m.group(1))
    except Exception: pass
lines=[]
for tj in re.findall(rb'\[(.*?)\]\s*TJ',out,re.S):
    s=''
    for h,num in re.findall(rb'<([0-9a-fA-F]+)>|(-?\d+\.?\d*)',tj):
        if h: s+=bytes.fromhex(h.decode()).decode('cp1252','replace')
        elif num and float(num)<-500: s+=' '
    lines.append(s)
print('\n'.join(lines))
