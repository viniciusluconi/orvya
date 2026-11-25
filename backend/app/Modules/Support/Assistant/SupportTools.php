<?php

namespace App\Modules\Support\Assistant;

use App\Core\Errors\AppError;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Money;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\SupportAction;
use App\Models\SupportConversation;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Auth\AuthService;
use App\Modules\Plans\PlansService;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Superadmin\OverviewService;
use App\Modules\Support\Outreach\OutreachService;
use App\Modules\Support\Reference\ProductReference;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportEvents;
use App\Modules\Support\SupportNotifier;
use App\Modules\Support\SupportSettings;
use App\Modules\Support\SupportTemplateChannel;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use RuntimeException;
use stdClass;
use Throwable;

/**
 * Ferramentas do assistente, presas a uma conversa. Devolvem fatos em JSON; a IA escreve a resposta.
 *
 * Identidade e escritório vêm do servidor: o usuário confirmado nesta conversa (código no e-mail) e o escritório
 * escolhido de uma lista que a própria ferramenta devolveu nela, com ids opacos (e1, e2…), assim como convites (c1…)
 * e faturas (f1…). O modelo nunca informa id de verdade. Permissões iguais às da tela (`Permissions` e os services).
 *
 * Nunca existe ferramenta que leia processos, contatos, atendimentos, documentos, publicações, cálculos, agenda,
 * financeiro do escritório ou conteúdo do portal: são dados dos escritórios, protegidos por sigilo profissional. O
 * assistente trata só de conta, uso, plano e cobrança da plataforma, e de como usar o produto. `parar_avisos` só tira
 * aceites (nunca dá): a pessoa pede para parar as mensagens automáticas e não precisa confirmar a identidade.
 */
class SupportTools
{
    /** Ação preparada nesta resposta: a mensagem sai com Confirmar e Cancelar. */
    public ?SupportAction $prepared = null;

    /** `encerrar_atendimento` nesta resposta: a mensagem sai com a lista de notas. */
    public bool $closing = false;

    /** `falar_com_a_equipe` nesta resposta: a própria IA passou a conversa (a resposta dela ainda sai). */
    public bool $handedOff = false;

    public const PROFILES = ['COLLABORATOR' => 'Colaborador', 'SUPERVISED_LAWYER' => 'Advogado supervisionado', 'AUTONOMOUS_LAWYER' => 'Advogado com autonomia', 'COORDINATOR' => 'Coordenador'];

    public const TENANT_STATUS = ['TRIAL' => 'Teste grátis', 'ACTIVE' => 'Ativo', 'PAST_DUE' => 'Em atraso', 'SUSPENDED' => 'Suspenso', 'CANCELED' => 'Cancelado'];

    public const SUBSCRIPTION_STATUS = ['TRIAL' => 'Teste grátis', 'PENDING_PAYMENT' => 'Aguardando pagamento', 'ACTIVE' => 'Ativa', 'PAST_DUE' => 'Em atraso', 'SUSPENDED' => 'Suspensa', 'CANCELED' => 'Cancelada'];

    public const INVOICE_STATUS = ['PENDING' => 'Em aberto', 'AWAITING_RISK_ANALYSIS' => 'Em análise', 'OVERDUE' => 'Vencida', 'CONFIRMED' => 'Paga (confirmada)', 'RECEIVED' => 'Paga', 'RECEIVED_IN_CASH' => 'Paga'];

    public function __construct(
        protected SupportConversation $c,
        protected SupportConversationsService $conversations,
        protected SupportVerificationService $verification,
        protected SupportActionsService $actions,
        protected ProductReference $reference,
        protected PlansService $plans,
        protected PlanLimitsService $limits,
        protected AuthService $auth,
        protected RateLimitService $rate,
        protected SupportSettings $settings,
        protected SupportNotifier $notifier,
        protected SupportEvents $events,
    ) {}

