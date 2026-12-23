# Recursos descontinuados

O que saiu do Orvya, o que ficou guardado e como apagar. Todas as migrations estão em `backend/database/migrations`.

## O que saiu

| Recurso | Saída | O que ficou |
| --- | --- | --- |
| Assinatura digital própria (envelopes, evidências, selo) | 11/2026, `2026_11_11_100000` | Tabelas no esquema `arquivo_descontinuado`; as vias assinadas continuam em Documentos. Hoje a assinatura é pelo [ODSign](odsign.md) |
| Certificado A1 do escritório | 11/2026, `2026_11_11_100000` | Registros no arquivo |
| Intimações eletrônicas individuais | 11/2026, `2026_11_11_100000` | Pesquisas no arquivo; as publicações recebidas continuam |
| WhatsApp por escritório | 11/2026 | Nada: nunca houve conexão |
| Módulo Ops (agente e terminal do servidor) | 11/2026, `2026_11_22_140000` | Tabelas no arquivo, sem os segredos |
| Código por SMS no cadastro, no login e na senha | 11/2026, `2026_11_22_160000` | Tabelas sem uso novo |
| Análise com IA e créditos da análise | 12/2026, `2026_12_01_100000` | Nada: as tabelas foram apagadas. O segredo de justiça do processo e as faturas emitidas continuam |
| Assistente do atendimento e chat do site | 12/2026, `2026_12_01_110000` | Nada |
| Atendimento e WhatsApp da plataforma no Super Admin | 12/2026, `2026_12_08_190000` | O suporte passou para um sistema à parte |

A IA de hoje é o **Assistente** (módulo `Captain`), com tabelas e código próprios.

## O arquivo `arquivo_descontinuado`

- O papel do app (`orvya_app`) não enxerga o esquema; o administrativo só lê e apaga.
- A rotina `discontinuedArchive.notice` avisa uma vez os administradores de cada escritório com dados guardados, por e-mail e no sino, e registra o prazo de 90 dias em `AvisoEscritorio`.
- Dentro do prazo, um administrador pede a exportação ao suporte, e o Super Admin a gera na conta do escritório. O ZIP sai sem segredos e sem os arquivos dos certificados A1.
- A exclusão definitiva de um escritório apaga também as linhas dele no arquivo.

## Expurgo

É manual e não tem volta: faça antes um [backup](../restauracao.md) e confira pedidos de exportação e de guarda por mais tempo.

```bash
docker compose run --rm --no-deps setup php artisan orvya:expurgar-arquivo-descontinuado
```

Sem opções, o comando só mostra as tabelas, os registros, os arquivos e o que ainda impede o expurgo. Para apagar, acrescente `--executar --confirmar=EXPURGAR`. Ele recusa enquanto houver escritório com dados sem aviso, prazo em curso ou exportação na fila. Os arquivos que algum documento usa, inclusive na lixeira, são mantidos.
