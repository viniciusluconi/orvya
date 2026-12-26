<?php

namespace App\Modules\SupportMcp;

use App\Core\Services\RateLimitService;
use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Modules\Office\MembersService;
use App\Modules\Tenants\PlanLimitsService;

/** Conta, acesso da própria pessoa e usuários do escritório, pelas mesmas rotas e serviços das telas. */
class AtendeAccount
{
    private const OFFICE_FIELDS = ['nome' => 'name', 'documento' => 'document', 'oab' => 'oabNumber', 'email' => 'email', 'telefone' => 'phone', 'site' => 'website'];

    /** Os campos que a tela do escritório manda de volta: o que faltar aqui seria apagado. */
    private const OFFICE_BODY = ['name', 'document', 'oabNumber', 'ccm', 'email', 'phone', 'website', 'address', 'practiceAreas'];

    public const PROFILES = ['colaborador' => 'COLLABORATOR', 'advogado_supervisionado' => 'SUPERVISED_LAWYER', 'advogado_com_autonomia' => 'AUTONOMOUS_LAWYER', 'coordenador' => 'COORDINATOR'];

    /** Permissões do usuário: o dado da ferramenta e o campo do app. */
    private const FLAGS = ['administrador' => 'isAdmin', 'acessa_financeiro' => 'canAccessFinancial', 'acessa_honorarios' => 'canAccessHonoraries'];

    public const USER_ACTIONS = ['convidar', 'enviar_link', 'mudar_perfil', 'bloquear', 'desbloquear', 'excluir'];

    private const INVITES_PER_HOUR = 3;

    public function __construct(private SupportTools $support, private RateLimitService $rate, private PlanLimitsService $limits) {}

    /** @return array<string, mixed> */
    public function summary(AtendeCall $call): array
    {
        $summary = $this->support->run('resumo_da_conta', ['cliente' => $call->person->user->id, 'escritorio' => $call->person->membership?->tenantId]);
        $office = $summary['escritorio_da_conversa'] ?? null;
        if (! is_array($office)) {
            return $summary;
        }
        if (! $call->person->membership->isAdmin) {
            // Limites, uso e assinatura são da administração, como em Configurações › Plano de uso.
            unset($office['limites'], $office['uso']);

            return ['escritorio_da_conversa' => $office] + $summary;
        }
        try {
            $office['assinatura'] = AtendePlan::subscriptionView($call->get('subscription')['subscription']);
        } catch (SupportToolDenied) {
            $office['assinatura'] = 'não foi possível consultar agora';
        }

        return ['escritorio_da_conversa' => $office] + $summary;
    }

    /** @return array<string, mixed> */
    public function passwordLink(AtendeCall $call): array
    {
        return $this->access($call, 'enviar_redefinicao_de_senha') + ['orientacao' => 'O link chega no e-mail de login. Se não chegar em alguns minutos, peça para conferir o spam.'];
    }

    /** @return array<string, mixed>|AtendeStep */
    public function fixAccess(AtendeCall $call): array|AtendeStep
    {
        $action = $call->choice('acao', ['desbloquear_login', 'liberar_emails', 'reenviar_meu_convite', 'encerrar_todas_as_sessoes']);
        if ($action !== 'encerrar_todas_as_sessoes') {
            return $this->access($call, $action);
        }

        return new AtendeStep(['acao' => 'encerrar todas as sessões da pessoa', 'efeito' => 'Ela sai do Orvya em todos os navegadores e celulares e precisa entrar de novo.'], fn () => $this->access($call, $action));
    }

    /** @return array<string, mixed> */
    private function access(AtendeCall $call, string $action): array
    {
        return $this->support->run('corrigir_acesso', ['cliente' => $call->person->user->id, 'acao' => $action]);
    }

    public function updateOffice(AtendeCall $call): AtendeStep
    {
        $call->admin();
        $office = $call->get('office');
        $body = array_filter(array_intersect_key($office, array_flip(self::OFFICE_BODY)), static fn ($value) => $value !== null);
        $changes = [];
        foreach (self::OFFICE_FIELDS as $field => $column) {
            if (! $call->has($field) || $call->text($field) === ($office[$column] ?? null)) {
                continue;
            }
            $body[$column] = $call->text($field);
            $changes[$field] = ['de' => $office[$column] ?? 'em branco', 'para' => $body[$column]];
        }
        if ($changes === []) {
            throw new SupportToolDenied('Informe ao menos um dado diferente do atual: '.implode(', ', array_keys(self::OFFICE_FIELDS)).'.');
        }
        if (isset($changes['documento']) && ! Validators::isValidCpfCnpj($body['document'])) {
            throw new SupportToolDenied('O CPF ou CNPJ informado não é válido.');
        }

        return new AtendeStep(
            ['escritorio' => $office['name'], 'mudancas' => $changes, 'observacao' => 'O e-mail de login de cada pessoa não muda.'],
            static function () use ($call, $body): array {
                $call->send('PUT', 'office', $body);

                return ['feito' => true];
            },
            $body,
        );
    }