    /** @return list<array{name: string, description: string, schema: array<string, mixed>}> sempre na mesma ordem (cache do prompt) */
    public static function definitions(): array
    {
        $object = static fn (array $props = [], array $required = []) => ['type' => 'object', 'properties' => $props ?: new stdClass, 'required' => $required, 'additionalProperties' => false];
        $email = ['type' => 'string', 'description' => 'E-mail que a pessoa informou nesta conversa.'];
        $office = ['type' => 'string', 'description' => 'Id do escritório da lista de ver_escritorios (e1, e2…). Sem ele, vale o escolhido ou o único.'];

        return [
            ['name' => 'buscar', 'description' => 'Busca na referência do produto (gerada do código do Orvya: telas, botões, campos, regras, limites e mensagens de erro). Use antes de explicar qualquer tela, regra, erro ou procedimento.', 'schema' => $object(['consulta' => ['type' => 'string', 'description' => 'Palavras-chave em português (nome da tela, do botão ou o texto do erro).']], ['consulta'])],
            ['name' => 'ler', 'description' => 'Lê uma página inteira da referência do produto pelo slug (começa com "ref:"), da lista ou da busca.', 'schema' => $object(['slug' => ['type' => 'string']], ['slug'])],
            ['name' => 'ver_planos', 'description' => 'Planos à venda agora: preços mensal e anual, economia do anual, promoção vigente, limites, adicionais, teste grátis e link para contratar.', 'schema' => $object()],
            ['name' => 'situacao_da_plataforma', 'description' => 'Se o Orvya está normal, instável ou em manutenção agora. Use quando a pessoa relatar erro, lentidão ou algo fora do ar, antes de sugerir que o problema é dela.', 'schema' => $object()],
            ['name' => 'enviar_link_senha', 'description' => 'Envia o link para criar uma nova senha ao e-mail informado, como "Esqueci minha senha". A resposta é sempre a mesma, exista a conta ou não. Não precisa confirmar a identidade.', 'schema' => $object(['email' => $email], ['email'])],
            ['name' => 'enviar_codigo_identidade', 'description' => 'Primeiro passo para confirmar a identidade: envia um código de 6 dígitos ao e-mail da conta. A resposta é sempre a mesma, exista a conta ou não.', 'schema' => $object(['email' => $email], ['email'])],
            ['name' => 'confirmar_identidade', 'description' => 'Confere o código de 6 dígitos que a pessoa digitou na conversa. Certo: a identidade fica confirmada e voltam os escritórios dela.', 'schema' => $object(['email' => $email, 'codigo' => ['type' => 'string', 'description' => 'Os 6 dígitos que a pessoa digitou.']], ['email', 'codigo'])],
            ['name' => 'ver_escritorios', 'description' => 'Escritórios ativos de quem já confirmou a identidade, com o perfil dela em cada um e um id (e1, e2…) que vale só nesta conversa.', 'schema' => $object()],
            ['name' => 'ver_conta', 'description' => 'Do escritório escolhido: situação (teste grátis, ativo, em atraso, suspenso ou só leitura), fim do teste, plano e ciclo, limites e uso, e o perfil e as permissões da pessoa. Para administradores, também os convites pendentes (c1, c2…). Pede a identidade confirmada.', 'schema' => $object(['escritorio' => $office])],
            ['name' => 'ver_faturas', 'description' => 'Faturas da assinatura do escritório (em aberto e as pagas recentes), com o link de pagamento e um id (f1, f2…). Só para quem administra o escritório; pede a identidade confirmada.', 'schema' => $object(['escritorio' => $office])],
            ['name' => 'diagnosticar_acesso', 'description' => 'Por que a pessoa não consegue entrar ou não vê algo: convite pendente ou vencido, acesso inativo, escritório suspenso ou só leitura, celular por confirmar, bloqueio temporário por tentativas, conta criada com o Google. Sem a identidade confirmada, volta só a orientação geral.', 'schema' => $object(['escritorio' => $office])],
            ['name' => 'falar_com_a_equipe', 'description' => 'Passa a conversa para a equipe do Orvya (a pessoa pediu claramente, ou está muito frustrada e aceitou). Depois, diga o horário da equipe e o e-mail de suporte, sem insistir em resolver.', 'schema' => $object(['motivo' => ['type' => 'string', 'description' => 'Uma frase com o assunto, para a equipe.']], ['motivo'])],
            ['name' => 'preparar_acao', 'description' => 'Prepara uma ação para a pessoa confirmar pelo botão Confirmar (ou respondendo "sim"). Tipos: reenviar_convite (alvo: convite c1… de ver_conta; administrador), segunda_via_fatura (alvo: fatura f1… de ver_faturas; administrador) e registrar_pedido (pedido: cancelar_plano, trocar_plano, reembolso, excluir_escritorio, negociar_fatura ou lgpd; a equipe executa). Pede a identidade confirmada há menos de 1 hora. Nada acontece antes da confirmação.', 'schema' => $object([
                'tipo' => ['type' => 'string', 'enum' => ['reenviar_convite', 'segunda_via_fatura', 'registrar_pedido']],
                'escritorio' => $office,
                'alvo' => ['type' => 'string', 'description' => 'Id do convite (c1…) ou da fatura (f1…).'],
                'pedido' => ['type' => 'string', 'enum' => array_keys(SupportActionsService::REQUESTS)],
                'detalhes' => ['type' => 'string', 'description' => 'Para registrar_pedido: o que a pessoa pediu, em uma ou duas frases.'],
            ], ['tipo'])],
            ['name' => 'encerrar_atendimento', 'description' => 'Use quando a pessoa disser que não precisa de mais nada ou que pode encerrar. Na mesma resposta, despeça-se e peça uma nota de 1 a 5 para o atendimento.', 'schema' => $object()],
            ['name' => 'registrar_nota', 'description' => 'Registra a nota de 1 a 5 que a pessoa deu ao atendimento (também quando vem dentro de uma frase), com o comentário, se houver.', 'schema' => $object(['nota' => ['type' => 'integer', 'description' => 'De 1 a 5.'], 'comentario' => ['type' => 'string', 'description' => 'O que a pessoa comentou junto com a nota (opcional).']], ['nota'])],
            ['name' => 'parar_avisos', 'description' => 'A pessoa pediu para não receber mais as mensagens automáticas do Orvya neste número: só as novidades e ofertas (escopo novidades) ou também os avisos da conta e da assinatura (escopo todos). Vale na hora, sem confirmar a identidade. Use só quando ela pedir claramente.', 'schema' => $object(['escopo' => ['type' => 'string', 'enum' => ['novidades', 'todos'], 'description' => 'novidades: só marketing; todos: também os avisos da conta e das faturas.']], ['escopo'])],
        ];
    }

