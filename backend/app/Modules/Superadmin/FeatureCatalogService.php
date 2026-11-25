<?php

namespace App\Modules\Superadmin;

use App\Core\Errors\Errors;
use App\Core\Services\FeatureAccess;
use App\Models\FeatureFlag;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Tenant;
use Illuminate\Support\Carbon;

/**
 * Catálogo de funcionalidades (Super Admin › Funcionalidades), no lugar da antiga lista de feature flags.
 *
 * Mostra o que o aplicativo faz hoje, com a mesma regra de /auth/me e das APIs (FeatureAccess):
 * - funcionalidades por chave (FeatureFlag): exceção do escritório; sem exceção, a chave global e, para os módulos
 *   vendidos por plano (FeatureAccess::PLAN_MODULES), o plano do escritório, que pode tirá-los (Planos › Funções);
 * - direitos do plano (Plan.features): valem para o plano do escritório e mudam em Planos.
 * Habilitar uma funcionalidade não concede acesso: as permissões por perfil continuam valendo.
 */
class FeatureCatalogService
{
    /**
     * @var array<string, array{label: string, description: string, control: 'flag'|'plan', enforcement: 'server'|'interface'|'none', where: string, reviewKey: ?string, default?: bool}>
     */
    public const CATALOG = [
        'lawsuitSearch' => ['label' => 'Busca automática de processos', 'description' => 'Busca e monitoramento automático de processos pela API de buscas judiciais.', 'control' => 'flag', 'enforcement' => 'server', 'where' => 'bloqueada na API de processos e de monitoramento, e escondida na interface', 'reviewKey' => 'monitoramento'],
        'publications' => ['label' => 'Publicações', 'description' => 'Recebimento e tratamento de publicações (DJEN e lista diária).', 'control' => 'flag', 'enforcement' => 'interface', 'where' => 'o menu e os contadores somem; a API de publicações continua respondendo', 'reviewKey' => 'monitoramento'],
        'workflows' => ['label' => 'Workflows', 'description' => 'Modelos de atividades encadeadas aplicados a processos e publicações.', 'control' => 'flag', 'enforcement' => 'interface', 'where' => 'a aba e as opções de workflow somem; a API continua respondendo', 'reviewKey' => 'rotina'],
        'onboarding' => ['label' => 'Onboarding', 'description' => 'Checklists, coachmarks e dicas para novos usuários.', 'control' => 'flag', 'enforcement' => 'interface', 'where' => 'as dicas deixam de aparecer', 'reviewKey' => 'acesso'],
        'odsign' => ['label' => 'ODSign (assinatura eletrônica)', 'description' => 'Envio de envelopes para assinatura pela conta ODSign do escritório, acompanhamento, downloads e vínculos com contatos e processos.', 'control' => 'flag', 'enforcement' => 'server', 'where' => 'o menu ODSign some e a API do módulo responde 403; os webhooks continuam sendo recebidos', 'reviewKey' => null],
        'rgpsCalculations' => ['label' => 'Cálculos previdenciários (RGPS)', 'description' => 'Nova tela inicial de Cálculos com Utilidades, RGPS Benefícios, RGPS Atrasados e Meus cálculos, feitos pela API da Fábrica de Cálculos do TRF3. Nasce desligada.', 'control' => 'flag', 'enforcement' => 'server', 'where' => 'a tela inicial volta à lista de cálculos de atualização e a API dos cálculos previdenciários responde 403', 'reviewKey' => 'calculos'],
        'aiAnalysis' => ['label' => 'Análise com IA', 'description' => 'Resumo e prazo sugerido das publicações, resumo do processo, andamento explicado ao cliente, leitura e revisão de documentos, minuta de peças e jurisprudência pesquisada em sites oficiais, pela chave de API da Anthropic. Também precisa estar ligada em Integrações › IA dos escritórios e, no escritório, por um administrador. Nasce desligada.', 'control' => 'flag', 'enforcement' => 'server', 'where' => 'os botões de análise somem e a API da análise responde 403', 'reviewKey' => null],
        'aiAnalysisOpenAi' => ['label' => 'Modelos da OpenAI na análise com IA', 'description' => 'Permite que as tarefas da análise com IA escolhidas com um modelo da OpenAI (Integrações › IA dos escritórios) atendam o escritório, pela chave de API de Integrações › OpenAI. Sem ela, ou com a integração desligada ou sem chave, essas tarefas usam o Claude Opus 5.5 pela Anthropic. Nasce desligada.', 'control' => 'flag', 'enforcement' => 'server', 'where' => 'as análises do escritório seguem pela Anthropic, sem enviar dados à OpenAI', 'reviewKey' => null],
        'aiCredits' => ['label' => 'Créditos da análise com IA', 'description' => 'Cobrança da análise com IA por créditos: franquia mensal do plano, créditos da avaliação, pacotes avulsos pagos por Pix, boleto ou cartão e débito por tarefa, com devolução quando a análise falha. Custos, franquias e pacotes ficam em Integrações › IA dos escritórios › Créditos. Nasce desligada: sem ela, a análise segue só com os tetos diários.', 'control' => 'flag', 'enforcement' => 'server', 'where' => 'a análise não debita créditos e as telas de saldo e compra somem', 'reviewKey' => null],
        'customerPortal' => ['label' => 'Portal do cliente', 'description' => 'Acesso dos clientes do escritório aos próprios processos e documentos.', 'control' => 'flag', 'enforcement' => 'none', 'where' => 'a chave não é consultada hoje: o portal segue o convite de cada contato', 'reviewKey' => 'portal'],
        'financial' => ['label' => 'Financeiro completo', 'description' => 'Fluxo de caixa, contas e relatórios financeiros além de lançamentos e honorários.', 'control' => 'plan', 'enforcement' => 'interface', 'where' => 'sem o direito, as abas avançadas mostram o convite para mudar de plano', 'reviewKey' => 'financeiro'],
        'calculations' => ['label' => 'Cálculos jurídicos', 'description' => 'Cálculos de atualização com índices econômicos.', 'control' => 'plan', 'enforcement' => 'server', 'where' => 'bloqueada na API de cálculos quando o plano marca como não incluída', 'reviewKey' => 'calculos', 'default' => true],
        'documents' => ['label' => 'Documentos dos cálculos', 'description' => 'Geração de documentos a partir dos cálculos.', 'control' => 'plan', 'enforcement' => 'server', 'where' => 'bloqueada na API de cálculos quando o plano marca como não incluída', 'reviewKey' => 'calculos', 'default' => true],
        'billing' => ['label' => 'Faturamento do escritório', 'description' => 'Honorários, despesas e cobranças aos clientes do escritório.', 'control' => 'plan', 'enforcement' => 'none', 'where' => 'o campo existe nos planos, mas não é consultado hoje', 'reviewKey' => 'financeiro'],
    ];

