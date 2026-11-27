<?php

namespace App\Modules\Superadmin;

use App\Core\Database\Db;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Models\Membership;
use App\Models\Tenant;
use App\Models\TenantExport;
use App\Models\User;
use App\Modules\Alerts\AlertsService;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Dados preservados de recursos descontinuados em `arquivo_descontinuado` (assinatura digital, certificados A1 do
 * escritório e intimações eletrônicas): aviso aos administradores de cada escritório, prazo de 90 dias para pedir a
 * exportação, linhas da exportação e as condições para o expurgo definitivo. Ver docs/modulos/descontinuados.md.
 */
class DiscontinuedArchiveService
{
    public const SCHEMA = 'arquivo_descontinuado';

    public const NOTICE_DAYS = 90;

    public const PURGE_LOCK = 'discontinued-archive-purge';

    /** Tabelas com o que o escritório reconhece no aviso; as demais (signatários, evidências...) vêm junto do envelope. */
    private const SUMMARY = ['SignatureEnvelope' => 'envelopes', 'DigitalCertificate' => 'certificates', 'PublicationSearchIntimacao' => 'searches'];

    private const SECRET_FIELD = '/(Enc|Hash|passwordHash)$/D';

    private const PAGE = 1000;

    public function __construct(private MailService $mail, private AlertsService $alerts) {}

    public function exists(): bool
    {
        return (bool) Db::admin()->selectOne('SELECT 1 AS ok FROM pg_namespace WHERE nspname = ?', [self::SCHEMA]);
    }

    /** @return list<string> tabelas do arquivo com `tenantId` */
    public function tenantTables(): array
    {
        if (! $this->exists()) {
            return [];
        }

        return array_map(static fn ($r) => $r->name, Db::admin()->select("SELECT c.table_name AS name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name WHERE c.table_schema = ? AND c.column_name = 'tenantId' AND t.table_type = 'BASE TABLE' ORDER BY c.table_name", [self::SCHEMA]));
    }

    /**
     * Escritórios não excluídos com dados arquivados, e o que cada um tem.
     *
     * @return array<string, array{envelopes: int, certificates: int, searches: int}>
     */
    public function tenantsWithData(bool $includeDeleted = false): array
    {
        $tables = $this->tenantTables();
        $out = [];
        $filter = $includeDeleted ? 't."purgedAt" IS NULL' : 't."deletedAt" IS NULL';
        foreach (self::SUMMARY as $table => $label) {
            if (! in_array($table, $tables, true)) {
                continue;
            }
            foreach (Db::admin()->select('SELECT a."tenantId" AS id, count(*) AS n FROM '.self::SCHEMA.".\"$table\" a JOIN \"Tenant\" t ON t.id = a.\"tenantId\" AND $filter GROUP BY a.\"tenantId\"") as $r) {
                $out[$r->id] ??= ['envelopes' => 0, 'certificates' => 0, 'searches' => 0];
                $out[$r->id][$label] = (int) $r->n;
            }
        }
        ksort($out);

        return $out;
    }

    /** @return array<string, object{tenantId: string, avisadoEm: string, prazo: string, destinatarios: int}> */
    public function notices(): array
    {
        if (! in_array('AvisoEscritorio', $this->tenantTables(), true)) {
            return [];
        }

        return collect(Db::admin()->table(self::SCHEMA.'.AvisoEscritorio')->where('destinatarios', '>', 0)->get())->keyBy('tenantId')->all();
    }

    /**
     * Cron diário: avisa uma única vez os administradores ativos de cada escritório com dados arquivados (e-mail e
     * notificação no aplicativo) e registra o prazo de 90 dias. Sem administrador, avisa o titular.
     *
     * @return array{notified: int}
     */
    public function notifyPending(): array
    {
        if (! in_array('AvisoEscritorio', $this->tenantTables(), true)) {
            return ['notified' => 0];
        }
        $notified = 0;
        foreach (array_diff_key($this->tenantsWithData(), $this->notices()) as $tenantId => $summary) {
            try {
                $notified += $this->notifyTenant((string) $tenantId, $summary) ? 1 : 0;
            } catch (Throwable $e) {
                Log::error("Aviso do arquivo descontinuado não enviado ao escritório $tenantId: ".$e->getMessage());
            }
        }

        return ['notified' => $notified];
    }

