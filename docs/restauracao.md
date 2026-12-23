# Backup e restauração

## O que é copiado

`scripts/backup/orvya-backup.sh` roda uma vez por dia no servidor, pelo systemd, e guarda a cópia só no S3, cifrada com KMS. Nada fica no servidor. Um segundo timer confere a idade da última cópia e falha quando ela passa do limite, com aviso no endereço de `ORVYA_OFFSITE_ALERT_URL`, se houver.

Cada conjunto é um `php-<data>.tar` com:

| Arquivo | Conteúdo |
| --- | --- |
| `database.dump` | Banco completo (`pg_dump`, formato custom) |
| `roles.sql` | Papéis do banco |
| `production.env` | O `.env` da instalação, com as chaves |
| `compose.production.yml` | O arquivo do Compose daquela data |
| `minio.tar.gz` | Arquivos do volume do MinIO |
| `database-control.tar.gz` | Configuração de seleção do banco |
| `SHA256SUMS`, `manifest.json` | Hashes, commit do código, versão do PostgreSQL e tamanhos |

**O conjunto tem segredos e dados privados: abra só como root e apague a cópia local ao terminar.**

Ficam de fora:

- o Redis: trabalhos ainda na fila se perdem, e as rotinas periódicas recomeçam na próxima ocorrência;
- o modelo do `embeddings`, baixado de novo, e a área de trabalho do `onlyoffice`;
- os arquivos de um bucket externo, quando o armazenamento não é o MinIO do Compose. Nesse caso, a proteção é a do próprio bucket.

## Instalar o backup

O destino e a chave KMS ficam em `/etc/orvya-backup/offsite.env`; os nomes das variáveis estão no começo de `scripts/backup/orvya-backup.sh`. Com o arquivo pronto, rode `sudo scripts/backup/install.sh`. Os scripts contam com o projeto do Compose chamado `orvya` (`COMPOSE_PROJECT_NAME=orvya` no `.env`).

Para fazer uma cópia na hora: `sudo systemctl start orvya-php-backup.service`. O serviço só termina bem depois de baixar a cópia de volta e conferir o hash.

## Restaurar

Os comandos rodam como root. Num ensaio, siga antes a seção seguinte.

1. **Baixe e confira o conjunto**, numa pasta que só o root leia:

   ```bash
   umask 077; mkdir /var/tmp/restauracao && cd /var/tmp/restauracao
   aws s3 cp s3://<bucket>/<prefixo>/php-<data>.tar . && tar -xf php-<data>.tar
   sha256sum -c SHA256SUMS && cat manifest.json
   ```

2. **Prepare o código**: clone o repositório no commit de `manifest.json` (`gitCommit`) e copie o `production.env` para o `.env` da pasta. Não gere outro: sem a `ENCRYPTION_KEY` original, as credenciais cifradas no banco não abrem.

3. **Suba só o banco** e espere ficar saudável. Num volume vazio, a primeira subida já cria os papéis com as senhas do `.env`:

   ```bash
   docker compose build && docker compose up -d --wait postgres
   docker compose exec -T postgres pg_restore -U orvya -d orvya --clean --if-exists --exit-on-error < /var/tmp/restauracao/database.dump
   ```

   O `roles.sql` só é preciso se havia papéis além dos três do projeto.

4. **Restaure os volumes**:

   ```bash
   docker compose up --no-start minio app
   for v in miniodata:minio database-control:database-control; do
     docker run --rm --user 0 --entrypoint tar -v "orvya_${v%%:*}:/data" -v /var/tmp/restauracao:/backup:ro \
       "$(docker compose images -q postgres)" -xzf "/backup/${v#*:}.tar.gz" -C /data
   done
   ```

5. **Suba o resto** com `docker compose up -d`. O `setup` reaplica as migrations que faltarem e o RLS.

6. **Confira** como em [publicação](publicacao.md#conferir-depois) e abra um documento antigo, que prova a volta dos arquivos. Depois, apague a pasta da restauração.

## Ensaiar sem risco

Um ensaio com os dados de verdade pode mandar e-mail, cobrar e consultar tribunais. Em outra máquina, sem acesso à internet:

- troque no `.env` o `APP_URL` e deixe em branco as chaves de integração;
- suba sem a fila e sem o agendador: `docker compose up -d --scale horizon=0 --scale scheduler=0`;
- nunca deixe duas instalações com os mesmos dados funcionando ao mesmo tempo;
- ao terminar, apague os volumes e a cópia.