    /**
     * Executa uma ferramenta. Devolve o conteúdo (JSON) e se é erro.
     *
     * @param  array<string, mixed>  $input
     * @return array{0: string, 1: bool}
     */
    public function run(string $name, array $input): array
    {
        $s = static fn (string $key) => isset($input[$key]) && is_scalar($input[$key]) ? trim((string) $input[$key]) : '';
        try {
            $out = match ($name) {
                'buscar' => $this->search($s('consulta')),
                'ler' => $this->read($s('slug')),
                'ver_planos' => $this->planList(),
                'situacao_da_plataforma' => $this->platform(),
                'enviar_link_senha' => $this->passwordLink($s('email')),
                'enviar_codigo_identidade' => $this->verification->send($this->c, $s('email')),
                'confirmar_identidade' => $this->confirm($s('email'), $s('codigo')),
                'ver_escritorios' => ['escritorios' => $this->offices($this->verified())],
                'ver_conta' => $this->account($s('escritorio')),
                'ver_faturas' => $this->invoices($s('escritorio')),
                'diagnosticar_acesso' => $this->diagnose($s('escritorio')),
                'falar_com_a_equipe' => $this->handoff($s('motivo')),
                'preparar_acao' => $this->prepare($s('tipo'), $s('escritorio'), $s('alvo'), $s('pedido'), $s('detalhes')),
                'encerrar_atendimento' => $this->closing(),
                'registrar_nota' => $this->rating((int) ($input['nota'] ?? 0), $s('comentario')),
                'parar_avisos' => $this->stopNotices($s('escopo')),
                default => throw new RuntimeException("Ferramenta desconhecida: {$name}."),
            };

            return [json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '{}', false];
        } catch (RuntimeException $e) {
            return [$e->getMessage(), true];
        } catch (Throwable $e) {
            Log::warning('Atendimento: falha numa ferramenta do assistente', ['tool' => $name, 'error' => $e->getMessage()]);

            return ['Falha interna nesta ferramenta. Continue com o que já sabe ou ofereça a equipe.', true];
        }
    }

    // ---------------------------------------------------------------- referência, planos e situação

    /** @return array<string, mixed> */
    protected function search(string $q): array
    {
        $hits = $this->reference->search($q, 5);

        return $hits ? ['resultados' => $hits] : ['resultados' => [], 'observacao' => 'Nada com essas palavras. Tente sinônimos, o nome da tela ou o texto do erro.'];
    }

    /** @return array<string, mixed> */
    protected function read(string $slug): array
    {
        $p = $this->reference->find($slug) ?? throw new RuntimeException('Página não encontrada. Use o slug exato (ref:…) da lista ou da busca.');

        return ['titulo' => $p['title'], 'texto' => Str::limit($p['markdown'], 20000)];
    }

    /** @return array<string, mixed> */
    protected function planList(): array
    {
        $app = rtrim((string) config('orvya.app_url'), '/');
        $money = static fn ($v) => $v === null ? null : Money::formatBRL((string) $v);
        $plans = array_map(static function (array $p) use ($money) {
            $monthly = $p['prices']['MONTHLY'] ?? null;
            $yearly = $p['prices']['YEARLY'] ?? null;
            $m = $monthly ? (float) ($monthly['promoValue'] ?? $monthly['value']) : null;
            $y = $yearly ? (float) ($yearly['promoValue'] ?? $yearly['value']) : null;

            return array_filter([
                'plano' => $p['name'],
                'descricao' => $p['description'],
                'destaque' => $p['highlightTag'],
                'mensal' => $monthly ? array_filter(['preco' => $money($monthly['value']), 'promocao' => $monthly['promoValue'] ? $money($monthly['promoValue']).($monthly['promoEndsAt'] ? ' até '.Carbon::parse($monthly['promoEndsAt'])->timezone(AssistantUsage::TZ)->format('d/m/Y') : '') : null]) : null,
                'anual' => $yearly ? array_filter([
                    'preco' => $money($yearly['value']),
                    'promocao' => $yearly['promoValue'] ? $money($yearly['promoValue']) : null,
                    'por_mes' => $money(round(($y ?? 0) / 12, 2)),
                    'economia' => $m && $y && $y < $m * 12 ? round((1 - $y / ($m * 12)) * 100).'% em relação ao mensal' : null,
                ]) : null,
                'limites' => ['usuarios' => $p['maxUsers'], 'armazenamento' => 'ilimitado', 'processos_monitorados' => $p['monitoredLawsuits'], 'nomes_em_publicacoes' => $p['publicationNames']],
                'adicionais' => array_map(static fn ($a) => array_filter(['tipo' => $a['type'], 'incluido' => $a['included'], 'preco_unitario' => $money($a['unitPrice'])]), $p['addons']) ?: null,
                'teste_gratis_dias' => $p['trialDays'] ?: null,
            ], static fn ($v) => $v !== null && $v !== '' && $v !== []);
        }, $this->plans->publicList());

        return ['planos' => $plans, 'contratar' => ['quem_ainda_nao_tem_conta' => $app.'/signup', 'quem_ja_usa_o_orvya' => 'No aplicativo, em Plano (menu do escritório): '.$app.'/app/plan']];
    }

