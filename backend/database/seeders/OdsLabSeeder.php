<?php

namespace Database\Seeders;

use App\Core\Database\Db;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\Bill;
use App\Models\Checklist;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\ConsultationNote;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Folder;
use App\Models\GlobalSetting;
use App\Models\Honorary;
use App\Models\InstallationState;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\OfficeBillingSettings;
use App\Models\Publication;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;
use App\Modules\Tenants\TenantsService;
use Carbon\CarbonImmutable;
use Illuminate\Database\Seeder;
use Illuminate\Support\Str;
use RuntimeException;

/** Cenários fictícios independentes para a instalação de testes em ods.li. */
class OdsLabSeeder extends Seeder
{
    public const FIRST_OFFICE = 'Farol do Cerrado — Laboratório';

    private const SECOND_OFFICE = 'Linha de Maré — Laboratório';

    private const MARKER = 'ods.lab.cenarios.v1';

    // Cliente, tipo de contato, contraparte, área, assunto, contexto e próximo passo.
    private const FAROL = [
        ['Aurora das Veredas Energia', 'COMPANY', 'Oficina Sol Nascente', 'Contratos', 'Atraso na entrega de inversores', 'O lote entregue tem potência diferente da ficha aceita na compra.', 'Conferir laudo técnico e prazo de substituição'],
        ['Nara Vilar do Anil', 'PERSON', 'Estação Papiro Serviços', 'Trabalhista', 'Reconhecimento de jornada extraordinária', 'Mensagens de plantão divergem das marcações de ponto.', 'Separar registros de acesso e mensagens de plantão'],
        ['Cooperativa Vale de Barro', 'COMPANY', 'Rota dos Ipês Logística', 'Contratos', 'Revisão de multa por atraso de frete', 'A rota foi interrompida depois de uma alteração no ponto de retirada.', 'Conciliar ordens de coleta com os comprovantes'],
        ['Lia Montes de Açucena', 'PERSON', 'Clínica Prisma do Norte', 'Consumidor', 'Restituição de cobrança duplicada', 'O extrato traz dois débitos para o mesmo procedimento.', 'Vincular comprovantes e propor restituição'],
        ['Fábrica Trama de Buriti', 'COMPANY', 'Armazém Rio de Vidro', 'Imobiliário', 'Renovação da locação do galpão', 'O contrato termina no próximo trimestre e há benfeitorias pendentes.', 'Comparar cláusulas de renovação e vistoria'],
        ['Tomás Prado de Aruana', 'PERSON', 'Administradora Jardim Mineral', 'Imobiliário', 'Infiltração em unidade residencial', 'O vazamento reaparece após os reparos do condomínio.', 'Agendar vistoria com quesitos de origem do vazamento'],
        ['Olívia Lago de Murici', 'PERSON', 'Ateliê Retalho Solar', 'Trabalhista', 'Conferência das verbas rescisórias', 'A base de cálculo exclui parcelas variáveis do último trimestre.', 'Recalcular médias com os recibos mensais'],
        ['Casa Mirante de Argila', 'COMPANY', 'Distribuidora Vento de Canela', 'Contratos', 'Cobrança por encomenda cancelada', 'A matéria-prima foi reservada antes do aviso de cancelamento.', 'Identificar despesas comprovadas e itens reaproveitáveis'],
        ['Breno Paes de Macaúba', 'PERSON', 'Viagens Céu de Cobre', 'Consumidor', 'Cancelamento de pacote de viagem', 'A agência informou o cancelamento após o embarque do primeiro trecho.', 'Cruzar itinerário e comprovantes de despesas'],
        ['Coletivo Cartas da Semente', 'COMPANY', 'Galeria Horizonte de Linho', 'Contratos', 'Licença de uso de ilustrações', 'As imagens foram reutilizadas em material fora da campanha contratada.', 'Inventariar publicações e delimitar o uso autorizado'],
        ['Eva Reis de Aroeira', 'PERSON', 'Residencial Pátio das Nuvens', 'Imobiliário', 'Restituição de caução locatícia', 'A vistoria de saída não registra os reparos cobrados.', 'Cotejar fotos datadas e o termo de entrega'],
        ['Davi Sena de Babaçu', 'PERSON', 'Oficina Engrenagem Clara', 'Consumidor', 'Garantia de reparo em equipamento', 'O defeito voltou dentro do prazo de garantia do serviço.', 'Organizar ordens de serviço em ordem cronológica'],
    ];

