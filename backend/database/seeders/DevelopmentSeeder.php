<?php

namespace Database\Seeders;

use App\Core\Services\StorageService;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Checklist;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Document;
use App\Models\FinancialEntry;
use App\Models\GlobalSetting;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\PlatformMetricSnapshot;
use App\Models\Publication;
use App\Models\Subscription;
use App\Models\TaskList;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Activities\TaskTitle;
use App\Modules\Auth\AuthService;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * seed/development.ts: somente fora de produção. Os mesmos serviços, permissões e vínculos da aplicação real
 * sobre o seed demo, com portal do cliente, convidados, inativos, alertas, tarefas e PDF.
 * Perfil em DEV_DATA_PROFILE (rich, standard, empty). Marcador em GlobalSetting "development.seed": rodar de novo não altera nada.
 */
class DevelopmentSeeder extends Seeder
{
    private const DAY = 86400000;

    private const MARKER = 'development.seed';

    private const OFFICES = ['Silva & Associados', 'Oliveira Advocacia'];

    private const ALERTS = [
        ['PUBLICATION', 'Nova publicação recebida', 'Uma intimação aguarda revisão da equipe.', '/app/publications'],
        ['MOVEMENT', 'Andamento atualizado', 'O processo recebeu uma nova movimentação fictícia.', '/app/matters'],
        ['TASK', 'Revisão de documentos', 'Confira os documentos necessários para a audiência.', '/app/workspace'],
        ['CALENDAR', 'Audiência nesta semana', 'Revise o roteiro e confirme os participantes.', '/app/calendar'],
        ['FINANCIAL', 'Honorários próximos do vencimento', 'Há parcelas a receber nos próximos dias.', '/app/financial'],
        ['CUSTOMER_PORTAL', 'Documento compartilhado', 'O cliente recebeu acesso ao relatório do processo.', '/app/documents'],
        ['INTEGRATION', 'Importação de publicações concluída', 'Os dados fictícios estão disponíveis para tratamento.', '/app/publications'],
        ['OTHER', 'Relatório mensal disponível', 'Acompanhe a produtividade e o fluxo financeiro.', '/app/dashboards/overview'],
    ];

    private const TITLES = ['Revisar contrato de prestação de serviços', 'Preparar documentos para audiência', 'Enviar relatório ao cliente', 'Conferir prazo de contestação', 'Atualizar cálculo dos honorários', 'Agendar reunião de alinhamento'];

    private function log(string $line): void
    {
        $this->command?->getOutput()->writeln($line);
    }

    private static function guard(): void
    {
        $database = (string) config('database.connections.pgsql.database');
        if (in_array(config('app.env'), ['production', 'testing'], true) || str_ends_with($database, '_test')) {
            throw new RuntimeException('Seed de desenvolvimento permitido somente fora de produção e fora do banco de testes.');
        }
    }

    public function run(): void
    {
        self::guard();
        // `db:seed --database=admin` troca a conexão padrão: as etapas do escritório voltam a usar a conexão com RLS.
        $previous = DB::getDefaultConnection();
        DB::setDefaultConnection('pgsql');
        try {
            $this->seed();
        } finally {
            DB::setDefaultConnection($previous);
        }
    }