    /** @return array<string, mixed> só o resumo, sem nomes internos de serviços */
    protected function platform(): array
    {
        $maintenance = (array) (app(SettingsService::class)->get('maintenance', ['enabled' => false]) ?? []);
        if (! empty($maintenance['enabled'])) {
            return ['situacao' => 'manutenção', 'mensagem' => trim((string) ($maintenance['message'] ?? '')) ?: 'O Orvya está em manutenção programada.'];
        }
        try {
            $services = app(OverviewService::class)->services();
        } catch (Throwable) {
            return ['situacao' => 'desconhecida', 'observacao' => 'Não deu para conferir agora.'];
        }
        $critical = ['api', 'database', 'redis', 'worker', 'storage', 'engine'];
        $down = array_filter($services, static fn ($s) => in_array($s['key'] ?? '', $critical, true) && ($s['status'] ?? '') === 'error');

        return $down ? ['situacao' => 'instável', 'observacao' => 'Parte do Orvya está com problema agora; a equipe técnica já é avisada pelo monitoramento.']
            : ['situacao' => 'normal'];
    }

    // ---------------------------------------------------------------- senha e identidade

    /** @return array<string, mixed> */
    protected function passwordLink(string $email): array
    {
        $email = mb_strtolower(trim($email), 'UTF-8');
        if (! filter_var($email, FILTER_VALIDATE_EMAIL)) {
            throw new RuntimeException('E-mail inválido. Peça o e-mail de acesso completo.');
        }
        try {
            $this->rate->hit('support:password:'.$this->c->id, 3, 3600);
        } catch (AppError) {
            throw new RuntimeException('Limite de pedidos de nova senha nesta conversa atingido (3 por hora). A pessoa pode usar "Esqueci minha senha" na tela de entrada.');
        }
        $neutral = ['resultado' => 'pedido feito', 'como_funciona' => 'Se houver conta com esse e-mail, o link chega em alguns minutos, vale 1 hora e só pode ser usado uma vez. Pode cair no spam. A resposta é a mesma exista a conta ou não.'];
        // Contas com papel na plataforma (Super Admin, Suporte…) nunca são atendidas por aqui, com a mesma resposta.
        if (User::admin()->where('email', $email)->where('platformRole', '!=', 'NONE')->exists()) {
            return $neutral;
        }
        // Os mesmos limites da tela "Esqueci minha senha" (por e-mail e um minuto entre os envios), com a mesma resposta.
        $hash = Crypto::sha256($email);
        try {
            $this->rate->hit("forgot:email:{$hash}", 10, 3600);
            $this->rate->hit("forgot:cooldown:EMAIL:{$hash}", 1, 60);
        } catch (AppError) {
            return $neutral;
        }
        $this->auth->sendPasswordReset($email);
        $this->events->log($this->c, 'support.passwordLink', ['detalhe' => SupportVerificationService::maskEmail($email)]);

        return $neutral;
    }

    /** @return array<string, mixed> */
    protected function confirm(string $email, string $code): array
    {
        $user = $this->verification->confirm($this->c, $email, $code);
        $this->c->refresh();

        return ['resultado' => 'Identidade confirmada como '.$user->name.'.', 'escritorios' => $this->offices($user)];
    }

    protected function verified(int $hours = SupportVerificationService::READ_HOURS): User
    {
        $this->c->refresh();

        return SupportVerificationService::verifiedUser($this->c, $hours)
            ?? throw new RuntimeException($hours === SupportVerificationService::ACTION_HOURS
                ? 'Para esta ação, a identidade precisa ter sido confirmada há menos de 1 hora. Peça o e-mail de acesso e use enviar_codigo_identidade.'
                : 'Identidade não confirmada nesta conversa. Peça o e-mail de acesso e use enviar_codigo_identidade.');
    }

    // ---------------------------------------------------------------- escritórios e conta

    /** @return array<string, mixed> */
    protected function state(): array
    {
        $s = is_array($this->c->assistantState) ? $this->c->assistantState : [];

        return ($s['userId'] ?? null) === $this->c->verifiedUserId ? $s : ['userId' => $this->c->verifiedUserId];
    }

    /** @param  array<string, mixed>  $state */
    protected function saveState(array $state): void
    {
        $this->c->update(['assistantState' => $state]);
    }