    private const MARE = [
        ['Estúdio Maré de Papel', 'COMPANY', 'Editora Píer de Quartzo', 'Contratos', 'Prestação de contas de direitos autorais', 'O relatório omite as vendas em duas lojas digitais.', 'Conciliar relatórios de vendas por canal'],
        ['Iris Vale de Sargaço', 'PERSON', 'Terminal Enseada Sul', 'Trabalhista', 'Adicional por trabalho noturno', 'As escalas da madrugada não correspondem ao adicional pago.', 'Revisar cartões de ponto com as escalas do terminal'],
        ['Horta Duna Azul', 'COMPANY', 'Mercado Canal da Brisa', 'Contratos', 'Recuperação de crédito por entregas', 'Três remessas foram recebidas, mas só uma consta no contas a pagar.', 'Confirmar canhotos e listar as notas faltantes'],
        ['Caio Barros de Corais', 'PERSON', 'Conecta Praia Telecom', 'Consumidor', 'Cobrança após portabilidade de linha', 'A cobrança se repetiu após o encerramento confirmado no atendimento.', 'Anexar o protocolo e os extratos posteriores'],
        ['Bentevi Navegação Didática', 'COMPANY', 'Marina Concha Funda', 'Imobiliário', 'Reajuste de cessão de vaga náutica', 'O reajuste foi aplicado em intervalo inferior ao do contrato.', 'Reconstituir a série de pagamentos e reajustes'],
        ['Luna Pires de Restinga', 'PERSON', 'Condomínio Torre de Sal', 'Imobiliário', 'Impugnação de rateio extraordinário', 'A notificação não detalha os critérios aprovados em assembleia.', 'Solicitar ata e memória de cálculo das quotas'],
        ['Ravi Leme de Cambuci', 'PERSON', 'Hotel Bruma do Atlântico', 'Trabalhista', 'Diferenças de comissões de reservas', 'Reservas pagas por intermediários ficaram fora da folha.', 'Comparar planilha de reservas com recibos salariais'],
        ['Oficina Náutica Lua Rasa', 'COMPANY', 'Transportes Farol de Névoa', 'Contratos', 'Regresso por dano em transporte', 'O invólucro chegou avariado e foi recusado no recebimento.', 'Reunir fotos de expedição e termo de recusa'],
        ['Lívia Rosa de Tamarindo', 'PERSON', 'Armazém Vitrine das Ondas', 'Consumidor', 'Entrega de móveis fora das medidas', 'A montagem deixou as peças incompatíveis com o projeto aprovado.', 'Comparar medições do projeto e da montagem'],
        ['Associação Som de Mangue', 'COMPANY', 'Casa de Eventos Rede de Estrelas', 'Contratos', 'Rescisão de parceria cultural', 'A locação do espaço foi cancelada após início da divulgação.', 'Classificar gastos anteriores e posteriores à notificação'],
        ['Milo Andrade de Jatobá', 'PERSON', 'Imobiliária Ponte das Conchas', 'Imobiliário', 'Atraso na entrega de chaves', 'A data de disponibilidade mudou sem o aditivo contratual.', 'Documentar marcos do contrato e da entrega'],
        ['Noemi Teixeira de Caju', 'PERSON', 'Loja Estação das Marés', 'Consumidor', 'Troca de produto com vício recorrente', 'O item substituto apresentou o mesmo defeito após a entrega.', 'Consolidar laudos das duas unidades e protocolos'],
    ];

