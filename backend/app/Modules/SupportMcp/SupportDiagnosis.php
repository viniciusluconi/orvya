<?php

namespace App\Modules\SupportMcp;

use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Modules\Email\EmailAdminService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;

/** Verificação geral da conta: cada problema sai com a solução que o assistente pode aplicar ou ensinar. */
class SupportDiagnosis
{
    private const LIMIT_LABELS = ['users' => ['maxUsers', 'usuários'], 'monitoredLawsuits' => ['monitoredLawsuits', 'processos monitorados'], 'publicationNames' => ['publicationNames', 'nomes de publicações']];

    /** @var list<array{problema: string, solucao: string}> */
    private array $problems = [];

    /** @var list<string> */
    private array $notChecked = [];

    public function __construct(private AppAsPerson $app, private PlanLimitsService $limits) {}

    /** @return array<string, mixed> */
    public function run(SupportPerson $person): array
    {
        $this->problems = [];
        $this->notChecked = [];
        $member = $person->member();

        $this->checkAccess($person);
        $this->checkOffice($member->tenant, $member->isAdmin);
        $this->checkLimits($member->tenantId);
        if ($member->isAdmin) {
            $this->checkInvoices($member->tenantId);
            $this->checkInvites($person);
        }
        $this->checkSearches($person);
        $this->checkPublicationNames($person);
        $this->checkOdsign($person);
        $this->checkChargeAccounts($person);

        return [
            'escritorio' => $member->tenant->name,
            'problemas' => $this->problems === [] ? 'nenhum encontrado nas verificações' : $this->problems,
            'nao_verificado' => $this->notChecked,
        ];
    }

    private function found(string $problem, string $solution): void
    {
        $this->problems[] = ['problema' => $problem, 'solucao' => $solution];
    }

    private function read(SupportPerson $person, string $label, string $path): mixed
    {
        try {
            return $this->app->call($person, 'GET', $path);
        } catch (SupportToolDenied $e) {
            $this->notChecked[] = "$label: {$e->getMessage()}";

            return null;
        }
    }

    private function checkAccess(SupportPerson $person): void
    {
        $user = $person->user;
        if ($user->lockedUntil?->isFuture()) {
            $this->found('O login está bloqueado por muitas tentativas.', 'corrigir_acesso com desbloquear_login.');
        }
        if (EmailAdminService::selfStatus($user->email)['blocked']) {
            $this->found('Os e-mails do Orvya para esta pessoa voltaram e o envio foi suspenso.', 'Confirme que a caixa de entrada funciona e use corrigir_acesso com liberar_emails.');
        }
        $failed = OutboundMessage::admin()->where('to', $user->email)->where('status', 'FAILED')->where('createdAt', '>=', Carbon::now()->subDays(7))->count();
        if ($failed > 0) {
            $this->found("$failed e-mails para esta pessoa falharam nos últimos 7 dias.", 'Confira com ela o endereço e a caixa de entrada e reenvie o que faltou, como o convite ou a redefinição de senha.');
        }
    }