    /** @return list<array<string, mixed>> */
    protected function offices(User $user): array
    {
        $rows = Membership::admin()->where('userId', $user->id)->whereIn('status', ['ACTIVE', 'INVITED'])
            ->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->with('tenant:id,name,status,trialEndsAt')
            ->orderBy('createdAt')->get();
        $state = $this->state();
        $state['offices'] = [];
        $out = [];
        foreach ($rows->values() as $i => $m) {
            $ref = 'e'.($i + 1);
            $state['offices'][$ref] = $m->tenantId;
            $t = $m->tenant;
            $out[] = array_filter([
                'id' => $ref,
                'nome' => (string) $t?->name,
                'perfil' => $m->isCustomerPortal ? 'Cliente do portal' : (self::PROFILES[(string) $m->profile] ?? (string) $m->profile),
                'administrador' => $m->isCustomerPortal ? null : (bool) $m->isAdmin,
                'acesso' => $m->status === 'INVITED' ? 'convite ainda não aceito' : 'ativo',
                'situacao_do_escritorio' => $t ? (self::TENANT_STATUS[(string) $t->status] ?? (string) $t->status).($t && SupportActionsService::readOnly($t) ? ' (só leitura)' : '') : null,
            ], static fn ($v) => $v !== null);
        }
        if (count($out) === 1) {
            $state['office'] = 'e1';
        } elseif (! isset($state['offices'][$state['office'] ?? ''])) {
            unset($state['office']);
        }
        $this->saveState($state);

        return $out;
    }

    /**
     * Escritório pelo id opaco desta conversa (ou o escolhido, ou o único). Escolher outro passa a valer daqui em diante.
     *
     * @return array{0: Tenant, 1: Membership}
     */
    protected function office(User $user, string $ref): array
    {
        $state = $this->state();
        if (! isset($state['offices'])) {
            $this->offices($user);
            $state = $this->state();
        }
        $ref = $ref !== '' ? $ref : (string) ($state['office'] ?? '');
        $tenantId = $state['offices'][$ref] ?? null;
        if (! $tenantId) {
            throw new RuntimeException(count($state['offices'] ?? []) > 1
                ? 'Mais de um escritório: pergunte à pessoa qual deles e passe o id (e1, e2…) de ver_escritorios.'
                : 'Escritório não encontrado nesta conversa. Use ver_escritorios.');
        }
        $tenant = Tenant::admin()->where('id', $tenantId)->whereNull('deletedAt')->first();
        $m = Membership::admin()->where('tenantId', $tenantId)->where('userId', $user->id)->whereIn('status', ['ACTIVE', 'INVITED'])->first();
        if (! $tenant || ! $m) {
            throw new RuntimeException('A pessoa não participa mais deste escritório.');
        }
        if (($state['office'] ?? null) !== $ref) {
            $state['office'] = $ref;
            $this->saveState($state);
        }

        return [$tenant, $m];
    }

    /** @return array<string, mixed> */
    protected function account(string $ref): array
    {
        $user = $this->verified();
        [$tenant, $m] = $this->office($user, $ref);
        if ($m->isCustomerPortal) {
            return ['escritorio' => $tenant->name, 'perfil' => 'Cliente do portal', 'orientacao' => 'Clientes do portal veem os processos e pagamentos que o escritório libera. Dúvidas sobre o processo, valores ou documentos são com o próprio escritório; aqui dá para ajudar com o acesso ao portal.'];
        }
        if ($m->status === 'INVITED') {
            return ['escritorio' => $tenant->name, 'acesso' => 'convite ainda não aceito', 'orientacao' => 'A pessoa precisa aceitar o convite pelo link do e-mail. Se venceu ou sumiu, um administrador do escritório reenvia o convite.'];
        }
        $summary = $this->limits->summary($tenant->id);
        $sub = $tenant->subscription()->with('plan:id,name')->first();
        $pendingPlan = $sub?->pendingPlanId ? Plan::admin()->where('id', $sub->pendingPlanId)->value('name') : null;
        $date = static fn ($d) => $d ? Carbon::parse($d)->timezone(AssistantUsage::TZ)->format('d/m/Y') : null;
        $use = static fn ($used, $limit) => (int) $used.' de '.(int) $limit;
        $ctx = SupportActionsService::member($tenant->id, $user->id)[1] ?? null;
        $out = [
            'escritorio' => array_filter([
                'nome' => $tenant->name,
                'situacao' => self::TENANT_STATUS[(string) $tenant->status] ?? (string) $tenant->status,
                'so_leitura' => SupportActionsService::readOnly($tenant) ? 'sim: dá para consultar, mas não alterar, até regularizar a assinatura' : null,
                'fim_do_teste_gratis' => (string) $tenant->status === 'TRIAL' ? $date($tenant->trialEndsAt) : null,
            ]),
            'plano' => $sub ? array_filter([
                'nome' => $sub->plan?->name,
                'ciclo' => ((string) ($sub->cycle->value ?? $sub->cycle)) === 'YEARLY' ? 'anual' : 'mensal',
                'situacao_da_assinatura' => self::SUBSCRIPTION_STATUS[(string) $sub->status] ?? (string) $sub->status,
                'periodo_atual_ate' => $date($sub->currentPeriodEnd),
                'cancelamento_agendado_para' => $date($sub->cancelAt),
                'troca_agendada' => $pendingPlan ? $pendingPlan.($sub->pendingChangeAt ? ' a partir de '.$date($sub->pendingChangeAt) : '') : null,
            ]) : ['situacao' => 'sem assinatura'],
            'limites_e_uso' => [
                'usuarios' => $use($summary['usage']['users'] ?? 0, $summary['limits']['maxUsers'] ?? 0),
                'armazenamento' => 'ilimitado',
                'processos_monitorados' => $use($summary['usage']['monitoredLawsuits'] ?? 0, $summary['limits']['monitoredLawsuits'] ?? 0),
                'nomes_em_publicacoes' => $use($summary['usage']['publicationNames'] ?? 0, $summary['limits']['publicationNames'] ?? 0),
            ],
            'sua_participacao' => [
                'perfil' => self::PROFILES[(string) $m->profile] ?? (string) $m->profile,
                'administrador' => (bool) $m->isAdmin,
                'acesso_ao_financeiro' => (bool) $m->canAccessFinancial,
                'acesso_aos_honorarios' => (bool) ($m->canAccessHonoraries || $m->canAccessFinancial),
                'pode_gerenciar_o_plano' => $ctx ? Permissions::can($ctx, 'plan.manage') : false,
            ],
        ];
        if ($m->isAdmin) {
            $invites = Membership::admin()->where('tenantId', $tenant->id)->where('status', 'INVITED')->with('user:id,name')->orderBy('createdAt')->limit(20)->get();
            $state = $this->state();
            $state['invites'] = [];
            $list = [];
            foreach ($invites->values() as $i => $inv) {
                $ref = 'c'.($i + 1);
                $state['invites'][$ref] = $inv->id;
                $list[] = ['id' => $ref, 'nome' => Str::of((string) ($inv->inviteName ?: $inv->user?->name))->explode(' ')->first() ?: 'Convidado', 'situacao' => $inv->inviteExpiresAt && $inv->inviteExpiresAt->lt(Carbon::now()) ? 'vencido em '.$date($inv->inviteExpiresAt) : 'pendente, vale até '.$date($inv->inviteExpiresAt)];
            }
            $state['invitesTenant'] = $tenant->id;
            $this->saveState($state);
            $out['convites_pendentes'] = $list;
        }

        return $out;
    }

