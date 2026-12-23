<?php

namespace App\Modules\Efi;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\FinancialAccount;
use App\Models\Membership;
use App\Models\ProviderCharge;
use App\Models\ProviderStatementLine;
use App\Models\Tenant;
use App\Modules\Alerts\AlertsService;
use App\Modules\Asaas\AsaasService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Normalizer;
use Throwable;

/**
 * Conta Efí pela API Pix: certificado (.p12) da conta financeira, saldo e extrato (Pix recebidos e enviados,
 * devoluções e boletos pagos do espelho de cobranças). O extrato fica em ProviderStatementLine, sincronizado pelo
 * job `efi.statement.sync` (a cada 30 min) e pelo botão "Atualizar".
 */
class EfiAccountService
{
    private const BALANCE_TTL = 60;

    /**
     * Histórico lido na primeira sincronização e de novo uma vez por dia; as demais leem só desde ontem. A API Pix
     * filtra pela data do Pix, e a devolução pode vir até 90 dias depois dele.
     */
    private const HISTORY_DAYS = 91;

    /** A rotina roda a cada 30 min: acima disto, o extrato está parado e a pessoa precisa saber. */
    private const STALE_MS = 2 * 3600000;

    /** Consultas que formam o extrato, na ordem em que são lidas, e o nome de cada uma nos avisos. */
    private const STATEMENT_SCOPES = ['pix.read' => 'Pix recebidos', 'gn.pix.send.read' => 'Pix enviados'];

    /** Intervalo de cada consulta à API Pix (a confirmar em homologação o máximo aceito pela Efí). */
    private const WINDOW_DAYS = 5;

    /** Situações Pix que não movimentaram dinheiro (não entram nos totais). */
    private const NOT_MOVED = ['NAO_REALIZADO', 'EM_PROCESSAMENTO', 'EM_DEVOLUCAO'];

    /** Boletos e links recebidos na conta Efí (a baixa manual e o cartão aprovado não creditam a conta). */
    private const CREDITED = ['RECEIVED'];

    private const SP_OFFSET = '-03:00';

    private const DAY_MS = 86400000;

    public function __construct(
        private AuditService $audit,
        private JobsService $jobs,
        private AlertsService $alerts,
        private EfiService $efi,
        private EngineClient $engine,
    ) {}

    private static function daySP(Carbon $d): string
    {
        return substr(Js::isoFromMs((int) $d->valueOf() - 3 * 3600000), 0, 10);
    }

    private static function todaySP(): string
    {
        return substr(Js::isoFromMs(Js::now() - 3 * 3600000), 0, 10);
    }

    private static function addDays(string $iso, int $days): string
    {
        return EfiGateway::addDays($iso, $days);
    }

    private static function iso(?Carbon $d): ?string
    {
        return $d === null ? null : Js::isoFromMs((int) $d->valueOf());
    }

