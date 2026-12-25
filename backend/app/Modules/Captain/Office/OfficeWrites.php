<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\DecimalValue;
use App\Core\Errors\AppError;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Permissions;
use App\Core\Shared\Schemas\Activities as ActivitySchemas;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\ActivityTitleItem;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Modules\Activities\ActivitiesService;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Activities\TaskListsService;
use App\Modules\Contacts\ContactsService;
use App\Modules\Contacts\Schemas as ContactSchemas;
use App\Modules\Matters\MatterRemoval;
use App\Modules\Matters\MattersService;
use App\Modules\Matters\MattersUtil;
use App\Modules\Matters\MatterWrites;
use App\Modules\Matters\Schemas as MatterSchemas;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Throwable;

/**
 * Alterações que o Assistente faz no chat quando a pessoa pede: criar, editar, concluir, reabrir, cancelar e excluir
 * atividades, e criar, editar e excluir processos e contatos. As cobranças (emitir, carnê, alterar, remover, baixa,
 * reenvio, anotação, vínculos e NFS-e) vêm de {@see OfficeCharges} e os envelopes da Assinatura digital (criar, enviar,
 * reenviar, anular, excluir, restaurar, vínculos e arquivar) de {@see OfficeSignatures}, pelo mesmo fluxo de cartão.
 *
 * Cada ferramenta tem duas etapas. `prepare` confere o pedido (dados, permissão, segredo de justiça) sem gravar nada e
 * monta o cartão de confirmação com o que muda; o chat para a resposta ali, até a pessoa decidir. `apply` grava depois
 * do OK, pelos mesmos serviços da tela (mesmas regras, histórico, auditoria e avisos), relendo o registro, porque ele
 * pode ter mudado enquanto a pessoa decidia: atividades e processos conferem a versão; contatos, a última alteração.
 * Processo em segredo de justiça fica de fora, como no resto do Assistente. O responsável é uma pessoa do escritório ou uma
 * equipe ({@see OfficePeople}), como no formulário.
 *
 * O pedido repetido em vários registros vem numa chamada só ({@see self::BATCH}): `batch` prepara cada item pela
 * ferramenta de sempre, e a pessoa autoriza todos de uma vez. Cada item continua gravado, conferido e auditado sozinho.
 */
class OfficeWrites
{
    /** A mesma alteração em vários registros, com uma autorização só. */
    public const BATCH = 'fazer_em_lote';

    /** Itens por lote; nas cobranças e nos envelopes, menos: cada um é um pedido ao provedor. */
    private const BATCH_MAX = 100;

    private const BATCH_MAX_EXTERNAL = 20;

    /** Já recebem vários itens na própria chamada. */
    private const NOT_IN_BATCH = ['salvar_documento', 'excluir_cobranca'];

    public const TOOLS = [
        'criar_atividade', 'editar_atividade', 'mudar_situacao_atividade', 'excluir_atividade',
        'criar_processo', 'editar_processo', 'excluir_processo',
        'criar_contato', 'editar_contato', 'excluir_contato', 'salvar_documento',
    ];

    /** Rótulo da etapa enquanto o Assistente prepara cada alteração. */
    public const LABELS = [
        'criar_atividade' => 'Preparando a atividade', 'editar_atividade' => 'Preparando a alteração', 'mudar_situacao_atividade' => 'Preparando a alteração',
        'excluir_atividade' => 'Preparando a exclusão', 'criar_processo' => 'Preparando o processo', 'editar_processo' => 'Preparando a alteração',
        'excluir_processo' => 'Preparando a exclusão', 'criar_contato' => 'Preparando o contato', 'editar_contato' => 'Preparando a alteração',
        'excluir_contato' => 'Preparando a exclusão', 'salvar_documento' => 'Preparando para salvar',
    ];

    private const PRIORITY = [0 => 'Sem prioridade', 1 => 'Baixa', 2 => 'Média', 3 => 'Alta'];

    private const STATUS = ['OPEN' => 'aberta', 'DONE' => 'concluída', 'CANCELED' => 'cancelada'];

    /** Campos simples do processo: argumento da ferramenta => [coluna, rótulo no cartão]. */
    private const MATTER_FIELDS = [
        'cnj' => ['cnjNumber', 'Número CNJ'], 'acao' => ['actionType', 'Ação'], 'assunto' => ['subject', 'Assunto'], 'juizo' => ['courtDivision', 'Juízo'],
        'valorCausa' => ['claimValue', 'Valor da causa'], 'valorCondenacao' => ['convictionValue', 'Valor da condenação'],
        'distribuidoEm' => ['distributedAt', 'Distribuído em'], 'observacoes' => ['notes', 'Observações'],
    ];

    /** Campos simples do contato: argumento da ferramenta => [coluna, rótulo no cartão]. */
    private const CONTACT_FIELDS = [
        'nome' => ['name', 'Nome'], 'apelido' => ['nickname', 'Apelido'], 'profissao' => ['profession', 'Profissão'],
        'estadoCivil' => ['maritalStatus', 'Estado civil'], 'nascimento' => ['birthDate', 'Nascimento'], 'observacoes' => ['comments', 'Observações'],
    ];

    /** Nome dos campos nos erros de validação dos serviços, para o Assistente e para o cartão. */
    private const FIELD_LABELS = [
        'title' => 'título', 'titleItemId' => 'título', 'dueDate' => 'data', 'startAt' => 'início', 'endAt' => 'término', 'responsibleId' => 'responsável',
        'responsibleTeamId' => 'responsável', 'taskListId' => 'lista de tarefas', 'matterId' => 'processo', 'description' => 'descrição', 'priority' => 'prioridade',
        'type' => 'tipo', 'parties' => 'partes', 'parties.contactId' => 'parte', 'parties.roleId' => 'qualificação', 'cnjNumber' => 'número CNJ',
        'courtId' => 'tribunal', 'claimValue' => 'valor da causa', 'convictionValue' => 'valor da condenação', 'distributedAt' => 'data de distribuição',
        'name' => 'nome', 'documents.cpf' => 'CPF', 'documents.cnpj' => 'CNPJ', 'phones.number' => 'telefone', 'emails.address' => 'e-mail',
        'birthDate' => 'nascimento', 'comments' => 'observações', 'phones' => 'telefones', 'emails' => 'e-mails',
    ];

    /** Dados que só o processo judicial tem: no caso, o cadastro não os grava. */
    private const LAWSUIT_ONLY = ['cnj', 'acao', 'juizo', 'valorCausa', 'valorCondenacao', 'distribuidoEm'];

    /**
     * O que os cartões desta resposta já gravaram em cada registro: um segundo cartão, montado sobre a mesma versão, segue
     * valendo quando mexe em outros campos.
     *
     * @var array<string, array{from: list<mixed>, to: mixed, fields: array<string, mixed>}>
     */
    private array $own = [];

    private const ISO = 'Y-m-d\TH:i:s.v\Z';

    public function __construct(
        private ActivitiesService $activities,
        private TaskListsService $taskLists,
        private MattersService $matters,
        private ContactsService $contacts,
        private OfficeCopilot $copilot,
        private OfficeDocuments $documents,
        private OfficeCharges $charges,
        private OfficeSignatures $signatures,
    ) {}

    public static function handles(string $name): bool
    {
        return in_array($name, self::TOOLS, true) || OfficeCharges::handlesWrite($name) || OfficeSignatures::handlesWrite($name);
    }

    /** Rótulo da etapa: atividades, processos e contatos daqui; cobranças de {@see OfficeCharges}; envelopes de {@see OfficeSignatures}. */
    public static function label(string $name): ?string
    {
        return $name === self::BATCH ? 'Preparando as alterações' : self::LABELS[$name] ?? OfficeCharges::WRITE_LABELS[$name] ?? OfficeSignatures::WRITE_LABELS[$name] ?? null;
    }

