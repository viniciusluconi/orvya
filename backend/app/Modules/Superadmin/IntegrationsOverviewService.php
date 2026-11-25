<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Models\OutboundMessage;
use App\Modules\AiAnalysis\AiAnalysisSettings;
use App\Modules\Calculations\CalculationIndicesService;
use App\Modules\Marketing\ConversionSettings;
use App\Modules\Reviews\AiIntegrationsService;
use App\Modules\Rgps\FabricaSettings;
use App\Modules\SearchApi\SearchApiService;
use App\Modules\WhatsApp\WhatsAppIntegrationService;
use App\Modules\WhatsApp\WhatsAppSettings;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Visão geral das integrações (Super Admin › Integrações): situação de cada serviço, fonte
 * efetiva da configuração (servidor, painel, simulado), último teste e o que dá para fazer dali (testar, ligar e
 * desligar). Lê o que cada integração já guarda; a precedência de configuração de cada uma continua a mesma.
 * Cada item aparece só para quem tem a área correspondente (Plataforma ou Operação).
 */
class IntegrationsOverviewService
{
    /** Integração => área do painel. */
    public const AREA = [
        'asaas' => 'PLATFORM', 'office-charges' => 'PLATFORM', 'smtp' => 'PLATFORM', 'storage' => 'PLATFORM', 'google' => 'PLATFORM', 'whatsapp' => 'PLATFORM', 'odsign' => 'PLATFORM', 'ads-conversions' => 'PLATFORM', 'fabrica-calculos' => 'PLATFORM',
        'courts' => 'OPERATIONS', 'indices' => 'OPERATIONS', 'anthropic' => 'OPERATIONS', 'ai-offices' => 'OPERATIONS', 'openai' => 'OPERATIONS', 'github' => 'OPERATIONS',
    ];

    public function __construct(private PlatformConfigService $cfg, private SettingsService $settings) {}

    /** @return array{items: list<array<string, mixed>>} */
    public function overview(): array
    {
        $c = Ctx::get();
        $access = ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => (bool) $c->isPrimarySuperAdmin];
        $visible = array_keys(array_filter(self::AREA, static fn ($area) => $c->userId === null || Permissions::hasPlatformArea($access, $area)));
        // O GitHub só existe junto com as revisões por IA (ferramenta de desenvolvimento).
        if (! config('orvya.reviews_enabled')) {
            $visible = array_values(array_diff($visible, ['github']));
        }
        $items = [];
        $platform = array_intersect($visible, ['asaas', 'office-charges', 'smtp', 'storage', 'google', 'odsign']) ? $this->safe(fn () => $this->cfg->integrations(), null) : null;
        foreach ($visible as $key) {
            $item = $this->safe(fn () => match ($key) {
                'asaas' => $this->asaas($platform),
                'office-charges' => $this->officeCharges($platform),
                'smtp' => $this->smtp($platform),
                'storage' => $this->storage($platform),
                'google' => $this->google($platform),
                'whatsapp' => $this->whatsapp(),
                'odsign' => $this->odsign($platform),
                'courts' => $this->courts(),
                'indices' => $this->indices(),
                'anthropic' => $this->anthropic(),
                'ai-offices' => $this->aiOffices(),
                'openai' => $this->openai(),
                'github' => $this->github(),
                'ads-conversions' => $this->adsConversions(),
                'fabrica-calculos' => $this->fabricaCalculos(),
            }, null);
            $items[] = $item ?? self::item($key, self::NAMES[$key][0], self::NAMES[$key][1], 'error', 'Indisponível', 'Não foi possível ler a situação desta integração.', null, 'Desconhecida', null, false, null, self::REVIEW[$key] ?? null);
        }