    /**
     * Plano sem marcação recebe o padrão da funcionalidade.
     *
     * @param  list<array{code: string, name: string, included: ?bool}>  $plans
     * @return list<array{code: string, name: string, included: bool}>
     */
    private static function withDefault(array $plans, bool $default): array
    {
        return array_map(static fn ($p) => ['included' => $p['included'] ?? $default] + $p, $plans);
    }

    private static function iso(mixed $at): ?string
    {
        return $at ? Carbon::parse($at)->utc()->format('Y-m-d\TH:i:s.v\Z') : null;
    }

    /** @return array{items: list<array<string, mixed>>, unknown: list<array<string, mixed>>, plansTotal: int} */
    public function catalog(): array
    {
        $flags = FeatureFlag::admin()->get()->keyBy('key');
        $plans = Plan::admin()->orderBy('name')->get(['code', 'name', 'features', 'isPublic']);
        $tenantIds = $flags->flatMap(static fn ($f) => array_keys(is_array($f->tenantOverrides) ? $f->tenantOverrides : []))->unique()->values()->all();
        $names = Tenant::admin()->whereIn('id', $tenantIds)->pluck('name', 'id');
        $items = [];
        foreach (self::CATALOG as $key => $def) {
            $flag = $flags->get($key);
            $planList = $plans->map(static function ($p) use ($key) {
                $features = (array) ($p->features ?? []);

                return ['code' => $p->code, 'name' => $p->name, 'included' => array_key_exists($key, $features) ? (bool) $features[$key] : null];
            })->values()->all();
            $excluded = array_values(array_filter($planList, static fn ($p) => $p['included'] === false));
            if ($def['control'] === 'flag') {
                $overrides = is_array($flag?->tenantOverrides) ? $flag->tenantOverrides : [];
                $byPlan = in_array($key, FeatureAccess::PLAN_MODULES, true);
                $global = $flag ? 'a chave global ('.($flag->enabledGlobal ? 'ligada' : 'desligada').')' : 'a chave global (sem chave cadastrada, ligada)';
                if ($byPlan) {
                    $rule = 'Exceção do escritório; sem exceção, '.$global.' e o plano do escritório, que pode tirá-la (sem marcação, fica incluída). Efeito: '.$def['where'].'.';
                    if ($excluded) {
                        $rule .= ' Fora do(s) plano(s) '.implode(', ', array_column($excluded, 'name')).'.';
                    }
                } else {
                    $rule = $flag
                        ? 'Exceção do escritório; sem exceção, o padrão global ('.($flag->enabledGlobal ? 'ligada' : 'desligada').'). Efeito: '.$def['where'].'.'
                        : 'Sem chave cadastrada: o aplicativo trata como ligada.';
                    if ($excluded) {
                        $rule .= ' Atenção: '.count($excluded).' plano(s) marcam esta funcionalidade como não incluída ('.implode(', ', array_column($excluded, 'name')).'), mas o plano não entra nesta decisão.';
                    }
                }
                $items[] = [
                    'key' => $key, 'label' => $def['label'], 'description' => $def['description'], 'rule' => $rule, 'control' => 'flag', 'enforcement' => $def['enforcement'],
                    'enabledGlobal' => $flag ? (bool) $flag->enabledGlobal : null,
                    'plans' => $byPlan ? self::withDefault($planList, true) : $planList,
                    'overrides' => array_values(array_map(static fn ($id) => ['tenantId' => (string) $id, 'tenantName' => (string) ($names[$id] ?? $id), 'enabled' => (bool) $overrides[$id]], array_keys($overrides))),
                    'updatedAt' => self::iso($flag?->updatedAt), 'reviewKey' => $def['reviewKey'],
                ];
            } else {
                $default = $def['default'] ?? false;
                $rule = 'Direito do plano do escritório ('.($default ? 'sem marcação no plano, fica incluída' : 'sem marcação no plano, fica não incluída').'). Efeito: '.$def['where'].'.';
                $items[] = [
                    'key' => $key, 'label' => $def['label'], 'description' => $def['description'], 'rule' => $rule, 'control' => 'plan', 'enforcement' => $def['enforcement'],
                    'enabledGlobal' => null, 'plans' => self::withDefault($planList, $default),
                    'overrides' => [], 'updatedAt' => null, 'reviewKey' => $def['reviewKey'],
                ];
            }
        }
        $unknown = $flags->reject(static fn ($f, $k) => isset(self::CATALOG[$k]))->map(static fn ($f) => [
            'key' => $f->key, 'description' => $f->description, 'enabledGlobal' => (bool) $f->enabledGlobal, 'overrides' => count(is_array($f->tenantOverrides) ? $f->tenantOverrides : []),
        ])->values()->all();

        return ['items' => $items, 'unknown' => $unknown, 'plansTotal' => $plans->count()];
    }

