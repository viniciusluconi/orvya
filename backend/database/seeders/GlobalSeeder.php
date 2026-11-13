<?php

namespace Database\Seeders;

use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Models\Court;
use App\Models\FeatureFlag;
use App\Models\GlobalSetting;
use App\Models\Holiday;
use App\Models\InstallationState;
use App\Models\Plan;
use App\Models\PlanAddon;
use App\Models\PlanPrice;
use App\Models\StakeholderRole;
use App\Modules\Plans\CommercialOffer;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;

/**
 * Seed global idempotente: órgãos, qualificações em pares, feriados nacionais 2024–2030, planos, flags e configurações.
 * Porta seed/global.ts e seed/courts.ts e roda sempre pela conexão administrativa.
 */
class GlobalSeeder extends Seeder
{
    private const GB = 1024 ** 3;

    /** Fim da Black November 2026 (30/11, 23h59 de Brasília): validade das promoções publicadas em orvya.net/planos. */
    private const BLACK_NOVEMBER_END = '2026-12-01T03:00:00.000Z';

    private const FEATURES = ['kanban' => true, 'onboarding' => true, 'calculations' => true, 'publications' => true, 'lawsuitSearch' => true, 'customerPortal' => true];

    /**
     * Catálogo inicial de todo banco novo (configurável depois pelo Super Admin): os planos publicados em orvya.net/planos
     * e o plano Interno, fora do catálogo público, do primeiro escritório (limites, recursos e preços do antigo VIP 3K).
     * Assinatura digital e WhatsApp foram descontinuados e não entram nos recursos. Preços: [ciclo => [tabela, promoção]].
     */
    private const PLANS = [
        [
            'code' => 'ESSENCIAL', 'name' => 'Essencial', 'audience' => 'Para advogados autônomos e profissionais que estão começando.', 'highlightTag' => null,
            'isPublic' => true, 'trialDays' => 7, 'maxUsers' => 1, 'storageGb' => 5, 'monitoredLawsuits' => 150, 'publicationNames' => 1,
            'features' => self::FEATURES + ['billing' => true, 'financial' => true],
            'prices' => ['MONTHLY' => ['119.00', '95.20'], 'YEARLY' => ['1428.00', '714.00']], 'addons' => [],
        ],
        [
            'code' => 'PROFISSIONAL', 'name' => 'Profissional', 'audience' => 'Para profissionais e pequenos escritórios que precisam de mais recursos.', 'highlightTag' => 'MAIS ESCOLHIDO',
            'isPublic' => true, 'trialDays' => 7, 'maxUsers' => 3, 'storageGb' => 10, 'monitoredLawsuits' => 400, 'publicationNames' => 2,
            'features' => self::FEATURES,
            'prices' => ['MONTHLY' => ['219.00', '175.20'], 'YEARLY' => ['2628.00', '1314.00']], 'addons' => [],
        ],
        [
            'code' => 'BUSINESS', 'name' => 'Business', 'audience' => 'Para escritórios em crescimento, com equipes e operações mais complexas.', 'highlightTag' => null,
            'isPublic' => true, 'trialDays' => 7, 'maxUsers' => 10, 'storageGb' => 15, 'monitoredLawsuits' => 1500, 'publicationNames' => 5,
            'features' => self::FEATURES,
            'prices' => ['MONTHLY' => ['419.00', '335.20'], 'YEARLY' => ['5028.00', '2514.00']], 'addons' => [],
        ],
        [
            'code' => 'ENTERPRISE', 'name' => 'Enterprise', 'audience' => 'Para grandes escritórios e operações jurídicas de maior porte.', 'highlightTag' => null,
            'isPublic' => true, 'trialDays' => 7, 'maxUsers' => 20, 'storageGb' => 30, 'monitoredLawsuits' => 3000, 'publicationNames' => 10,
            'features' => self::FEATURES,
            'prices' => ['MONTHLY' => ['1098.00', '878.40'], 'YEARLY' => ['13176.00', '6588.00']], 'addons' => [],
        ],
        [
            'code' => 'INTERNO', 'name' => 'Interno', 'audience' => null, 'highlightTag' => null,
            'isPublic' => false, 'trialDays' => 10, 'maxUsers' => 30, 'storageGb' => 75, 'monitoredLawsuits' => 3000, 'publicationNames' => 15,
            'features' => ['financial' => true, 'kanban' => true, 'workflows' => true, 'publications' => true, 'customerPortal' => true, 'billing' => true],
            'prices' => ['MONTHLY' => ['1989.00', null], 'YEARLY' => ['21468.00', null]],
            'addons' => [['type' => 'EXTRA_USER', 'included' => 0, 'maxQuantity' => 20, 'unitPrice' => '59.00']],
        ],
    ];

    private const FLAGS = [
        ['kanban', 'Gestão kanban', true],
        ['workflows', 'Workflows (modelos de atividades)', true],
        ['onboarding', 'Checklists, coachmarks e dicas de onboarding', true],
        ['publications', 'Módulo de publicações', true],
        ['lawsuitSearch', 'Busca automática de processos (API Buscas)', true],
        ['customerPortal', 'Portal do cliente', true],
    ];