    public function run(): void
    {
        $installation = InstallationState::admin()->findOrFail(1);
        $owner = User::admin()->findOrFail($installation->firstSuperAdminId);
        $firstOffice = Tenant::admin()->findOrFail($installation->firstTenantId);
        if (config('orvya.app_url') !== 'https://ods.li' || $firstOffice->name !== self::FIRST_OFFICE) {
            throw new RuntimeException('Este seed é exclusivo da instalação de testes em ods.li.');
        }

        $now = CarbonImmutable::now();
        $passwordHash = AuthService::hashPassword(Str::password(36));
        foreach ([self::FAROL, self::MARE] as $officeIndex => $stories) {
            Db::adminTx(function () use ($officeIndex, $stories, $firstOffice, $owner, $now, $passwordHash): void {
                $marker = self::MARKER.'.'.$officeIndex;
                Db::admin()->selectOne('SELECT pg_advisory_xact_lock(hashtext(?))', [$marker]);
                if (GlobalSetting::admin()->where('key', $marker)->exists()) {
                    $this->command?->info('Cenários já carregados para o escritório '.($officeIndex + 1).'.');

                    return;
                }

                $office = $officeIndex === 0 ? $firstOffice : app(TenantsService::class)->create([
                    'name' => self::SECOND_OFFICE,
                    'planCode' => 'INTERNO',
                    'complimentary' => true,
                    'owner' => ['userId' => $owner->id],
                ]);
                $members = $this->createMembers($office, $officeIndex, $passwordHash, $now);
                $this->seedOffice($office, $owner, $members, $officeIndex, $stories, $now);
                GlobalSetting::admin()->create(['key' => $marker, 'value' => ['tenantId' => $office->id, 'scenarios' => count($stories)]]);
                $this->command?->info($office->name.' — '.count($stories).' cenários carregados.');
            });
        }
    }

    private function createMembers(Tenant $office, int $index, string $passwordHash, CarbonImmutable $now): array
    {
        $names = $index === 0
            ? ['Samira Chaves de Cedro', 'Daniel Rocha de Pequi', 'Tainá Lobo de Angico']
            : ['Maya Salles de Salina', 'Ícaro Lopes de Carnaúba', 'Celina Porto de Murta'];
        $profiles = ['AUTONOMOUS_LAWYER', 'SUPERVISED_LAWYER', 'COLLABORATOR'];
        $members = [];
        foreach ($names as $i => $name) {
            $user = User::admin()->create([
                'name' => $name, 'email' => Str::slug($name).'.'.$index.'@orvya-ods.test',
                'passwordHash' => $passwordHash, 'passwordChangedAt' => $now,
            ]);
            UserPreference::admin()->create(AuthService::defaultPreferences($user->id));
            Membership::admin()->create([
                'tenantId' => $office->id, 'userId' => $user->id, 'profile' => $profiles[$i],
                'status' => 'ACTIVE', 'acceptedAt' => $now, 'canAccessFinancial' => $i === 0,
                'canAccessHonoraries' => $i === 0,
            ]);
            $members[] = $user;
        }

        return $members;
    }

