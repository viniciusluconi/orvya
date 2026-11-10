<?php

namespace App\Modules\Ops;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\SettingsService;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\GlobalSetting;
use App\Models\OpsAlertEvent;
use App\Models\OpsAlertRule;
use App\Models\OpsHttpCheck;
use App\Models\OpsHttpCheckResult;
use App\Models\Server;
use App\Models\ServerMetric;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Regras de alerta, avaliação periódica e notificações (alerts.service.ts). */
class OpsAlertsService
{
    public function __construct(
        private OpsServersService $servers,
        private MailService $mail,
        private SettingsService $settings,
        private AuditService $audit,
    ) {}

    /** Máquina de estados OK → PENDING → FIRING → (RESOLVED) → OK. Pura, para testes. */
    public static function nextState(object $rule, array $ev, Carbon $now): array
    {
        $state = $rule->state ?? 'OK';
        $since = $rule->stateSince ?? $now;
        if ($state === 'OK') {
            if (! $ev['latest']) {
                return ['state' => 'OK', 'stateSince' => $rule->stateSince];
            }

            return ['state' => 'PENDING', 'stateSince' => $now, 'event' => ['from' => 'OK', 'to' => 'PENDING']];
        }
        if ($state === 'PENDING') {
            if (! $ev['latest']) {
                return ['state' => 'OK', 'stateSince' => $now, 'event' => ['from' => 'PENDING', 'to' => 'OK']];
            }
            if ($ev['window'] && $now->getTimestampMs() - $since->getTimestampMs() >= $rule->forSeconds * 1000 - 5000) {
                return ['state' => 'FIRING', 'stateSince' => $now, 'event' => ['from' => 'PENDING', 'to' => 'FIRING'], 'notify' => 'FIRING'];
            }

            return ['state' => 'PENDING', 'stateSince' => $since];
        }
        if (! $ev['latest']) {
            return ['state' => 'OK', 'stateSince' => $now, 'event' => ['from' => 'FIRING', 'to' => 'RESOLVED'], 'notify' => 'RESOLVED'];
        }
        $last = $rule->lastNotifiedAt?->getTimestampMs() ?? 0;
        if ($now->getTimestampMs() - $last >= $rule->cooldownSeconds * 1000) {
            return ['state' => 'FIRING', 'stateSince' => $since, 'notify' => 'REPEAT'];
        }

        return ['state' => 'FIRING', 'stateSince' => $since];
    }

    private static function cmp(string $op, int|float $v, int|float $t): bool
    {
        return $op === '<' ? $v < $t : $v > $t;
    }

    private static function pct(mixed $a, mixed $b): float
    {
        return (float) $b > 0 ? ((float) $a / (float) $b) * 100 : 0.0;
    }

    public function list(): array
    {
        return OpsAlertRule::admin()->orderByDesc('isActive')->orderBy('name')->get()->all();
    }

    public function get(string $id): OpsAlertRule
    {
        $r = OpsAlertRule::admin()->find($id);
        if (! $r) {
            throw Errors::notFound('Regra não encontrada.');
        }

        return $r;
    }

    private function data(array $input): array
    {
        $info = Schemas::OPS_ALERT_METRIC_INFO[$input['metric']];
        $selector = $input['selector'] ?? null;

        return [
            'name' => $input['name'],
            'serverId' => in_array($input['metric'], IntegrityMetrics::INTEGRITY_METRICS, true) ? null : (Js::truthy($input['serverId'] ?? null) ? $input['serverId'] : null),
            'metric' => $input['metric'],
            'selector' => is_array($selector) && $selector !== [] ? $selector : null,
            'operator' => $input['operator'],
            'threshold' => $info['threshold'] ? $input['threshold'] : 0,
            'forSeconds' => $input['forSeconds'],
            'severity' => $input['severity'],
            'channel' => $input['channel'],
            'target' => $input['target'],
            'cooldownSeconds' => $input['cooldownSeconds'],
            'isActive' => $input['isActive'],
        ];
    }

    public function create(array $input): OpsAlertRule
    {
        if (Js::truthy($input['serverId'] ?? null)) {
            $this->servers->get($input['serverId']);
        }
        $r = OpsAlertRule::admin()->create($this->data($input) + ['createdById' => Ctx::get()->userId]);
        $this->audit->log(['action' => 'ops.alertRule.create', 'entity' => 'OpsAlertRule', 'entityId' => $r->id, 'after' => $r->toArray(), 'tenantId' => null]);

        return $r;
    }