    private const TRT_UF = [1 => 'RJ', 2 => 'SP', 3 => 'MG', 4 => 'RS', 5 => 'BA', 6 => 'PE', 7 => 'CE', 8 => 'PA', 9 => 'PR', 10 => 'DF', 11 => 'AM', 12 => 'SC', 13 => 'PB', 14 => 'RO', 15 => 'SP', 16 => 'MA', 17 => 'ES', 18 => 'GO', 19 => 'AL', 20 => 'SE', 21 => 'RN', 22 => 'PI', 23 => 'MT', 24 => 'MS'];

    private const TRF_UF = [1 => 'DF', 2 => 'RJ', 3 => 'SP', 4 => 'RS', 5 => 'PE', 6 => 'MG'];

    /** @return list<array{code: string, name: string, kind: string, uf?: string}> Órgãos/tribunais (220). */
    public static function courts(): array
    {
        $list = [
            ['code' => 'STF', 'name' => 'Supremo Tribunal Federal', 'kind' => 'SUPERIOR'],
            ['code' => 'STJ', 'name' => 'Superior Tribunal de Justiça', 'kind' => 'SUPERIOR'],
            ['code' => 'TST', 'name' => 'Tribunal Superior do Trabalho', 'kind' => 'SUPERIOR'],
            ['code' => 'TSE', 'name' => 'Tribunal Superior Eleitoral', 'kind' => 'SUPERIOR'],
            ['code' => 'STM', 'name' => 'Superior Tribunal Militar', 'kind' => 'SUPERIOR'],
        ];
        foreach (Enums::UFS as $uf) {
            $list[] = ['code' => "TJ$uf", 'name' => "Tribunal de Justiça - $uf", 'kind' => 'JUSTICA_ESTADUAL', 'uf' => $uf];
        }
        foreach (self::TRF_UF as $n => $uf) {
            $list[] = ['code' => "TRF$n", 'name' => "Tribunal Regional Federal da {$n}ª Região", 'kind' => 'FEDERAL', 'uf' => $uf];
        }
        foreach (Enums::UFS as $uf) {
            $list[] = ['code' => "JF$uf", 'name' => "Justiça Federal - Seção Judiciária $uf", 'kind' => 'FEDERAL', 'uf' => $uf];
        }
        foreach (self::TRT_UF as $n => $uf) {
            $list[] = ['code' => "TRT$n", 'name' => "Tribunal Regional do Trabalho da {$n}ª Região", 'kind' => 'TRABALHO', 'uf' => $uf];
        }
        foreach (Enums::UFS as $uf) {
            $list[] = ['code' => "TRE$uf", 'name' => "Tribunal Regional Eleitoral - $uf", 'kind' => 'ELEITORAL', 'uf' => $uf];
        }
        foreach (['MG', 'RS', 'SP'] as $uf) {
            $list[] = ['code' => "TJM$uf", 'name' => "Tribunal de Justiça Militar - $uf", 'kind' => 'MILITAR', 'uf' => $uf];
        }
        foreach (Enums::UFS as $uf) {
            $list[] = ['code' => "MP$uf", 'name' => "Ministério Público - $uf", 'kind' => 'MP', 'uf' => $uf];
        }
        $list[] = ['code' => 'MPF', 'name' => 'Ministério Público Federal', 'kind' => 'MP'];
        $list[] = ['code' => 'MPT', 'name' => 'Ministério Público do Trabalho', 'kind' => 'MP'];
        $list[] = ['code' => 'TCU', 'name' => 'Tribunal de Contas da União', 'kind' => 'TRIBUNAL_CONTAS'];
        foreach (Enums::UFS as $uf) {
            $list[] = ['code' => "TCE$uf", 'name' => "Tribunal de Contas do Estado - $uf", 'kind' => 'TRIBUNAL_CONTAS', 'uf' => $uf];
        }
        $list[] = ['code' => 'TCMSP', 'name' => 'Tribunal de Contas do Município de São Paulo', 'kind' => 'TRIBUNAL_CONTAS', 'uf' => 'SP'];
        $list[] = ['code' => 'TCMRJ', 'name' => 'Tribunal de Contas do Município do Rio de Janeiro', 'kind' => 'TRIBUNAL_CONTAS', 'uf' => 'RJ'];
        foreach (Enums::UFS as $uf) {
            $list[] = ['code' => "SEFAZ$uf", 'name' => "Secretaria da Fazenda - $uf", 'kind' => 'FAZENDA', 'uf' => $uf];
        }
        array_push($list,
            ['code' => 'INSS', 'name' => 'Instituto Nacional do Seguro Social', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'RFB', 'name' => 'Receita Federal do Brasil', 'kind' => 'FAZENDA'],
            ['code' => 'CARF', 'name' => 'Conselho Administrativo de Recursos Fiscais', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'PGFN', 'name' => 'Procuradoria-Geral da Fazenda Nacional', 'kind' => 'FAZENDA'],
            ['code' => 'PROCON', 'name' => 'Procon', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'CADE', 'name' => 'Conselho Administrativo de Defesa Econômica', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'ANATEL', 'name' => 'Agência Nacional de Telecomunicações', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'ANS', 'name' => 'Agência Nacional de Saúde Suplementar', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'ANEEL', 'name' => 'Agência Nacional de Energia Elétrica', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'INPI', 'name' => 'Instituto Nacional da Propriedade Industrial', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'CNJ', 'name' => 'Conselho Nacional de Justiça', 'kind' => 'ADMINISTRATIVO'],
            ['code' => 'JUCESP', 'name' => 'Junta Comercial do Estado de São Paulo', 'kind' => 'ADMINISTRATIVO', 'uf' => 'SP'],
            ['code' => 'DETRANSP', 'name' => 'Departamento Estadual de Trânsito - SP', 'kind' => 'ADMINISTRATIVO', 'uf' => 'SP'],
            ['code' => 'TURMAREC', 'name' => 'Turma Recursal dos Juizados Especiais', 'kind' => 'JUSTICA_ESTADUAL'],
            ['code' => 'JEF', 'name' => 'Juizado Especial Federal', 'kind' => 'FEDERAL'],
        );

        return $list;
    }