    private function seedOffice(Tenant $office, User $owner, array $members, int $officeIndex, array $stories, CarbonImmutable $now): void
    {
        $tenant = ['tenantId' => $office->id];
        $created = $tenant + ['createdById' => $owner->id];
        [$city, $state, $courtCode, $region] = $officeIndex === 0
            ? ['Goiânia', 'GO', 'TJGO', '09']
            : ['Recife', 'PE', 'TJPE', '17'];
        $court = Court::admin()->where('code', $courtCode)->firstOrFail();
        $laborCourt = Court::admin()->where('code', $officeIndex === 0 ? 'TRT-18' : 'TRT-6')->first();
        $teams = [];
        $folders = [];
        $lists = [];
        $templates = [];
        foreach (['Contencioso', 'Consultivo'] as $i => $name) {
            $team = Team::admin()->create($tenant + ['name' => $name]);
            foreach ([$owner, $members[$i], $members[2]] as $member) {
                TeamMember::admin()->create($tenant + ['teamId' => $team->id, 'userId' => $member->id]);
            }
            $teams[] = $team;
        }
        foreach (['Contratos', 'Trabalhista', 'Consumidor', 'Imobiliário'] as $i => $area) {
            $folders[$area] = Folder::admin()->create($tenant + ['name' => $area, 'number' => (string) (210 + $i)]);
        }
        foreach ([$owner, ...$members] as $member) {
            $lists[$member->id] = TaskList::admin()->create($tenant + ['ownerId' => $member->id, 'name' => 'Triagem e acompanhamento']);
        }
        foreach ([
            'Memória da reunião de triagem' => '<p>Registro da reunião com {{cliente.nome}} sobre {{processo.titulo}}.</p><p>Conferir os documentos recebidos e anotar as próximas providências.</p>',
            'Relatório de conferência documental' => '<p>Assunto: {{processo.titulo}}.</p><p>Listar os documentos validados, as pendências e o responsável pela revisão.</p>',
            'Pauta de composição amigável' => '<p>Interessado: {{cliente.nome}}.</p><p>Registrar os pontos em discussão, as propostas e o prazo de retorno.</p>',
        ] as $title => $html) {
            $templates[] = DocumentTemplate::admin()->create($tenant + ['title' => $title, 'contentHtml' => $html, 'authorId' => $owner->id]);
        }
        $account = FinancialAccount::admin()->create($tenant + [
            'name' => 'Conta de operações fictícias', 'kind' => 'CHECKING', 'startDate' => $now->subMonths(8),
            'openingBalance' => $officeIndex === 0 ? '12480.00' : '9380.00',
        ]);
        $income = FinancialCategory::admin()->create($tenant + ['name' => 'Receitas de consultoria e contencioso', 'color' => '#26805C']);
        $expense = FinancialCategory::admin()->create($tenant + ['name' => 'Custas e apoio técnico', 'color' => '#B55B39']);

        foreach ($stories as $i => [$client, $kind, $opponent, $area, $subject, $context, $next]) {
            $responsible = $members[$i % 2];
            $number = $i + $officeIndex * count($stories) + 1;
            $before = $now->subDays(18 + $i * 7)->setTime(14, 0);
            $due = $now->addDays(($i % 9) * 2 - 6)->setTime(17, 0);
            $lawsuit = $i % 5 !== 4;
            $closed = $i % 6 === 5;
            $team = $teams[$i % 2];
            $client = $this->createContact($created, $client, $kind, $city, $state, true);
            $opponent = $this->createContact($created, $opponent, 'COMPANY', $city, $state, false);
            $cnj = null;
            if ($lawsuit) {
                $courtSystem = $area === 'Trabalhista' ? '5' : '8';
                $courtRegion = $area === 'Trabalhista' ? ($officeIndex === 0 ? '18' : '06') : $region;
                $serial = (string) (9894000 + $number);
                $year = $before->format('Y');
                $origin = '9999';
                $check = Validators::cnjCheckDigits($serial, $year, $courtSystem, $courtRegion, $origin);
                $cnj = $serial.$check.$year.$courtSystem.$courtRegion.$origin;
            }
            $matter = Matter::admin()->create($created + [
                'title' => $subject, 'subject' => $area, 'folderId' => $folders[$area]->id,
                'type' => $lawsuit ? 'LAWSUIT' : 'CASE', 'status' => $closed ? 'CLOSED' : 'ACTIVE',
                'cnjNumber' => $cnj, 'courtId' => $lawsuit ? ($area === 'Trabalhista' ? $laborCourt?->id : $court->id) : null,
                'instance' => $lawsuit ? 'FIRST' : null, 'distributedAt' => $lawsuit ? $before : null,
                'courtForum' => $lawsuit ? "Foro de $city" : null,
                'notes' => '<p>'.$context.'</p><p>Registro de teste com partes e eventos fictícios.</p>',
                'claimValue' => 3600 + $number * 1325, 'isImportant' => $i % 4 === 0,
                'visibility' => match ($i % 6) {
                    2 => 'TEAM', 3 => 'PRIVATE', default => 'PUBLIC'
                },
                'teamId' => $i % 6 === 2 ? $team->id : null,
                'responsibleTeamId' => $i % 4 === 2 ? $team->id : null,
                'responsibleId' => $i % 4 === 2 ? null : $responsible->id,
                'lastMovementAt' => $before->addDays(12), 'closedAt' => $closed ? $before->addDays(14) : null,
                'createdAt' => $before,
            ]);
            foreach ([$client, $opponent] as $j => $party) {
                MatterParty::admin()->create($tenant + [
                    'matterId' => $matter->id, 'contactId' => $party->id, 'pole' => $j === 0 ? 'ACTIVE' : 'PASSIVE',
                    'isClient' => $j === 0, 'isMainClient' => $j === 0,
                ]);
            }
            foreach ([$context, 'A equipe separou os documentos de origem e preparou a cronologia.', $closed ? 'Foi formalizado o encerramento do dossiê.' : 'Providência seguinte: '.$next.'.'] as $j => $movement) {
                Movement::admin()->create($created + [
                    'matterId' => $matter->id, 'source' => 'MANUAL', 'occurredAt' => $before->addDays($j * 6),
                    'contentHtml' => '<p>'.$movement.'</p>', 'responsibleId' => $responsible->id,
                ]);
            }

            $consultation = $this->createConsultation($created, $responsible, $client, $matter->id, $subject, $context, $next, $before, $closed);
            if ($i % 3 === 0) {
                $this->createConsultation($created, $responsible, $client, null, 'Orientação preventiva — '.$client->name,
                    'O cliente solicitou orientação antes de formalizar um novo contrato.', 'Registrar as condições negociadas por escrito', $before->addDays(2), false);
            }
            $base = $created + [
                'matterId' => $matter->id, 'consultationId' => $consultation->id, 'responsibleId' => $responsible->id,
            ];
            $this->createActivities($base, $tenant, $owner, $members[2], $lists[$responsible->id], $next, $before, $due, $i, $closed);
            $template = $templates[$i % count($templates)];
            Document::admin()->create($base + [
                'contactId' => $client->id, 'kind' => 'STANDARD', 'description' => $template->title.' — '.$subject,
                'templateId' => $template->id, 'createdAt' => $before->addDays(2), 'shareWithClient' => $i % 4 === 0 && $matter->visibility === 'PUBLIC',
                'contentHtml' => strtr($template->contentHtml, ['{{cliente.nome}}' => e($client->name), '{{processo.titulo}}' => e($subject)]).'<p>'.e($context).'</p>',
            ]);
            Document::admin()->create($base + [
                'contactId' => $client->id, 'kind' => 'STANDARD', 'description' => 'Registro de evidências — '.$subject,
                'contentHtml' => '<p>'.e($context).'</p><ul><li>'.e($next).'</li><li>Conferir a data e a origem de cada comprovante.</li></ul>',
                'createdAt' => $before->addDays(5),
            ]);

            $this->createFinancialRecords($base, $client, $opponent, $account, $income, $expense, $subject, $before, $due, $number);
            if ($cnj !== null) {
                foreach (['RECEIVED', $i % 4 === 0 ? 'REJECTED' : 'ASSIGNED'] as $j => $status) {
                    $published = $now->subDays(1 + $i + $j * 8)->setTime(11, 0);
                    Publication::admin()->create($tenant + [
                        'source' => 'IMPORT', 'publishedAt' => $published, 'journal' => "Diário fictício — $state",
                        'content' => 'Publicação de teste. Processo '.Validators::formatCnj($cnj).'. '.$subject.'. '.$next.'.',
                        'cnjNumber' => $cnj, 'status' => $status, 'matterId' => $status === 'ASSIGNED' ? $matter->id : null,
                        'treatedById' => $j === 0 ? null : $owner->id, 'treatedAt' => $j === 0 ? null : $published->addHours(2),
                    ]);
                }
            }
        }
    }