    /** @return array<string, mixed> */
    protected function invoices(string $ref): array
    {
        $user = $this->verified();
        [$tenant] = $this->office($user, $ref);
        $ctx = SupportActionsService::member($tenant->id, $user->id)[1] ?? null;
        if (! $ctx || ! Permissions::can($ctx, 'plan.manage')) {
            throw new RuntimeException('As faturas ficam só para quem administra o escritório (a mesma regra da tela Plano). Um administrador pode ver em Plano › Faturas.');
        }
        $date = static fn ($d) => $d ? Carbon::parse($d)->timezone(AssistantUsage::TZ)->format('d/m/Y') : null;
        $open = PlatformInvoice::admin()->where('tenantId', $tenant->id)->whereIn('status', BillingUtil::OPEN_STATUSES)->orderBy('dueDate')->limit(10)->get();
        $paid = PlatformInvoice::admin()->where('tenantId', $tenant->id)->whereIn('status', BillingUtil::PAID_STATUSES)->orderByDesc('dueDate')->limit(3)->get();
        $state = $this->state();
        $state['invoices'] = [];
        $state['invoicesTenant'] = $tenant->id;
        $n = 0;
        $row = function (PlatformInvoice $inv) use (&$state, &$n, $date) {
            $ref = 'f'.(++$n);
            $state['invoices'][$ref] = $inv->id;

            return array_filter([
                'id' => $ref,
                'valor' => Money::formatBRL((string) $inv->value),
                'vencimento' => $date($inv->dueDate),
                'situacao' => self::INVOICE_STATUS[(string) $inv->status] ?? (string) $inv->status,
                'pago_em' => $date($inv->paidAt),
                'link_de_pagamento' => BillingUtil::isOpen($inv->status) ? $inv->invoiceUrl : null,
                'boleto' => BillingUtil::isOpen($inv->status) ? $inv->bankSlipUrl : null,
            ]);
        };
        $out = ['escritorio' => $tenant->name, 'em_aberto' => $open->map($row)->values()->all(), 'pagas_recentes' => $paid->map($row)->values()->all()];
        $this->saveState($state);

        return $out + ($open->isEmpty() ? ['observacao' => 'Nenhuma fatura em aberto.'] : []);
    }