    /** @return list<array{name: string, description: string, schema: array<string, mixed>}> */
    public function tools(): array
    {
        $obj = static fn (array $props, array $required = []) => ['type' => 'object', 'properties' => (object) $props, 'required' => $required];
        $s = static fn (?string $description = null) => $description !== null ? ['type' => 'string', 'description' => $description] : ['type' => 'string'];
        $list = ['type' => 'array', 'items' => ['type' => 'string']];
        $confirm = ' Só grava depois que a pessoa confirma no cartão que aparece na tela: chame direto, sem pedir confirmação em texto.';
        $activity = [
            'titulo' => $s('Nome exato de um título cadastrado para o tipo (a lista está em propor_atividade)'),
            'data' => $s('AAAA-MM-DD: vencimento do prazo ou da tarefa, ou o dia da audiência ou do evento'),
            'hora' => $s('HH:MM: início da audiência ou do evento'),
            'horaFim' => $s('HH:MM: término da audiência ou do evento'),
            'processoId' => $s(),
            'descricao' => $s(),
            'responsavel' => $s('Pessoa ou equipe responsável: o nome de alguém do escritório ou "Equipe <nome>" (lista em «Pessoas e equipes do escritório»); sem ele, fica com quem pede'),
            'prioridade' => ['type' => 'integer', 'enum' => [0, 1, 2, 3], 'description' => '0 sem, 1 baixa, 2 média, 3 alta'],
        ];
        $party = ['type' => 'object', 'properties' => (object) [
            'contatoId' => $s('Id do contato já cadastrado (buscar_contatos)'),
            'nome' => $s('Nome, quando não há contato cadastrado: o Orvya cria o contato'),
            'qualificacao' => $s('Ex.: Autor, Réu, Reclamante, Reclamado, Requerente, Requerido, Exequente, Executado'),
        ]];
        $matter = [
            'cnj' => $s('Número CNJ'),
            'acao' => $s('Classe ou tipo da ação'),
            'assunto' => $s(),
            'juizo' => $s('Vara, juízo ou órgão julgador'),
            'valorCausa' => $s('Em reais, ex.: 15000.50'),
            'distribuidoEm' => $s('AAAA-MM-DD'),
            'observacoes' => $s('Texto inteiro das observações (substitui o atual)'),
            'responsavel' => $s('Pessoa ou equipe responsável: o nome de alguém do escritório ou "Equipe <nome>"; sem ele, fica com quem pede'),
        ];
        $contact = [
            'nome' => $s(),
            'tipo' => ['type' => 'string', 'enum' => ['pessoa', 'empresa']],
            'cliente' => ['type' => 'boolean'],
            'cpf' => $s(),
            'cnpj' => $s(),
            'nascimento' => $s('AAAA-MM-DD'),
            'profissao' => $s(),
            'estadoCivil' => $s(),
            'apelido' => $s(),
            'observacoes' => $s('Texto inteiro das observações (substitui o atual)'),
        ];

        $tools = [
            ['name' => 'criar_atividade', 'description' => 'Cria um prazo, tarefa, audiência ou evento quando a pessoa pede. Audiência exige processoId e hora; evento sem hora fica como dia inteiro. O que for específico do caso vai na descrição.'.$confirm, 'schema' => $obj(['tipo' => ['type' => 'string', 'enum' => array_keys(OfficeCopilot::ACTIVITY_TYPES)], ...$activity], ['tipo', 'titulo', 'data'])],
            ['name' => 'editar_atividade', 'description' => 'Altera uma atividade pelo id (buscar_atividades, ver_atividade): mande só o que muda, tudo da mesma atividade numa chamada só. O tipo não muda. Numa série, só esta ocorrência muda. Para mudar o horário de audiência ou evento, mande hora (e horaFim, se mudar). Para passar a atividade a outra pessoa ou a uma equipe, mande responsavel.'.$confirm, 'schema' => $obj(['id' => $s(), ...$activity], ['id'])],
            ['name' => 'mudar_situacao_atividade', 'description' => 'Conclui, reabre ou cancela uma atividade pelo id. resultado: o que foi feito, ou o motivo do cancelamento.'.$confirm, 'schema' => $obj(['id' => $s(), 'situacao' => ['type' => 'string', 'enum' => ['concluida', 'aberta', 'cancelada']], 'resultado' => $s()], ['id', 'situacao'])],
            ['name' => 'excluir_atividade', 'description' => 'Exclui uma atividade pelo id. Ela fica na lixeira por 30 dias; numa série, só esta ocorrência sai.'.$confirm, 'schema' => $obj(['id' => $s()], ['id'])],
            ['name' => 'criar_processo', 'description' => 'Cadastra um processo judicial ou um caso. Precisa de ao menos um cliente, com a qualificação; envolvidos são as outras partes. O título sai das partes.'.$confirm, 'schema' => $obj(['tipo' => ['type' => 'string', 'enum' => ['processo', 'caso']], 'clientes' => ['type' => 'array', 'items' => $party], 'envolvidos' => ['type' => 'array', 'items' => $party], ...$matter], ['clientes'])],
            ['name' => 'editar_processo', 'description' => 'Altera o cadastro de um processo pelo id: mande só o que muda, tudo do mesmo processo numa chamada só. acrescentarObservacao junta um parágrafo ao fim das observações sem apagar o resto; situacao encerra ou reabre; encerrar desliga o monitoramento no tribunal, e reabrir não o religa. marcarCliente diz qual das partes já cadastradas é o cliente do escritório; as outras mudanças nas partes são feitas na tela do processo. Caso não tem número, ação, juízo, valores nem data de distribuição.'.$confirm, 'schema' => $obj(['id' => $s(), ...$matter, 'marcarCliente' => $s('Nome ou contatoId de uma parte já cadastrada no processo'), 'qualificacaoCliente' => $s('Qualificação dele (Autor, Réu…), quando a parte ainda não tem'), 'valorCondenacao' => $s('Em reais'), 'acrescentarObservacao' => $s(), 'situacao' => ['type' => 'string', 'enum' => ['ativo', 'encerrado']]], ['id'])],
            ['name' => 'excluir_processo', 'description' => 'Exclui um processo pelo id. Ele fica na lixeira por 30 dias, com as partes, os andamentos, os prazos e as audiências; o monitoramento é desligado. Só quando a pessoa pedir com clareza.'.$confirm, 'schema' => $obj(['id' => $s()], ['id'])],
            ['name' => 'criar_contato', 'description' => 'Cadastra um cliente ou contato. Antes, confira com buscar_contatos se ele já existe.'.$confirm, 'schema' => $obj([...$contact, 'telefones' => $list, 'emails' => $list], ['nome'])],
            ['name' => 'editar_contato', 'description' => 'Altera a ficha de um contato pelo id: mande só o que muda, tudo do mesmo contato numa chamada só. Telefones e e-mails entram e saem pelas listas de adicionar e remover; acrescentarObservacao junta um parágrafo ao fim das observações.'.$confirm, 'schema' => $obj(['id' => $s(), ...$contact, 'adicionarTelefones' => $list, 'removerTelefones' => $list, 'adicionarEmails' => $list, 'removerEmails' => $list, 'acrescentarObservacao' => $s()], ['id'])],
            ['name' => 'excluir_contato', 'description' => 'Exclui um contato pelo id. Ele fica na lixeira por 30 dias. Quem é parte de processo ativo não pode ser excluído.'.$confirm, 'schema' => $obj(['id' => $s()], ['id'])],
            ['name' => 'salvar_documento', 'description' => 'Salva nos documentos do Orvya arquivos que você entregou nesta conversa (a peça de gerar_documento, um boleto ou um assinado baixado). Só quando a pessoa pedir. Sem processoId nem contatoId, vão os da peça.'.$confirm, 'schema' => $obj(['arquivos' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'O nome de cada arquivo, como foi entregue'], 'titulo' => $s('Padrão: o título da peça'), 'processoId' => $s(), 'contatoId' => $s()], ['arquivos'])],
            ...$this->charges->writeTools(),
            ...$this->signatures->writeTools(),
        ];
        $args = ['type' => 'object', 'additionalProperties' => true];
        $tools[] = [
            'name' => self::BATCH,
            'description' => 'Faz a mesma alteração em vários registros com uma autorização só: a pessoa vê a lista inteira num bloco e aprova tudo de uma vez. Use sempre que o pedido alcançar dois ou mais registros, em vez de chamar a ferramenta um por um. '
                .'ferramenta: qual repetir. ids: os registros, quando a mudança é igual em todos; dados: os argumentos dela que valem para todos (ex.: {"responsavel": "Equipe Cível"} ou {"situacao": "concluida"}). itens: quando cada registro muda de um jeito, ou para criar vários, um objeto por item com os argumentos da ferramenta (com o id, se ela pede), que se somam a dados e valem sobre eles. '
                .'Até '.self::BATCH_MAX.' itens por chamada ('.self::BATCH_MAX_EXTERNAL.' nas cobranças e nos envelopes); passando disso, ou com alterações de tipos diferentes, faça várias chamadas na mesma resposta: elas entram no mesmo bloco.'.$confirm,
            'schema' => $obj([
                'ferramenta' => ['type' => 'string', 'enum' => array_values(array_diff(array_column($tools, 'name'), self::NOT_IN_BATCH))],
                'ids' => $list, 'dados' => $args, 'itens' => ['type' => 'array', 'items' => $args],
            ], ['ferramenta']),
        ];