    private function createContact(array $created, string $name, string $kind, string $city, string $state, bool $isClient): Contact
    {
        return Contact::admin()->create($created + [
            'name' => $name, 'kind' => $kind, 'isClient' => $isClient,
            'origin' => $isClient ? 'Indicação' : null, 'comments' => 'Contato fictício para validação do sistema.',
            'emails' => [['type' => $kind === 'COMPANY' ? 'BUSINESS' : 'PERSONAL', 'address' => Str::slug($name).'@orvya-ods.test']],
            'addresses' => [['type' => $kind === 'COMPANY' ? 'BUSINESS' : 'PERSONAL', 'street' => 'Alameda da Amostra',
                'number' => '120', 'district' => 'Centro', 'city' => $city, 'state' => $state, 'country' => 'Brasil']],
        ]);
    }

    private function createConsultation(array $created, User $responsible, Contact $client, ?string $matterId, string $subject, string $context, string $next, CarbonImmutable $before, bool $closed): Consultation
    {
        $consultation = Consultation::admin()->create($created + [
            'subject' => $subject, 'status' => $closed ? 'CLOSED' : 'ACTIVE', 'matterId' => $matterId,
            'responsibleId' => $responsible->id, 'clientIds' => [$client->id], 'createdAt' => $before,
            'lastNoteAt' => $before->addDays(4), 'closedAt' => $closed ? $before->addDays(7) : null,
        ]);
        foreach ([$context, $next] as $i => $note) {
            ConsultationNote::admin()->create([
                'tenantId' => $created['tenantId'], 'consultationId' => $consultation->id, 'authorId' => $responsible->id,
                'contentHtml' => '<p>'.e($note).'</p>', 'occurredAt' => $before->addDays(4 * $i),
            ]);
        }

        return $consultation;
    }