    private static function norm(string $v): string
    {
        return mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($v, Normalizer::FORM_D)));
    }

    private static function cents(int|float $v): float
    {
        return Money::round($v * 100) / 100;
    }

    private static function fixed2(int|float $v): string
    {
        return number_format($v, 2, '.', '');
    }

    /** @return list<string> escritórios que não foram excluídos */
    private static function liveTenants(): array
    {
        return Tenant::admin()->whereNull('deletedAt')->whereNull('purgedAt')->pluck('id')->all();
    }

    /** Toda segunda-feira: avisa os administradores das contas com certificado vencido ou vencendo em até 30 dias. */
    public function checkCertificates(): array
    {
        $soon = Carbon::now()->addDays(30);
        $accounts = FinancialAccount::admin()->where('chargeEnabled', true)->where('chargeProvider', 'EFI')->whereNotNull('chargeCertificateEnc')->where('chargeCertificateExpiresAt', '<=', $soon)->whereIn('tenantId', self::liveTenants())->get();
        $notified = 0;
        foreach ($accounts as $a) {
            $admins = Membership::admin()->where('tenantId', $a->tenantId)->where('status', 'ACTIVE')->where('isAdmin', true)->where('isCustomerPortal', false)->pluck('userId')->all();
            $expired = (int) $a->chargeCertificateExpiresAt->valueOf() < Js::now();
            $date = self::brDate(self::daySP($a->chargeCertificateExpiresAt));
            try {
                $notified += $this->alerts->notify($admins, [
                    'tenantId' => $a->tenantId,
                    'category' => 'FINANCIAL',
                    'title' => $expired ? "Certificado da Efí vencido: {$a->name}" : "Certificado da Efí vence em $date: {$a->name}",
                    'body' => 'Gere um novo certificado na Efí (API › Meus certificados) e envie nas configurações da conta para manter saldo e extrato.',
                    'link' => "/app/financial/accounts/{$a->id}/charge-provider",
                    'important' => true,
                ]);
            } catch (Throwable $e) {
                Log::warning("[EfiAccount] Aviso de certificado da conta {$a->id} não enviado: ".$e->getMessage());
            }
        }

        return ['accounts' => $accounts->count(), 'notified' => $notified];
    }

    // ------------------------------------------------------------------ conta e gateway
    private function account(string $id): FinancialAccount
    {
        $a = FinancialAccount::query()->where('id', $id)->first();
        if (! $a) {
            throw Errors::notFound('Conta não encontrada.');
        }
        if (! $a->chargeEnabled || $a->chargeProvider !== 'EFI') {
            throw Errors::rule('ACCOUNT_NOT_EFI', 'Esta conta não está credenciada na Efí.');
        }

        return $a;
    }

    /** Saldo e extrato exigem o certificado da API Pix (contas simuladas dispensam). */
    public function available(FinancialAccount $a): bool
    {
        return $a->chargeEnabled && $a->chargeProvider === 'EFI' && ($a->chargeEnvironment === 'SIMULATED' || Js::truthy($a->chargeCertificateEnc));
    }

    /** Sem o certificado, o extrato já sincronizado continua disponível para consulta. */
    private function hasStatement(FinancialAccount $a): bool
    {
        return $this->available($a) || $a->statementSyncedAt !== null;
    }

    private function certificateOf(FinancialAccount $a): string
    {
        if (! Js::truthy($a->chargeCertificateEnc)) {
            throw Errors::rule('EFI_CERTIFICATE_MISSING', 'Envie o certificado da API Pix da Efí nas configurações da conta para ver saldo e extrato.');
        }

        return (string) base64_decode(app(AsaasService::class)->decryptAccountKey($a->id, $a->tenantId, $a->chargeCertificateEnc));
    }

    private function clientFor(FinancialAccount $a, string $pfx): EfiPixClient
    {
        $creds = $this->efi->credentialsOf($a);
        if (! Js::truthy($creds['clientId'] ?? null) || ! Js::truthy($creds['clientSecret'] ?? null)) {
            throw Errors::rule('EFI_CREDENTIALS_MISSING', 'Credencial da Efí incompleta. Credencie a conta novamente.');
        }

        return EfiPixClient::forEnvironment(['clientId' => $creds['clientId'], 'clientSecret' => $creds['clientSecret']], $pfx, $a->chargeEnvironment);
    }

    public function gatewayFor(FinancialAccount $a): EfiAccountGateway
    {
        if ($a->chargeEnvironment === 'SIMULATED') {
            return new SimulatedEfiAccountGateway(static function () use ($a) {
                $total = 0;
                foreach (ProviderCharge::admin()->where('tenantId', $a->tenantId)->where('accountId', $a->id)->whereIn('status', self::CREDITED)->get(['value']) as $r) {
                    $total += Js::number($r->value);
                }

                return self::cents($total);
            });
        }
        if (! $this->available($a)) {
            throw Errors::rule('EFI_CERTIFICATE_MISSING', 'Envie o certificado da API Pix da Efí nas configurações da conta para ver saldo e extrato.');
        }

        return new RealEfiAccountGateway($this->clientFor($a, $this->certificateOf($a)));
    }

    // ------------------------------------------------------------------ certificado
    public function certificate(string $accountId): array
    {
        return $this->certificateView($this->account($accountId));
    }

    private function certificateView(FinancialAccount $a): array
    {
        $expiresAt = $a->chargeCertificateExpiresAt;

        return [
            'accountId' => $a->id,
            'environment' => $a->chargeEnvironment,
            'required' => $a->chargeEnvironment !== 'SIMULATED',
            'present' => Js::truthy($a->chargeCertificateEnc),
            'fingerprint' => $a->chargeCertificateFingerprint,
            'expiresAt' => self::iso($expiresAt),
            'expiringSoon' => $expiresAt !== null && (int) $expiresAt->valueOf() - Js::now() < 30 * self::DAY_MS,
            'expired' => $expiresAt !== null && (int) $expiresAt->valueOf() < Js::now(),
            'available' => $this->available($a),
            'statementSyncedAt' => self::iso($a->statementSyncedAt),
            'statementWarnings' => $this->hasStatement($a) ? $this->statementWarnings($a, null, self::todaySP()) : [],
        ];
    }

    /**
     * Recebe o .p12 da Efí: confere o arquivo, autoriza na API Pix do ambiente da conta (certificado de outro ambiente
     * é recusado no handshake) e guarda cifrado. Devolve também o resultado de cada escopo.
     */
    public function uploadCertificate(string $accountId, ?object $file): array
    {
        $a = $this->account($accountId);
        if ($a->chargeEnvironment === 'SIMULATED') {
            throw Errors::rule('EFI_CERTIFICATE_NOT_NEEDED', 'Contas simuladas não usam certificado.');
        }
        if ($file === null || ($file->buffer ?? '') === '') {
            throw Errors::field('certificate', 'Selecione o arquivo do certificado (.p12).');
        }
        if ($file->size > 64 * 1024) {
            throw Errors::field('certificate', 'O certificado deve ter no máximo 64 KB.');
        }
        $info = EfiPixClient::inspectCertificate($file->buffer);
        if ($info['expiresAt'] !== null && (int) $info['expiresAt']->valueOf() < Js::now()) {
            throw Errors::field('certificate', 'Este certificado está vencido. Gere um novo na Efí (API › Meus certificados).');
        }
        $client = $this->clientFor($a, $file->buffer);
        try {
            $client->token(true);
        } catch (Throwable $e) {
            throw Errors::field('certificate', $e->getMessage());
        }
        $probes = (new RealEfiAccountGateway($client))->probe();
        $tenantId = Ctx::tenantId();
        FinancialAccount::query()->where('id', $a->id)->update([
            'chargeCertificateEnc' => app(AsaasService::class)->encryptAccountKey($a->id, $tenantId, base64_encode($file->buffer)),
            'chargeCertificateExpiresAt' => $info['expiresAt'],
            'chargeCertificateFingerprint' => $info['fingerprint'],
        ]);
        $this->audit->log([
            'action' => 'financial.account.efi.certificate',
            'entity' => 'FinancialAccount',
            'entityId' => $a->id,
            'before' => ['fingerprint' => $a->chargeCertificateFingerprint],
            'after' => ['fingerprint' => $info['fingerprint'], 'expiresAt' => self::iso($info['expiresAt']), 'scopes' => array_values(array_map(static fn ($p) => $p['scope'], array_filter($probes, static fn ($p) => $p['ok'])))],
        ]);
        $this->enqueueSync(['id' => $a->id, 'tenantId' => $tenantId]);

        return $this->certificateView(FinancialAccount::query()->where('id', $a->id)->first()) + ['probes' => $probes];
    }

    public function testCertificate(string $accountId): array
    {
        $a = $this->account($accountId);
        $probes = $this->gatewayFor($a)->probe();
        // Permissão ativada na Efí depois da recusa: busca já o que ficou de fora do extrato.
        $refused = $this->refusedScopes($a->id);
        $still = array_values(array_intersect($refused, array_column(array_filter($probes, static fn ($p) => ! $p['ok']), 'scope')));
        if ($still !== $refused) {
            $this->rememberRefused($a->id, $still);
            $mark = $this->historyMark($a->id);
            if ($mark !== null) {
                // Se a rotina passar antes da tarefa, é ela quem relê o histórico.
                $this->saveHistoryMark($a->id, ['day' => '', 'since' => self::todaySP()] + $mark);
            }
            $this->enqueueSync(['id' => $a->id, 'tenantId' => $a->tenantId]);
        }

        return $this->certificateView($a) + ['probes' => $probes];
    }

    /** O extrato já sincronizado fica: a credencial continua a mesma, e um certificado novo retoma de onde parou. */
    public function removeCertificate(string $accountId): void
    {
        $a = $this->account($accountId);
        FinancialAccount::query()->where('id', $a->id)->update(['chargeCertificateEnc' => null, 'chargeCertificateExpiresAt' => null, 'chargeCertificateFingerprint' => null]);
        Redis::connection()->del($this->balanceKey($a->id), $this->refusedKey($a->id));
        $this->audit->log(['action' => 'financial.account.efi.certificate.remove', 'entity' => 'FinancialAccount', 'entityId' => $a->id, 'before' => ['fingerprint' => $a->chargeCertificateFingerprint]]);
    }

    // ------------------------------------------------------------------ saldo
    private function balanceKey(string $accountId): string
    {
        return "efi:balance:$accountId";
    }

    /** Saldo disponível na Efí (60 s em cache por conta; `fresh` consulta de novo). */
    public function balance(string $accountId, bool $fresh = false): array
    {
        $a = $this->account($accountId);
        $key = $this->balanceKey($a->id);
        $redis = Redis::connection();
        if (! $fresh) {
            $hit = $redis->get($key);
            if (Js::truthy($hit)) {
                return json_decode((string) $hit, true);
            }
        }
        $gw = $this->gatewayFor($a);
        $b = $gw->balance();
        $out = [
            'available' => self::fixed2(self::cents($b['available'])),
            'blocked' => $b['blocked'] === null ? null : self::fixed2(self::cents($b['blocked'])),
            'at' => Js::isoFromMs(Js::now()),
            'simulated' => $gw->simulated,
        ];
        $redis->set($key, json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'EX', self::BALANCE_TTL);

        return $out;
    }

    // ------------------------------------------------------------------ sincronização do extrato
    /** @param list<array<string, mixed>> $lines */
    private function upsertLines(FinancialAccount $a, array $lines): int
    {
        $written = 0;
        foreach ($lines as $l) {
            $data = [
                'provider' => 'EFI',
                'direction' => $l['direction'],
                'amount' => self::fixed2(self::cents($l['amount'])),
                'occurredAt' => $l['occurredAt'],
                'status' => $l['status'],
                'counterpartName' => $l['counterpartName'],
                'counterpartDocMasked' => $l['counterpartDocMasked'],
                'counterpartBank' => $l['counterpartBank'],
                'description' => $l['description'],
                'txid' => $l['txid'],
                'endToEndId' => $l['endToEndId'],
                'raw' => $l['raw'] ?? null,
            ];
            ProviderStatementLine::upsertOne(
                ['accountId' => $a->id, 'source' => $l['source'], 'externalId' => $l['externalId']],
                ['tenantId' => $a->tenantId, 'accountId' => $a->id, 'source' => $l['source'], 'externalId' => $l['externalId']] + $data,
                $data,
                'admin',
            );
            $written++;
        }

        return $written;
    }

    private function lockKey(string $accountId): string
    {
        return "efi:statement:lock:$accountId";
    }

    private function refusedKey(string $accountId): string
    {
        return "efi:statement:refused:$accountId";
    }

    /** @param list<string> $scopes consultas que a Efí recusou na última sincronização */
    private function rememberRefused(string $accountId, array $scopes): void
    {
        if ($scopes === []) {
            Redis::connection()->del($this->refusedKey($accountId));
        } else {
            Redis::connection()->set($this->refusedKey($accountId), json_encode($scopes), 'EX', 7 * 86400);
        }
    }

    /** @return list<string> */
    private function refusedScopes(string $accountId): array
    {
        $raw = Redis::connection()->get($this->refusedKey($accountId));
        $scopes = is_string($raw) ? json_decode($raw, true) : null;

        return is_array($scopes) ? array_values(array_intersect(array_keys(self::STATEMENT_SCOPES), $scopes)) : [];
    }

    private function historyKey(string $accountId): string
    {
        return "efi:statement:history:$accountId";
    }

    /**
     * Releitura do histórico, feita do dia mais novo para o mais antigo: dia em que começou, até onde já chegou, onde
     * termina e desde quando os Pix da conta já foram trazidos.
     *
     * @return array{day: string, reached: string, target: string, since: string}|null
     */
    private function historyMark(string $accountId): ?array
    {
        $raw = Redis::connection()->get($this->historyKey($accountId));
        $mark = is_string($raw) ? json_decode($raw, true) : null;

        return is_array($mark) && isset($mark['day'], $mark['reached'], $mark['target'], $mark['since']) ? $mark : null;
    }

    /** @param array{day: string, reached: string, target: string, since: string} $mark */
    private function saveHistoryMark(string $accountId, array $mark): void
    {
        Redis::connection()->set($this->historyKey($accountId), json_encode($mark), 'EX', 400 * 86400);
    }

    /** @param array{day: string, reached: string, target: string, since: string}|null $mark */
    private static function historyPending(?array $mark): bool
    {
        return $mark !== null && strcmp($mark['reached'], $mark['target']) > 0;
    }

    /**
     * Início do histórico de uma conta sincronizada antes de existir a marca: a primeira sincronização trazia 90 dias, e
     * o Pix mais antigo gravado mostra se ela foi antes disso.
     */
    private function oldestKnown(FinancialAccount $a, Carbon $synced): string
    {
        $first = self::addDays(self::daySP($synced), -90);
        $line = ProviderStatementLine::admin()->where('tenantId', $a->tenantId)->where('accountId', $a->id)->orderBy('occurredAt')->first(['occurredAt']);

        return $line === null ? $first : min($first, self::daySP($line->occurredAt));
    }

    private static function brDate(string $iso): string
    {
        return implode('/', array_reverse(explode('-', $iso)));
    }

    /**
     * O que pode faltar no extrato de `$from` (null = sem período escolhido) a `$to`, em frases prontas para a tela e a planilha.
     *
     * @return list<string>
     */
    private function statementWarnings(FinancialAccount $a, ?string $from, string $to): array
    {
        if ($a->chargeEnvironment === 'SIMULATED') {
            return [];
        }
        $out = [];
        $synced = $a->statementSyncedAt;
        $refused = $this->refusedScopes($a->id);
        if ($synced === null && $refused === []) {
            $out[] = 'O Pix desta conta ainda não foi sincronizado: por enquanto aparecem só os boletos e links pagos.';
        } elseif ($synced !== null && strcmp($to, self::daySP($synced)) >= 0 && Js::now() - (int) $synced->valueOf() > self::STALE_MS) {
            $at = $synced->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y \à\s H:i');
            $out[] = "O Pix desta conta foi sincronizado pela última vez em $at. O que aconteceu depois não aparece.";
        }
        $mark = $synced !== null ? $this->historyMark($a->id) : null;
        if (self::historyPending($mark)) {
            $out[] = 'Os Pix anteriores a '.self::brDate($mark['reached']).', e as devoluções deles, ainda não foram conferidos por completo na Efí e podem faltar aqui.'.($this->available($a) ? ' O Orvya tenta de novo a cada 30 minutos.' : '');
        } elseif ($synced !== null && $from !== null && strcmp($from, $since = $mark['since'] ?? $this->oldestKnown($a, $synced)) < 0) {
            $out[] = 'Os Pix anteriores a '.self::brDate($since).' não foram todos trazidos da Efí e podem faltar aqui.';
        }
        if ($refused !== []) {
            $names = implode(' e ', array_map(static fn (string $s) => self::STATEMENT_SCOPES[$s], $refused));
            $out[] = "A Efí recusou a consulta de $names, que não aparecem no extrato. Ative a permissão na Efí (API › Aplicações) e clique em Testar no certificado da conta.";
        }

        return $out;
    }

    /** Início do dia `$day` em São Paulo, em milissegundos. */
    private static function startOf(string $day): int
    {
        return (int) Carbon::parse("{$day}T00:00:00".self::SP_OFFSET)->valueOf();
    }

    /**
     * Lê e grava uma janela. A consulta sem permissão entra em `$refused` e não é pedida de novo na mesma sincronização.
     *
     * @param  array<string, AppError>  $refused
     * @param  array{lines: int, written: int}  $count
     */
    private function readWindow(FinancialAccount $a, EfiAccountGateway $gw, int $from, int $to, array &$refused, array &$count): void
    {
        $inicio = Carbon::createFromTimestampMsUTC($from);
        $fim = Carbon::createFromTimestampMsUTC($to);
        foreach (array_keys(array_diff_key(self::STATEMENT_SCOPES, $refused)) as $scope) {
            try {
                $batch = $scope === 'pix.read' ? $gw->received($inicio, $fim) : $gw->sent($inicio, $fim);
            } catch (AppError $e) {
                if ($e->errorCode !== 'EFI_PIX_SCOPE') {
                    throw $e;
                }
                $refused[$scope] = $e;

                continue;
            }
            $count['lines'] += count($batch);
            $count['written'] += $this->upsertLines($a, $batch);
        }
    }

    /**
     * Continua a releitura do histórico em janelas de 5 dias. O recente já está gravado: uma falha aqui não o derruba, e
     * a próxima sincronização segue de onde esta parou.
     *
     * @param  array{day: string, reached: string, target: string, since: string}  $mark
     * @param  array<string, AppError>  $refused
     * @param  array{lines: int, written: int}  $count
     */
    private function readHistory(FinancialAccount $a, EfiAccountGateway $gw, array $mark, array &$refused, array &$count): void
    {
        while (self::historyPending($mark)) {
            $from = max($mark['target'], self::addDays($mark['reached'], -self::WINDOW_DAYS));
            try {
                $this->readWindow($a, $gw, self::startOf($from), self::startOf($mark['reached']) - 1000, $refused, $count);
            } catch (AppError $e) {
                Log::warning("[EfiAccount] Histórico do extrato da conta {$a->id} parou em {$mark['reached']}: ".$e->getMessage());

                return;
            }
            $mark['reached'] = $from;
            if (! self::historyPending($mark)) {
                $mark['since'] = min($mark['since'], $from);
            }
            $this->saveHistoryMark($a->id, $mark);
        }
    }

    /**
     * Pix recebidos e enviados desde ontem e, na primeira vez do dia ou a pedido da pessoa (`$history`), também o
     * histórico, para trazer devoluções, mudanças de situação de Pix antigos e o período em que a conta ficou parada.
     */
    public function sync(FinancialAccount $a, bool $history = false): array
    {
        if (! $this->available($a)) {
            return ['skipped' => true];
        }
        $gw = $this->gatewayFor($a);
        if ($gw->simulated) {
            FinancialAccount::admin()->where('id', $a->id)->where('tenantId', $a->tenantId)->update(['statementSyncedAt' => Carbon::now()]);

            return ['lines' => 0, 'written' => 0];
        }
        $redis = Redis::connection();
        $token = bin2hex(random_bytes(16));
        if (! $redis->set($this->lockKey($a->id), $token, 'EX', 600, 'NX')) {
            return ['busy' => true];
        }
        try {
            $now = Carbon::now()->utc();
            $today = self::todaySP();
            $recent = self::addDays($today, -1);
            $lastDay = $a->statementSyncedAt !== null ? self::daySP($a->statementSyncedAt) : null;
            $mark = $lastDay !== null ? $this->historyMark($a->id) : null;
            $refused = [];
            $count = ['lines' => 0, 'written' => 0];
            $this->readWindow($a, $gw, self::startOf($recent), (int) $now->valueOf(), $refused, $count);
            // Permissão ativada na Efí desde a última vez: o histórico desse tipo de Pix ainda não veio.
            $returned = array_diff($this->refusedScopes($a->id), array_keys($refused)) !== [];
            if (count($refused) === count(self::STATEMENT_SCOPES)) {
                $this->rememberRefused($a->id, array_keys($refused));
                throw reset($refused);
            }
            if ($history || $returned || $mark === null || $lastDay !== $today || $mark['day'] !== $today) {
                $target = min(self::addDays($today, -self::HISTORY_DAYS), self::addDays($lastDay ?? $today, -1), self::historyPending($mark) ? $mark['target'] : $today);
                $mark = ['day' => $today, 'reached' => $recent, 'target' => $target, 'since' => $returned ? $recent : $mark['since'] ?? ($a->statementSyncedAt !== null ? $this->oldestKnown($a, $a->statementSyncedAt) : $recent)];
            }
            // O recente já vale: a marca do que falta vem antes, para uma interrupção não dar o extrato por completo.
            $this->saveHistoryMark($a->id, $mark);
            $this->rememberRefused($a->id, array_keys($refused));
            FinancialAccount::admin()->where('id', $a->id)->where('tenantId', $a->tenantId)->update(['statementSyncedAt' => $now]);
            $this->readHistory($a, $gw, $mark, $refused, $count);
            $this->rememberRefused($a->id, array_keys($refused));
            $redis->del($this->balanceKey($a->id));

            return $count;
        } finally {
            try {
                // Só a dona solta a trava: se o prazo venceu, ela já pode ser de outra sincronização.
                $redis->eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, $this->lockKey($a->id), $token);
            } catch (Throwable) {
                // Redis fora: expira no TTL
            }
        }
    }

    public function syncNow(string $accountId): array
    {
        $a = $this->account($accountId);
        $r = $this->sync($a, history: true);

        return $r + $this->certificateView(FinancialAccount::query()->where('id', $a->id)->first());
    }

    public function syncById(string $tenantId, string $accountId): array
    {
        $a = FinancialAccount::admin()->where('id', $accountId)->where('tenantId', $tenantId)->first();
        if (! $a || ! $this->available($a)) {
            return ['ignored' => true];
        }

        return Ctx::runAsTenant($tenantId, fn () => $this->sync($a, history: true));
    }

    public function syncAll(): array
    {
        $accounts = FinancialAccount::admin()->where('chargeEnabled', true)->where('chargeProvider', 'EFI')->whereNotNull('chargeCertificateEnc')->whereIn('tenantId', self::liveTenants())->get();
        $ok = 0;
        foreach ($accounts as $a) {
            try {
                Ctx::runAsTenant($a->tenantId, fn () => $this->sync($a));
                $ok++;
            } catch (Throwable $e) {
                Log::warning("[EfiAccount] Extrato da conta {$a->id} não sincronizado: ".$e->getMessage());
            }
        }

        return ['accounts' => $accounts->count(), 'ok' => $ok];
    }

    /** @param array{id: string, tenantId: string} $a */
    public function enqueueSync(array $a): void
    {
        try {
            $this->jobs->enqueue('efi.statement.sync.account', ['tenantId' => $a['tenantId'], 'accountId' => $a['id'], '__tenantId' => $a['tenantId']], ['jobId' => "efi-statement-{$a['id']}-".Js::now(), 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 60000]]);
        } catch (Throwable $e) {
            Log::warning("[EfiAccount] Falha ao enfileirar o extrato da conta {$a['id']}: ".$e->getMessage());
        }
    }

    // ------------------------------------------------------------------ extrato
    private function lineView(ProviderStatementLine $l): array
    {
        return [
            'id' => "l:{$l->id}",
            'source' => $l->source,
            'sourceLabel' => Schemas::STATEMENT_SOURCE_LABEL[$l->source] ?? $l->source,
            'direction' => $l->direction,
            'amount' => self::fixed2(self::cents(Js::number($l->amount))),
            'occurredAt' => self::iso($l->occurredAt),
            'date' => self::daySP($l->occurredAt),
            'dateOnly' => false,
            'status' => $l->status,
            'statusLabel' => Js::truthy($l->status) ? (Schemas::STATEMENT_STATUS_LABEL[$l->status] ?? $l->status) : null,
            'counted' => ! in_array($l->status ?? '', self::NOT_MOVED, true),
            'counterpartName' => $l->counterpartName,
            'counterpartDoc' => $l->counterpartDocMasked,
            'counterpartBank' => $l->counterpartBank,
            'description' => $l->description,
            'txid' => $l->txid,
            'endToEndId' => $l->endToEndId,
            'chargeId' => null,
            'ref' => null,
        ];
    }

    /** Boleto/link pago, a partir do espelho das cobranças (a data de pagamento vem sem horário). */
    private function chargeLineView(ProviderCharge $c): array
    {
        $p = is_array($c->payment) ? $c->payment : [];
        $date = substr((string) $c->paidAt, 0, 10);

        return [
            'id' => "c:{$c->externalId}",
            'source' => 'BOLETO',
            'sourceLabel' => ($p['billingType'] ?? null) === 'CREDIT_CARD' ? 'Cartão recebido' : Schemas::STATEMENT_SOURCE_LABEL['BOLETO'],
            'direction' => 'IN',
            'amount' => self::fixed2(self::cents(Js::number($p['paidValue'] ?? $c->value))),
            'occurredAt' => self::iso(Carbon::parse("{$date}T12:00:00".self::SP_OFFSET)),
            'date' => $date,
            'dateOnly' => true,
            'status' => 'REALIZADO',
            'statusLabel' => Schemas::STATEMENT_STATUS_LABEL['REALIZADO'],
            'counted' => true,
            'counterpartName' => $c->payerName,
            'counterpartDoc' => EfiPixGateway::maskDocument($c->payerDocument),
            'counterpartBank' => null,
            'description' => $p['description'] ?? null,
            'txid' => null,
            'endToEndId' => null,
            'chargeId' => $c->externalId,
            'ref' => $c->ref,
        ];
    }

    /** @return list<array<string, mixed>> */
    private function lines(FinancialAccount $a, string $from, string $to): array
    {
        $gte = Carbon::parse("{$from}T00:00:00".self::SP_OFFSET)->utc()->format('Y-m-d H:i:s.v');
        $lte = Carbon::parse("{$to}T23:59:59.999".self::SP_OFFSET)->utc()->format('Y-m-d H:i:s.v');
        $lines = ProviderStatementLine::query()->where('accountId', $a->id)->where('occurredAt', '>=', $gte)->where('occurredAt', '<=', $lte)->get();
        $charges = ProviderCharge::query()->where('accountId', $a->id)->whereIn('status', self::CREDITED)->where('paidAt', '>=', $from)->where('paidAt', '<=', $to)
            ->get(['externalId', 'paidAt', 'value', 'payerName', 'payerDocument', 'ref', 'payment']);
        $rows = [];
        foreach ($lines as $l) {
            $rows[] = $this->lineView($l);
        }
        foreach ($charges as $c) {
            if (Js::truthy($c->paidAt)) {
                $rows[] = $this->chargeLineView($c);
            }
        }
        $collator = collator_create('pt_BR');
        usort($rows, static fn (array $x, array $y) => strcmp($y['occurredAt'], $x['occurredAt']) ?: (int) collator_compare($collator, $x['id'], $y['id']));

        return $rows;
    }

    /** Valor digitado na pesquisa: 1.234,56, 1234,56 ou 1234.56. Sem vírgula, ponto a cada três algarismos é milhar. */
    private static function amountTerm(string $text): string
    {
        $v = (string) preg_replace('/[^\d,.]/', '', $text);

        return str_contains($v, ',') || preg_match('/^\d{1,3}(\.\d{3})+$/D', $v) === 1 ? str_replace(['.', ','], ['', '.'], $v) : $v;
    }

    /** @param array<string, mixed> $q StatementQuery */
    public function statement(string $accountId, array $q): array
    {
        $a = $this->account($accountId);
        if (! $this->hasStatement($a)) {
            throw Errors::rule('EFI_CERTIFICATE_MISSING', 'Envie o certificado da API Pix da Efí nas configurações da conta para ver saldo e extrato.');
        }
        $to = $q['to'] ?? self::todaySP();
        $from = $q['from'] ?? self::addDays($to, -29);
        if (strcmp($from, $to) > 0) {
            throw Errors::field('from', 'A data inicial deve ser anterior à final.');
        }
        $all = $this->lines($a, $from, $to);
        $text = $q['q'] ?? null;
        $term = Js::truthy($text) ? self::norm($text) : null;
        $amountTerm = Js::truthy($text) ? self::amountTerm($text) : '';
        $direction = $q['direction'] ?? null;
        $rows = array_values(array_filter($all, static function (array $r) use ($direction, $term, $amountTerm) {
            if (Js::truthy($direction) && $r['direction'] !== $direction) {
                return false;
            }
            if ($term === null) {
                return true;
            }
            foreach ([$r['counterpartName'], $r['description'], $r['sourceLabel']] as $v) {
                if (Js::truthy($v) && str_contains(self::norm((string) $v), $term)) {
                    return true;
                }
            }

            return $amountTerm !== '' && Js::number($amountTerm) > 0 && $r['amount'] === number_format(Js::number($amountTerm), 2, '.', '');
        }));
        $totalIn = 0;
        $totalOut = 0;
        foreach ($rows as $r) {
            if ($r['counted'] && $r['direction'] === 'IN') {
                $totalIn += Js::number($r['amount']);
            } elseif ($r['counted'] && $r['direction'] === 'OUT') {
                $totalOut += Js::number($r['amount']);
            }
        }
        $page = (int) $q['page'];
        $pageSize = (int) $q['pageSize'];

        return [
            'from' => $from,
            'to' => $to,
            'items' => array_slice($rows, ($page - 1) * $pageSize, $pageSize),
            'total' => count($rows),
            'page' => $page,
            'pageSize' => $pageSize,
            'totals' => ['in' => self::fixed2(self::cents($totalIn)), 'out' => self::fixed2(self::cents($totalOut)), 'net' => self::fixed2(self::cents($totalIn - $totalOut))],
            'syncedAt' => self::iso($a->statementSyncedAt),
            'warnings' => $this->statementWarnings($a, $from, $to),
        ];
    }

    public function line(string $accountId, string $lineId): array
    {
        $a = $this->account($accountId);
        if (str_starts_with($lineId, 'l:')) {
            $l = ProviderStatementLine::query()->where('id', substr($lineId, 2))->where('accountId', $a->id)->first();
            if ($l) {
                return $this->lineView($l);
            }
        } elseif (str_starts_with($lineId, 'c:')) {
            $c = ProviderCharge::query()->where('externalId', substr($lineId, 2))->where('accountId', $a->id)->whereIn('status', self::CREDITED)->first();
            if ($c && Js::truthy($c->paidAt)) {
                return $this->chargeLineView($c);
            }
        }
        throw Errors::notFound('Movimentação não encontrada.');
    }

    /** @param array<string, mixed> $q StatementQuery */
    public function exportCsv(string $accountId, array $q): string
    {
        ['items' => $items, 'warnings' => $warnings] = $this->statement($accountId, array_merge($q, ['page' => 1, 'pageSize' => 1000000]));
        $esc = static function (mixed $v): string {
            $s = $v === null ? '' : (string) $v;
            $safe = preg_match('/^[=+\-@\t\r]/', $s) === 1 ? "'$s" : $s;

            return preg_match('/[";\n\r]/', $safe) === 1 ? '"'.str_replace('"', '""', $safe).'"' : $safe;
        };
        $br = static fn (string $iso) => substr($iso, 8, 2).'/'.substr($iso, 5, 2).'/'.substr($iso, 0, 4);
        $header = ['Data', 'Hora', 'Tipo', 'Situação', 'Contraparte', 'Documento', 'Instituição', 'Descrição', 'Entrada', 'Saída', 'Identificador'];
        $lines = array_map(static fn (string $w) => implode(';', array_map($esc, ['', '', 'Aviso', '', '', '', '', $w, '', '', ''])), $warnings);
        foreach ($items as $r) {
            $time = $r['dateOnly'] ? '' : substr(Js::isoFromMs((int) Carbon::parse($r['occurredAt'])->valueOf() - 3 * 3600000), 11, 5);
            $value = str_replace('.', ',', $r['amount']);
            $row = [$br($r['date']), $time, $r['sourceLabel'], $r['statusLabel'], $r['counterpartName'], $r['counterpartDoc'], $r['counterpartBank'], $r['description'], $r['direction'] === 'IN' ? $value : '', $r['direction'] === 'OUT' ? $value : '', $r['endToEndId'] ?? $r['chargeId'] ?? $r['txid'] ?? ''];
            $lines[] = implode(';', array_map($esc, $row));
        }

        return "\xEF\xBB\xBF".implode("\r\n", [implode(';', $header), ...$lines]);
    }

    /** Comprovante em PDF gerado pelo Orvya com os dados da movimentação na Efí (serviço engine). */
    public function receipt(string $accountId, string $lineId): string
    {
        $a = $this->account($accountId);
        $l = $this->line($accountId, $lineId);
        $office = Tenant::admin()->where('id', $a->tenantId)->first(['name']);

        return $this->engine->binary('/v1/pdf/efi-receipt', ['line' => $l, 'officeName' => $office?->name ?? '', 'accountName' => $a->name]);
    }
}