    /** @return array<string, mixed> */
    public function users(AtendeCall $call): array
    {
        $tenantId = $call->admin()->tenantId;
        $summary = $this->limits->summary($tenantId);

        return [
            'usuarios' => array_map(self::userView(...), $call->get('office/members', ['q' => $call->text('busca')])),
            'vagas_do_plano' => $summary['limits']['maxUsers'],
            'vagas_em_uso' => $summary['usage']['users'],
        ];
    }

    /**
     * @param  array<string, mixed>  $member
     * @return array<string, mixed>
     */
    private static function userView(array $member): array
    {
        return [
            'id' => $member['id'], 'nome' => $member['name'], 'email' => $member['email'],
            'perfil' => Enums::ACCESS_PROFILE_LABEL[$member['profile']] ?? $member['profile'],
            'administrador' => $member['isAdmin'], 'acessa_financeiro' => $member['canAccessFinancial'], 'acessa_honorarios' => $member['canAccessHonoraries'],
            'situacao' => match (true) {
                $member['status'] === 'INVITED' => 'convite pendente',
                $member['status'] === 'ACTIVE' => 'ativo',
                $member['inviteCancelled'] => 'convite cancelado',
                default => 'bloqueado',
            },
            'convite_vale_ate' => $member['status'] === 'INVITED' ? $member['inviteExpiresAt'] : null,
            'ultimo_acesso' => $member['lastLoginAt'],
            'atividades_em_aberto' => $member['openActivities'] ?? 0,
            'e_a_propria_pessoa' => $member['isMe'],
        ];
    }

    /** @return array<string, mixed>|AtendeStep */
    public function manageUser(AtendeCall $call): array|AtendeStep
    {
        $call->admin();
        $action = $call->choice('acao', self::USER_ACTIONS);
        if ($action === 'convidar') {
            return $this->invite($call);
        }
        $id = $call->id('usuario_id', 'orvya_usuarios');
        $member = null;
        foreach ($call->get('office/members') as $row) {
            $member = $row['id'] === $id ? $row : $member;
        }
        if ($member === null) {
            throw new SupportToolDenied('Usuário não encontrado neste escritório. Veja os ids em orvya_usuarios.');
        }
        if ($action === 'enviar_link') {
            return $this->resendInvite($call, $member);
        }
        if ($member['isMe']) {
            throw new SupportToolDenied('A pessoa não muda o próprio acesso por aqui. Outro administrador do escritório pode fazer isso.');
        }

        return match ($action) {
            'mudar_perfil' => $this->changeProfile($call, $member),
            'bloquear' => $this->block($call, $member),
            'desbloquear' => $this->unblock($call, $member),
            default => new AtendeStep(
                ['acao' => 'excluir o usuário do escritório', 'usuario' => $member['name'], 'email' => $member['email'], 'atividades_em_aberto' => $member['openActivities'] ?? 0, 'efeito' => 'Ele perde o acesso a este escritório na hora. Os processos e registros continuam no escritório. Se for só uma pausa, bloquear é melhor.'],
                static function () use ($call, $member): array {
                    $call->send('DELETE', "office/members/{$member['id']}");

                    return ['feito' => true];
                },
            ),
        };
    }

    private function invite(AtendeCall $call): AtendeStep
    {
        $body = [
            'name' => $call->required('nome', 'Informe o nome de quem vai ser convidado.'),
            'email' => mb_strtolower($call->required('email', 'Informe o e-mail de quem vai ser convidado.')),
            'profile' => self::PROFILES[$call->choice('perfil', array_keys(self::PROFILES))],
        ];
        if (! Validators::isValidEmail($body['email'])) {
            throw new SupportToolDenied('O e-mail do convite não é válido.');
        }
        foreach (self::FLAGS as $field => $column) {
            $body[$column] = $call->choice($field, ['sim', 'nao'], 'nao') === 'sim';
        }
        if ($body['profile'] === 'COLLABORATOR' && $body['isAdmin']) {
            throw new SupportToolDenied('O perfil Colaborador não pode ser administrador.');
        }

        return new AtendeStep(
            ['acao' => 'convidar para o escritório', 'nome' => $body['name'], 'email' => $body['email'], 'perfil' => Enums::ACCESS_PROFILE_LABEL[$body['profile']],
                'administrador' => $body['isAdmin'], 'acessa_financeiro' => $body['canAccessFinancial'], 'acessa_honorarios' => $body['canAccessHonoraries'],
                'efeito' => 'A pessoa convidada recebe um e-mail com o link, válido por 7 dias. O convite ocupa uma vaga do plano.'],
            static function () use ($call, $body): array {
                $member = $call->send('POST', 'office/members', $body);

                return ['feito' => true, 'usuario' => self::userView($member + ['openActivities' => 0])];
            },
        );
    }