    private function createActivities(array $base, array $tenant, User $owner, User $participant, TaskList $list, string $next, CarbonImmutable $before, CarbonImmutable $due, int $i, bool $closed): void
    {
        $taskStatus = $closed || $i % 4 === 0 ? 'DONE' : 'OPEN';
        $task = Activity::admin()->create($base + [
            'title' => $next, 'type' => 'TASK', 'taskListId' => $list->id, 'status' => $taskStatus,
            'completedAt' => $taskStatus === 'DONE' ? $before->addDays(5) : null,
            'completedById' => $taskStatus === 'DONE' ? $base['responsibleId'] : null, 'dueDate' => $due,
            'priority' => 1 + $i % 3, 'externalEmails' => [], 'createdAt' => $before,
        ]);
        ActivityParticipant::admin()->create($tenant + ['activityId' => $task->id, 'userId' => $participant->id]);
        Checklist::admin()->create($tenant + [
            'activityId' => $task->id, 'title' => 'Conferência do dossiê',
            'items' => [
                ['id' => (string) Str::uuid(), 'text' => 'Conferir os documentos de origem', 'done' => true],
                ['id' => (string) Str::uuid(), 'text' => 'Registrar a conclusão na ficha', 'done' => $taskStatus === 'DONE'],
            ],
        ]);
        Comment::admin()->create($tenant + [
            'activityId' => $task->id, 'authorId' => $owner->id, 'kind' => 'MANUAL',
            'text' => 'Preferir a versão com data e assinatura no dossiê.', 'mentions' => [],
            'createdAt' => $before->addDay(),
        ]);
        $eventType = $i % 2 === 0 ? 'HEARING' : 'EVENT';
        $eventDate = $closed ? $before->addDays(9) : $due->addDays(3);
        Activity::admin()->create($base + [
            'type' => $eventType, 'title' => $eventType === 'HEARING' ? 'Sessão de conciliação simulada' : 'Reunião de acompanhamento',
            'status' => $closed ? 'DONE' : 'OPEN', 'startAt' => $eventDate, 'endAt' => $eventDate->addMinutes(50),
            'dueDate' => $eventDate, 'modality' => 'PRESENCIAL', 'location' => 'Sala de simulação',
            'completedAt' => $closed ? $eventDate->addMinutes(50) : null, 'completedById' => $closed ? $base['responsibleId'] : null,
            'externalEmails' => [], 'createdAt' => $before,
        ]);
        Activity::admin()->create($base + [
            'type' => 'DEADLINE', 'title' => 'Apresentar parecer ou manifestação',
            'status' => $closed ? 'CANCELED' : 'OPEN', 'dueDate' => $due->addDays(4), 'allDay' => true,
            'completionResult' => $closed ? 'O dossiê foi encerrado antes deste prazo.' : null,
            'priority' => 2, 'externalEmails' => [], 'createdAt' => $before->addDay(),
        ]);
        Activity::admin()->create($base + [
            'type' => 'RECORD', 'title' => 'Triagem inicial do dossiê',
            'description' => '<p>Documentos registrados e próximos passos definidos com a equipe.</p>',
            'externalEmails' => [], 'createdAt' => $before,
        ]);
    }

