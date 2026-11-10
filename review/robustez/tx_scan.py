#!/usr/bin/env python3
"""Lista, dentro de closures passadas a Db::tx/Db::adminTx/->transaction(, ocorrências de
catch, publish/enqueue/mail/storage, para revisão manual."""
import re, sys, pathlib
root = pathlib.Path(sys.argv[1])
pat_tx = re.compile(r'(Db::tx|Db::adminTx|->transaction)\s*\(')
pat_in = re.compile(r'catch \(|->publish\(|->enqueue\(|mail->send|->mail->|storage->(put|remove|upload|copy)|Http::|->gateway|->asaas|->efi|ResponseCookies::queue|setcookie|Cookie::')
for f in root.rglob('*.php'):
    src = f.read_text(errors='ignore')
    for m in pat_tx.finditer(src):
        i = src.find('{', m.end())
        if i < 0: continue
        # extensão do primeiro bloco { } após o tx(
        depth = 0; j = i
        while j < len(src):
            c = src[j]
            if c == '{': depth += 1
            elif c == '}':
                depth -= 1
                if depth == 0: break
            j += 1
        body = src[i:j]
        start_line = src.count('\n', 0, m.start()) + 1
        for mm in pat_in.finditer(body):
            ln = src.count('\n', 0, i + mm.start()) + 1
            line = src.splitlines()[ln-1].strip()
            print(f"{f.relative_to(root)}:{ln} (tx@{start_line}) {line[:150]}")