    /** @return array<string, mixed> */
    protected function diagnose(string $ref): array
    {
        $this->c->refresh();
        $user = SupportVerificationService::verifiedUser($this->c);
        if (! $user) {
            return ['identidade' => 'não confirmada', 'orientacao_geral' => [
                'Confira o e-mail de acesso e use "Esqueci minha senha" na tela de entrada.',
                'Quem foi convidado precisa aceitar o convite pelo link do e-mail (vale 7 dias).',
                'Para ver o motivo exato desta conta, confirme a identidade com o código no e-mail.',
            ]];
        }
        $out = ['identidade' => 'confirmada'];
        $problems = [];
        if ($user->lockedUntil && $user->lockedUntil->gt(Carbon::now())) {
            $problems[] = 'Entrada bloqueada temporariamente por tentativas com a senha errada, até '.$user->lockedUntil->timezone(AssistantUsage::TZ)->format('d/m H:i').'. Depois disso, ou criando uma nova senha, a entrada volta.';
        }
        if (! $user->passwordHash && $user->googleSub) {
            $problems[] = 'A conta foi criada com o Google: entre pelo botão do Google, ou crie uma senha em "Esqueci minha senha".';
        }
        $memberships = Membership::admin()->where('userId', $user->id)->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->with('tenant:id,name,status,trialEndsAt')->get();
        if ($ref !== '') {
            [$tenant] = $this->office($user, $ref);
            $memberships = $memberships->where('tenantId', $tenant->id);
        }
        foreach ($memberships as $m) {
            $name = (string) $m->tenant?->name;
            if ($m->status === 'INVITED') {
                $problems[] = "{$name}: convite ainda não aceito".($m->inviteExpiresAt && $m->inviteExpiresAt->lt(Carbon::now()) ? ' e vencido (um administrador reenvia)' : ' (o link está no e-mail do convite)').'.';
            } elseif ($m->status === 'INACTIVE') {
                $problems[] = "{$name}: o acesso desta pessoa foi desativado por um administrador do escritório.";
            } elseif ($m->tenant && SupportActionsService::readOnly($m->tenant)) {
                $problems[] = "{$name}: escritório ".mb_strtolower(self::TENANT_STATUS[(string) $m->tenant->status] ?? (string) $m->tenant->status).', em modo só leitura até regularizar a assinatura (um administrador vê em Plano).';
            }
        }
        if (! $memberships->count()) {
            $problems[] = 'Esta conta não participa de nenhum escritório no momento.';
        }

        return $out + ($problems ? ['possiveis_motivos' => $problems] : ['possiveis_motivos' => [], 'observacao' => 'Nada bloqueando o acesso desta conta. Se for algo de uma tela, pergunte o que aparece e consulte a referência.']);
    }

    // ---------------------------------------------------------------- equipe, ações e ciclo

    /** @return array<string, mixed> */
    protected function handoff(string $motivo): array
    {
        $why = 'Pedido ao assistente'.($motivo !== '' ? ': '.mb_substr($motivo, 0, 160) : '');
        if ($this->conversations->handoff($this->c, $why)) {
            $this->notifier->notify($this->c->refresh(), null, true, 'handoff');
        }
        $this->handedOff = true;

        return ['estado' => 'aguardando a equipe', 'horario_da_equipe' => $this->settings->hours(), 'email_de_suporte' => SupportSettings::SUPPORT_EMAIL];
    }

    /** @return array<string, mixed> */
    protected function prepare(string $tipo, string $officeRef, string $alvo, string $pedido, string $detalhes): array
    {
        $user = $this->verified(SupportVerificationService::ACTION_HOURS);
        $channel = $this->c->channel;
        if ($tipo === 'registrar_pedido') {
            $kind = SupportActionsService::REQUESTS[$pedido] ?? throw new RuntimeException('Pedido desconhecido. Use cancelar_plano, trocar_plano, reembolso, excluir_escritorio ou lgpd.');
            $tenantId = null;
            $tenantName = null;
            if ($kind['admin']) {
                [$tenant] = $this->office($user, $officeRef);
                $ctx = SupportActionsService::member($tenant->id, $user->id)[1] ?? null;
                if (! $ctx || ! Permissions::can($ctx, 'admin.access')) {
                    throw new RuntimeException('Este pedido é feito por quem administra o escritório. Explique que um administrador pode fazer o pedido.');
                }
                [$tenantId, $tenantName] = [$tenant->id, $tenant->name];
            }
            $summary = $kind['label'].($tenantName ? " ({$tenantName})" : '').($detalhes !== '' ? ': '.mb_substr($detalhes, 0, 200) : '');
            $this->prepared = $this->actions->prepare($this->c, $user, $tenantId, 'register_request', $pedido, $summary, $channel);

            return ['estado' => 'aguardando confirmação', 'resumo' => $summary, 'como_confirmar' => $this->howToConfirm().' Quem executa o pedido é a equipe.'];
        }
        [$tenant] = $this->office($user, $officeRef);
        $ctx = SupportActionsService::member($tenant->id, $user->id)[1] ?? null;
        $state = $this->state();
        if ($tipo === 'reenviar_convite') {
            if (! $ctx || ! Permissions::can($ctx, 'admin.access')) {
                throw new RuntimeException('Reenviar convite é para quem administra o escritório.');
            }
            if (SupportActionsService::readOnly($tenant)) {
                throw new RuntimeException('O escritório está em modo só leitura: o convite não pode ser reenviado até regularizar a assinatura.');
            }
            $membershipId = ($state['invitesTenant'] ?? null) === $tenant->id ? ($state['invites'][$alvo] ?? null) : null;
            $m = $membershipId ? Membership::admin()->where('id', $membershipId)->where('tenantId', $tenant->id)->where('status', 'INVITED')->with('user:id,name')->first() : null;
            if (! $m) {
                throw new RuntimeException('Convite não encontrado: use ver_conta deste escritório e o id do convite (c1, c2…).');
            }
            $first = Str::of((string) ($m->inviteName ?: $m->user?->name))->explode(' ')->first() ?: 'convidado';
            $this->prepared = $this->actions->prepare($this->c, $user, $tenant->id, 'resend_invite', $m->id, "Reenviar o convite de {$first} para {$tenant->name}", $channel);

            return ['estado' => 'aguardando confirmação', 'resumo' => $this->prepared->summary, 'como_confirmar' => $this->howToConfirm()];
        }
        if ($tipo === 'segunda_via_fatura') {
            if (! $ctx || ! Permissions::can($ctx, 'plan.manage')) {
                throw new RuntimeException('A segunda via é para quem administra o escritório (a mesma regra da tela Plano).');
            }
            $invoiceId = ($state['invoicesTenant'] ?? null) === $tenant->id ? ($state['invoices'][$alvo] ?? null) : null;
            $inv = $invoiceId ? PlatformInvoice::admin()->where('id', $invoiceId)->where('tenantId', $tenant->id)->first() : null;
            if (! $inv || ! BillingUtil::isOpen($inv->status)) {
                throw new RuntimeException('Fatura em aberto não encontrada: use ver_faturas deste escritório e o id da fatura (f1, f2…).');
            }
            $summary = 'Enviar a segunda via da fatura de '.Money::formatBRL((string) $inv->value).' (vence '.Carbon::parse($inv->dueDate)->timezone(AssistantUsage::TZ)->format('d/m/Y').') ao e-mail de cobrança de '.$tenant->name;
            $this->prepared = $this->actions->prepare($this->c, $user, $tenant->id, 'invoice_copy', $inv->id, $summary, $channel);

            return ['estado' => 'aguardando confirmação', 'resumo' => $summary, 'como_confirmar' => $this->howToConfirm()];
        }

        throw new RuntimeException('Tipo de ação desconhecido. Use reenviar_convite, segunda_via_fatura ou registrar_pedido.');
    }