    public function update(string $id, array $input): OpsAlertRule
    {
        $r = $this->get($id);
        $before = $r->toArray();
        if (Js::truthy($input['serverId'] ?? null)) {
            $this->servers->get($input['serverId']);
        }
        $changed = $r->metric !== $input['metric'] || json_encode($r->selector) !== json_encode($input['selector'] ?? null)
            || $r->serverId !== (Js::truthy($input['serverId'] ?? null) ? $input['serverId'] : null);
        $r->update($this->data($input) + ($changed || ! $input['isActive'] ? ['state' => 'OK', 'stateSince' => null] : []));
        $this->audit->log(['action' => 'ops.alertRule.update', 'entity' => 'OpsAlertRule', 'entityId' => $id, 'before' => $before, 'after' => $r->toArray(), 'tenantId' => null]);

        return $r;
    }

    public function remove(string $id): void
    {
        $r = $this->get($id);
        $before = $r->toArray();
        OpsAlertRule::admin()->where('id', $id)->delete();
        $this->audit->log(['action' => 'ops.alertRule.delete', 'entity' => 'OpsAlertRule', 'entityId' => $id, 'before' => $before, 'tenantId' => null]);
    }

    public function silence(string $id, ?string $until): OpsAlertRule
    {
        $r = $this->get($id);
        $before = $r->silencedUntil;
        $d = Js::truthy($until) ? Carbon::parse($until)->utc() : null;
        if ($d && $d->getTimestampMs() <= Js::now()) {
            throw Errors::field('until', 'Informe uma data futura.');
        }
        if ($d && $d->getTimestampMs() > Js::now() + 90 * 86400000) {
            throw Errors::field('until', 'Silêncio máximo de 90 dias.');
        }
        $r->update(['silencedUntil' => $d]);
        $this->audit->log(['action' => $d ? 'ops.alertRule.silence' : 'ops.alertRule.unsilence', 'entity' => 'OpsAlertRule', 'entityId' => $id, 'before' => ['silencedUntil' => $before], 'after' => ['silencedUntil' => $d], 'tenantId' => null]);

        return $r;
    }

    public function firing(): array
    {
        $rules = OpsAlertRule::admin()->whereIn('state', ['FIRING', 'PENDING'])->where('isActive', true)->orderBy('stateSince')->get();
        $servers = Server::admin()->pluck('name', 'id');
        $out = [];
        foreach ($rules as $r) {
            $ev = OpsAlertEvent::admin()->where('ruleId', $r->id)->orderByDesc('createdAt')->first();
            $name = $r->serverId ? ($servers[$r->serverId] ?? null) : ($ev?->serverId ? ($servers[$ev->serverId] ?? null) : 'Todos');
            $out[] = array_merge($r->toArray(), ['serverName' => $name, 'value' => $ev?->value]);
        }

        return $out;
    }

    public function events(array $q): array
    {
        $p = Pagination::adminPaging($q);
        $ruleIds = Js::truthy($q['severity'] ?? null) ? OpsAlertRule::admin()->where('severity', $q['severity'])->pluck('id')->all() : null;
        $query = static function () use ($q, $ruleIds) {
            $b = OpsAlertEvent::admin();
            if (isset($q['ruleId'])) {
                $b->where('ruleId', $q['ruleId']);
            } elseif ($ruleIds !== null) {
                $b->whereIn('ruleId', $ruleIds);
            }
            if (Js::truthy($q['from'] ?? null)) {
                $b->where('createdAt', '>=', Carbon::parse($q['from'])->utc());
            }
            if (Js::truthy($q['to'] ?? null)) {
                $b->where('createdAt', '<=', Carbon::parse($q['to'])->utc());
            }

            return $b;
        };
        $rows = $query()->orderByDesc('createdAt')->offset($p['skip'])->limit($p['take'])->get();
        $total = $query()->count();
        $rules = OpsAlertRule::admin()->whereIn('id', $rows->pluck('ruleId')->unique()->values()->all())->get(['id', 'name', 'severity', 'metric'])->keyBy('id');
        $servers = Server::admin()->pluck('name', 'id');

        return [
            'data' => $rows->map(static fn ($e) => array_merge($e->toArray(), [
                'ruleName' => $rules[$e->ruleId]->name ?? '(regra removida)',
                'severity' => $rules[$e->ruleId]->severity ?? null,
                'metric' => $rules[$e->ruleId]->metric ?? null,
                'serverName' => $e->serverId ? ($servers[$e->serverId] ?? null) : null,
            ]))->all(),
            'page' => $p['page'],
            'pageSize' => $p['pageSize'],
            'total' => $total,
        ];
    }