    /**
     * Funcionalidades efetivas de um escritório, com a origem de cada decisão (mesma resolução do aplicativo).
     *
     * @return list<array<string, mixed>>
     */
    public function forTenant(string $tenantId): array
    {
        $tenant = Tenant::admin()->find($tenantId) ?? throw Errors::notFound('Escritório não encontrado.', 'TENANT_NOT_FOUND');
        $plan = Subscription::admin()->with('plan:id,code,name,features')->where('tenantId', $tenant->id)->first()?->plan;
        $planFeatures = (array) ($plan?->features ?? []);
        $flags = FeatureFlag::admin()->get()->keyBy('key');
        $out = [];
        foreach (self::CATALOG as $key => $def) {
            if ($def['control'] === 'flag') {
                $flag = $flags->get($key);
                $overrides = is_array($flag?->tenantOverrides) ? $flag->tenantOverrides : [];
                $has = array_key_exists($tenant->id, $overrides);
                $enabled = FeatureAccess::resolve($key, $flag, $tenant->id, $planFeatures);
                // Origem: a exceção; senão, a chave global desligada; senão, o plano que tira o módulo; senão, o padrão.
                $source = $has ? 'tenant' : (($flag && ! $flag->enabledGlobal) || $enabled ? ($flag ? 'global' : 'default') : 'plan');
                $out[] = ['key' => $key, 'label' => $def['label'], 'enabled' => $enabled, 'source' => $source, 'planName' => $source === 'plan' ? $plan?->name : null, 'override' => $has ? (bool) $overrides[$tenant->id] : null, 'overridable' => $flag !== null];
            } else {
                $defined = array_key_exists($key, $planFeatures);
                $out[] = ['key' => $key, 'label' => $def['label'], 'enabled' => $defined ? (bool) $planFeatures[$key] : ($def['default'] ?? false), 'source' => $defined ? 'plan' : 'default', 'planName' => $plan?->name, 'override' => null, 'overridable' => false];
            }
        }

        return $out;
    }
}