    private function seed(): void
    {
        $profile = in_array(config('orvya.dev_data_profile'), ['standard', 'empty'], true) ? config('orvya.dev_data_profile') : 'rich';
        $version = (int) (getenv('DEV_SEED_VERSION') ?: 1);
        $marker = GlobalSetting::admin()->where('key', self::MARKER)->first();
        if ($marker) {
            $previous = (array) $marker->value;
            if (($previous['version'] ?? null) === $version && ($previous['profile'] ?? null) === $profile) {
                $this->log('Dados fictícios já preparados; alterações locais preservadas.');

                return;
            }
            throw new RuntimeException('O perfil/versão do seed mudou. Recrie somente o volume de dados de desenvolvimento (docker volume rm orvya-php_pgdata) para aplicar o novo perfil.');
        }
        if ($profile === 'empty') {
            // Só catálogos globais (planos, feriados, tribunais): a instalação fica pendente em /install,
            // onde se cria o primeiro Super Admin e o escritório vinculado.
            $this->call(GlobalSeeder::class);
            GlobalSetting::admin()->create(['key' => self::MARKER, 'value' => ['version' => $version, 'profile' => $profile, 'seededAt' => Carbon::now()->toJSON(), 'counts' => new \stdClass]]);

            return;
        }
        $demo = new DemoSeeder;
        $demo->setContainer($this->container);
        if ($this->command) {
            $demo->setCommand($this->command);
        }
        $demo->rich = $profile === 'rich';
        $demo->__invoke();

        $now = (int) floor(microtime(true) * 1000);
        $at = static fn (float $days) => Carbon::createFromTimestampMsUTC((int) round($now + $days * self::DAY));
        $today = Carbon::parse(gmdate('Y-m-d', intdiv($now - 3 * 3600000, 1000)).'T00:00:00Z')->utc();
        $passwordHash = AuthService::hashPassword(DemoSeeder::password());
        // Sem Super Admin (servidor público com DEMO_SEED: a instalação segue pendente em /install), o cenário da
        // plataforma usa o coordenador do primeiro escritório como dono e autor.
        $admin = User::admin()->where('platformRole', 'SUPER_ADMIN')->orderBy('createdAt')->first()
            ?? User::admin()->where('email', 'coordenador@silva.demo')->firstOrFail();
        $storage = app(StorageService::class);

        foreach (self::OFFICES as $index => $name) {
            $tenant = Tenant::admin()->where('name', $name)->whereNull('deletedAt')->firstOrFail();
            $members = Membership::admin()->with('user')->where('tenantId', $tenant->id)->where('isCustomerPortal', false)->get();
            $owner = $members->first(fn ($m) => $m->profile === 'COORDINATOR' && $m->user->platformRole === 'NONE');
            $slug = $index === 0 ? 'silva' : 'oliveira';
            $main = MatterParty::admin()->where('tenantId', $tenant->id)->where('isMainClient', true)->where('isClient', true)->first();
            $client = $main ? Contact::admin()->find($main->contactId) : null;
            if ($client) {
                $user = User::upsertOne(['email' => "cliente@$slug.demo"], ['name' => $client->name, 'passwordHash' => $passwordHash, 'passwordChangedAt' => Carbon::now()], [], 'admin');
                UserPreference::upsertOne(['userId' => $user->id], AuthService::defaultPreferences($user->id), [], 'admin');
                Membership::upsertOne(['tenantId' => $tenant->id, 'userId' => $user->id], ['profile' => 'COLLABORATOR', 'isCustomerPortal' => true, 'contactId' => $client->id, 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()], [], 'admin');
                Movement::admin()->where('tenantId', $tenant->id)->where('matterId', $main->matterId)->update(['shareWithClient' => true]);
            }
            foreach ([['convidado', 'INVITED'], ['inativo', 'INACTIVE']] as [$key, $status]) {
                $user = User::upsertOne(['email' => "$key@$slug.demo"], ['name' => ($key === 'convidado' ? 'Camila Nogueira' : 'André Castro')." ($slug)", 'passwordHash' => $passwordHash, 'passwordChangedAt' => Carbon::now()], [], 'admin');
                UserPreference::upsertOne(['userId' => $user->id], AuthService::defaultPreferences($user->id), [], 'admin');
                Membership::upsertOne(['tenantId' => $tenant->id, 'userId' => $user->id], ['profile' => 'SUPERVISED_LAWYER', 'status' => $status, 'acceptedAt' => $status === 'INACTIVE' ? Carbon::now() : null, 'invitedById' => $owner->userId], [], 'admin');
            }
            $alerts = [];
            foreach ($members as $member) {
                for ($i = 0; $i < ($profile === 'rich' ? 32 : 8); $i++) {
                    [$category, $title, $body, $link] = self::ALERTS[$i % count(self::ALERTS)];
                    $alerts[] = ['tenantId' => $tenant->id, 'userId' => $member->userId, 'category' => $category, 'title' => $title, 'body' => $body, 'link' => $link, 'important' => $i % 5 === 0, 'readAt' => $i % 3 === 0 ? $at(-$i / 5) : null, 'createdAt' => $at(-$i / 3)];
                }
            }
            Alert::insertRows($alerts, 'admin');
            $list = TaskList::admin()->where('tenantId', $tenant->id)->where('ownerId', $owner->userId)->where('isDefault', true)->firstOrFail();
            for ($i = 0; $i < 12; $i++) {
                $offset = $i % 4 === 0 ? -2 : ($i % 4 === 3 ? 1 : 0);
                $activity = Activity::admin()->create(TaskTitle::registerTaskTitle($tenant->id, self::TITLES[$i % count(self::TITLES)], 'admin') + [
                    'tenantId' => $tenant->id, 'type' => 'TASK', 'status' => $i > 9 ? 'DONE' : 'OPEN', 'priority' => $i % 3,
                    'dueDate' => $today->copy()->addDays($offset), 'responsibleId' => $owner->userId, 'createdById' => $owner->userId, 'taskListId' => $list->id, 'matterId' => $main?->matterId,
                    'description' => 'Cenário fictício para testar edição, comentários, checklist, prioridades e conclusão.',
                    'completedAt' => $i > 9 ? Carbon::now() : null, 'completedById' => $i > 9 ? $owner->userId : null,
                ]);
                Checklist::admin()->create(['tenantId' => $tenant->id, 'activityId' => $activity->id, 'title' => 'Preparação', 'items' => [['id' => 'documentos', 'text' => 'Conferir documentos', 'done' => true], ['id' => 'revisao', 'text' => 'Revisar com o responsável', 'done' => false]]]);
                Comment::admin()->create(['tenantId' => $tenant->id, 'activityId' => $activity->id, 'authorId' => $owner->userId, 'kind' => 'MANUAL', 'text' => 'Documentos conferidos. Falta validar a versão final com a equipe.', 'mentions' => []]);
            }
            $body = self::pdf($tenant->name);
            $key = $storage->key($tenant->id, 'documents', 'relatorio-demonstrativo.pdf');
            $storage->put($key, $body, 'application/pdf');
            Document::admin()->create(['tenantId' => $tenant->id, 'kind' => 'FILE', 'description' => 'Relatório demonstrativo — PDF para download', 'storageKey' => $key, 'fileName' => 'relatorio-demonstrativo.pdf', 'mimeType' => 'application/pdf', 'sizeBytes' => strlen($body), 'responsibleId' => $owner->userId, 'createdById' => $owner->userId, 'matterId' => $main?->matterId, 'contactId' => $client?->id, 'shareWithClient' => true]);
            Tenant::admin()->where('id', $tenant->id)->toBase()->update(['storageUsedBytes' => DB::raw('"storageUsedBytes" + '.strlen($body))]);
            Tenant::admin()->findOrFail($tenant->id)->update(['practiceAreas' => ['Cível', 'Trabalhista', 'Consumidor'], 'phone' => '(11) 3000-2026', 'email' => "contato@$slug.demo"]);
        }

        $states = ['ACTIVE', 'ACTIVE', 'TRIAL', 'PAST_DUE', 'SUSPENDED', 'CANCELED'];
        $names = ['Almeida Direito Empresarial', 'Costa & Ramos Advogados', 'Prado Consultoria Jurídica', 'Menezes Advocacia', 'Barros e Teixeira', 'Ferreira Sociedade de Advogados'];
        $plans = Plan::admin()->with('prices')->whereIn('code', ['ESSENCIAL', 'PROFISSIONAL', 'BUSINESS', 'ENTERPRISE'])->orderBy('sortOrder')->get()->all();
        foreach ($states as $i => $status) {
            $plan = $plans[$i % count($plans)];
            $monthly = (float) $plan->prices->firstWhere('cycle', 'MONTHLY')->value;
            $tenant = Tenant::upsertOne(['slug' => 'dev-cenario-'.($i + 1)], [
                'name' => $names[$i], 'status' => $status, 'practiceAreas' => ['Cível'], 'createdAt' => $at(-180 + $i * 23),
                'trialEndsAt' => $status === 'TRIAL' ? $at(7) : null, 'suspendedAt' => $status === 'SUSPENDED' ? $at(-4) : null,
                'canceledAt' => $status === 'CANCELED' ? $at(-12) : null, 'ownerUserId' => $admin->id, 'internalNotes' => 'Cenário fictício de desenvolvimento.',
            ], [], 'admin');
            $subscription = Subscription::upsertOne(['tenantId' => $tenant->id], [
                'planId' => $plan->id, 'cycle' => 'MONTHLY', 'status' => $status, 'billingType' => ['PIX', 'BOLETO', 'CREDIT_CARD'][$i % 3],
                'currentPeriodStart' => $at(-15), 'currentPeriodEnd' => $at(15), 'createdAt' => $at(-180 + $i * 23), 'pastDueSince' => $status === 'PAST_DUE' ? $at(-8) : null,
            ], [], 'admin');
            for ($month = 0; $month < 6; $month++) {
                $paid = $month < 4 || $status === 'ACTIVE';
                $ref = "dev-{$tenant->id}-$month";
                PlatformInvoice::upsertOne(['externalReference' => $ref], [
                    'subscriptionId' => $subscription->id, 'tenantId' => $tenant->id, 'description' => "Mensalidade {$plan->name} — exemplo fictício",
                    'value' => number_format($monthly, 2, '.', ''), 'netValue' => number_format($monthly - 4, 2, '.', ''), 'status' => $paid ? 'RECEIVED' : ($month === 4 ? 'OVERDUE' : 'PENDING'),
                    'billingType' => 'PIX', 'dueDate' => $at(-150 + $month * 30), 'paidAt' => $paid ? $at(-149 + $month * 30) : null, 'createdAt' => $at(-160 + $month * 30),
                ], [], 'admin');
            }
        }
        $snapshots = [];
        for ($i = 0; $i < 180; $i++) {
            $snapshots[] = [
                'date' => $today->copy()->subDays(179 - $i), 'mrr' => (string) (4170 + $i * 24), 'payingTenants' => 3 + intdiv($i, 40), 'trialTenants' => 1 + ($i % 3), 'pastDueTenants' => 1, 'suspendedTenants' => 1,
                'canceledInDay' => $i % 43 === 0 ? 1 : 0, 'newTenants' => $i % 25 === 0 ? 1 : 0, 'newMrr' => $i % 25 === 0 ? '219' : '0', 'expansionMrr' => $i % 31 === 0 ? '200' : '0',
                'contractionMrr' => $i % 39 === 0 ? '100' : '0', 'churnedMrr' => $i % 43 === 0 ? '119' : '0', 'receivedValue' => (string) (200 + ($i % 9) * 110), 'overdueValue' => (string) (100 + ($i % 4) * 90),
                'byPlan' => ['PROFISSIONAL' => ['mrr' => '876', 'received' => '219', 'count' => 4], 'ENTERPRISE' => ['mrr' => (string) (3294 + $i * 24), 'received' => '1098', 'count' => 3]],
            ];
        }
        PlatformMetricSnapshot::insertRows($snapshots, 'admin', true);
        $actions = ['tenant.create', 'subscription.change-plan', 'billing.received-in-cash', 'user.update', 'feature.update'];
        $entities = ['Tenant', 'Subscription', 'PlatformInvoice', 'User', 'FeatureFlag'];
        AuditLog::insertRows(array_map(fn ($i) => ['actorId' => $admin->id, 'actorRole' => $admin->platformRole, 'action' => $actions[$i % 5], 'entity' => $entities[$i % 5], 'reason' => 'Exemplo fictício de desenvolvimento', 'createdAt' => $at(-$i / 3), 'requestId' => "dev-audit-$i"], range(0, 29)), 'admin');
        $counts = [
            'offices' => Tenant::admin()->count(), 'users' => User::admin()->count(), 'contacts' => Contact::admin()->count(), 'matters' => Matter::admin()->count(),
            'activities' => Activity::admin()->count(), 'consultations' => Consultation::admin()->count(), 'documents' => Document::admin()->count(),
            'financialEntries' => FinancialEntry::admin()->count(), 'publications' => Publication::admin()->count(), 'alerts' => Alert::admin()->count(),
        ];
        User::admin()->update(['welcomeOabPending' => false]);
        GlobalSetting::admin()->create(['key' => self::MARKER, 'value' => ['version' => $version, 'profile' => $profile, 'seededAt' => Carbon::now()->toJSON(), 'counts' => $counts]]);
        $this->log('Desenvolvimento preparado: '.json_encode($counts));
    }