    private function checkOffice(Tenant $tenant, bool $isAdmin): void
    {
        $how = $isAdmin ? 'Veja as opções em cobranca_do_plano e alterar_assinatura.' : 'Um administrador do escritório precisa regularizar.';
        if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt?->isPast() || $tenant->suspendedReason === 'TRIAL_EXPIRED') {
            $this->found('O teste grátis terminou e o escritório está em somente leitura.', "Contratar em Configurações › Plano de uso ou estender o teste, se ainda não foi estendido. $how");
        } elseif (in_array($tenant->status, ['SUSPENDED', 'CANCELED'], true)) {
            $this->found('O escritório está '.SupportTools::OFFICE_STATUS[$tenant->status].'.', $how);
        } elseif ($tenant->status === 'PAST_DUE') {
            $this->found('Há pagamento atrasado do plano.', $how);
        }
    }

    private function checkLimits(string $tenantId): void
    {
        $summary = $this->limits->summary($tenantId);
        foreach (self::LIMIT_LABELS as $usage => [$limit, $label]) {
            if ($summary['usage'][$usage] >= $summary['limits'][$limit]) {
                $this->found("O limite de $label do plano foi atingido: {$summary['usage'][$usage]} de {$summary['limits'][$limit]}.", 'Liberar vagas que não são mais usadas ou mudar de plano.');
            }
        }
        if ($summary['usage']['suspendedMonitorings'] > 0) {
            $this->found("{$summary['usage']['suspendedMonitorings']} monitoramentos estão suspensos por passarem do limite do plano.", 'Desligar monitoramentos que não são mais necessários ou mudar de plano.');
        }
    }

    private function checkInvoices(string $tenantId): void
    {
        $overdue = PlatformInvoice::admin()->where('tenantId', $tenantId)->where('status', 'OVERDUE')->orderBy('dueDate')->limit(5)->get();
        foreach ($overdue as $invoice) {
            $this->found("A fatura {$invoice->id}, de R$ ".number_format((float) (string) $invoice->value, 2, ',', '.').", venceu em {$invoice->dueDate->format('d/m/Y')}.", 'Se a pessoa já pagou, cobranca_do_plano com conferir_pagamento. Se não, gere o Pix ou o boleto.');
        }
    }

    private function checkInvites(SupportPerson $person): void
    {
        foreach ($this->read($person, 'Convites', 'office/members') ?? [] as $member) {
            if ($member['status'] === 'INVITED') {
                $this->found("O convite de {$member['name']} ({$member['email']}) ainda não foi aceito.", "executar_no_app com reenviar_convite_de_usuario e id {$member['id']}. O link anterior deixa de valer.");
            }
        }
    }

    private function checkSearches(SupportPerson $person): void
    {
        $failed = array_filter($this->read($person, 'Buscas de processos', 'lawsuit-monitors')['items'] ?? [], static fn (array $search) => $search['status'] === 'FAILED');
        foreach (array_slice($failed, 0, 5) as $search) {
            $target = $search['cnjNumber'] ?? trim('OAB '.($search['oabNumber'] ?? '').'/'.($search['oabUf'] ?? ''), ' /');
            $this->found("A busca de processos por $target falhou: ".($search['errorMessage'] ?? 'sem detalhe').'.', "executar_no_app com repetir_busca_de_processos e id {$search['id']}.");
        }
    }

    private function checkPublicationNames(SupportPerson $person): void
    {
        foreach ($this->read($person, 'Nomes de publicações', 'publication-searches')['items'] ?? [] as $search) {
            if ($search['isActive'] && ! empty($search['lastError'])) {
                $this->found("A busca de publicações por {$search['name']} está com erro: {$search['lastError']}.", 'O Orvya tenta de novo sozinho. Confira se o nome e a OAB estão certos em Publicações › Configurar publicações.');
            }
        }
    }

    private function checkOdsign(SupportPerson $person): void
    {
        $connection = $this->read($person, 'Conexão com o ODSign', 'odsign/connection');
        if ($connection && $connection['status'] !== null && ! $connection['connected']) {
            $this->found('A conexão com o ODSign não está funcionando: '.($connection['reason'] ?? $connection['statusLabel'] ?? 'sem detalhe').'.', 'executar_no_app com testar_conexao_odsign. Se continuar, um administrador reconecta em Configurações › Integrações › ODSign.');
        }
    }

    private function checkChargeAccounts(SupportPerson $person): void
    {
        foreach ($this->read($person, 'Contas de cobrança', 'financial/accounts') ?? [] as $account) {
            if (! empty($account['chargeProvider']) && $account['chargeStatus'] !== 'ACTIVE') {
                $this->found("A conta {$account['name']} está com o credenciamento de cobrança pendente ou com falha.", "Consulte conexao_de_cobranca com id {$account['id']} e use executar_no_app com verificar_avisos_de_pagamento.");
            }
        }
    }
}