    public function evaluateAll(?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $rules = OpsAlertRule::admin()->where('isActive', true)->get();
        $changed = 0;
        foreach ($rules as $r) {
            try {
                if ($this->evaluateRule($r, $now)) {
                    $changed++;
                }
            } catch (Throwable $e) {
                Log::warning("regra {$r->name}: {$e->getMessage()}");
            }
        }

        return ['rules' => $rules->count(), 'changed' => $changed];
    }

    /** Avalia uma regra e aplica a transição; retorna true se o estado mudou. */
    public function evaluateRule(OpsAlertRule $rule, ?Carbon $now = null): bool
    {
        $now ??= Carbon::now();
        $globalMetric = in_array($rule->metric, IntegrityMetrics::INTEGRITY_METRICS, true);
        $servers = $globalMetric ? [] : ($rule->serverId ? Server::admin()->where('id', $rule->serverId)->get()->all() : Server::admin()->where('isActive', true)->get()->all());
        $ev = ['latest' => false, 'window' => false, 'value' => null];
        foreach ($servers as $s) {
            $e = $this->evaluate($rule, $s, $now);
            // várias máquinas: dispara se qualquer uma satisfizer; valor = pior caso
            if ($e['latest'] && (! $ev['latest'] || ($e['value'] ?? 0) > ($ev['value'] ?? 0))) {
                $ev = $e + ['serverId' => $s->id];
            } elseif (! $ev['latest'] && $ev['value'] === null) {
                $ev = $e + ['serverId' => $s->id];
            }
        }
        if ($rule->metric === 'backup_age' && $servers === []) {
            $ev = ['latest' => true, 'window' => true, 'value' => null];
        }
        if ($rule->metric === 'http_check' || $rule->metric === 'tls_expiry') {
            $ev = $this->evaluateCheck($rule, $now);
        }
        if ($globalMetric) {
            $ev = IntegrityMetrics::evaluateIntegrityMetric($rule, $now);
        }
        $t = self::nextState($rule, $ev, $now);
        $silenced = $rule->silencedUntil && $rule->silencedUntil->gt($now);
        $notify = isset($t['notify']) && ! $silenced ? $t['notify'] : null;
        $data = ['state' => $t['state'], 'stateSince' => $t['stateSince']];
        if ($notify) {
            $data['lastNotifiedAt'] = $now;
        }
        if (isset($t['event']) || $notify || $t['state'] !== $rule->state) {
            // O cron pode sobrepor uma rodada lenta: só quem grava a transição a partir do estado lido notifica e registra o evento.
            $claimed = OpsAlertRule::admin()->where('id', $rule->id)->where('state', $rule->state)
                ->where('stateSince', $rule->stateSince)->where('lastNotifiedAt', $rule->lastNotifiedAt)->update($data);
            if (! $claimed) {
                return false;
            }
        }
        $notified = false;
        if ($notify) {
            foreach ($this->notify($rule, $notify, $ev, $now) as $d) {
                $notified = $notified || $d['ok'];
            }
        }
        if (isset($t['event'])) {
            OpsAlertEvent::admin()->create(['ruleId' => $rule->id, 'serverId' => $ev['serverId'] ?? $rule->serverId, 'fromState' => $t['event']['from'], 'toState' => $t['event']['to'], 'value' => $ev['value'], 'notified' => $notified, 'createdAt' => $now]);
        }

        return isset($t['event']);
    }