    /** @param array{envelopes: int, certificates: int, searches: int} $summary */
    private function notifyTenant(string $tenantId, array $summary): bool
    {
        $tenant = Tenant::admin()->find($tenantId);
        if (! $tenant) {
            return false;
        }
        $adminIds = Membership::admin()->where('tenantId', $tenantId)->where('isAdmin', true)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))->pluck('userId')->all();
        if ($adminIds === [] && $tenant->ownerUserId) {
            $adminIds = [$tenant->ownerUserId];
        }
        $users = User::admin()->whereIn('id', $adminIds)->where('isActive', true)->whereNotNull('email')->get(['id', 'email']);
        if ($users->isEmpty()) {
            Log::warning("Escritório $tenantId sem destinatário ativo: o aviso continua pendente.");

            return false;
        }
        $deadline = Carbon::now('America/Sao_Paulo')->addDays(self::NOTICE_DAYS)->endOfDay();
        $date = $deadline->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y');
        $items = array_values(array_filter([
            $summary['envelopes'] ? $this->plural($summary['envelopes'], 'envelope de assinatura digital', 'envelopes de assinatura digital').', com signatários, evidências, relatórios e fotos de documento' : null,
            $summary['certificates'] ? $this->plural($summary['certificates'], 'certificado digital A1 cadastrado', 'certificados digitais A1 cadastrados') : null,
            $summary['searches'] ? $this->plural($summary['searches'], 'pesquisa de intimações eletrônicas', 'pesquisas de intimações eletrônicas') : null,
        ]));
        $list = '<ul>'.implode('', array_map(static fn ($i) => '<li>'.MailTemplates::escapeHtml($i).'</li>', $items)).'</ul>';
        $html = MailTemplates::mailTemplate('discontinued.notice', 'Recursos descontinuados: exporte os registros até '.$date,
            '<p>A assinatura digital de documentos, o cadastro de certificados A1 do escritório e as intimações eletrônicas individuais foram descontinuados no Orvya. Os registros do escritório <strong>'.MailTemplates::escapeHtml($tenant->name).'</strong> foram preservados fora do uso da plataforma:</p>'.$list
            .'<p>As vias assinadas continuam em <strong>Documentos</strong>, e as publicações já recebidas continuam em <strong>Publicações</strong>.</p>'
            .'<p>Até <strong>'.$date.'</strong>, um administrador do escritório pode pedir a exportação completa desses registros pelo e-mail <a href="mailto:suporte@orvya.net">suporte@orvya.net</a>, com o assunto “Exportação do arquivo”. Por segurança, os arquivos dos certificados A1 não são exportados: o escritório mantém o arquivo original.</p>'
            .'<p>Depois dessa data, os registros e os arquivos correspondentes serão eliminados definitivamente. Se o escritório precisar de guarda por mais tempo, por obrigação legal ou processo em andamento, informe o suporte antes do prazo.</p>'
            .'<p>A Política de Privacidade e os Termos de Uso foram atualizados com estas condições.</p>');
        $afterCommit = [];
        $inserted = Db::adminTx(function () use ($tenantId, $deadline, $users, $html, $date, &$afterCommit) {
            // Repara aviso legado sem destinatários na mesma transação do primeiro aviso efetivo.
            Db::admin()->table(self::SCHEMA.'.AvisoEscritorio')->where('tenantId', $tenantId)->where('destinatarios', 0)->delete();
            $rows = Db::admin()->select('INSERT INTO '.self::SCHEMA.'."AvisoEscritorio" ("tenantId", prazo, destinatarios) VALUES (?, ?, ?) ON CONFLICT ("tenantId") DO NOTHING RETURNING "tenantId"', [$tenantId, $deadline->toIso8601String(), count($users)]);
            if ($rows === []) {
                return false;
            }
            foreach ($users as $user) {
                $out = $this->mail->persist(['tenantId' => $tenantId, 'to' => $user->email, 'template' => 'discontinued.notice', 'subject' => "Recursos descontinuados: exporte os registros até $date — Orvya", 'html' => $html]);
                $afterCommit[] = fn () => $this->mail->enqueuePersisted($out);
            }

            return true;
        });
        if (! $inserted) {
            return false;
        }
        foreach ($afterCommit as $run) {
            $run();
        }
        $this->alerts->notify($users->pluck('id')->all(), [
            'tenantId' => $tenantId, 'category' => 'OTHER', 'important' => true,
            'title' => "Recursos descontinuados: peça a exportação dos registros até $date",
            'body' => 'Assinatura digital, certificados A1 e intimações eletrônicas foram descontinuados. Os registros do escritório estão preservados e podem ser exportados a pedido de um administrador (suporte@orvya.net) até '.$date.'. Depois, serão eliminados definitivamente.',
        ]);

        return true;
    }

    private function plural(int $n, string $one, string $many): string
    {
        return $n.' '.($n === 1 ? $one : $many);
    }

    /**
     * O que ainda impede o expurgo definitivo: escritório com dados e sem aviso, ou prazo de algum aviso em curso.
     *
     * @return list<string>
     */
    public function purgeBlockers(?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        // O ZIP lê todas as tabelas do escritório, não só as três usadas no resumo do aviso.
        $data = [];
        foreach (array_diff($this->tenantTables(), ['AvisoEscritorio']) as $table) {
            foreach (Db::admin()->table(self::SCHEMA.'.'.$table.' as archived')
                ->join('Tenant as t', 't.id', '=', 'archived.tenantId')->whereNull('t.purgedAt')
                ->distinct()->pluck('archived.tenantId') as $tenantId) {
                $data[$tenantId] = true;
            }
        }
        if ($data === []) {
            return [];
        }
        $notices = $this->notices();
        $blockers = [];
        $missing = array_diff_key($data, $notices);
        if ($missing !== []) {
            $blockers[] = count($missing).' escritório(s) com dados arquivados ainda não foram avisados (cron discontinuedArchive.notice).';
        }
        // Inclusive para avisos antigos, o e-mail informa a data, não uma hora de corte.
        $deadline = static fn ($n) => Carbon::parse($n->prazo)->setTimezone('America/Sao_Paulo')->endOfDay();
        $open = array_filter(array_intersect_key($notices, $data), static fn ($n) => $deadline($n)->gte($now));
        if ($open !== []) {
            $last = max(array_map($deadline, $open));
            $blockers[] = count($open).' escritório(s) ainda no prazo de '.self::NOTICE_DAYS.' dias para pedir a exportação; o último termina em '.$last->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i').'.';
        }

        foreach (array_chunk(array_keys($data), 1000) as $ids) {
            if (TenantExport::admin()->whereIn('tenantId', $ids)->whereIn('status', ['QUEUED', 'RUNNING'])->exists()) {
                $blockers[] = 'Há exportação pendente de escritório com dados arquivados.';
                break;
            }
        }

        return $blockers;
    }

    /**
     * Impede que o esquema desapareça entre listar e ler/remover as tabelas.
     *
     * @template T
     *
     * @param  Closure(): T  $operation
     * @return T
     */
    public static function withSharedPurgeLock(Closure $operation): mixed
    {
        return Db::adminTx(function () use ($operation) {
            Db::admin()->select('SELECT pg_advisory_xact_lock_shared(hashtextextended(?, 0))', [self::PURGE_LOCK]);

            return $operation();
        });
    }

    /**
     * Linhas JSON do escritório em cada tabela do arquivo, para a exportação completa (sem campos `*Enc`/`*Hash`;
     * imagens em base64).
     *
     * @return array<string, list<string>>
     */
    public function exportLines(string $tenantId): array
    {
        return self::withSharedPurgeLock(fn () => $this->readExportLines($tenantId));
    }

    /** @return array<string, list<string>> */
    private function readExportLines(string $tenantId): array
    {
        $out = [];
        foreach ($this->tenantTables() as $table) {
            $columns = Db::admin()->select('SELECT column_name AS name, data_type AS type FROM information_schema.columns WHERE table_schema = ? AND table_name = ?', [self::SCHEMA, $table]);
            $names = array_column($columns, 'name');
            $binary = array_column(array_filter($columns, static fn ($c) => $c->type === 'bytea'), 'name');
            $json = 'to_jsonb(t)'.($binary ? ' || jsonb_build_object('.implode(', ', array_map(static fn ($c) => "'$c', encode(t.\"$c\", 'base64')", $binary)).')' : '');
            $key = in_array('id', $names, true) ? 'id' : 'tenantId';
            $lines = [];
            $last = null;
            do {
                $rows = Db::admin()->select("SELECT $json AS j, t.\"$key\" AS k FROM ".self::SCHEMA.".\"$table\" t WHERE t.\"tenantId\" = ?".($last !== null ? " AND t.\"$key\" > ?" : '')." ORDER BY t.\"$key\" LIMIT ".self::PAGE, $last !== null ? [$tenantId, $last] : [$tenantId]);
                foreach ($rows as $r) {
                    $row = array_filter((array) json_decode($r->j, true), static fn ($k) => ! preg_match(self::SECRET_FIELD, (string) $k), ARRAY_FILTER_USE_KEY);
                    $lines[] = json_encode($row, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
                    $last = $r->k;
                }
            } while (count($rows) === self::PAGE);
            if ($lines !== []) {
                $out[$table] = $lines;
            }
        }

        return $out;
    }
}