    /** PDF fictício pelo serviço de documentos (buildPdf); sem o serviço no ar, um PDF mínimo equivalente. */
    private static function pdf(string $office): string
    {
        try {
            return Reports::buildPdf(['title' => 'Relatório demonstrativo do processo', 'office' => $office, 'subtitle' => 'Documento fictício para desenvolvimento', 'blocks' => [
                ['kind' => 'text', 'text' => 'Todos os nomes, valores e fatos deste arquivo são fictícios.'],
                ['kind' => 'heading', 'text' => 'Próximas providências'],
                ['kind' => 'text', 'text' => 'Conferência documental, análise da contestação e preparação da audiência.'],
            ]]);
        } catch (Throwable) {
            $lines = ['Relatorio demonstrativo do processo', $office, 'Todos os nomes, valores e fatos deste arquivo sao ficticios.'];
            $text = '';
            foreach ($lines as $n => $line) {
                $line = str_replace(['\\', '(', ')'], ['\\\\', '\\(', '\\)'], (string) iconv('UTF-8', 'ASCII//TRANSLIT', $line));
                $text .= 'BT /F1 '.($n === 0 ? 16 : 11).' Tf 56 '.(780 - $n * 24)." Td ($line) Tj ET\n";
            }
            $objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', '<< /Length '.strlen($text)." >>\nstream\n{$text}endstream", '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
            $pdf = "%PDF-1.4\n";
            $offsets = [];
            foreach ($objects as $n => $object) {
                $offsets[] = strlen($pdf);
                $pdf .= ($n + 1)." 0 obj\n$object\nendobj\n";
            }
            $xref = strlen($pdf);
            $pdf .= "xref\n0 ".(count($objects) + 1)."\n0000000000 65535 f \n";
            foreach ($offsets as $o) {
                $pdf .= sprintf("%010d 00000 n \n", $o);
            }

            return $pdf.'trailer << /Size '.(count($objects) + 1)." /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n";
        }
    }
}