    /** Avalia métricas de servidor (amostras RAW) e estados ao vivo (container/agente). */
    public function evaluate(object $rule, object $s, Carbon $now): array
    {
        $sel = is_array($rule->selector ?? null) ? $rule->selector : [];
        $nowMs = $now->getTimestampMs();
        if ($rule->metric === 'backup_age') {
            try {
                $rows = $this->servers->call($s instanceof Server ? $s : $s->id, 'GET', '/v1/backups', ['actor' => 'system:worker']);
                $dates = [];
                foreach (is_array($rows) ? $rows : [] as $r) {
                    if (($r['kind'] ?? null) === 'bundle' && ($r['sizeBytes'] ?? 0) > 0) {
                        $d = strtotime((string) ($r['createdAt'] ?? '')) * 1000;
                        if ($d > 0 && $d <= $nowMs) {
                            $dates[] = $d;
                        }
                    }
                }
                if ($dates === []) {
                    return ['latest' => true, 'window' => true, 'value' => null];
                }
                $value = ($nowMs - max($dates)) / 3600000;
                $latest = self::cmp($rule->operator, $value, $rule->threshold);

                return ['latest' => $latest, 'window' => $latest, 'value' => $value];
            } catch (Throwable) {
                return ['latest' => true, 'window' => true, 'value' => null];
            }
        }
        if ($rule->metric === 'agent_down') {
            $age = $s->lastSeenAt ? ($nowMs - $s->lastSeenAt->getTimestampMs()) / 1000 : INF;
            $down = $age > 150;

            return ['latest' => $down, 'window' => $down, 'value' => is_finite($age) ? (int) floor($age + 0.5) : null];
        }
        if ($rule->metric === 'container_down' || $rule->metric === 'container_restarts') {
            return $this->evaluateContainer($rule, $s, (string) ($sel['container'] ?? ''), $now);
        }
        $from = $now->copy()->subSeconds($rule->forSeconds);
        $samples = ServerMetric::admin()->where('serverId', $s->id)->where('resolution', 'RAW')->where('at', '>=', $from)->where('at', '<=', $now)->orderBy('at')->get();
        if ($samples->isEmpty()) {
            return ['latest' => false, 'window' => false, 'value' => null];
        }
        $cpuCount = $s->cpuCount ?: 1;
        $valueOf = static function ($m) use ($rule, $sel, $cpuCount) {
            $d = is_array($m->details) ? $m->details : [];
            switch ($rule->metric) {
                case 'cpu':
                    return $m->cpuPct;
                case 'load1':
                    return $m->load1 / (Js::truthy($d['cpuCount'] ?? null) ? $d['cpuCount'] : $cpuCount);
                case 'mem':
                    return self::pct($m->memUsed, $m->memTotal);
                case 'swap':
                    return self::pct($m->swapUsed ?? 0, $m->swapTotal ?? 0);
                case 'disk':
                case 'inodes':
                    $mount = Js::truthy($sel['mount'] ?? null) ? $sel['mount'] : '/';
                    foreach ($d['mounts'] ?? [] as $mt) {
                        if (($mt['mount'] ?? null) === $mount) {
                            return $rule->metric === 'disk' ? self::pct($mt['used'] ?? 0, $mt['total'] ?? 0) : self::pct($mt['inodesUsed'] ?? 0, $mt['inodesTotal'] ?? 0);
                        }
                    }

                    return $rule->metric === 'disk' && (! Js::truthy($sel['mount'] ?? null) || $sel['mount'] === '/') ? self::pct($m->diskUsed, $m->diskTotal) : null;
                case 'net_rx':
                case 'net_tx':
                    $k = $rule->metric === 'net_rx' ? 'rxBps' : 'txBps';
                    if (Js::truthy($sel['iface'] ?? null)) {
                        foreach ($d['ifaces'] ?? [] as $i) {
                            if (($i['name'] ?? null) === $sel['iface']) {
                                return $i[$k] / 1e6;
                            }
                        }

                        return null;
                    }

                    return ((float) ($rule->metric === 'net_rx' ? $m->netRxBps : $m->netTxBps)) / 1e6;
                default:
                    return null;
            }
        };
        $values = $samples->map($valueOf)->all();
        $last = end($values);
        $latest = $last !== null && self::cmp($rule->operator, $last, $rule->threshold);
        // janela coberta: a amostra mais antiga deve estar perto do início da janela
        $covered = $samples[0]->at->getTimestampMs() <= $from->getTimestampMs() + 90000;
        $window = $latest && $covered;
        if ($window) {
            foreach ($values as $v) {
                if ($v === null || ! self::cmp($rule->operator, $v, $rule->threshold)) {
                    $window = false;
                    break;
                }
            }
        }

        return ['latest' => $latest, 'window' => $window, 'value' => $last === null ? null : floor($last * 100 + 0.5) / 100];
    }