    /** Como a pessoa confirma a ação preparada: pelo botão, onde o canal tem botões, ou respondendo "sim". */
    protected function howToConfirm(): string
    {
        $minutes = SupportActionsService::TTL_MINUTES;

        return $this->conversations->channel($this->c)->capabilities()['buttons']
            ? "Botão Confirmar (ou responder \"sim\") em até {$minutes} minutos."
            : "Responder \"sim\" para confirmar (ou \"não\" para cancelar) em até {$minutes} minutos: este canal não tem botões.";
    }

    /**
     * Encerra o atendimento. Onde o canal tem botões, a resposta sai com a lista de notas; no canal sem botões (o chat
     * do site), não há nota nesta versão: só a despedida.
     *
     * @return array<string, mixed>
     */
    protected function closing(): array
    {
        $this->c->refresh();
        $this->conversations->close($this->c, 'resolvido');
        if (! $this->conversations->channel($this->c)->capabilities()['buttons']) {
            return ['estado' => 'atendimento encerrado', 'observacao' => 'Neste canal não há nota do atendimento: despeça-se em uma frase, sem pedir nota.'];
        }
        $this->conversations->requestRating($this->c);
        $this->closing = true;

        return ['estado' => 'atendimento encerrado, aguardando a nota de 1 a 5', 'observacao' => 'A mensagem sai com a lista de notas.'];
    }

    /** @return array<string, mixed> */
    protected function stopNotices(string $scope): array
    {
        // Os avisos automáticos saem só pelo canal com modelos (o WhatsApp): no chat do site não há o que parar.
        if (! $this->conversations->channel($this->c) instanceof SupportTemplateChannel) {
            throw new RuntimeException('Neste canal não há avisos automáticos: eles saem só pelo WhatsApp do Orvya, para quem aceitou no aplicativo. Para parar de recebê-los, a pessoa usa Meu perfil › Notificações, no aplicativo, ou responde PARAR no WhatsApp.');
        }
        $marketingOnly = $scope !== 'todos';
        $changed = app(OutreachService::class)->optOut($this->c, $marketingOnly);
        $this->events->log($this->c, 'support.optout', ['escopo' => $marketingOnly ? 'MARKETING' : 'ALL']);

        return [
            'estado' => $marketingOnly ? 'novidades e ofertas desligadas para este número' : 'mensagens automáticas desligadas para este número',
            'ja_estava' => $changed === [],
            'para_voltar' => 'Meu perfil › Notificações, no aplicativo.',
            'observacao' => $marketingOnly ? 'Os avisos da conta e das faturas continuam, se estiverem ativos.' : 'A conversa com o suporte continua normalmente.',
        ];
    }

    /** @return array<string, mixed> */
    protected function rating(int $rating, string $comment): array
    {
        if ($rating < 1 || $rating > 5) {
            throw new RuntimeException('A nota precisa ser de 1 a 5.');
        }
        $this->conversations->rate($this->c->refresh(), $rating, $comment !== '' ? $comment : null);

        return ['estado' => 'nota registrada, atendimento encerrado', 'nota' => $rating];
    }
}