    private function createFinancialRecords(array $base, Contact $client, Contact $opponent, FinancialAccount $account, FinancialCategory $income, FinancialCategory $expense, string $subject, CarbonImmutable $before, CarbonImmutable $due, int $number): void
    {
        $honoraryValue = 850 + $number * 110;
        $expenseValue = 95 + $number * 12;
        $paid = $number % 3 === 0;
        $billingBase = [
            'tenantId' => $base['tenantId'], 'matterId' => $base['matterId'], 'consultationId' => $base['consultationId'],
            'responsibleId' => $base['responsibleId'], 'clientId' => $client->id,
        ];
        $honorary = Honorary::admin()->create($billingBase + [
            'kind' => 'FIXED', 'description' => 'Primeira etapa — '.$subject, 'value' => $honoraryValue,
            'dueDate' => $due, 'status' => 'TO_BILL', 'createdAt' => $before,
        ]);
        if ($number % 4 === 0) {
            Honorary::admin()->create($billingBase + [
                'kind' => 'SUCCESS_PERCENTAGE', 'description' => 'Parcela de êxito contratual',
                'successPct' => '12.50', 'status' => 'PENDING_SUCCESS', 'alertOnClose' => true, 'createdAt' => $before,
            ]);
        }
        $reimbursement = Expense::admin()->create($billingBase + [
            'kind' => 'CLIENT_EXPENSE', 'description' => 'Conferência técnica e cópias do dossiê',
            'date' => $before->addDays(3), 'value' => $expenseValue, 'status' => 'TO_REIMBURSE', 'attachmentKeys' => [],
        ]);
        $entryBase = [
            'tenantId' => $base['tenantId'], 'matterId' => $base['matterId'], 'createdById' => $base['createdById'],
            'accountId' => $account->id, 'kind' => 'STANDALONE',
        ];
        FinancialEntry::admin()->create($entryBase + [
            'direction' => 'IN', 'categoryId' => $income->id, 'counterpartId' => $client->id,
            'description' => 'Receita de triagem — '.$subject, 'value' => 220 + $number * 25, 'settled' => $paid,
            'dueDate' => $paid ? $before->addDays(6) : $due, 'settledAt' => $paid ? $before->addDays(6) : null,
            'createdAt' => $before,
        ]);
        FinancialEntry::admin()->create($entryBase + [
            'direction' => 'OUT', 'categoryId' => $expense->id, 'counterpartId' => $opponent->id,
            'description' => 'Custo de instrução — '.$subject, 'value' => $expenseValue,
            'settled' => true, 'dueDate' => $before->addDays(3), 'settledAt' => $before->addDays(3), 'createdAt' => $before,
        ]);
        if ($number % 3 === 1) {
            $this->createBill($entryBase, $client, $income, $honorary, $reimbursement, $honoraryValue, $expenseValue, $before, $due, $number);
        }
    }

    private function createBill(array $entryBase, Contact $client, FinancialCategory $income, Honorary $honorary, Expense $reimbursement, int $fee, int $expense, CarbonImmutable $before, CarbonImmutable $due, int $scenario): void
    {
        $tenantId = $entryBase['tenantId'];
        $settings = OfficeBillingSettings::admin()->where('tenantId', $tenantId)->lockForUpdate()->firstOrFail();
        $number = $settings->nextInvoiceNumber;
        $settings->increment('nextInvoiceNumber');
        $paid = $scenario % 2 === 1;
        $issueDate = $before->addDays(7);
        $dueDate = $paid ? $issueDate->addDays(10) : $due;
        $gross = number_format($fee + $expense, 2, '.', '');
        $bill = Bill::admin()->create([
            'tenantId' => $tenantId, 'number' => $number, 'clientId' => $client->id,
            'issueDate' => $issueDate, 'dueDate' => $dueDate, 'grossValue' => $gross, 'netValue' => $gross,
            'taxes' => ['taxableBase' => number_format($fee, 2, '.', ''), 'expensesTotal' => number_format($expense, 2, '.', ''),
                'totalRetained' => '0.00', 'simplesNacional' => false, 'items' => []],
            'status' => $paid ? 'PAID' : 'OPEN', 'paidAt' => $paid ? $dueDate : null, 'createdAt' => $issueDate,
            'notes' => 'Fatura fictícia, sem cobrança externa.',
        ]);
        $honorary->update(['billId' => $bill->id, 'status' => $paid ? 'RECEIVED' : 'BILLED', 'receivedValue' => $paid ? $fee : null]);
        $reimbursement->update(['billId' => $bill->id, 'status' => $paid ? 'REIMBURSED' : 'BILLED']);
        $entry = FinancialEntry::admin()->create(array_replace($entryBase, [
            'kind' => 'HONORARY', 'direction' => 'IN', 'categoryId' => $income->id, 'counterpartId' => $client->id,
            'description' => "Fatura nº $number — ".$client->name, 'value' => $gross,
            'settled' => $paid, 'dueDate' => $dueDate, 'settledAt' => $paid ? $dueDate : null,
            'billId' => $bill->id, 'createdAt' => $issueDate,
        ]));
        $bill->update(['entryId' => $entry->id]);
    }
}