    private function evaluateContainer(object $rule, object $s, string $name, Carbon $now): array
    {
        try {
            $list = $this->servers->call($s, 'GET', '/v1/docker/containers', ['actor' => 'system:worker', 'timeoutMs' => 15000]);
        } catch (Throwable) {
            return ['latest' => false, 'window' => false, 'value' => null]; // agente fora é coberto por agent_down
        }
        $c = null;
        foreach (is_array($list) ? $list : [] as $x) {
            if (($x['name'] ?? null) === $name) {
                $c = $x;
                break;
            }
        }
        if ($rule->metric === 'container_down') {
            $down = ! $c || ($c['state'] ?? null) !== 'running';

            return ['latest' => $down, 'window' => $down, 'value' => $down ? 1 : 0];
        }
        if (! $c) {
            return ['latest' => false, 'window' => false, 'value' => null];
        }
        try {
            $detail = $this->servers->call($s, 'GET', '/v1/docker/containers/'.rawurlencode($c['id']), ['actor' => 'system:worker', 'query' => ['maskAll' => 'true']]);
            $count = (int) ($detail['RestartCount'] ?? 0);
        } catch (Throwable) {
            return ['latest' => false, 'window' => false, 'value' => null];
        }
        // O histórico fica no cache: a rodada seguinte do cron pode cair em outro processo.
        $key = "ops:alerts:restarts:{$s->id}:$name";
        $nowMs = $now->getTimestampMs();
        $hist = array_values(array_filter((array) Cache::get($key, []), static fn ($h) => $h['at'] >= $nowMs - 11 * 60000));
        $hist[] = ['at' => $nowMs, 'count' => $count];
        Cache::put($key, $hist, 12 * 60);
        $value = $count - $hist[0]['count'];
        $latest = self::cmp($rule->operator, $value, $rule->threshold);

        return ['latest' => $latest, 'window' => $latest, 'value' => $value];
    }

    private function evaluateCheck(object $rule, Carbon $now): array
    {
        $sel = is_array($rule->selector ?? null) ? $rule->selector : [];
        $q = OpsHttpCheck::admin()->where('isActive', true);
        if (Js::truthy($sel['checkId'] ?? null)) {
            $q->where('id', $sel['checkId']);
        }
        $best = ['latest' => false, 'window' => false, 'value' => null];
        foreach ($q->get() as $c) {
            $from = $now->copy()->subSeconds($rule->forSeconds);
            $results = OpsHttpCheckResult::admin()->where('checkId', $c->id)->where('at', '>=', $from)->where('at', '<=', $now)->orderBy('at')->get();
            if ($results->isEmpty()) {
                continue;
            }
            $last = $results->last();
            if ($rule->metric === 'http_check') {
                $latest = ! $last->ok;
                if ($latest && ! $best['latest']) {
                    $best = ['latest' => true, 'window' => $results->every(static fn ($r) => ! $r->ok), 'value' => $last->status ?? 0];
                }
            } elseif ($last->tlsDaysLeft !== null) {
                $latest = self::cmp($rule->operator, $last->tlsDaysLeft, $rule->threshold);
                if ($latest && (! $best['latest'] || $last->tlsDaysLeft < ($best['value'] ?? INF))) {
                    $best = ['latest' => true, 'window' => true, 'value' => $last->tlsDaysLeft];
                }
            }
        }

        return $best;
    }

    private function webhookSecret(): string
    {
        $s = $this->settings->get('ops.alertWebhookSecret');
        $v = is_string($s) ? $s : (is_array($s) ? ($s['value'] ?? null) : null);
        if (Js::truthy($v)) {
            return $v;
        }
        // Primeira gravação vence: duas rodadas simultâneas não podem guardar segredos diferentes.
        GlobalSetting::insertRows([['key' => 'ops.alertWebhookSecret', 'value' => base64_encode(random_bytes(32))]], 'admin', true);
        $this->settings->invalidate('ops.alertWebhookSecret');
        $s = $this->settings->get('ops.alertWebhookSecret');

        return is_string($s) ? $s : $s['value'];
    }

    public function recipients(object $rule): array
    {
        $list = array_values(array_filter(array_map('trim', explode(',', (string) $rule->target)), static fn ($x) => $x !== ''));
        if ($list !== []) {
            return $list;
        }

        return User::admin()->where('platformRole', 'SUPER_ADMIN')->where('isActive', true)->pluck('email')->all();
    }