    /**
     * @param  array<string, mixed>  $member
     * @return array<string, mixed>
     */
    private function resendInvite(AtendeCall $call, array $member): array
    {
        if ($member['status'] !== 'INVITED' && ! $member['inviteCancelled']) {
            throw new SupportToolDenied('Este usuário já aceitou o convite. Para criar outra senha, ele mesmo usa "Esqueci a senha" na tela de entrada, em '.config('orvya.app_url').'.');
        }
        $this->rate->hit("atende:invite:{$member['id']}", self::INVITES_PER_HOUR, 3600);
        $call->send('POST', "office/members/{$member['id']}/resend-invite");

        return ['feito' => true, 'enviado_para' => $member['email'], 'validade' => '7 dias', 'observacao' => 'O link anterior deixou de valer.'];
    }

    /** @param array<string, mixed> $member */
    private function changeProfile(AtendeCall $call, array $member): AtendeStep
    {
        $body = [];
        if ($call->has('perfil')) {
            $body['profile'] = self::PROFILES[$call->choice('perfil', array_keys(self::PROFILES))];
        }
        foreach (self::FLAGS as $field => $column) {
            if ($call->has($field)) {
                $body[$column] = $call->choice($field, ['sim', 'nao']) === 'sim';
            }
        }
        $body = array_filter($body, static fn ($value, $column) => $member[$column] !== $value, ARRAY_FILTER_USE_BOTH);
        if ($body === []) {
            throw new SupportToolDenied('Informe o perfil ou a permissão que muda. Os dados mandados já são os atuais.');
        }
        $after = MembersService::accessAfter($member, $body) + $member;
        $view = static fn (array $m) => array_intersect_key(self::userView($m), ['perfil' => 1] + self::FLAGS);

        return new AtendeStep(
            ['acao' => 'mudar o perfil', 'usuario' => $member['name'], 'email' => $member['email'], 'de' => $view($member), 'para' => $view($after)],
            static function () use ($call, $member, $body): array {
                $call->send('PATCH', "office/members/{$member['id']}", $body);

                return ['feito' => true];
            },
        );
    }

    /** @param array<string, mixed> $member */
    private function block(AtendeCall $call, array $member): AtendeStep
    {
        if ($member['status'] === 'INACTIVE') {
            throw new SupportToolDenied('Este usuário já está bloqueado.');
        }

        return new AtendeStep(
            ['acao' => 'bloquear o usuário', 'usuario' => $member['name'], 'email' => $member['email'], 'atividades_em_aberto' => $member['openActivities'] ?? 0,
                'efeito' => 'Ele sai do Orvya e não entra mais neste escritório até ser desbloqueado. As atividades em aberto continuam com ele; para passá-las a outra pessoa, o administrador bloqueia pelo app.'],
            static function () use ($call, $member): array {
                $call->send('PATCH', "office/members/{$member['id']}", ['status' => 'INACTIVE']);

                return ['feito' => true];
            },
            $member['status'],
        );
    }

    /** @param array<string, mixed> $member */
    private function unblock(AtendeCall $call, array $member): AtendeStep
    {
        if ($member['status'] !== 'INACTIVE') {
            throw new SupportToolDenied('Este usuário não está bloqueado.');
        }
        if ($member['inviteCancelled']) {
            throw new SupportToolDenied('O convite deste usuário foi cancelado antes do aceite. Use acao = enviar_link para mandar outro.');
        }

        return new AtendeStep(
            ['acao' => 'desbloquear o usuário', 'usuario' => $member['name'], 'email' => $member['email'], 'efeito' => 'Ele volta a entrar no escritório com o perfil que tinha e ocupa uma vaga do plano.'],
            static function () use ($call, $member): array {
                $call->send('PATCH', "office/members/{$member['id']}", ['status' => 'ACTIVE']);

                return ['feito' => true];
            },
        );
    }
}
