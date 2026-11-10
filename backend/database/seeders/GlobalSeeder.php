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
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;

/**
 * Seed global idempotente: órgãos, qualificações em pares, feriados nacionais 2024–2030, planos, flags e configurações.
 * Porta seed/global.ts e seed/courts.ts e roda sempre pela conexão administrativa.
 */
class GlobalSeeder extends Seeder
{
    private const GB = 1024 ** 3;

    /** Catálogo de demonstração (configurável pelo Super Admin). [código, nome, usuários, GB, processos monitorados, nomes publicação, mensal, anual] */
    private const PLANS = [
        ['LIGHT_1GB', 'Light', 1, 1, 40, 0, 0, 0],
        ['UP', 'Up', 2, 10, 150, 1, 249, 2508],
        ['SMART', 'Smart', 5, 20, 500, 3, 439, 4548],
        ['COMPANY', 'Company', 10, 30, 1000, 5, 769, 8268],
        ['VIP', 'VIP', 30, 50, 2000, 10, 1379, 14988],
        ['VIP_3K', 'VIP 3K', 30, 75, 3000, 15, 1989, 21468],
        ['VIP_5K', 'VIP 5K', 30, 100, 5000, 20, 2509, 27108],
        ['VIP_10K', 'VIP 10K', 30, 200, 10000, 30, 3439, 37141],
        ['VIP_20K', 'VIP 20K', 40, 200, 20000, 40, 5649, 61068],
        ['VIP_40K', 'VIP 40K', 50, 200, 40000, 45, 7859, 86763],
        ['VIP_45K', 'VIP 45K', 60, 500, 45000, 50, 10889, 120215],
        ['VIP_50K', 'VIP 50K', 70, 500, 50000, 60, 13549, 149581],
    ];

    private const AUDIENCE = [
        'LIGHT_1GB' => 'Para começar a organizar seu escritório',
        'UP' => 'Para advogados autônomos',
        'SMART' => 'Para escritórios em crescimento',
        'COMPANY' => 'Para escritórios estruturados',
        'VIP' => 'Para escritórios com grande volume',
    ];

    private const FLAGS = [
        ['kanban', 'Gestão kanban', true],
        ['workflows', 'Workflows (modelos de atividades)', true],
        ['onboarding', 'Checklists, coachmarks e dicas de onboarding', true],
        ['publications', 'Módulo de publicações', true],
        ['lawsuitSearch', 'Busca automática de processos (API Buscas)', true],
        ['customerPortal', 'Portal do cliente', true],
        ['whatsapp', 'Integração WhatsApp (requer provedor)', false],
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
            ['signup.trialPlanCode', 'VIP'],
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

        // O catálogo pertence à instalação; atualizações não recriam planos e preços removidos.
        $initialPlans = Plan::admin()->count() === 0 ? self::PLANS : [];
        $promoEndsAt = Carbon::parse('2026-12-01T03:00:00.000Z')->utc();
        foreach ($initialPlans as $i => [$code, $name, $users, $gb, $credits, $pubs, $monthly, $yearly]) {
            $features = ['signatures' => true, 'financial' => $monthly > 0, 'kanban' => true, 'workflows' => true, 'publications' => $pubs > 0, 'customerPortal' => $monthly > 0, 'billing' => true];
            $plan = Plan::upsertOne(['code' => $code], [
                'name' => $name, 'sortOrder' => $i, 'maxUsers' => $users, 'storageBytes' => $gb * self::GB, 'monitoredLawsuits' => $credits, 'publicationNames' => $pubs,
                'features' => $features, 'audience' => self::AUDIENCE[$code] ?? null,
                'highlightTag' => $code === 'SMART' ? 'Mais escolhido pelos escritórios' : null, 'isPublic' => true, 'trialDays' => 10,
            ], [], 'admin');
            if (PlanPrice::admin()->where('planId', $plan->id)->count() === 0) {
                $campaign = static fn (int $value, string $factor) => $value > 0 && Carbon::now()->lt($promoEndsAt)
                    ? ['promoValue' => bcmul((string) $value, $factor, 2), 'promoEndsAt' => $promoEndsAt] : [];
                PlanPrice::insertRows([
                    ['planId' => $plan->id, 'cycle' => 'MONTHLY', 'value' => (string) $monthly] + $campaign($monthly, '0.8'),
                    ['planId' => $plan->id, 'cycle' => 'YEARLY', 'value' => (string) $yearly] + $campaign($yearly, '0.5'),
                ], 'admin');
                if ($monthly > 0) {
                    PlanAddon::insertRows([
                        ['planId' => $plan->id, 'type' => 'EXTRA_USER', 'included' => 0, 'maxQuantity' => 20, 'unitPrice' => '59.00'],
                        ['planId' => $plan->id, 'type' => 'WHATSAPP_INTEGRATION', 'included' => 0, 'maxQuantity' => 1, 'unitPrice' => '99.00'],
                    ], 'admin');
                }
            }
        }

        foreach (self::FLAGS as [$key, $description, $enabled]) {
            FeatureFlag::upsertOne(['key' => $key], ['description' => $description, 'enabledGlobal' => $enabled], ['description' => $description], 'admin');
        }
        foreach (self::settings() as [$key, $value]) {
            GlobalSetting::upsertOne(['key' => $key], ['value' => $value], [], 'admin');
        }
        InstallationState::upsertOne(['id' => 1], [], [], 'admin');
    }
}