        return ['items' => $items];
    }

    private const NAMES = [
        'asaas' => ['Asaas da plataforma', 'Cobrança das assinaturas dos escritórios.'],
        'office-charges' => ['Cobranças dos escritórios', 'Asaas e Efí Bank conectados por cada escritório para cobrar os próprios clientes.'],
        'smtp' => ['E-mail', 'Envio dos e-mails da plataforma e dos escritórios.'],
        'storage' => ['Armazenamento', 'Bucket S3 compatível dos arquivos e documentos.'],
        'google' => ['Login com Google', 'Entrada e cadastro com a conta Google.'],
        'whatsapp' => ['WhatsApp', 'Atendimento pelo WhatsApp da plataforma (Cloud API da Meta).'],
        'odsign' => ['ODSign', 'Aplicativo Orvya no ODSign: o botão Conectar com ODSign dos escritórios e os eventos em tempo real.'],
        'courts' => ['Buscas judiciais', 'JUS.BR, DataJud, DJEN, lista diária, conectores dos tribunais e CAPTCHA.'],
        'indices' => ['Índices de cálculo', 'Banco Central, IBGE, IPEA e B3 para os cálculos jurídicos.'],
        'anthropic' => ['Anthropic', 'IA do assistente do Atendimento e, em desenvolvimento, das revisões e das mensagens de commit.'],
        'ai-offices' => ['IA dos escritórios', 'Análise com IA de publicações, processos, andamentos e documentos nos escritórios liberados, pela chave de API da Anthropic e, quando liberados, pelos modelos da OpenAI, com teto diário de gasto.'],
        'openai' => ['OpenAI', 'Chave de API e assinatura do ChatGPT pelo Codex CLI: IA do assistente do Atendimento, das tarefas da IA dos escritórios escolhidas com a OpenAI (só pela chave) e, em desenvolvimento, das revisões.'],
        'github' => ['GitHub', 'Estado do repositório, commit e envio, por ação explícita de um administrador.'],
        'ads-conversions' => ['Conversões de anúncios', 'Cadastros, ativações e pagamentos enviados pelo servidor ao Google Ads, à Meta e à Microsoft Ads, sem pixel.'],
        'fabrica-calculos' => ['Fábrica de Cálculos', 'API do TRF3 que faz os cálculos previdenciários (RGPS Benefícios e Atrasados), a leitura do CNIS e a pesquisa de tempo especial.'],
    ];

    /** Alvos de revisão por IA (a Anthropic, a OpenAI e o GitHub são o próprio mecanismo e não são revisáveis). */
    private const REVIEW = [
        'asaas' => 'integration.asaas', 'office-charges' => 'integration.office-charges', 'smtp' => 'integration.smtp', 'storage' => 'integration.storage',
        'google' => 'integration.google', 'courts' => 'integration.courts', 'indices' => 'integration.indices',
    ];

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @param  T  $fallback
     * @return T
     */
    private function safe(callable $fn, mixed $fallback): mixed
    {
        try {
            return $fn();
        } catch (Throwable $e) {
            report($e);

            return $fallback;
        }
    }

    private static function item(string $key, string $name, string $description, string $state, string $stateLabel, ?string $detail, ?string $source, string $sourceLabel, mixed $lastTest, bool $testable, ?array $toggle, ?string $reviewKey): array
    {
        $test = is_array($lastTest) && isset($lastTest['at']) ? ['ok' => (bool) ($lastTest['ok'] ?? false), 'at' => (string) $lastTest['at'], 'error' => isset($lastTest['error']) ? mb_strimwidth((string) $lastTest['error'], 0, 300, '…') : null] : null;

        return compact('key', 'name', 'description', 'state', 'stateLabel', 'detail', 'source', 'sourceLabel') + ['lastTest' => $test, 'testable' => $testable, 'toggle' => $toggle, 'reviewKey' => $reviewKey];
    }

    /** Situação pelo último teste: falhou = erro; passou = ativa; sem teste = não testada. */
    private static function byTest(mixed $lastTest): array
    {
        if (! is_array($lastTest) || ! isset($lastTest['at'])) {
            return ['untested', 'Não testada'];
        }

        return ($lastTest['ok'] ?? false) ? ['active', 'Funcionando'] : ['error', 'Falhou no último teste'];
    }

    private function asaas(?array $p): ?array
    {
        if (! $p) {
            return null;
        }
        $a = $p['asaas'];
        $lastTest = $this->settings->get('billing.asaas.lastTest');
        [$state, $label, $detail] = match ($a['status']) {
            'DISCONNECTED' => ['off', 'Desconectado', 'Sem chave: as cobranças da plataforma ficam paradas.'],
            'SIMULATED' => ['simulated', 'Modo simulado', 'Sem chave de API: as cobranças são simuladas e nada é cobrado.'],
            'FAILED' => ['error', 'Falhou no último teste', is_array($lastTest) ? ($lastTest['error'] ?? null) : null],
            'INCOMPLETE' => ['partial', 'Configuração incompleta', $a['webhookError'] ?: 'As notificações de pagamento ainda não estão ativas.'],
            default => ['active', 'Conectado', ($a['environment'] === 'PRODUCTION' ? 'Produção' : 'Sandbox').($a['failed24h'] ? " · {$a['failed24h']} notificação(ões) com falha em 24 h" : '')],
        };
        [$source, $sourceLabel] = match ($a['source'] ?? null) {
            'env' => ['env', 'Servidor (ASAAS_API_KEY)'],
            'db' => ['db', 'Painel'],
            default => [$a['mode'] === 'SIMULATED' ? 'simulated' : null, $a['mode'] === 'SIMULATED' ? 'Simulado (sem chave)' : 'Não configurada'],
        };

        return self::item('asaas', ...self::NAMES['asaas'], state: $state, stateLabel: $label, detail: $detail, source: $source, sourceLabel: $sourceLabel, lastTest: $lastTest, testable: $a['mode'] !== 'DISCONNECTED', toggle: null, reviewKey: self::REVIEW['asaas']);
    }

    private function officeCharges(?array $p): ?array
    {
        if (! $p) {
            return null;
        }
        $accounts = (int) $p['asaasTenants']['accounts'] + (int) $p['efiTenants']['accounts'];
        $errors = (int) $p['asaasTenants']['withError'] + (int) $p['efiTenants']['withError'];
        $expiring = (int) $p['efiTenants']['certificatesExpiring'];
        [$state, $label] = $accounts === 0 ? ['off', 'Nenhum escritório conectado'] : ($errors > 0 ? ['partial', "{$errors} conta(s) com erro"] : ['active', 'Funcionando']);
        $detail = "Asaas: {$p['asaasTenants']['accounts']} · Efí: {$p['efiTenants']['accounts']}".($expiring ? " · {$expiring} certificado(s) Efí vencendo em 30 dias" : '');

        return self::item('office-charges', ...self::NAMES['office-charges'], state: $state, stateLabel: $label, detail: $detail, source: 'office', sourceLabel: 'Credenciais de cada escritório', lastTest: null, testable: false, toggle: null, reviewKey: self::REVIEW['office-charges']);
    }

    private function smtp(?array $p): ?array
    {
        if (! $p) {
            return null;
        }
        $s = $p['smtp'];
        $failed = OutboundMessage::admin()->where('status', 'FAILED')->where('createdAt', '>=', Carbon::now()->subDay())->count();
        if (! $s['configured']) {
            [$state, $label] = ['off', 'Não configurado'];
        } elseif ($s['source'] === 'env') {
            [$state, $label] = is_array($s['lastTest'] ?? null) && ! ($s['lastTest']['ok'] ?? true) ? ['error', 'Falhou no último teste'] : ['env', 'Definido no servidor'];
        } else {
            [$state, $label] = self::byTest($s['lastTest'] ?? null);
        }
        $detail = trim(($s['host'] ?? '').($failed ? " · {$failed} envio(s) com falha em 24 h" : ''), ' ·') ?: null;
        if ($failed && $state === 'active') {
            [$state, $label] = ['partial', 'Envios com falha'];
        }

        return self::item('smtp', ...self::NAMES['smtp'], state: $state, stateLabel: $label, detail: $detail, source: $s['source'] === 'env' ? 'env' : ($s['configured'] ? 'db' : null), sourceLabel: $s['source'] === 'env' ? 'Servidor (SMTP_HOST)' : ($s['configured'] ? 'Painel' : 'Não configurado'), lastTest: $s['lastTest'] ?? null, testable: false, toggle: null, reviewKey: self::REVIEW['smtp']);
    }

    private function storage(?array $p): ?array
    {
        if (! $p) {
            return null;
        }
        $s = $p['storage'];
        $lastTest = $this->settings->get(StorageService::STORAGE_SETTING_KEY.'.lastTest');
        [$state, $label] = self::byTest($lastTest);
        if ($state === 'untested' && $s['source'] === 'env') {
            [$state, $label] = ['env', 'Definido no servidor'];
        }
        $copy = is_array($s['copy'] ?? null) && in_array($s['copy']['status'] ?? null, ['QUEUED', 'RUNNING'], true) ? ' · cópia em andamento' : '';

        return self::item('storage', ...self::NAMES['storage'], state: $state, stateLabel: $label, detail: ($s['bucket'] ?? '—').($s['endpoint'] ? ' em '.parse_url((string) $s['endpoint'], PHP_URL_HOST) : '').$copy, source: $s['source'], sourceLabel: $s['source'] === 'db' ? 'Painel (S3)' : 'Servidor (MinIO do ambiente)', lastTest: $lastTest, testable: true, toggle: null, reviewKey: self::REVIEW['storage']);
    }

    private function google(?array $p): ?array
    {
        if (! $p) {
            return null;
        }
        $g = $p['google'];
        if (! $g['source']) {
            [$state, $label] = ['off', 'Não configurado'];
        } elseif (! $g['enabled']) {
            [$state, $label] = ['off', 'Desligado'];
        } else {
            [$state, $label] = self::byTest($g['lastTest'] ?? null);
            if ($state === 'untested' && $g['source'] === 'env') {
                [$state, $label] = ['env', 'Definido no servidor'];
            }
        }

        return self::item('google', ...self::NAMES['google'], state: $state, stateLabel: $label, detail: $g['clientId'] ? 'Client ID '.mb_strimwidth((string) $g['clientId'], 0, 24, '…') : null, source: $g['source'], sourceLabel: $g['source'] === 'env' ? 'Servidor (GOOGLE_CLIENT_ID)' : ($g['source'] === 'db' ? 'Painel' : 'Não configurado'), lastTest: $g['lastTest'] ?? null, testable: (bool) $g['source'], toggle: $g['source'] === 'db' ? ['enabled' => (bool) $g['enabled']] : null, reviewKey: self::REVIEW['google']);
    }

    private function odsign(?array $p): ?array
    {
        if (! $p) {
            return null;
        }
        $o = $p['odsign'];
        if (! $o['source']) {
            [$state, $label] = ['off', 'Não configurado'];
        } elseif (! $o['enabled']) {
            [$state, $label] = ['off', 'Desligado'];
        } else {
            [$state, $label] = self::byTest($o['lastTest'] ?? null);
            if ($state === 'untested' && $o['source'] === 'env') {
                [$state, $label] = ['env', 'Definido no servidor'];
            }
        }
        $events = $o['events']['failed24h'] > 0 ? " · {$o['events']['failed24h']} eventos com falha em 24 h" : '';
        $detail = $o['connections']['active'].' '.($o['connections']['active'] === 1 ? 'escritório conectado' : 'escritórios conectados').($o['connections']['reconnect'] ? " · {$o['connections']['reconnect']} para reconectar" : '').$events;

        return self::item('odsign', ...self::NAMES['odsign'], state: $state, stateLabel: $label, detail: $detail, source: $o['source'], sourceLabel: $o['source'] === 'env' ? 'Servidor (ODSIGN_OAUTH_CLIENT_ID)' : ($o['source'] === 'db' ? 'Painel' : 'Não configurado'), lastTest: $o['lastTest'] ?? null, testable: (bool) $o['source'], toggle: $o['source'] === 'db' ? ['enabled' => (bool) $o['enabled']] : null, reviewKey: null);
    }

    private function whatsapp(): array
    {
        $w = app(WhatsAppIntegrationService::class)->get();
        $number = app(WhatsAppSettings::class)->number($w['fields']['phoneNumberId']['value'] ?? null);
        if (! $w['configured']) {
            [$state, $label] = ['off', 'Não configurado'];
        } elseif (! $w['enabled']) {
            [$state, $label] = ['off', 'Desligado'];
        } else {
            [$state, $label] = self::byTest($w['lastTest']);
            // Conexão testada, mas o número não está na Cloud API: as mensagens não chegam ao Atendimento.
            if ($state === 'active' && $number && WhatsAppIntegrationService::needsRegistration($number)) {
                [$state, $label] = ['partial', 'Falta registrar o número'];
            }
        }
        $sources = array_filter(array_column($w['fields'], 'source'));
        $source = $sources === [] ? null : (in_array('db', $sources, true) ? 'db' : 'env');
        $detail = $number ? trim(((string) ($number['verified_name'] ?? '')).' '.((string) ($number['display_phone_number'] ?? ''))) : null;

        return self::item('whatsapp', ...self::NAMES['whatsapp'], state: $state, stateLabel: $label, detail: $detail ?: null, source: $source, sourceLabel: match ($source) {
            'env' => 'Servidor (WHATSAPP_*)', 'db' => in_array('env', $sources, true) ? 'Painel e servidor' : 'Painel', default => 'Não configurado'
        }, lastTest: $w['lastTest'], testable: $w['configured'], toggle: $w['configured'] ? ['enabled' => $w['enabled']] : null, reviewKey: null);
    }

    private function courts(): array
    {
        $data = (array) json_decode((string) json_encode(app(SearchApiService::class)->availability()), true);
        $courts = (array) ($data['courts'] ?? []);
        $count = static fn (array $statuses) => count(array_filter($courts, static fn ($c) => in_array($c['status'] ?? null, $statuses, true)));
        $working = $count(['WORKING']);
        $attention = $count(['UNSTABLE', 'ERROR']);
        $total = count($courts);
        [$state, $label] = $total === 0 || $working + $attention === 0 ? ['off', 'Nenhuma fonte ativa'] : ($attention > 0 ? ['partial', "{$attention} fonte(s) precisam de atenção"] : ['active', 'Funcionando']);

        return self::item('courts', ...self::NAMES['courts'], state: $state, stateLabel: $label, detail: "{$working} de {$total} tribunais funcionando", source: 'db', sourceLabel: 'Painel (API de buscas)', lastTest: null, testable: false, toggle: null, reviewKey: self::REVIEW['courts']);
    }

    private function indices(): array
    {
        $rows = app(CalculationIndicesService::class)->availability();
        $limit = Carbon::now()->startOfMonth()->subMonths(3);
        $stale = array_filter($rows, static fn ($r) => empty($r['coveredThrough']) || Carbon::parse($r['coveredThrough'])->lt($limit));
        $total = count($rows);
        [$state, $label] = $total === 0 ? ['off', 'Sem índices cadastrados'] : ($stale ? ['partial', count($stale).' índice(s) desatualizado(s)'] : ['active', 'Atualizados']);

        return self::item('indices', ...self::NAMES['indices'], state: $state, stateLabel: $label, detail: "{$total} índices", source: 'default', sourceLabel: 'Fontes públicas', lastTest: null, testable: false, toggle: null, reviewKey: self::REVIEW['indices']);
    }

    private function anthropic(): array
    {
        $a = app(AiIntegrationsService::class)->anthropic();
        $source = $a['mode'] === 'claude_code' ? $a['oauthTokenSource'] : $a['apiKeySource'];
        if (! $a['configured']) {
            [$state, $label] = ['off', 'Não configurada'];
        } elseif (! $a['enabled']) {
            [$state, $label] = ['off', 'Desligada'];
        } else {
            [$state, $label] = self::byTest($a['lastTest']);
        }
        $model = collect($a['models'])->firstWhere('id', $a['model'])['label'] ?? $a['model'];

        return self::item('anthropic', ...self::NAMES['anthropic'], state: $state, stateLabel: $label, detail: ($a['mode'] === 'claude_code' ? 'Claude Code · ' : 'API · ').trim((string) preg_replace('/\s*\(.*\)$/', '', $model)), source: $source, sourceLabel: $source === 'env' ? 'Servidor ('.($a['mode'] === 'claude_code' ? 'CLAUDE_CODE_OAUTH_TOKEN' : 'ANTHROPIC_API_KEY').')' : ($source === 'db' ? 'Painel' : 'Não configurada'), lastTest: $a['lastTest'], testable: $a['configured'], toggle: $a['configured'] ? ['enabled' => $a['enabled']] : null, reviewKey: null);
    }

    /** Análise com IA dos escritórios: ligada no painel, com a chave da Anthropic e dentro do teto do dia. */
    private function aiOffices(): array
    {
        $settings = app(AiAnalysisSettings::class);
        $s = $settings->get();
        $status = $settings->status();
        if (! $s['enabled']) {
            [$state, $label] = ['off', 'Desligada'];
        } elseif (! $status['ready']) {
            [$state, $label] = ['error', 'Sem a chave da Anthropic'];
        } elseif ($status['paused']) {
            [$state, $label] = ['error', 'Teto do dia atingido'];
        } else {
            [$state, $label] = ['active', 'Ligada'];
        }
        $usd = static fn (float $v) => 'US$ '.number_format($v, 2, ',', '.');

        return self::item('ai-offices', ...self::NAMES['ai-offices'], state: $state, stateLabel: $label, detail: 'Gasto hoje: '.$usd((float) $status['spentToday']).' de '.$usd((float) $s['dailyBudgetUsd']), source: 'db', sourceLabel: $status['openai']['tasks'] !== [] ? 'Painel (chaves das integrações Anthropic e OpenAI)' : 'Painel (chave da integração Anthropic)', lastTest: null, testable: false, toggle: ['enabled' => $s['enabled']], reviewKey: null);
    }

    /**
     * As duas conexões juntas: falha em qualquer uma é erro; as configuradas testadas e aprovadas, funcionando. Nasce
     * desligada: configurada e sem ligar, aparece como desligada.
     */
    private function openai(): array
    {
        $o = app(AiIntegrationsService::class)->openai();
        $tests = array_values(array_filter([$o['api']['configured'] ? $o['api']['lastTest'] : null, $o['codex']['connected'] ? $o['codex']['lastTest'] : null], 'is_array'));
        $configured = (int) $o['api']['configured'] + (int) $o['codex']['connected'];
        if (! $o['configured']) {
            [$state, $label] = ['off', 'Não configurada'];
        } elseif (! $o['enabled']) {
            [$state, $label] = ['off', 'Desligada'];
        } elseif (collect($tests)->contains(fn ($t) => ! ($t['ok'] ?? false))) {
            [$state, $label] = ['error', 'Falhou no último teste'];
        } elseif (count($tests) === $configured) {
            [$state, $label] = ['active', 'Funcionando'];
        } else {
            [$state, $label] = ['untested', 'Não testada'];
        }
        $failed = collect($tests)->first(fn ($t) => ! ($t['ok'] ?? false));
        $latest = collect($tests)->sortByDesc('at')->first();
        $account = $o['codex']['account'];
        $parts = array_filter([
            $o['api']['configured'] ? 'Chave de API' : null,
            $o['codex']['connected'] ? 'ChatGPT'.($account['plan'] ?? null ? ' '.$account['plan'] : '').($account['email'] ?? null ? ' ('.$account['email'].')' : '') : null,
        ]);
        $source = $o['api']['keySource'] ?? ($o['codex']['connected'] ? 'db' : null);

        return self::item('openai', ...self::NAMES['openai'], state: $state, stateLabel: $label, detail: $parts ? implode(' · ', $parts) : null, source: $source, sourceLabel: match ($source) {
            'env' => 'Servidor (OPENAI_API_KEY)'.($o['codex']['connected'] ? ' e painel' : ''), 'db' => 'Painel', default => 'Não configurada'
        }, lastTest: $failed ?? $latest, testable: (bool) $o['configured'], toggle: $o['configured'] ? ['enabled' => $o['enabled']] : null, reviewKey: null);
    }

    private function adsConversions(): array
    {
        $v = app(ConversionSettings::class)->view();
        $google = 'Google Ads ('.($v['google']['mode'] === 'API' ? 'Data Manager API' : 'arquivo').')';
        $on = array_keys(array_filter([$google => $v['google']['enabled'], 'Meta' => $v['meta']['enabled'], 'Microsoft Ads' => $v['microsoft']['enabled']]));
        $state = $on === [] || ! $v['policyPublishedAt'] ? 'off' : 'ok';
        $label = $state === 'off' ? 'Desligada' : 'Ligada';

        return self::item('ads-conversions', ...self::NAMES['ads-conversions'], state: $state, stateLabel: $label, detail: $on === [] ? 'Nenhuma plataforma ligada' : implode(', ', $on), source: 'db', sourceLabel: 'Painel', lastTest: null, testable: false, toggle: null, reviewKey: null);
    }

    /** Nasce desligada: com a chave e sem ligar, aparece como desligada; ligada, vale o último teste. */
    private function fabricaCalculos(): array
    {
        $v = app(FabricaSettings::class)->view();
        if (! $v['source']) {
            [$state, $label] = ['off', 'Não configurada'];
        } elseif (! $v['enabled']) {
            [$state, $label] = ['off', 'Desligada'];
        } else {
            [$state, $label] = self::byTest($v['lastTest']);
        }
        $usage = $v['usage'];
        $detail = "{$usage['computed24h']} cálculo(s) em 24 h".($usage['failed24h'] ? " · {$usage['failed24h']} com falha" : '').($usage['queued'] ? " · {$usage['queued']} na fila" : '');

        return self::item('fabrica-calculos', ...self::NAMES['fabrica-calculos'], state: $state, stateLabel: $label, detail: $detail, source: $v['source'], sourceLabel: $v['source'] === 'env' ? 'Servidor (FABRICA_CALCULOS_API_KEY)' : ($v['source'] === 'db' ? 'Painel' : 'Não configurada'), lastTest: $v['lastTest'], testable: (bool) $v['source'], toggle: $v['source'] ? ['enabled' => $v['enabled']] : null, reviewKey: null);
    }

    private function github(): array
    {
        $g = app(AiIntegrationsService::class)->github();
        if (! $g['configured']) {
            [$state, $label] = ['off', 'Não configurado'];
        } elseif (! $g['enabled']) {
            [$state, $label] = ['off', 'Desligado'];
        } else {
            [$state, $label] = self::byTest($g['lastTest']);
        }
        $repo = is_array($g['repository']) ? $g['repository'] : null;

        return self::item('github', ...self::NAMES['github'], state: $state, stateLabel: $label, detail: $repo ? trim(($repo['branch'] ?? '').(isset($repo['pending']) && $repo['pending'] ? " · {$repo['pending']} alteração(ões) pendente(s)" : '')) : null, source: $g['tokenSource'], sourceLabel: $g['tokenSource'] === 'env' ? 'Servidor (GITHUB_TOKEN)' : ($g['tokenSource'] === 'db' ? 'Painel' : 'Não configurado'), lastTest: $g['lastTest'], testable: $g['configured'], toggle: $g['configured'] ? ['enabled' => $g['enabled']] : null, reviewKey: null);
    }
}
