import type { SavedCommand } from './protocol';

/**
 * Comandos prontos para o servidor do Orvya (docs/modulos/cli.md), todos de consulta ou que só abrem um console. Os contêineres
 * têm nome fixo na produção, `orvya-prod-<serviço>`. `[[nome]]` é perguntado antes de o comando ir para o terminal.
 */
const app = 'docker exec -it orvya-prod-app';

export const READY: { group: string; items: SavedCommand[] }[] = [
  {
    group: 'Orvya',
    items: [
      { name: 'Situação dos contêineres', command: "docker ps --format 'table {{.Names}}\\t{{.Status}}'" },
      { name: 'Uso de cada contêiner', command: 'docker stats --no-stream' },
      { name: 'Erros do aplicativo', command: 'docker logs --tail 100 -f orvya-prod-app' },
      {
        name: 'Registros de um contêiner',
        command: 'docker logs --tail 100 -f orvya-prod-[[serviço, como app ou horizon]]',
      },
      { name: 'Trabalhos da fila que falharam', command: `${app} php artisan queue:failed` },
      { name: 'Tarefas agendadas', command: `${app} php artisan schedule:list` },
      { name: 'Console do Laravel', command: `${app} php artisan tinker` },
      { name: 'Entrar no contêiner do app', command: `${app} bash` },
      {
        name: 'Console do banco de dados',
        command: `docker exec -it orvya-prod-postgres sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'`,
      },
      { name: 'Agentes e serviços do Orvya', command: "systemctl list-units 'orvya-*' --all --no-pager" },
    ],
  },
  {
    group: 'Servidor',
    items: [
      { name: 'Programas em execução', command: 'top' },
      { name: 'Programas que mais usam memória', command: 'ps aux --sort=-%mem | head -15' },
      { name: 'Memória', command: 'free -h' },
      { name: 'Espaço em disco', command: 'df -h -x tmpfs -x overlay' },
      { name: 'Maiores pastas daqui', command: 'du -xh --max-depth=1 . 2>/dev/null | sort -h | tail -20' },
      {
        name: 'Arquivos com mais de 100 MB',
        command: 'find / -xdev -type f -size +100M -exec ls -lh {} + 2>/dev/null',
      },
      { name: 'Procurar um texto nos arquivos daqui', command: 'grep -rIn "[[texto]]" .' },
      { name: 'Atualizações pendentes', command: 'apt list --upgradable' },
    ],
  },
  {
    group: 'Serviços e rede',
    items: [
      { name: 'Serviços com falha', command: 'systemctl --failed' },
      { name: 'Situação de um serviço', command: 'systemctl status [[serviço, como nginx]]' },
      { name: 'Registros de um serviço', command: 'journalctl -u [[serviço, como nginx]] -n 100 -f' },
      { name: 'Erros do sistema desde que ligou', command: 'journalctl -p err -b --no-pager | tail -50' },
      { name: 'Conferir a configuração do nginx', command: 'nginx -t' },
      { name: 'Erros do nginx', command: 'tail -n 100 -f /var/log/nginx/error.log' },
      { name: 'Portas abertas', command: 'ss -tulpn' },
      { name: 'Quem entrou no servidor', command: 'last -n 20' },
    ],
  },
];