    public function notify(OpsAlertRule $rule, string $kind, array $ev, ?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $serverId = $ev['serverId'] ?? null;
        $server = Js::truthy($serverId) ? Server::admin()->find($serverId) : null;
        $info = Schemas::OPS_ALERT_METRIC_INFO[$rule->metric] ?? null;
        $url = rtrim((string) config('orvya.app_url'), '/').'/superadmin/ops/alerts';
        $state = $kind === 'RESOLVED' ? 'RESOLVED' : 'FIRING';
        $delivered = [];
        $severity = Schemas::OPS_SEVERITY_LABEL[$rule->severity] ?? $rule->severity;
        $title = $kind === 'TEST' ? "[Teste] Alerta: {$rule->name}" : ($kind === 'RESOLVED' ? "Resolvido: {$rule->name}" : "$severity: {$rule->name}");
        $value = $ev['value'] ?? null;
        if ($rule->channel === 'email') {
            $unit = Js::truthy($info['unit'] ?? null) ? " {$info['unit']}" : '';
            $cond = ($info['threshold'] ?? false) ? "{$info['label']} {$rule->operator} {$rule->threshold}$unit" : ($info['label'] ?? $rule->metric);
            $intro = $kind === 'TEST' ? 'Este é um teste da regra' : ($kind === 'RESOLVED' ? 'A condição foi normalizada para a regra' : 'A condição configurada foi identificada para a regra');
            $body = "<p>$intro <strong>".MailTemplates::escapeHtml($rule->name).'</strong>.</p>'.MailTemplates::mailDetails([
                ['Condição', "$cond por ".(int) floor($rule->forSeconds / 60 + 0.5).' min'],
                ['Valor observado', $value === null ? '—' : (string) $value],
                ['Servidor', $server?->name ?? 'Todos'],
                ['Severidade', $severity],
                ['Verificação', $now->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y, H:i:s').' (horário de Brasília)'],
            ]).'<p>Consulte o painel para conferir o estado atual e o histórico antes de intervir.</p>';
            foreach ($this->recipients($rule) as $to) {
                try {
                    $this->mail->send(['to' => $to, 'subject' => "Orvya · $title", 'html' => MailTemplates::mailTemplate('ops.alert', $title, $body, ['label' => 'Ver alertas', 'url' => $url]), 'template' => 'ops.alert', 'tenantId' => null]);
                    $delivered[] = ['channel' => 'email', 'target' => $to, 'ok' => true];
                } catch (Throwable $e) {
                    $delivered[] = ['channel' => 'email', 'target' => $to, 'ok' => false, 'error' => $e->getMessage()];
                }
            }
        } else {
            $payload = json_encode(['rule' => $rule->name, 'ruleId' => $rule->id, 'severity' => $rule->severity, 'state' => $state, 'test' => $kind === 'TEST', 'value' => $value, 'threshold' => $rule->threshold, 'server' => $server?->name, 'startedAt' => ($rule->stateSince ?? $now)->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'url' => $url], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            $sig = hash_hmac('sha256', $payload, $this->webhookSecret());
            $ok = false;
            $error = null;
            for ($i = 0; $i < 3 && ! $ok; $i++) {
                try {
                    $r = Http::withHeaders(['X-Orvya-Signature' => $sig, 'User-Agent' => 'Orvya-Alerts/1.0'])->withoutRedirecting()->timeout(5)->withBody($payload, 'application/json')->post($rule->target);
                    $ok = $r->successful();
                    if (! $ok) {
                        $error = "HTTP {$r->status()}";
                    }
                } catch (Throwable $e) {
                    $error = $e->getMessage();
                }
                if (! $ok && $i < 2) {
                    usleep(500000 * ($i + 1));
                }
            }
            $delivered[] = ['channel' => 'webhook', 'target' => $rule->target, 'ok' => $ok] + ($ok ? [] : ['error' => $error]);
        }

        return $delivered;
    }

    public function test(string $id): array
    {
        $rule = $this->get($id);
        $delivered = $this->notify($rule, 'TEST', ['value' => null, 'serverId' => $rule->serverId]);
        $this->audit->log(['action' => 'ops.alertRule.test', 'entity' => 'OpsAlertRule', 'entityId' => $id, 'after' => ['delivered' => $delivered], 'tenantId' => null]);

        return ['delivered' => $delivered];
    }
}