        return $tools;
    }

    /**
     * Prepara cada item de um lote, sem gravar nada. O que não dá para fazer fica de fora, com o motivo.
     *
     * @param  array<string, mixed>  $in
     * @return array<string, mixed> `cartoes` (a ferramenta, o cartão e o `input` de cada item) e `fora` (o item e o motivo),
     *                              ou `erro` quando nenhum item serve
     */
    public function batch(array $in): array
    {
        $name = self::str($in, 'ferramenta');
        if (! self::handles($name) || in_array($name, self::NOT_IN_BATCH, true)) {
            return ['erro' => 'Ferramenta inválida para o lote. Use uma das listadas em ferramenta.'];
        }
        $common = is_array($in['dados'] ?? null) ? $in['dados'] : [];
        $list = array_map(static fn ($id) => ['id' => $id], array_filter((array) ($in['ids'] ?? []), static fn ($id) => is_string($id) && trim($id) !== ''));
        $items = [];
        foreach ([...$list, ...array_filter((array) ($in['itens'] ?? []), 'is_array')] as $item) {
            $item += $common;
            // O mesmo registro com a mesma mudança entra uma vez só; criar dois iguais pode ser o pedido.
            if (! isset($item['id']) || ! in_array($item, $items, true)) {
                $items[] = $item;
            }
        }
        if ($items === []) {
            return ['erro' => 'Informe os registros em ids ou em itens.'];
        }
        $max = in_array($name, self::TOOLS, true) ? self::BATCH_MAX : self::BATCH_MAX_EXTERNAL;
        if (count($items) > $max) {
            return ['erro' => 'São '.count($items)." itens, e cada chamada aceita até $max. Divida em várias chamadas na mesma resposta."];
        }
        $cards = [];
        $out = [];
        $titles = null;
        foreach ($items as $item) {
            $prepared = $this->prepare($name, $item);
            if (isset($prepared['card'])) {
                $cards[] = ['tool' => $name, 'card' => $prepared['card'], 'input' => $prepared['input']];

                continue;
            }
            $titles ??= $prepared['titulos'] ?? null;
            $label = array_values(array_filter(array_map(static fn (string $k) => self::str($item, $k), ['id', 'titulo', 'nome'])))[0] ?? 'item';
            $out[] = ['item' => mb_substr($label, 0, 120), 'motivo' => (string) ($prepared['erro'] ?? 'Não foi possível preparar.')];
        }
        if ($cards === []) {
            $reasons = array_values(array_unique(array_column($out, 'motivo')));

            return ['erro' => count($reasons) === 1 ? $reasons[0] : 'Nenhum item pôde ser preparado.', 'fora' => $out, ...($titles !== null ? ['titulos' => $titles] : [])];
        }

        return ['cartoes' => $cards, 'fora' => $out];
    }

    /**
     * Confere o pedido e monta o cartão de confirmação, sem gravar nada.
     *
     * @param  array<string, mixed>  $in
     * @return array<string, mixed> `card` (título, item, linhas do que muda, aviso) e `input` (o que `apply` grava), ou
     *                              `erro` com o motivo, para o Assistente corrigir o pedido
     */
    public function prepare(string $name, array $in): array
    {
        if (OfficeCharges::handlesWrite($name)) {
            return $this->charges->prepare($name, $in);
        }
        if (OfficeSignatures::handlesWrite($name)) {
            return $this->signatures->prepare($name, $in);
        }
        try {
            return match ($name) {
                'criar_atividade' => $this->createActivity($in),
                'editar_atividade' => $this->editActivity($in),
                'mudar_situacao_atividade' => $this->activityStatus($in),
                'excluir_atividade' => $this->removeActivity($in),
                'criar_processo' => $this->createMatter($in),
                'editar_processo' => $this->editMatter($in),
                'excluir_processo' => $this->removeMatter($in),
                'criar_contato' => $this->createContact($in),
                'editar_contato' => $this->editContact($in),
                'excluir_contato' => $this->removeContact($in),
                'salvar_documento' => $this->saveFiles($in),
                default => ['erro' => 'Ferramenta desconhecida.'],
            };
        } catch (Throwable $e) {
            return ['erro' => self::failure($e)];
        }
    }

    /**
     * Grava o que a pessoa confirmou.
     *
     * @param  array<string, mixed>  $input  o `input` de `prepare`
     * @return array<string, mixed> `ok`, com o id, o título e o link do item quando ele continua existindo, ou `erro`
     */
    public function apply(string $name, array $input): array
    {
        // O que o Assistente grava entra no histórico de cada ficha com a origem "Assistente".
        return AuditService::as('CAPTAIN', fn () => $this->applyConfirmed($name, $input));
    }

    /** @param array<string, mixed> $input */
    private function applyConfirmed(string $name, array $input): array
    {
        if (OfficeCharges::handlesWrite($name)) {
            return $this->charges->apply($name, $input);
        }
        if (OfficeSignatures::handlesWrite($name)) {
            return $this->signatures->apply($name, $input);
        }
        try {
            return match ($name) {
                'criar_atividade' => $this->applyCreateActivity($input),
                'editar_atividade' => $this->applyEditActivity($input),
                'mudar_situacao_atividade' => $this->applyActivityStatus($input),
                'excluir_atividade' => $this->applyRemoveActivity($input),
                'criar_processo' => $this->applyCreateMatter($input),
                'editar_processo' => $this->applyEditMatter($input),
                'excluir_processo' => $this->applyRemoveMatter($input),
                'criar_contato' => $this->applyCreateContact($input),
                'editar_contato' => $this->applyEditContact($input),
                'excluir_contato' => $this->applyRemoveContact($input),
                'salvar_documento' => $this->applySaveFiles($input),
                default => ['erro' => 'Ferramenta desconhecida.'],
            };
        } catch (Throwable $e) {
            return ['erro' => self::failure($e)];
        }
    }

    // ---------------------------------------------------------------- atividades

    /** @param array<string, mixed> $in */
    private function createActivity(array $in): array
    {
        $type = self::str($in, 'tipo');
        if (! isset(OfficeCopilot::ACTIVITY_TYPES[$type])) {
            return ['erro' => 'Tipo inválido: use DEADLINE, TASK, HEARING ou EVENT.'];
        }
        $label = OfficeCopilot::ACTIVITY_TYPES[$type];
        if (! Permissions::canCreateActivity(Ctx::member(), $type)) {
            return ['erro' => "Esta pessoa não pode criar $label."];
        }
        $item = $this->title($type, self::str($in, 'titulo'));
        if (isset($item['erro'])) {
            return $item;
        }
        $when = self::when($type, self::str($in, 'data'), self::str($in, 'hora'), self::str($in, 'horaFim'));
        $matter = null;
        if (self::str($in, 'processoId') !== '') {
            $matter = $this->matterFor(self::str($in, 'processoId'));
        } elseif ($type === 'HEARING') {
            return ['erro' => 'A audiência precisa do processo (processoId).'];
        }
        $responsible = $this->responsible(self::str($in, 'responsavel'));
        $priority = self::priority($in['prioridade'] ?? null) ?? 0;
        $description = self::str($in, 'descricao');
        $payload = ['type' => $type, 'title' => $item['name'], 'titleItemId' => $item['id'], 'priority' => $priority, ...$when, 'matterId' => $matter?->id, ...self::responsibleFields($responsible)];
        if ($type === 'TASK') {
            $payload['taskListId'] = $this->taskList();
        }
        // Sem descrição, a chave fica de fora e vale a descrição padrão do título, como no formulário.
        if ($description !== '') {
            $payload['description'] = self::fit($description, 10000, 'A descrição');
        }
        Controller::validated(ActivitySchemas::activityCreate(), $payload);
        $shown = $description !== '' ? $description : trim((string) ($item['defaultDescription'] ?? ''));

        return [
            'card' => [
                'title' => 'Criar '.$label,
                'item' => $item['name'],
                'changes' => self::rows([
                    ['Data', null, self::whenText($type, $payload['dueDate'] ?? null, $payload['startAt'] ?? null, $payload['endAt'] ?? null, (bool) ($payload['allDay'] ?? false))],
                    ['Processo', null, $matter?->title],
                    ['Responsável', null, $responsible['label']],
                    ['Prioridade', null, $priority > 0 ? self::PRIORITY[$priority] : null],
                    ['Descrição', null, $shown !== '' ? $shown : null],
                ]),
            ],
            'input' => $payload,
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyCreateActivity(array $input): array
    {
        if (Js::truthy($input['matterId'] ?? null)) {
            $this->matterFor((string) $input['matterId']);
        }
        $out = $this->activities->create(Controller::validated(ActivitySchemas::activityCreate(), $input));
        $type = (string) $out['type'];

        return ['ok' => Str::ucfirst(OfficeCopilot::ACTIVITY_TYPES[$type] ?? 'atividade').' criad'.self::ending($type).'.', 'id' => $out['id'], 'titulo' => $out['title'], 'link' => '?activity='.$out['id']];
    }

    /** @param array<string, mixed> $in */
    private function editActivity(array $in): array
    {
        $a = $this->activityFor(self::str($in, 'id'));
        if (! $this->activities->perms(Ctx::member(), $a)['canEdit']) {
            return ['erro' => 'Esta pessoa não pode editar esta atividade.'];
        }
        $patch = [];
        $rows = [];
        $title = self::str($in, 'titulo');
        if ($title !== '' && self::key($title) !== self::key((string) $a->title)) {
            $item = $this->title($a->type, $title);
            if (isset($item['erro'])) {
                return $item;
            }
            $patch += ['title' => $item['name'], 'titleItemId' => $item['id']];
            $rows[] = ['Título', $a->title, $item['name']];
        }
        [$date, $time, $end] = [self::str($in, 'data'), self::str($in, 'hora'), self::str($in, 'horaFim')];
        if ($date !== '' || $time !== '' || $end !== '') {
            $when = self::when($a->type, $date, $time, $end, $a);
            $current = self::activityDates($a);
            if (array_filter($when, static fn ($v, $k) => $v !== ($current[$k] ?? null), ARRAY_FILTER_USE_BOTH) !== []) {
                // Vai o conjunto inteiro (início, término e dia todo), para o término acompanhar o início.
                $patch += $when;
                $rows[] = ['Data', self::activityWhen($a), self::whenText($a->type, $when['dueDate'] ?? null, $when['startAt'] ?? null, $when['endAt'] ?? null, (bool) ($when['allDay'] ?? false))];
            }
        }
        $matterId = self::str($in, 'processoId');
        if ($matterId !== '' && $matterId !== $a->matterId) {
            $matter = $this->matterFor($matterId);
            $patch['matterId'] = $matter->id;
            $rows[] = ['Processo', $this->matterTitle($a->matterId) ?? '—', $matter->title];
        }
        if (is_string($in['descricao'] ?? null)) {
            $description = trim($in['descricao']);
            if ($description !== trim((string) $a->description)) {
                $patch['description'] = $description !== '' ? self::fit($description, 10000, 'A descrição') : null;
                $rows[] = ['Descrição', trim((string) $a->description) ?: '—', $description !== '' ? $description : '—'];
            }
        }
        $name = self::str($in, 'responsavel');
        if ($name !== '') {
            $responsible = $this->responsible($name);
            if (! self::sameResponsible($responsible, $a->responsibleId, $a->responsibleTeamId)) {
                // Um ou outro: o serviço limpa o campo que não veio (ActivitiesService::update).
                $patch[$responsible['kind'] === 'TEAM' ? 'responsibleTeamId' : 'responsibleId'] = $responsible['id'];
                $rows[] = ['Responsável', $this->responsibleName($a->responsibleId, $a->responsibleTeamId), $responsible['label']];
            }
        }
        $priority = self::priority($in['prioridade'] ?? null);
        if ($priority !== null && $priority !== (int) $a->priority) {
            $patch['priority'] = $priority;
            $rows[] = ['Prioridade', self::PRIORITY[(int) $a->priority] ?? '—', self::PRIORITY[$priority]];
        }
        if ($patch === []) {
            return ['erro' => 'Nada a mudar: o que foi pedido já está assim na atividade.'];
        }
        Controller::validated(ActivitySchemas::activityUpdate(), $patch);

        return [
            'card' => ['title' => 'Editar '.(OfficeCopilot::ACTIVITY_TYPES[$a->type] ?? 'atividade'), 'item' => $a->title, 'warning' => self::inSeries($a) ? 'Da série, só esta ocorrência muda.' : null, 'changes' => self::rows($rows)],
            'input' => ['id' => $a->id, 'patch' => $patch, 'version' => (int) $a->version],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyEditActivity(array $input): array
    {
        $a = $this->activityFor((string) ($input['id'] ?? ''));
        $patch = is_array($input['patch'] ?? null) ? $input['patch'] : [];
        if (Js::truthy($patch['matterId'] ?? null)) {
            $this->matterFor((string) $patch['matterId']);
        }
        // O schema de edição completa as chaves que faltam com nulo: só seguem as que o pedido trouxe.
        $clean = array_intersect_key(Controller::validated(ActivitySchemas::activityUpdate(), $patch), $patch);
        $seen = (int) ($input['version'] ?? 0);
        $out = $this->activities->update($a->id, $clean + ['version' => $this->ownWrite("activity:$a->id", $seen, (int) $a->version, $clean) ? (int) $a->version : $seen], 'this');
        $this->wrote("activity:$a->id", $seen, (int) $a->version, (int) Activity::query()->where('id', $a->id)->value('version'), $clean);

        return ['ok' => 'Alteração gravada.', 'id' => $out['id'], 'titulo' => $out['title'], 'link' => '?activity='.$out['id']];
    }

    /** @param array<string, mixed> $in */
    private function activityStatus(array $in): array
    {
        $a = $this->activityFor(self::str($in, 'id'));
        $status = ['concluida' => 'DONE', 'aberta' => 'OPEN', 'cancelada' => 'CANCELED'][self::str($in, 'situacao')] ?? null;
        if ($status === null) {
            return ['erro' => 'Situação inválida: use concluida, aberta ou cancelada.'];
        }
        if (! $this->activities->perms(Ctx::member(), $a)['canComplete']) {
            return ['erro' => 'Esta pessoa não pode mudar a situação desta atividade.'];
        }
        if ($a->status === $status) {
            return ['erro' => 'A atividade já está '.self::STATUS[$status].'.'];
        }
        $result = mb_substr(self::str($in, 'resultado'), 0, 5000);
        $verb = ['DONE' => 'Concluir', 'OPEN' => 'Reabrir', 'CANCELED' => 'Cancelar'][$status];

        return [
            'card' => [
                'title' => $verb.' '.(OfficeCopilot::ACTIVITY_TYPES[$a->type] ?? 'atividade'),
                'item' => $a->title,
                'changes' => self::rows([
                    ['Situação', Str::ucfirst(self::STATUS[$a->status] ?? (string) $a->status), Str::ucfirst(self::STATUS[$status])],
                    [$status === 'CANCELED' ? 'Motivo' : 'Resultado', null, $result !== '' ? $result : null],
                ]),
            ],
            'input' => ['id' => $a->id, 'status' => $status, 'result' => $result !== '' ? $result : null, 'version' => (int) $a->version],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyActivityStatus(array $input): array
    {
        $a = $this->activityFor((string) ($input['id'] ?? ''));
        $out = $this->activities->setStatus($a->id, (string) ($input['status'] ?? ''), ['result' => $input['result'] ?? null]);
        $this->wrote("activity:$a->id", (int) ($input['version'] ?? 0), (int) $a->version, (int) Activity::query()->where('id', $a->id)->value('version'), ['status' => $out['status']]);

        return ['ok' => 'Situação gravada: '.(self::STATUS[$out['status']] ?? $out['status']).'.', 'id' => $out['id'], 'titulo' => $out['title'], 'link' => '?activity='.$out['id']];
    }

    /** @param array<string, mixed> $in */
    private function removeActivity(array $in): array
    {
        $a = $this->activityFor(self::str($in, 'id'));
        if (! $this->activities->perms(Ctx::member(), $a)['canDelete']) {
            return ['erro' => 'Esta pessoa não pode excluir esta atividade.'];
        }
        $series = self::inSeries($a);

        return [
            'card' => [
                'title' => 'Excluir '.(OfficeCopilot::ACTIVITY_TYPES[$a->type] ?? 'atividade'),
                'item' => $a->title,
                'danger' => true,
                'changes' => self::rows([['Data', null, self::activityWhen($a)], ['Processo', null, $this->matterTitle($a->matterId)]]),
                'warning' => 'Vai para a lixeira, onde fica por 30 dias.'.($series ? ' Da série, só esta ocorrência sai.' : ''),
            ],
            'input' => ['id' => $a->id],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyRemoveActivity(array $input): array
    {
        $a = $this->activityFor((string) ($input['id'] ?? ''));
        $this->activities->remove($a->id, 'this');

        return ['ok' => Str::ucfirst(OfficeCopilot::ACTIVITY_TYPES[$a->type] ?? 'atividade').' excluíd'.self::ending($a->type).': fica na lixeira por 30 dias.', 'titulo' => $a->title];
    }

    private static function inSeries(Activity $a): bool
    {
        return Js::truthy($a->recurrenceRule) || Js::truthy($a->recurrenceParentId);
    }

    /** Atividade que a pessoa vê, fora dos registros de andamento e dos processos em segredo de justiça. */
    private function activityFor(string $id): Activity
    {
        if ($id === '') {
            throw self::no('Informe o id da atividade.');
        }
        $a = $this->activities->findVisible($id);
        if ($a->type === 'RECORD') {
            throw self::no('Registros de andamento não são alterados pelo Assistente.');
        }
        if (OfficeSecrecy::covers($a)) {
            throw new AppError(422, 'CAPTAIN_SECRECY', OfficeContext::SECRECY);
        }

        return $a;
    }

    /**
     * Título da tabela do escritório para o tipo. Fora da tabela, o Assistente recebe os mais parecidos e tenta de novo.
     *
     * @return array<string, mixed>
     */
    private function title(string $type, string $title): array
    {
        $label = OfficeCopilot::ACTIVITY_TYPES[$type] ?? 'atividade';
        if ($title === '') {
            return ['erro' => 'Informe o título.'];
        }
        $items = $this->copilot->titleCatalog()[$type] ?? [];
        if ($items === []) {
            return ['erro' => "O escritório não tem títulos de $label cadastrados, e a atividade só é criada com um título da tabela. Peça para cadastrar um nas configurações das atividades e tentar de novo."];
        }
        $item = OfficeCopilot::findTitle($title, $items);
        if ($item === null) {
            return [
                'erro' => 'O título "'.mb_substr($title, 0, 120).'" não está na tabela de títulos de '.$label.' do escritório. Chame de novo com o nome exato de um destes, o que melhor descreve o pedido, e ponha o que for específico do caso na descrição.',
                'titulos' => OfficeCopilot::closestTitles($title, $items),
            ];
        }

        return $item + ['defaultDescription' => ActivityTitleItem::query()->where('id', $item['id'])->value('defaultDescription')];
    }

    /**
     * Campos de data no formato do serviço: o vencimento no prazo e na tarefa; o início e o término (em UTC, a partir da
     * hora de Brasília) na audiência e no evento. Na edição, o que não veio fica como está, e o término acompanha o início,
     * mantendo a duração.
     *
     * @return array<string, mixed>
     */
    private static function when(string $type, string $date, string $time, string $end, ?Activity $current = null): array
    {
        if ($date !== '' && ! self::validDate($date)) {
            throw self::no('Data inválida: use AAAA-MM-DD.');
        }
        foreach ([$time, $end] as $t) {
            if ($t !== '' && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t) !== 1) {
                throw self::no('Hora inválida: use HH:MM.');
            }
        }
        if ($type === 'DEADLINE' || $type === 'TASK') {
            if ($date === '') {
                throw self::no('Informe a data (AAAA-MM-DD).');
            }

            return ['dueDate' => $date];
        }
        $start = $current?->startAt?->copy()->setTimezone(OfficeContext::TZ);
        $day = $date !== '' ? $date : $start?->format('Y-m-d');
        if ($day === null) {
            throw self::no('Informe a data (AAAA-MM-DD).');
        }
        $allDay = $time === '' && $end === '' && ($current === null ? $type === 'EVENT' : (bool) $current->allDay);
        if ($allDay) {
            $last = $start !== null && $current->endAt !== null ? $current->endAt->copy()->setTimezone(OfficeContext::TZ) : null;
            $days = $last !== null ? max(0, (int) round($start->copy()->startOfDay()->diffInDays($last->startOfDay(), false))) : 0;

            return ['startAt' => self::utc($day, '00:00'), 'endAt' => self::utc(Carbon::parse($day)->addDays($days)->format('Y-m-d'), '00:00'), 'allDay' => true];
        }
        $hour = $time !== '' ? $time : ($start !== null && ! $current?->allDay ? $start->format('H:i') : null);
        if ($hour === null) {
            throw self::no($type === 'HEARING' ? 'Informe a hora da audiência (HH:MM).' : 'Informe a hora do evento (HH:MM).');
        }
        $startAt = self::utc($day, $hour);
        if ($end !== '') {
            $endAt = self::utc($day, $end);
        } elseif ($current?->startAt !== null && $current->endAt !== null && ! $current->allDay) {
            $endAt = Carbon::parse($startAt)->addSeconds($current->endAt->getTimestamp() - $current->startAt->getTimestamp())->utc()->format(self::ISO);
        } else {
            $endAt = $type === 'EVENT' ? Carbon::parse($startAt)->addHour()->utc()->format(self::ISO) : null;
        }
        if ($endAt !== null && $endAt < $startAt) {
            throw self::no('O término deve ser depois do início.');
        }

        return ['startAt' => $startAt, 'endAt' => $endAt, 'allDay' => false];
    }

    /** @return array{dueDate: ?string, startAt: ?string, endAt: ?string, allDay: bool} */
    private static function activityDates(Activity $a): array
    {
        return [
            'dueDate' => ActivityUtils::isoOf($a->dueDate),
            'startAt' => $a->startAt?->copy()->utc()->format(self::ISO),
            'endAt' => $a->endAt?->copy()->utc()->format(self::ISO),
            'allDay' => (bool) $a->allDay,
        ];
    }

    private static function activityWhen(Activity $a): string
    {
        $d = self::activityDates($a);

        return self::whenText($a->type, $d['dueDate'], $d['startAt'], $d['endAt'], $d['allDay']);
    }

    /** Quando é a atividade, como no cartão: "15/12/2026" ou "15/12/2026, 14:00 às 15:00". */
    private static function whenText(string $type, ?string $dueDate, ?string $startAt, ?string $endAt, bool $allDay): string
    {
        if ($type === 'DEADLINE' || $type === 'TASK' || $startAt === null) {
            return $dueDate !== null ? self::br($dueDate) : 'Sem data';
        }
        $start = Carbon::parse($startAt)->setTimezone(OfficeContext::TZ);
        if ($allDay) {
            return OfficeContext::allDay($start, $endAt !== null ? Carbon::parse($endAt)->setTimezone(OfficeContext::TZ) : null);
        }
        $text = $start->format('d/m/Y, H:i');
        if ($endAt !== null) {
            $finish = Carbon::parse($endAt)->setTimezone(OfficeContext::TZ);
            $text .= $finish->isSameDay($start) ? ' às '.$finish->format('H:i') : ' até '.$finish->format('d/m/Y, H:i');
        }

        return $text;
    }

    private static function utc(string $date, string $time): string
    {
        return Carbon::createFromFormat('Y-m-d H:i', "$date $time", OfficeContext::TZ)->utc()->format(self::ISO);
    }

    /** Lista de tarefas padrão de quem pede, a mesma do formulário (criada na primeira vez). */
    private function taskList(): string
    {
        $id = $this->taskLists->list()[0]['id'] ?? null;

        return is_string($id) ? $id : throw self::no('Não achei a lista de tarefas de quem pede.');
    }

    // ---------------------------------------------------------------- processos

    /** @param array<string, mixed> $in */
    private function createMatter(array $in): array
    {
        $type = self::str($in, 'tipo') === 'caso' ? 'CASE' : 'LAWSUIT';
        self::requireLawsuit($type, $in);
        [$clients, $clientLabels] = $this->parties($in['clientes'] ?? [], true);
        if ($clients === []) {
            return ['erro' => 'Informe ao menos um cliente, com a qualificação (clientes).'];
        }
        [$others, $otherLabels] = $this->parties($in['envolvidos'] ?? [], false);
        $responsible = $this->responsible(self::str($in, 'responsavel'));
        $date = self::str($in, 'distribuidoEm');
        if ($date !== '' && ! self::validDate($date)) {
            throw self::no('Data de distribuição inválida: use AAAA-MM-DD.');
        }
        $cnj = (string) preg_replace('/\D/', '', self::str($in, 'cnj'));
        $payload = [
            'type' => $type, 'title' => '', 'parties' => [...$clients, ...$others],
            'cnjNumber' => $cnj !== '' ? $cnj : null,
            'actionType' => self::nullable(self::str($in, 'acao'), 300),
            'subject' => self::nullable(self::str($in, 'assunto'), 300),
            'courtDivision' => self::nullable(self::str($in, 'juizo'), 300),
            'claimValue' => self::money(self::str($in, 'valorCausa')),
            'distributedAt' => $date !== '' ? $date : null,
            'notes' => self::fit(self::str($in, 'observacoes'), 20000, 'As observações') ?: null,
            ...self::responsibleFields($responsible, true),
            'visibility' => 'PUBLIC',
        ];
        MattersUtil::zb(MatterSchemas::matter(), $payload);

        return [
            'card' => [
                'title' => $type === 'CASE' ? 'Criar caso' : 'Criar processo',
                'item' => implode(' x ', array_filter([preg_replace('/ \(.*\)$/', '', $clientLabels[0] ?? ''), preg_replace('/ \(.*\)$/', '', $otherLabels[0] ?? '')])),
                'changes' => self::rows([
                    ['Clientes', null, implode('; ', $clientLabels)],
                    ['Envolvidos', null, $otherLabels !== [] ? implode('; ', $otherLabels) : null],
                    ['Número CNJ', null, self::matterValue('cnjNumber', $payload['cnjNumber'], null)],
                    ['Ação', null, $payload['actionType']],
                    ['Assunto', null, $payload['subject']],
                    ['Juízo', null, MatterWrites::courtDivision($payload)],
                    ['Valor da causa', null, self::matterValue('claimValue', $payload['claimValue'], null)],
                    ['Distribuído em', null, self::matterValue('distributedAt', $payload['distributedAt'], null)],
                    ['Responsável', null, $responsible['label']],
                    ['Observações', null, self::matterValue('notes', $payload['notes'], null)],
                ]),
            ],
            'input' => $payload,
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyCreateMatter(array $input): array
    {
        $out = $this->matters->create(MattersUtil::zb(MatterSchemas::matter(), $input));

        return ['ok' => ($out['type'] === 'CASE' ? 'Caso' : 'Processo').' cadastrado.', 'id' => $out['id'], 'titulo' => $out['title'], 'link' => '/app/matters/'.$out['id']];
    }

    /** @param array<string, mixed> $in */
    private function editMatter(array $in): array
    {
        $m = $this->matterFor(self::str($in, 'id'));
        if (! ($this->matters->permissions($m)['canEdit'] ?? false)) {
            return ['erro' => 'Esta pessoa não pode editar este processo.'];
        }
        self::requireLawsuit((string) $m->type, $in);
        $current = $this->matterPayload($m);
        $patch = [];
        $rows = [];
        foreach (self::MATTER_FIELDS as $arg => [$field, $label]) {
            if (! array_key_exists($arg, $in) || ! is_scalar($in[$arg])) {
                continue;
            }
            $raw = trim((string) $in[$arg]);
            $value = match ($field) {
                'cnjNumber' => self::nullable((string) preg_replace('/\D/', '', $raw), 30),
                'claimValue', 'convictionValue' => self::money($raw),
                'distributedAt' => $raw === '' ? null : (self::validDate($raw) ? $raw : throw self::no('Data de distribuição inválida: use AAAA-MM-DD.')),
                'notes' => self::fit($raw, 20000, 'As observações') ?: null,
                default => self::nullable($raw, 300),
            };
            // O juízo é gravado no formato do Orvya: é esse nome que o cartão mostra.
            $after = $field === 'courtDivision' ? self::nullable(MatterWrites::courtDivision(array_merge($current, $patch, [$field => $value])), 300) : $value;
            if ($after === ($current[$field] ?? null)) {
                continue;
            }
            $patch[$field] = $value;
            $rows[] = [$label, self::matterValue($field, $current[$field] ?? null), self::matterValue($field, $after)];
        }
        $append = self::str($in, 'acrescentarObservacao');
        if ($append !== '') {
            $base = trim((string) (array_key_exists('notes', $patch) ? $patch['notes'] : ($current['notes'] ?? '')));
            $patch['notes'] = self::fit(($base !== '' ? $base."\n" : '').$append, 20000, 'Com este acréscimo, as observações');
            $rows[] = ['Acrescentar às observações', null, $append];
        }
        if (self::str($in, 'marcarCliente') !== '') {
            [$patch['parties'], $label] = $this->markClient($m, $current['parties'], self::str($in, 'marcarCliente'), mb_substr(self::str($in, 'qualificacaoCliente'), 0, 100));
            $rows[] = ['Cliente', '—', $label];
        }
        $name = self::str($in, 'responsavel');
        if ($name !== '') {
            $responsible = $this->responsible($name);
            if (! self::sameResponsible($responsible, $m->responsibleId, $m->responsibleTeamId)) {
                $patch += self::responsibleFields($responsible, true);
                $rows[] = ['Responsável', $this->responsibleName($m->responsibleId, $m->responsibleTeamId), $responsible['label']];
            }
        }
        $status = ['ativo' => 'ACTIVE', 'encerrado' => 'CLOSED'][self::str($in, 'situacao')] ?? null;
        if ($status === $m->status) {
            $status = null;
        }
        if ($status !== null) {
            $rows[] = ['Situação', $m->status === 'CLOSED' ? 'Encerrado' : 'Ativo', $status === 'CLOSED' ? 'Encerrado' : 'Ativo'];
        }
        if ($patch === [] && $status === null) {
            return ['erro' => 'Nada a mudar: o que foi pedido já está assim no processo.'];
        }
        if ($patch !== []) {
            $next = MattersUtil::zb(MatterSchemas::matter($current['parties'], $m->visibility === 'TEAM' && ! $m->teamId), array_merge($current, $patch));
            if ($status !== 'CLOSED') {
                MatterWrites::requireUnlinked($m, $next);
            }
        }

        // Os mesmos avisos da ficha: encerrar desliga o monitoramento, e reabrir não o religa.
        $warning = match (true) {
            $status === 'CLOSED' && ($m->isMonitored || MatterInstance::query()->where('matterId', $m->id)->where('isMonitored', true)->exists()) => 'O monitoramento no tribunal será desligado e não volta sozinho se o processo for ativado de novo.',
            $status === 'ACTIVE' && $m->type === 'LAWSUIT' && Js::truthy($patch['cnjNumber'] ?? $m->cnjNumber) && FeatureAccess::enabled('lawsuitSearch', Ctx::tenantId()) => 'O monitoramento no tribunal segue desligado: para voltar a buscar andamentos, use “Vincular ao tribunal” na página do processo.',
            default => null,
        };

        return [
            'card' => ['title' => 'Editar '.($m->type === 'CASE' ? 'caso' : 'processo'), 'item' => $m->title, 'warning' => $warning, 'changes' => self::rows($rows)],
            'input' => ['id' => $m->id, 'patch' => $patch, 'status' => $status, 'version' => (int) $m->version],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyEditMatter(array $input): array
    {
        $m = $this->matterFor((string) ($input['id'] ?? ''));
        $patch = is_array($input['patch'] ?? null) ? $input['patch'] : [];
        $status = Js::truthy($input['status'] ?? null) ? (string) $input['status'] : null;
        [$seen, $before] = [(int) ($input['version'] ?? 0), (int) $m->version];
        $fields = $patch + ($status !== null ? ['status' => $status] : []);
        if ($patch !== [] && $seen !== $before && ! $this->ownWrite("matter:$m->id", $seen, $before, $fields)) {
            throw self::no('O processo foi alterado por outra pessoa depois do pedido. Consulte de novo e peça a alteração outra vez.');
        }
        // A situação vai antes: a troca de responsável pode tirar de quem pede o acesso ao processo.
        if ($status !== null) {
            $this->matters->setStatus($m->id, $status);
            $m = $this->matterFor($m->id);
        }
        $notice = null;
        if ($patch !== []) {
            try {
                // A edição do processo substitui o cadastro inteiro: vai o atual com o que mudou.
                $current = $this->matterPayload($m);
                $this->matters->update($m->id, MattersUtil::zb(MatterSchemas::matter($current['parties'], $m->visibility === 'TEAM' && ! $m->teamId), array_merge($current, $patch)), (int) $m->version);
            } catch (Throwable $e) {
                if ($status === null) {
                    throw $e;
                }
                $notice = 'Só a situação mudou; os outros dados não foram gravados: '.self::failure($e);
            }
        }
        $this->wrote("matter:$m->id", $seen, $before, (int) Matter::query()->where('id', $m->id)->value('version'), $fields);

        return ['ok' => $notice === null ? 'Alteração gravada.' : 'Situação gravada.', 'id' => $m->id, 'titulo' => $this->matterTitle($m->id) ?? $m->title, 'link' => '/app/matters/'.$m->id, ...($notice !== null ? ['aviso' => $notice] : [])];
    }

    /**
     * O registro só mudou, desde o cartão, pelos outros cartões da mesma resposta, e em campos diferentes.
     *
     * @param  array<string, mixed>  $fields
     */
    private function ownWrite(string $record, mixed $seen, mixed $now, array $fields): bool
    {
        $own = $this->own[$record] ?? null;

        return $own !== null && $own['to'] === $now && in_array($seen, $own['from'], true) && array_intersect_key($fields, $own['fields']) === [];
    }

    /**
     * Anota o que este cartão gravou. Se outra pessoa mexeu no registro entre o cartão (`$seen`) e a gravação (`$before`),
     * nada é anotado, e o cartão seguinte continua recusado.
     *
     * @param  array<string, mixed>  $fields
     */
    private function wrote(string $record, mixed $seen, mixed $before, mixed $now, array $fields): void
    {
        if ($seen !== $before && ! $this->ownWrite($record, $seen, $before, [])) {
            return;
        }
        $own = $this->own[$record] ?? ['from' => [], 'to' => null, 'fields' => []];
        $this->own[$record] = ['from' => [...$own['from'], $seen], 'to' => $now, 'fields' => $own['fields'] + $fields];
    }

    /** Recusa, no caso, os dados que só o processo judicial grava. @param array<string, mixed> $in */
    private static function requireLawsuit(string $type, array $in): void
    {
        $extra = $type === 'CASE' ? array_filter(self::LAWSUIT_ONLY, static fn (string $arg) => self::str($in, $arg) !== '') : [];
        if ($extra !== []) {
            throw self::no('Caso não tem estes campos, que são de processo judicial: '.implode(', ', array_map(static fn (string $arg) => Str::lcfirst(self::MATTER_FIELDS[$arg][1]), $extra)).'. Se for importante, registre nas observações.');
        }
    }

    /**
     * Uma das partes já cadastradas passa a ser cliente (o processo importado chega sem cliente marcado).
     *
     * @param  list<array<string, mixed>>  $parties
     * @return array{0: list<array<string, mixed>>, 1: string} as partes com a marca e o texto do cartão
     */
    private function markClient(Matter $m, array $parties, string $wanted, string $role): array
    {
        $rows = MatterParty::query()->where('matterId', $m->id)->with('contact:id,name')->orderBy('id')->get();
        $found = $rows->filter(static fn (MatterParty $p) => $p->contactId === $wanted || self::key((string) $p->contact?->name) === self::key($wanted));
        if ($found->count() !== 1) {
            throw self::no($found->isEmpty()
                ? 'Esta pessoa não é parte do processo. Partes: '.($rows->map(static fn (MatterParty $p) => $p->contact?->name)->filter()->implode(', ') ?: 'nenhuma').'. Partes novas são cadastradas na tela do processo.'
                : 'Há mais de uma parte com este nome: mande o contatoId em marcarCliente.');
        }
        $index = (int) $found->keys()->first();
        $party = $rows[$index];
        if ($party->isClient) {
            throw self::no($party->contact?->name.' já é cliente neste processo.');
        }
        $current = Js::truthy($party->roleId) ? StakeholderRole::query()->where('id', $party->roleId)->value('name') : null;
        if ($current === null && $role === '') {
            throw self::no('Informe a qualificação do cliente em qualificacaoCliente (ex.: Autor, Réu, Reclamante).');
        }
        $parties[$index]['isClient'] = true;
        if ($current === null) {
            $parties[$index]['roleName'] = $role;
        }

        return [$parties, $party->contact?->name.' ('.($current ?? $role).')'];
    }

    /** @param array<string, mixed> $in */
    private function removeMatter(array $in): array
    {
        $m = $this->matterFor(self::str($in, 'id'));
        if (! ($this->matters->permissions($m)['canDelete'] ?? false)) {
            return ['erro' => 'Esta pessoa não pode excluir este processo.'];
        }
        MatterRemoval::requireNoFinancial($m->id);
        $open = Activity::query()->whereNull('deletedAt')->where('matterId', $m->id)->whereIn('type', ['DEADLINE', 'HEARING'])->where('status', 'OPEN')->count();

        return [
            'card' => [
                'title' => 'Excluir '.($m->type === 'CASE' ? 'caso' : 'processo'),
                'item' => $m->title,
                'danger' => true,
                'changes' => self::rows([
                    ['Número CNJ', null, Js::truthy($m->cnjNumber) ? self::matterValue('cnjNumber', (string) $m->cnjNumber, null) : null],
                    ['Prazos e audiências em aberto', null, $open > 0 ? (string) $open : null],
                ]),
                'warning' => 'Vai para a lixeira, onde fica por 30 dias, com as partes, os andamentos, os prazos, as audiências, os honorários a faturar e as despesas sem fatura. O monitoramento é desligado; tarefas, eventos, atendimentos e documentos ficam sem processo.',
            ],
            'input' => ['id' => $m->id],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyRemoveMatter(array $input): array
    {
        $m = $this->matterFor((string) ($input['id'] ?? ''));
        $this->matters->remove($m->id);

        return ['ok' => ($m->type === 'CASE' ? 'Caso' : 'Processo').' excluído.', 'titulo' => $m->title];
    }

    /** Processo que a pessoa vê, fora do segredo de justiça. */
    private function matterFor(string $id): Matter
    {
        if ($id === '') {
            throw self::no('Informe o id do processo.');
        }
        $m = $this->matters->getVisible($id);
        if ($m->judicialSecrecy) {
            throw new AppError(422, 'CAPTAIN_SECRECY', OfficeContext::SECRECY);
        }

        return $m;
    }

    private function matterTitle(?string $id): ?string
    {
        return Js::truthy($id) ? Matter::query()->where('id', $id)->value('title') : null;
    }

    /**
     * Cadastro atual no formato da edição, que substitui tudo: cada campo como está, para só mudar o que foi pedido. O
     * segredo de justiça fica de fora (ausente, não muda).
     *
     * @return array<string, mixed>
     */
    private function matterPayload(Matter $m): array
    {
        $parties = MatterParty::query()->where('matterId', $m->id)->orderBy('id')->get(['contactId', 'roleId', 'pole', 'isClient', 'isMainClient']);

        return [
            'type' => $m->type,
            'title' => (string) $m->title,
            'parties' => $parties->map(static fn (MatterParty $p) => [
                'contactId' => $p->contactId, 'roleId' => $p->roleId, 'pole' => $p->pole, 'isClient' => (bool) $p->isClient, 'isMainClient' => (bool) $p->isMainClient,
            ])->all(),
            'instance' => $m->instance,
            'cnjNumber' => $m->cnjNumber,
            'courtId' => $m->courtId,
            'courtDivision' => $m->courtDivision,
            'courtBranch' => $m->courtBranch,
            'courtForum' => $m->courtForum,
            'actionType' => $m->actionType,
            'tribunalUrl' => $m->tribunalUrl,
            'subject' => $m->subject,
            'notes' => $m->notes,
            'claimValue' => $m->claimValue,
            'convictionValue' => $m->convictionValue,
            'distributedAt' => $m->distributedAt?->format('Y-m-d'),
            'responsibleId' => $m->responsibleId,
            'responsibleTeamId' => $m->responsibleTeamId,
            'visibility' => $m->visibility,
            'teamId' => $m->teamId,
        ];
    }

    /**
     * Partes do processo novo: o contato pelo id, ou pelo nome (o mesmo nome já cadastrado vira esse contato; sem
     * cadastro, o Orvya cria o contato ao gravar), com a qualificação.
     *
     * @return array{0: list<array<string, mixed>>, 1: list<string>} as partes e o texto de cada uma no cartão
     */
    private function parties(mixed $list, bool $client): array
    {
        $parties = [];
        $labels = [];
        foreach (is_array($list) ? $list : [] as $p) {
            if (! is_array($p)) {
                continue;
            }
            $id = self::str($p, 'contatoId');
            $name = mb_substr(self::str($p, 'nome'), 0, 200);
            $role = mb_substr(self::str($p, 'qualificacao'), 0, 100);
            if ($id !== '') {
                $contact = Contact::query()->whereNull('deletedAt')->find($id, ['id', 'name']);
                if (! $contact) {
                    throw self::no("Contato não encontrado: $id.");
                }
                $party = ['contactId' => $contact->id];
                $label = (string) $contact->name;
            } elseif ($name !== '') {
                $same = Contact::query()->whereNull('deletedAt')->whereRaw('f_unaccent(lower("name")) = f_unaccent(lower(?))', [$name])->limit(2)->get(['id', 'name']);
                if ($same->count() > 1) {
                    throw self::no('Há mais de um contato chamado "'.$name.'". Use buscar_contatos e mande o contatoId.');
                }
                $party = $same->count() === 1 ? ['contactId' => $same[0]->id] : ['contactName' => $name];
                $label = $same->count() === 1 ? (string) $same[0]->name : $name.' (contato novo)';
            } else {
                continue;
            }
            if ($client && $role === '') {
                throw self::no('Informe a qualificação de cada cliente (ex.: Autor, Réu, Reclamante).');
            }
            $parties[] = $party + ['roleName' => $role !== '' ? $role : null, 'isClient' => $client, 'isMainClient' => false];
            $labels[] = $label.($role !== '' ? " ($role)" : '');
        }

        return [$parties, $labels];
    }

    private static function matterValue(string $field, ?string $value, ?string $empty = '—'): ?string
    {
        if ($value === null || $value === '') {
            return $empty;
        }

        return match ($field) {
            'cnjNumber' => strlen($value) === 20 ? Validators::formatCnj($value) : $value,
            'claimValue', 'convictionValue' => 'R$ '.number_format((float) $value, 2, ',', '.'),
            'distributedAt' => self::br($value),
            default => $value,
        };
    }

    /** Valor em reais como o cadastro grava ("1500.5"): aceita "1.500,50", "1500,50" e "1500.50". */
    private static function money(string $value): ?string
    {
        $v = trim(str_replace(['R$', ' '], '', $value));
        if ($v === '') {
            return null;
        }
        if (str_contains($v, ',')) {
            $v = str_replace(['.', ','], ['', '.'], $v);
        }
        if (preg_match('/^-?\d{1,12}(\.\d{1,2})?$/', $v) !== 1) {
            throw self::no('Valor inválido: use reais, como 15000.50.');
        }

        return DecimalValue::normalize($v);
    }

    // ---------------------------------------------------------------- contatos

    /** @param array<string, mixed> $in */
    private function createContact(array $in): array
    {
        $name = mb_substr(self::str($in, 'nome'), 0, 200);
        if ($name === '') {
            return ['erro' => 'Informe o nome do contato.'];
        }
        $kind = self::str($in, 'tipo') === 'empresa' ? 'COMPANY' : 'PERSON';
        $birth = self::str($in, 'nascimento');
        if ($birth !== '' && ! self::validDate($birth)) {
            throw self::no('Data de nascimento inválida: use AAAA-MM-DD.');
        }
        $documents = array_filter(['cpf' => (string) preg_replace('/\D/', '', self::str($in, 'cpf')), 'cnpj' => Validators::cleanCpfCnpj(self::str($in, 'cnpj'))], static fn (string $v) => $v !== '');
        $phones = self::phones($in['telefones'] ?? []);
        $emails = self::emails($in['emails'] ?? []);
        $payload = [
            'kind' => $kind,
            'isClient' => ($in['cliente'] ?? false) === true,
            'name' => $name,
            'nickname' => self::nullable(self::str($in, 'apelido'), 200),
            'profession' => self::nullable(self::str($in, 'profissao'), 200),
            'maritalStatus' => self::nullable(self::str($in, 'estadoCivil'), 100),
            'birthDate' => $birth !== '' ? $birth : null,
            'comments' => self::fit(self::str($in, 'observacoes'), 5000, 'As observações') ?: null,
            'documents' => $documents,
            'phones' => array_map(static fn (string $n) => ['type' => 'MOBILE_BUSINESS', 'number' => $n], $phones),
            'emails' => array_map(static fn (string $e) => ['type' => 'BUSINESS', 'address' => $e], $emails),
        ];
        Controller::validated(ContactSchemas::contact(), $payload);
        $same = Contact::query()->whereNull('deletedAt')->whereRaw('f_unaccent(lower("name")) = f_unaccent(lower(?))', [$name])->exists();

        return [
            'card' => [
                'title' => 'Criar contato',
                'item' => $name,
                'warning' => $same ? 'Já existe um contato com este nome.' : null,
                'changes' => self::rows([
                    ['Tipo', null, $kind === 'COMPANY' ? 'Empresa' : 'Pessoa'],
                    ['Cliente', null, $payload['isClient'] ? 'Sim' : 'Não'],
                    ['CPF', null, isset($documents['cpf']) ? self::document('cpf', $documents['cpf']) : null],
                    ['CNPJ', null, isset($documents['cnpj']) ? self::document('cnpj', $documents['cnpj']) : null],
                    ['Telefones', null, $phones !== [] ? implode(', ', $phones) : null],
                    ['E-mails', null, $emails !== [] ? implode(', ', $emails) : null],
                    ['Nascimento', null, $birth !== '' ? self::br($birth) : null],
                    ['Profissão', null, $payload['profession']],
                    ['Estado civil', null, $payload['maritalStatus']],
                    ['Apelido', null, $payload['nickname']],
                    ['Observações', null, $payload['comments']],
                ]),
            ],
            'input' => $payload,
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyCreateContact(array $input): array
    {
        $out = $this->contacts->create(Controller::validated(ContactSchemas::contact(), $input));

        return ['ok' => 'Contato cadastrado.', 'id' => $out['id'], 'titulo' => $out['name'], 'link' => '/app/contacts/'.$out['id']];
    }

    /** @param array<string, mixed> $in */
    private function editContact(array $in): array
    {
        $c = $this->contactFor(self::str($in, 'id'));
        if (! Permissions::canEditRecord(Ctx::member(), ['createdById' => $c->createdById])) {
            return ['erro' => 'Esta pessoa não pode editar este contato.'];
        }
        $current = self::contactPayload($c);
        $patch = [];
        $rows = [];
        foreach (self::CONTACT_FIELDS as $arg => [$field, $label]) {
            if (! array_key_exists($arg, $in) || ! is_scalar($in[$arg])) {
                continue;
            }
            $raw = trim((string) $in[$arg]);
            if ($field === 'name' && $raw === '') {
                continue;
            }
            if ($field === 'birthDate' && $raw !== '' && ! self::validDate($raw)) {
                throw self::no('Data de nascimento inválida: use AAAA-MM-DD.');
            }
            $value = $field === 'comments' ? (self::fit($raw, 5000, 'As observações') ?: null) : self::nullable($raw, 200);
            if ($value === ($current[$field] ?? null)) {
                continue;
            }
            $patch[$field] = $value;
            $rows[] = [$label, self::contactValue($field, $current[$field] ?? null), self::contactValue($field, $value)];
        }
        $kind = ['pessoa' => 'PERSON', 'empresa' => 'COMPANY'][self::str($in, 'tipo')] ?? null;
        if ($kind !== null && $kind !== $current['kind']) {
            $patch['kind'] = $kind;
            $rows[] = ['Tipo', $current['kind'] === 'COMPANY' ? 'Empresa' : 'Pessoa', $kind === 'COMPANY' ? 'Empresa' : 'Pessoa'];
        }
        if (is_bool($in['cliente'] ?? null) && $in['cliente'] !== $current['isClient']) {
            $patch['isClient'] = $in['cliente'];
            $rows[] = ['Cliente', $current['isClient'] ? 'Sim' : 'Não', $in['cliente'] ? 'Sim' : 'Não'];
        }
        $documents = is_array($current['documents']) ? $current['documents'] : [];
        foreach (['cpf' => 'CPF', 'cnpj' => 'CNPJ'] as $key => $label) {
            if (! array_key_exists($key, $in) || ! is_scalar($in[$key])) {
                continue;
            }
            $digits = $key === 'cnpj' ? Validators::cleanCpfCnpj((string) $in[$key]) : Validators::onlyDigits((string) $in[$key]);
            $before = is_scalar($documents[$key] ?? null) ? (string) $documents[$key] : '';
            if ($digits === $before) {
                continue;
            }
            if ($digits === '') {
                unset($documents[$key]);
            } else {
                $documents[$key] = $digits;
            }
            $patch['documents'] = $documents;
            $rows[] = [$label, $before !== '' ? self::document($key, $before) : '—', $digits !== '' ? self::document($key, $digits) : '—'];
        }
        $phones = self::editList(is_array($current['phones']) ? $current['phones'] : [], 'number', self::phones($in['adicionarTelefones'] ?? []), self::phones($in['removerTelefones'] ?? []), static fn (string $n) => ['type' => 'MOBILE_BUSINESS', 'number' => $n], static fn (string $v) => (string) preg_replace('/\D/', '', $v));
        if ($phones !== null) {
            $patch['phones'] = $phones;
            $rows[] = ['Telefones', self::joined($current['phones'], 'number'), self::joined($phones, 'number')];
        }
        $emails = self::editList(is_array($current['emails']) ? $current['emails'] : [], 'address', self::emails($in['adicionarEmails'] ?? []), self::emails($in['removerEmails'] ?? []), static fn (string $e) => ['type' => 'BUSINESS', 'address' => $e], static fn (string $v) => Str::lower(trim($v)));
        if ($emails !== null) {
            $patch['emails'] = $emails;
            $rows[] = ['E-mails', self::joined($current['emails'], 'address'), self::joined($emails, 'address')];
        }
        $append = self::str($in, 'acrescentarObservacao');
        if ($append !== '') {
            $base = trim((string) (array_key_exists('comments', $patch) ? $patch['comments'] : ($current['comments'] ?? '')));
            $patch['comments'] = self::fit(($base !== '' ? $base."\n" : '').$append, 5000, 'Com este acréscimo, as observações');
            $rows[] = ['Acrescentar às observações', null, $append];
        }
        if ($patch === []) {
            return ['erro' => 'Nada a mudar: o que foi pedido já está assim na ficha.'];
        }
        Controller::validated(ContactSchemas::contact(), array_merge($current, $patch));

        return [
            'card' => ['title' => 'Editar contato', 'item' => $c->name, 'changes' => self::rows($rows)],
            'input' => ['id' => $c->id, 'patch' => $patch, 'updatedAt' => $c->updatedAt?->toIso8601String()],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyEditContact(array $input): array
    {
        $c = $this->contactFor((string) ($input['id'] ?? ''));
        $patch = is_array($input['patch'] ?? null) ? $input['patch'] : [];
        $seen = $input['updatedAt'] ?? null;
        $now = $c->updatedAt?->toIso8601String();
        if ($seen !== $now && ! $this->ownWrite("contact:$c->id", $seen, $now, $patch)) {
            throw self::no('O contato foi alterado por outra pessoa depois do pedido. Consulte de novo e peça a alteração outra vez.');
        }
        // A edição do contato substitui a ficha inteira: vai a atual com o que mudou.
        $saved = $this->contacts->update($c->id, Controller::validated(ContactSchemas::contact(), array_merge(self::contactPayload($c), $patch)));
        $this->wrote("contact:$c->id", $seen, $now, Contact::query()->findOrFail($c->id)->updatedAt?->toIso8601String(), $patch);

        return ['ok' => 'Alteração gravada.', 'id' => $saved->id, 'titulo' => $saved->name, 'link' => '/app/contacts/'.$saved->id];
    }

    /** @param array<string, mixed> $in */
    private function removeContact(array $in): array
    {
        $c = $this->contactFor(self::str($in, 'id'));
        if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $c->createdById])) {
            return ['erro' => 'Esta pessoa não pode excluir este contato.'];
        }
        $active = Matter::query()->whereNull('deletedAt')->where('status', 'ACTIVE')->whereHas('parties', static fn ($q) => $q->where('contactId', $c->id))->count();
        if ($active > 0) {
            return ['erro' => 'O contato é parte de '.($active === 1 ? '1 processo ativo' : "$active processos ativos").' e não pode ser excluído. Encerre os processos ou tire o contato das partes antes.'];
        }

        return [
            'card' => [
                'title' => 'Excluir contato',
                'item' => $c->name,
                'danger' => true,
                'changes' => self::rows([['Tipo', null, $c->kind === 'COMPANY' ? 'Empresa' : 'Pessoa'], ['Cliente', null, $c->isClient ? 'Sim' : 'Não']]),
                'warning' => 'Vai para a lixeira, onde fica por 30 dias. Se ele tiver acesso ao portal do cliente, o acesso é desligado.',
            ],
            'input' => ['id' => $c->id],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applyRemoveContact(array $input): array
    {
        $c = $this->contactFor((string) ($input['id'] ?? ''));
        $this->contacts->remove($c->id);

        return ['ok' => 'Contato excluído.', 'titulo' => $c->name];
    }

    private function contactFor(string $id): Contact
    {
        if ($id === '') {
            throw self::no('Informe o id do contato.');
        }

        return Contact::query()->whereNull('deletedAt')->find($id) ?? throw self::no('Contato não encontrado.');
    }

    /**
     * Ficha atual no formato da edição, que substitui tudo: cada campo como está, para só mudar o que foi pedido.
     *
     * @return array<string, mixed>
     */
    private static function contactPayload(Contact $c): array
    {
        $json = static fn (mixed $v) => is_array($v) || is_object($v) ? json_decode((string) json_encode($v), true) : null;

        return [
            'kind' => $c->kind, 'isClient' => (bool) $c->isClient, 'name' => (string) $c->name,
            'nickname' => $c->nickname, 'code' => $c->code, 'origin' => $c->origin, 'treatment' => $c->treatment,
            'birthDate' => $c->birthDate?->format('Y-m-d'), 'deathDate' => $c->deathDate?->format('Y-m-d'), 'isDeceased' => (bool) $c->isDeceased,
            'gender' => $c->gender, 'maritalStatus' => $c->maritalStatus, 'profession' => $c->profession, 'company' => $c->company,
            'economicActivity' => $c->economicActivity, 'fatherName' => $c->fatherName, 'motherName' => $c->motherName,
            'birthplaceCity' => $c->birthplaceCity, 'birthplaceCountry' => $c->birthplaceCountry, 'nationality' => $c->nationality,
            'contactPerson' => $c->contactPerson, 'contactRole' => $c->contactRole, 'simplesNacional' => (bool) $c->simplesNacional,
            'comments' => $c->comments,
            'phones' => $json($c->phones) ?? [], 'emails' => $json($c->emails) ?? [], 'websites' => $json($c->websites) ?? [],
            'addresses' => $json($c->addresses) ?? [], 'documents' => $json($c->documents) ?? [], 'bankAccount' => $json($c->bankAccount),
        ];
    }

    private static function contactValue(string $field, ?string $value): string
    {
        if ($value === null || $value === '') {
            return '—';
        }

        return match ($field) {
            'birthDate' => self::br($value),
            default => $value,
        };
    }

    /**
     * Lista de telefones ou e-mails com os que entram e saem (comparados sem pontuação ou caixa). Nulo quando nada muda.
     *
     * @param  list<array<string, mixed>>  $items
     * @param  list<string>  $add
     * @param  list<string>  $remove
     * @return list<array<string, mixed>>|null
     */
    private static function editList(array $items, string $field, array $add, array $remove, \Closure $make, \Closure $key): ?array
    {
        if ($add === [] && $remove === []) {
            return null;
        }
        $drop = array_map($key, $remove);
        $kept = array_values(array_filter($items, static fn ($i) => is_array($i) && ! in_array($key((string) ($i[$field] ?? '')), $drop, true)));
        $have = array_map(static fn (array $i) => $key((string) ($i[$field] ?? '')), $kept);
        foreach ($add as $value) {
            if (! in_array($key($value), $have, true)) {
                $kept[] = $make($value);
                $have[] = $key($value);
            }
        }

        return $kept === array_values($items) ? null : $kept;
    }

    private static function joined(mixed $items, string $field): string
    {
        $values = array_filter(array_map(static fn ($i) => is_array($i) ? trim((string) ($i[$field] ?? '')) : '', is_array($items) ? $items : []), static fn (string $v) => $v !== '');

        return $values !== [] ? implode(', ', $values) : '—';
    }

    /** @return list<string> */
    private static function phones(mixed $list): array
    {
        $values = array_map(static fn ($v) => is_scalar($v) ? mb_substr(trim((string) $v), 0, 40) : '', is_array($list) ? $list : []);

        return array_values(array_unique(array_filter($values, static fn (string $v) => $v !== '')));
    }

    /** @return list<string> */
    private static function emails(mixed $list): array
    {
        $values = array_map(static fn ($v) => is_scalar($v) ? Str::lower(mb_substr(trim((string) $v), 0, 200)) : '', is_array($list) ? $list : []);

        return array_values(array_unique(array_filter($values, static fn (string $v) => $v !== '')));
    }

    private static function document(string $kind, string $digits): string
    {
        return match (true) {
            $kind === 'cpf' && strlen($digits) === 11 => substr($digits, 0, 3).'.'.substr($digits, 3, 3).'.'.substr($digits, 6, 3).'-'.substr($digits, 9, 2),
            $kind === 'cnpj' && strlen($digits) === 14 => substr($digits, 0, 2).'.'.substr($digits, 2, 3).'.'.substr($digits, 5, 3).'/'.substr($digits, 8, 4).'-'.substr($digits, 12, 2),
            default => $digits,
        };
    }

    // ---------------------------------------------------------------- arquivos da conversa

    /** @param array<string, mixed> $in */
    private function saveFiles(array $in): array
    {
        $names = array_values(array_unique(array_filter(array_map(static fn ($n) => is_scalar($n) ? trim((string) $n) : '', (array) ($in['arquivos'] ?? [])), static fn (string $n) => $n !== '')));
        $delivered = array_values(array_filter(OfficeChatScope::files(), static fn (array $f) => $f['origin'] === 'gerado'));
        $files = [];
        foreach ($names as $name) {
            foreach ($delivered as $f) {
                if (self::key($f['name']) === self::key($name)) {
                    $files[] = $f;

                    continue 2;
                }
            }

            return ['erro' => 'O arquivo «'.$name.'» não foi entregue nesta conversa.'.($delivered !== [] ? ' Arquivos: '.implode(', ', array_slice(array_unique(array_column($delivered, 'name')), 0, 15)).'.' : '')];
        }
        $files = array_values(array_filter($files, static fn (array $f) => $f['documentId'] === null || ! Document::query()->whereNull('deletedAt')->whereKey($f['documentId'])->exists()));
        if ($files === []) {
            return ['erro' => $names === [] ? 'Informe os arquivos a salvar.' : 'Os arquivos já estão salvos nos documentos.'];
        }
        $card = $files[0]['card'] ?? [];
        $matterId = self::str($in, 'processoId') !== '' ? self::str($in, 'processoId') : (string) ($card['matterId'] ?? '');
        $contactId = self::str($in, 'contatoId') !== '' ? self::str($in, 'contatoId') : (string) ($card['contactId'] ?? '');
        $matter = $matterId !== '' ? $this->matterFor($matterId) : null;
        $contact = $contactId !== '' ? $this->contactFor($contactId) : null;
        $title = mb_substr(self::str($in, 'titulo') !== '' ? self::str($in, 'titulo') : (string) ($card['title'] ?? pathinfo($files[0]['name'], PATHINFO_FILENAME)), 0, 190);

        return [
            'card' => [
                'title' => 'Salvar nos documentos',
                'item' => $title,
                'changes' => self::rows([
                    [count($files) === 1 ? 'Arquivo' : 'Arquivos', null, implode('; ', array_column($files, 'name'))],
                    ['Processo', null, $matter?->title],
                    ['Pessoa', null, $contact?->name],
                ]),
            ],
            'input' => ['files' => array_map(static fn (array $f) => ['key' => $f['key'], 'name' => $f['name']], $files), 'title' => $title, 'matterId' => $matter?->id, 'contactId' => $contact?->id],
        ];
    }

    /** @param array<string, mixed> $input */
    private function applySaveFiles(array $input): array
    {
        $matterId = Js::truthy($input['matterId'] ?? null) ? $this->matterFor((string) $input['matterId'])->id : null;
        $ids = [];
        $failed = [];
        foreach ((array) ($input['files'] ?? []) as $f) {
            try {
                $ids[] = $this->documents->save(OfficeDocuments::token((string) $f['key'], (string) $f['name']), ['matterId' => $matterId, 'contactId' => $input['contactId'] ?? null, 'title' => (string) $input['title']])['id'];
            } catch (Throwable $e) {
                $failed[] = '«'.$f['name'].'»: '.self::failure($e);
            }
        }
        if ($ids === []) {
            return ['erro' => 'Nada foi salvo. '.implode(' ', $failed)];
        }

        return ['ok' => 'Salvo nos documentos.', 'id' => $ids[0], 'titulo' => (string) $input['title'], 'link' => '/app/documents/'.$ids[0].'/edit', ...($failed !== [] ? ['aviso' => 'Não foi salvo: '.implode(' ', $failed)] : [])];
    }

    // ---------------------------------------------------------------- equipe e auxiliares

    /**
     * Responsável pelo nome: uma pessoa do escritório ou uma equipe ("Equipe <nome>", "minha equipe"), sem acento nem
     * caixa ({@see OfficePeople::resolve()}). Sem nome, quem pede.
     *
     * @return array{kind: 'USER'|'TEAM', id: string, name: string, label: string}
     */
    private function responsible(string $name): array
    {
        return $this->copilot->people()->resolve($name);
    }

    /**
     * Os campos do responsável no formato dos serviços: um usuário OU uma equipe. `$both` manda o outro campo vazio, para
     * a edição do processo, que substitui o cadastro inteiro.
     *
     * @param  array{kind: string, id: string}  $responsible
     * @return array<string, string|null>
     */
    private static function responsibleFields(array $responsible, bool $both = false): array
    {
        $team = $responsible['kind'] === 'TEAM';
        $fields = $team ? ['responsibleTeamId' => $responsible['id']] : ['responsibleId' => $responsible['id']];

        return $both ? $fields + ($team ? ['responsibleId' => null] : ['responsibleTeamId' => null]) : $fields;
    }

    /** @param array{kind: string, id: string} $responsible */
    private static function sameResponsible(array $responsible, ?string $userId, ?string $teamId): bool
    {
        return $responsible['kind'] === 'TEAM'
            ? $responsible['id'] === $teamId
            : $responsible['id'] === $userId && ! Js::truthy($teamId);
    }

    private function responsibleName(?string $userId, ?string $teamId): string
    {
        return $this->copilot->people()->label($userId, $teamId) ?? '—';
    }

    /**
     * Linhas do cartão: rótulo, antes (só na edição) e depois. As vazias saem.
     *
     * @param  list<array{0: string, 1: ?string, 2: ?string}>  $rows
     * @return list<array{label: string, before: ?string, after: ?string}>
     */
    private static function rows(array $rows): array
    {
        $out = [];
        foreach ($rows as [$label, $before, $after]) {
            if (($before === null || $before === '') && ($after === null || $after === '')) {
                continue;
            }
            $out[] = ['label' => $label, 'before' => $before, 'after' => $after];
        }

        return $out;
    }

    /** Motivo da falha, para o Assistente e para o cartão: os erros de campo com o nome do campo em português. */
    private static function failure(Throwable $e): string
    {
        if ($e instanceof AppError) {
            $fields = $e->details['fieldErrors'] ?? null;
            if (is_array($fields) && $fields !== []) {
                return 'Dados inválidos: '.implode('; ', array_map(static function ($f) {
                    $path = (string) preg_replace('/\[\d+\]|\.\d+(?=\.|$)/', '', (string) ($f['path'] ?? ''));

                    return (self::FIELD_LABELS[$path] ?? ($path !== '' ? $path : 'campo')).': '.rtrim((string) ($f['message'] ?? 'inválido'), '.');
                }, $fields)).'.';
            }

            return $e->getMessage();
        }
        if ($e instanceof ModelNotFoundException) {
            return 'O registro mudou ou não existe mais. Consulte de novo antes de alterar.';
        }
        report($e);
        if ($e instanceof QueryException) {
            return match ($e->errorInfo[0] ?? null) {
                '23505' => 'Já existe um registro com esses dados.',
                '23503' => 'O registro está em uso e não pode ser alterado assim.',
                default => 'Não foi possível gravar a alteração.',
            };
        }

        return 'Não foi possível concluir a alteração agora.';
    }

    private static function no(string $message): AppError
    {
        return new AppError(422, 'CAPTAIN_WRITE', $message);
    }

    /** @param array<string, mixed> $in */
    private static function str(array $in, string $key): string
    {
        return is_scalar($in[$key] ?? null) ? trim((string) $in[$key]) : '';
    }

    private static function nullable(string $value, int $max): ?string
    {
        return $value !== '' ? mb_substr($value, 0, $max) : null;
    }

    private static function priority(mixed $value): ?int
    {
        return is_numeric($value) && in_array((int) $value, [0, 1, 2, 3], true) ? (int) $value : null;
    }

    private static function validDate(string $date): bool
    {
        return preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $date, $d) === 1 && checkdate((int) $d[2], (int) $d[3], (int) $d[1]);
    }

    private static function br(string $date): string
    {
        return Carbon::parse(substr($date, 0, 10))->format('d/m/Y');
    }

    /** Texto dentro do limite do campo: o que passa é recusado, e não cortado sem a pessoa ver. */
    private static function fit(string $text, int $max, string $what): string
    {
        $length = mb_strlen($text);
        if ($length > $max) {
            throw self::no($what.' passa'.(str_ends_with($what, 'ões') ? 'm' : '').' do limite de '.number_format($max, 0, ',', '.').' caracteres ('.number_format($length, 0, ',', '.').'). Encurte o texto.');
        }

        return $text;
    }

    private static function key(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', Str::lower(Str::ascii($text))));
    }

    /** Final do particípio: prazo e evento criados; tarefa e audiência criadas. */
    private static function ending(string $type): string
    {
        return in_array($type, ['TASK', 'HEARING'], true) ? 'a' : 'o';
    }
}