    private static function settings(): array
    {
        return [
            ['signup.enabled', false],
            ['signup.trialPlanCode', CommercialOffer::DEFAULT_TRIAL_PLAN_CODE],
            ['support.links', ['helpCenter' => 'https://ajuda.orvya.com.br', 'suggestions' => 'https://ideias.orvya.com.br', 'videos' => []]],
            ['billing.dunning', ['reminderDays' => [1, 5], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60]],
            ['billing.general', ['prorationEnabled' => true, 'defaultBillingType' => 'PIX', 'fine' => 2, 'interest' => 1]],
        ];
    }

    public function run(): void
    {
        foreach (self::courts() as $court) {
            Court::upsertOne(
                ['code' => $court['code']],
                ['name' => $court['name'], 'kind' => $court['kind'], 'uf' => $court['uf'] ?? null],
                ['name' => $court['name'], 'kind' => $court['kind'], 'uf' => $court['uf'] ?? null],
                'admin',
            );
        }

        if (StakeholderRole::admin()->whereNull('tenantId')->count() === 0) {
            foreach (Matters::MATTER_ROLE_PAIRS as [$active, $passive]) {
                $a = StakeholderRole::admin()->create(['name' => $active]);
                $p = StakeholderRole::admin()->create(['name' => $passive, 'oppositeId' => $a->id]);
                $a->update(['oppositeId' => $p->id]);
            }
            StakeholderRole::admin()->create(['name' => 'Juiz']);
        }

        if (Holiday::admin()->whereNull('tenantId')->count() === 0) {
            $rows = [];
            for ($year = 2024; $year <= 2030; $year++) {
                foreach (Dates::nationalHolidays($year) as $holiday) {
                    $rows[] = ['date' => Dates::parseISODate($holiday['date']), 'name' => $holiday['name'], 'scope' => 'NACIONAL'];
                }
            }
            Holiday::insertRows($rows, 'admin');
        }

        // O catálogo pertence à instalação: só o banco sem planos recebe o inicial; atualizações não recriam planos e preços removidos.
        if (Plan::admin()->count() === 0) {
            self::createPlans();
        }

        foreach (self::FLAGS as [$key, $description, $enabled]) {
            FeatureFlag::upsertOne(['key' => $key], ['description' => $description, 'enabledGlobal' => $enabled], ['description' => $description], 'admin');
        }
        foreach (self::settings() as [$key, $value]) {
            GlobalSetting::upsertOne(['key' => $key], ['value' => $value], [], 'admin');
        }
        InstallationState::upsertOne(['id' => 1], [], [], 'admin');
    }

    /** Cria, pela conexão administrativa, os planos do catálogo inicial cujo código ainda não existe, com preços e add-ons. */
    public static function createPlans(): void
    {
        foreach (self::PLANS as $i => $p) {
            if (Plan::admin()->where('code', $p['code'])->exists()) {
                continue;
            }
            $plan = Plan::upsertOne(['code' => $p['code']], [
                'name' => $p['name'], 'audience' => $p['audience'], 'highlightTag' => $p['highlightTag'], 'isPublic' => $p['isPublic'], 'sortOrder' => $i,
                'trialDays' => $p['trialDays'], 'maxUsers' => $p['maxUsers'], 'storageBytes' => $p['storageGb'] * self::GB,
                'monitoredLawsuits' => $p['monitoredLawsuits'], 'publicationNames' => $p['publicationNames'], 'features' => $p['features'],
            ], [], 'admin');
            $prices = [];
            foreach ($p['prices'] as $cycle => [$value, $promo]) {
                $prices[] = ['planId' => $plan->id, 'cycle' => $cycle, 'value' => $value, 'promoValue' => $promo, 'promoEndsAt' => $promo === null ? null : Carbon::parse(self::BLACK_NOVEMBER_END)];
            }
            PlanPrice::insertRows($prices, 'admin');
            if ($p['addons'] !== []) {
                PlanAddon::insertRows(array_map(static fn (array $a) => ['planId' => $plan->id] + $a, $p['addons']), 'admin');
            }
        }
    }
}
