<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Services\FeatureAccess;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\MattersService;
use App\Modules\Odsign\OdsignCatalog;
use App\Modules\Odsign\OdsignConnectionService;
use App\Modules\Odsign\OdsignEnvelopesService;
use App\Modules\Odsign\Schemas as OdsignSchemas;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Throwable;

/**
 * Assinatura digital (ODSign, /app/odsign) no Assistente: consultar e buscar envelopes, ver os detalhes (documentos,
 * destinatários, situação de cada um e a trilha do ODSign), entregar no chat o documento assinado ou o comprovante,
 * criar envelope com documentos do Orvya ou arquivos da conversa (anexos e arquivos que o Assistente entregou), enviar,
 * reenviar, anular, excluir, restaurar, mudar os vínculos e guardar o assinado nos documentos.
 *
 * Tudo passa pelo {@see OdsignEnvelopesService}, o mesmo serviço da tela: as regras do ODSign, o espelho, os avisos e a
 * auditoria valem iguais. As consultas rodam direto; as alterações seguem o fluxo de {@see OfficeWrites}: `prepare` lê
 * o envelope no ODSign e confere a ação pelas mesmas regras da tela, sem gravar, e monta o cartão; `apply` grava depois
 * do OK da pessoa.
 *
 * Depois de criado, o envelope não muda no ODSign (a API não edita assunto, documentos nem destinatários): como na tela,
 * o rascunho se corrige copiando (`copiarDe`), e o Assistente pode tirar o rascunho antigo do Orvya na mesma confirmação.
 * Envelope de processo em segredo de justiça fica de fora, como no resto do Assistente.
 */
final class OfficeSignatures
{
    public const READ_TOOLS = ['resumo_assinaturas', 'buscar_envelopes', 'ver_envelope', 'baixar_envelope', 'sincronizar_envelopes'];

    public const WRITE_TOOLS = [
        'criar_envelope', 'enviar_envelope', 'reenviar_envelope', 'anular_envelope', 'excluir_envelope', 'restaurar_envelope',
        'editar_envelope',
    ];

    public const READ_LABELS = [
        'resumo_assinaturas' => 'Consultando as assinaturas', 'buscar_envelopes' => 'Buscando envelopes', 'ver_envelope' => 'Lendo o envelope',
        'baixar_envelope' => 'Baixando o documento do ODSign', 'sincronizar_envelopes' => 'Conferindo com o ODSign',
    ];

    public const WRITE_LABELS = [
        'criar_envelope' => 'Preparando o envelope', 'enviar_envelope' => 'Preparando o envio', 'reenviar_envelope' => 'Preparando o reenvio',
        'anular_envelope' => 'Preparando a anulação', 'excluir_envelope' => 'Preparando a exclusão', 'restaurar_envelope' => 'Preparando a restauração',
        'editar_envelope' => 'Preparando a alteração',
    ];

    /** Pastas da lista: argumento da ferramenta => pasta da tela. */
    private const FOLDERS = [
        'todos' => 'all', 'aguardando_minha_assinatura' => 'action', 'rascunhos' => 'drafts', 'em_curso' => 'progress', 'concluidos' => 'completed',
        'expirando' => 'expiring', 'encerrados' => 'closed', 'excluidos' => 'deleted',
    ];

    /** Situação: argumento => estados do ODSign. */
    private const STATUS = [
        'rascunho' => ['created'], 'em_curso' => ['sent', 'delivered'], 'a_corrigir' => ['correct'], 'concluido' => ['completed'],
        'recusado' => ['declined'], 'anulado' => ['voided'], 'expirado' => ['expired'],
    ];

    private const PERIODS = ['1d' => '1d', '7d' => '7d', '30d' => '30d', '6m' => '6m', '12m' => '12m', 'tudo' => 'all'];

    /** O que a pessoa faz no envelope: argumento => tipo do ODSign. */
    private const TYPES = ['assinar' => 'signer', 'assinar_presencial' => 'in_person_signer', 'visualizar' => 'viewer', 'copia' => 'cc'];

    /** Formas de autenticação: argumento => código do ODSign. */
    private const AUTH = [
        'documento' => 'document', 'selfie' => 'selfie', 'assinatura_na_tela' => 'signature', 'codigo_email' => 'email', 'codigo_sms' => 'sms',
        'codigo_whatsapp' => 'whatsapp', 'link_pessoal' => 'link',
    ];

    /** Arquivos que o Assistente entrega no chat: argumento => tipo do download do ODSign (só os PDFs). */
    private const FILES = ['assinado' => 'signed', 'comprovante' => 'certificate', 'final' => 'final', 'original' => 'original'];

    /** Tipos de arquivo que o ODSign aceita no envelope. */
    private const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', Http::DOCX, 'application/msword'];

    private const LINK = '/app/odsign/envelopes/';

    private const PAGE = 30;

    public function __construct(
        private OdsignEnvelopesService $envelopes,
        private OdsignConnectionService $connections,
        private OfficeDocuments $documents,
        private MattersService $matters,
        private StorageService $storage,
    ) {}

    /**
     * Com o ODSign no plano e a conta já conectada alguma vez (a lista vale também desconectada, com os dados da última
     * sincronização), como o menu Assinatura digital. Todos os membros usam, como na tela; o modo somente leitura do
     * escritório barra a confirmação, como barra os botões.
     */
    public static function available(): bool
    {
        if (Ctx::member() === null || Ctx::tenantId() === null || ! FeatureAccess::enabled('odsign', Ctx::tenantId())) {
            return false;
        }

        return OdsignConnection::query()->exists();
    }

    public static function handlesRead(string $name): bool
    {
        return in_array($name, self::READ_TOOLS, true);
    }

    public static function handlesWrite(string $name): bool
    {
        return in_array($name, self::WRITE_TOOLS, true);
    }

    // ================================================================ definições

    /** @return array<string, mixed> */
    private static function obj(array $props, array $required = []): array
    {
        return ['type' => 'object', 'properties' => (object) $props, 'required' => $required];
    }

    /** @return array<string, string> */
    private static function s(?string $description = null): array
    {
        return $description !== null ? ['type' => 'string', 'description' => $description] : ['type' => 'string'];
    }

    /** @return list<array{name: string, description: string, schema: array<string, mixed>}> */
    public function readTools(): array
    {
        if (! self::available()) {
            return [];
        }
        $id = self::s('Id do envelope no Orvya (buscar_envelopes)');

        return [
            ['name' => 'resumo_assinaturas', 'description' => 'Situação da Assinatura digital (ODSign) do escritório: se a conta está conectada, o plano e o uso do mês, e quantos envelopes há em cada pasta (aguardando a assinatura de quem pergunta, rascunhos, em curso, concluídos, expirando em 7 dias, encerrados e excluídos).', 'schema' => self::obj([])],
            ['name' => 'buscar_envelopes', 'description' => 'Lista os envelopes de assinatura, com id, assunto, situação, progresso, quem está na vez, destinatários, contato e processo vinculados e as datas. Filtros: pasta, situacao, termo (assunto, nome ou e-mail de destinatário, ou o identificador do ODSign), contatoId (vinculado ou destinatário), processoId, periodo da última alteração (padrão: tudo quando há termo, contato ou processo; senão 6m) e meus (só os criados por quem pergunta). Devolve o total e até 30 por página.', 'schema' => self::obj([
                'pasta' => ['type' => 'string', 'enum' => array_keys(self::FOLDERS)], 'situacao' => ['type' => 'array', 'items' => ['type' => 'string', 'enum' => array_keys(self::STATUS)]],
                'termo' => self::s(), 'contatoId' => self::s(), 'processoId' => self::s(), 'periodo' => ['type' => 'string', 'enum' => array_keys(self::PERIODS)],
                'meus' => ['type' => 'boolean'], 'ordem' => ['type' => 'string', 'enum' => ['alteracao', 'assunto', 'situacao']], 'pagina' => ['type' => 'integer'],
            ])],
            ['name' => 'ver_envelope', 'description' => 'Detalhes de um envelope, lidos agora no ODSign: mensagem, documentos, destinatários na ordem (o que cada um faz, forma de envio e de autenticação, situação, quem está na vez, quando assinou ou recusou e o motivo), lembretes, validade, motivo da anulação, o assinado guardado no Orvya, as ações possíveis agora e a trilha de eventos do ODSign.', 'schema' => self::obj(['id' => $id, 'historico' => ['type' => 'boolean', 'description' => 'Trazer a trilha de eventos (padrão: sim)']], ['id'])],
            ['name' => 'baixar_envelope', 'description' => 'Entrega no chat o PDF de um envelope concluído: assinado (documento com as assinaturas), comprovante (comprovante de conclusão), final (assinado com o comprovante) ou original. Não repita o conteúdo do PDF na resposta.', 'schema' => self::obj(['id' => $id, 'tipo' => ['type' => 'string', 'enum' => array_keys(self::FILES)]], ['id'])],
            ['name' => 'sincronizar_envelopes', 'description' => 'Confere agora a lista com o ODSign (o botão Atualizar da tela). Use quando a pessoa disser que um envelope não aparece ou está com a situação antiga.', 'schema' => self::obj([])],
        ];
    }

    /** @return list<array{name: string, description: string, schema: array<string, mixed>}> */
    public function writeTools(): array
    {
        if (! self::available()) {
            return [];
        }
        $confirm = ' Só grava depois que a pessoa confirma no cartão que aparece na tela: chame direto, sem pedir confirmação em texto.';
        $id = self::s('Id do envelope no Orvya (buscar_envelopes)');
        $recipient = ['type' => 'object', 'properties' => (object) [
            'contatoId' => self::s('Contato do Orvya (buscar_contatos): nome, e-mail e celular vêm da ficha quando não informados'),
            'nome' => self::s(), 'email' => self::s(), 'celular' => self::s('Com DDD'),
            'acao' => ['type' => 'string', 'enum' => array_keys(self::TYPES), 'description' => 'Padrão: assinar'],
            'envio' => ['type' => 'string', 'enum' => array_keys(OdsignCatalog::CHANNEL_LABEL), 'description' => 'Por onde recebe o convite. Padrão: whatsapp quando há celular; senão, email'],
            'autenticacao' => ['type' => 'array', 'items' => ['type' => 'string', 'enum' => array_keys(self::AUTH)], 'description' => 'Etapas para assinar (padrão: documento). Só um código (e-mail, SMS ou WhatsApp); link_pessoal vale sozinho; codigo_email exige envio por e-mail'],
            'exigirCpf' => ['type' => 'boolean', 'description' => 'Pedir o CPF na assinatura (padrão: sim; testemunha sempre)'],
            'papeis' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Até 3 papéis na assinatura, pelo nome: '.implode(', ', OdsignCatalog::SIGN_AS).'. Aprovar, Homologar e Acusar recebimento vão sozinhos; Outro pede papelOutro'],
            'papelOutro' => self::s(), 'rubrica' => ['type' => 'boolean', 'description' => 'Rubricar todas as páginas'],
            'codigoParaAbrir' => ['type' => 'string', 'enum' => ['whatsapp', 'sms'], 'description' => 'Código no celular para abrir o documento'],
            'documentosPedidos' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => (object) ['nome' => self::s(), 'ajuda' => self::s(), 'obrigatorio' => ['type' => 'boolean']]], 'description' => 'Documentos que a pessoa envia ao assinar (até 10)'],
            'ordem' => ['type' => 'integer', 'description' => 'Posição na ordem de assinatura (1 = primeiro), com ordemDeAssinatura'],
            'salvarNaAgenda' => ['type' => 'boolean', 'description' => 'Pôr na agenda de contatos do ODSign (padrão: sim)'],
        ]];

        return [
            ['name' => 'criar_envelope', 'description' => 'Cria um envelope de assinatura no ODSign e, salvo enviar=false (rascunho), já envia aos destinatários. documentos, na ordem (1 a 10; PDF, JPG, PNG, DOC ou DOCX): "documento:<id>" (buscar_documentos), "arquivo:<nome>" (um anexo da pessoa nesta conversa ou um arquivo que você entregou nela, como a peça de gerar_documento) ou "envelope:<id>" (o original de um envelope concluído). destinatarios: na ordem; cada um pelo contatoId ou com nome e e-mail ou celular. ordemDeAssinatura: cada um assina na sua vez (ordem). Para corrigir ou repetir um envelope, use copiarDe com o id dele: assunto, mensagem, destinatários e vínculos vêm dele, e o que você mandar substitui; os documentos só vêm sozinhos de envelope concluído. substituirRascunho tira o rascunho copiado do Orvya depois de criar o novo. Não invente e-mail nem celular: pergunte o que faltar.'.$confirm, 'schema' => self::obj([
                'assunto' => self::s('Até 100 caracteres'), 'mensagem' => self::s('Texto do convite aos destinatários'),
                'documentos' => ['type' => 'array', 'items' => ['type' => 'string']], 'destinatarios' => ['type' => 'array', 'items' => $recipient],
                'ordemDeAssinatura' => ['type' => 'boolean'], 'enviar' => ['type' => 'boolean', 'description' => 'Padrão: sim; false guarda como rascunho'],
                'contatoId' => self::s('Contato vinculado (padrão: o 1º destinatário com contato)'), 'processoId' => self::s('Processo vinculado'),
                'copiarDe' => $id, 'substituirRascunho' => ['type' => 'boolean'],
            ])],
            ['name' => 'enviar_envelope', 'description' => 'Envia aos destinatários um envelope em rascunho.'.$confirm, 'schema' => self::obj(['id' => $id], ['id'])],
            ['name' => 'reenviar_envelope', 'description' => 'Reenvia o convite (lembrete) de um envelope em curso a quem está na vez: ele recebe o convite de novo, e o link anterior continua valendo. O ODSign espera 5 minutos entre um aviso e outro à mesma pessoa.'.$confirm, 'schema' => self::obj(['id' => $id], ['id'])],
            ['name' => 'anular_envelope', 'description' => 'Anula (cancela) um envelope em curso ou a corrigir no ODSign: os links de assinatura deixam de funcionar e não tem volta. motivo: aparece para os destinatários (até 200 caracteres).'.$confirm, 'schema' => self::obj(['id' => $id, 'motivo' => self::s()], ['id', 'motivo'])],
            ['name' => 'excluir_envelope', 'description' => 'Tira o envelope do Orvya (vai para a pasta Excluídos, de onde volta com restaurar_envelope; no ODSign ele continua). Rascunho, concluído, recusado, anulado ou expirado saem direto; em curso, ele é anulado antes e precisa do motivo.'.$confirm, 'schema' => self::obj(['id' => $id, 'motivo' => self::s('Obrigatório para envelope em curso')], ['id'])],
            ['name' => 'restaurar_envelope', 'description' => 'Traz de volta para as listas um envelope da pasta Excluídos.'.$confirm, 'schema' => self::obj(['id' => $id], ['id'])],
            ['name' => 'editar_envelope', 'description' => 'Altera o que dá para mudar num envelope já criado: o contato e o processo vinculados no Orvya (o assinado vai sozinho para os documentos do Orvya ao concluir). Mande só o que muda; "nenhum" desvincula. Assunto, documentos e destinatários não mudam depois de criado (o ODSign não permite): para corrigir um rascunho, use criar_envelope com copiarDe e substituirRascunho.'.$confirm, 'schema' => self::obj([
                'id' => $id, 'contatoId' => self::s('Id do contato, ou "nenhum"'), 'processoId' => self::s('Id do processo, ou "nenhum"'),
            ], ['id'])],
        ];
    }

    // ================================================================ consultas

    /**
     * @param  array<string, mixed>  $in
     * @param  list<array<string, mixed>>  $proposals
     */
    public function read(string $name, array $in, array &$proposals): mixed
    {
        if (! self::available()) {
            return ['erro' => 'A Assinatura digital (ODSign) não está disponível para este escritório.'];
        }
        try {
            return match ($name) {
                'resumo_assinaturas' => $this->summary(),
                'buscar_envelopes' => $this->search($in),
                'ver_envelope' => $this->show($in),
                'baixar_envelope' => $this->deliverFile($in, $proposals),
                'sincronizar_envelopes' => $this->sync(),
                default => ['erro' => 'Ferramenta desconhecida.'],
            };
        } catch (Throwable $e) {
            return ['erro' => self::failure($e)];
        }
    }

    /** @return array<string, mixed> */
    private function summary(): array
    {
        $s = $this->connections->status();
        $c = $this->envelopes->counts();
        $plan = is_array($s['plan'] ?? null) ? array_diff_key($s['plan'], ['fetchedAt' => true]) : null;

        return array_filter([
            'conectado' => (bool) $s['connected'],
            'conexao' => $s['statusLabel'] ?? 'não conectada',
            'motivo' => $s['reason'] ?? null,
            'conta' => $s['account']['name'] ?? null,
            'plano' => $plan,
            'assinadosNosDocumentos' => 'sempre: o PDF assinado vai sozinho para os documentos do Orvya ao concluir',
            'ultimaConferencia' => self::when($s['lastSyncAt'] ?? null),
            'pastas' => [
                'aguardandoMinhaAssinatura' => $c['action'], 'rascunhos' => $c['drafts'], 'emCurso' => $c['progress'], 'concluidos' => $c['completed'],
                'expirandoEm7Dias' => $c['expiring'], 'encerrados' => $c['closed'], 'excluidos' => $c['deleted'], 'todos' => $c['all'],
            ],
            'avisosNaoLidos' => $c['unseen'] ?: null,
            'observacao' => $s['connected'] ? null : 'Sem a conta conectada, dá para consultar os dados da última sincronização, mas não criar, enviar, reenviar nem anular. Um administrador conecta em Assinatura digital › Configurações.',
            'link' => '/app/odsign',
        ], static fn ($v) => $v !== null);
    }

    /** @return array<string, mixed> */
    private function search(array $in): array
    {
        $statuses = [];
        foreach (is_array($in['situacao'] ?? null) ? $in['situacao'] : (self::str($in, 'situacao') !== '' ? [self::str($in, 'situacao')] : []) as $s) {
            array_push($statuses, ...(self::STATUS[(string) $s] ?? []));
        }
        $term = mb_substr(self::str($in, 'termo'), 0, 120);
        $contact = self::str($in, 'contatoId');
        $matter = self::str($in, 'processoId');
        if ($matter !== '') {
            $this->matterFor($matter);
        }
        $period = self::PERIODS[self::str($in, 'periodo')] ?? ($term !== '' || $contact !== '' || $matter !== '' ? 'all' : '6m');
        $page = max(1, (int) ($in['pagina'] ?? 1));
        $q = Controller::validated(OdsignSchemas::listQuery(), array_filter([
            'folder' => self::FOLDERS[self::str($in, 'pasta')] ?? 'all', 'q' => $term !== '' ? $term : null, 'status' => $statuses !== [] ? array_values(array_unique($statuses)) : null,
            'period' => $period, 'sender' => ($in['meus'] ?? false) === true ? 'mine' : 'all', 'contactId' => $contact !== '' ? $contact : null, 'matterId' => $matter !== '' ? $matter : null,
            'sort' => ['assunto' => 'subject', 'situacao' => 'status'][self::str($in, 'ordem')] ?? 'updated', 'dir' => self::str($in, 'ordem') === 'assunto' ? 'asc' : 'desc',
            'limit' => self::PAGE, 'offset' => ($page - 1) * self::PAGE,
        ], static fn ($v) => $v !== null));
        $r = $this->envelopes->list($q);
        $secret = self::secretEnvelopes(array_column($r['items'], 'id'));
        $items = array_values(array_filter($r['items'], static fn ($i) => ! isset($secret[$i['id']])));

        return array_filter([
            'total' => (int) $r['total'], 'pagina' => $page, 'periodo' => $period === 'all' ? 'tudo' : $period,
            'itens' => array_map(self::row(...), $items),
            'ocultos' => count($items) < count($r['items']) ? (count($r['items']) - count($items)).' de processo em segredo de justiça' : null,
            'link' => '/app/odsign',
        ], static fn ($v) => $v !== null);
    }

    /** @return array<string, mixed> */
    private function show(array $in): array
    {
        $v = $this->view(self::str($in, 'id'));
        $history = null;
        if (($in['historico'] ?? true) !== false) {
            try {
                $events = $this->envelopes->events($v['id'])['items'];
                $history = array_map(static fn ($e) => array_filter([
                    'quando' => self::when($e['createdAt'] ?? null), 'evento' => $e['actionLabel'] ?? $e['action'] ?? null, 'descricao' => $e['description'] ?? null,
                    'quem' => $e['actorName'] ?? $e['actorEmail'] ?? null,
                ], static fn ($x) => $x !== null && $x !== ''), array_slice($events, -40));
                if (count($events) > 40) {
                    array_unshift($history, ['aviso' => 'Mostrando os 40 mais recentes de '.count($events).' eventos.']);
                }
            } catch (Throwable) {
                $history = null;
            }
        }
        $recipients = array_map(static fn ($r) => array_filter([
            'ordem' => $v['signingOrder'] ? $r['routingOrder'] : null,
            'nome' => $r['name'], 'email' => $r['email'], 'celular' => $r['phone'],
            'faz' => $r['typeLabel'], 'papel' => $r['signAsText'] ?: null,
            'envio' => OdsignCatalog::CHANNEL_LABEL[$r['channel'] ?? ''] ?? $r['channel'],
            'autenticacao' => $r['authMethods'] !== [] ? implode(', ', array_map(static fn ($m) => OdsignCatalog::AUTH_METHOD_LABEL[$m] ?? $m, $r['authMethods'])) : $r['authLabel'],
            'situacao' => $r['statusLabel'], 'naVez' => $r['current'] ?: null,
            'enviadoEm' => self::when($r['sentAt']), 'visualizouEm' => self::when($r['deliveredAt']), 'assinouEm' => self::when($r['signedAt']),
            'recusouEm' => self::when($r['declinedAt']), 'motivoDaRecusa' => $r['declineReason'],
            'rubrica' => $r['initials'] ?: null,
            'documentosPedidos' => $r['attachmentRequests'] !== [] ? array_column($r['attachmentRequests'], 'name') : null,
            'contato' => $r['contact'] ? ['id' => $r['contact']['id'], 'nome' => $r['contact']['name']] : null,
        ], static fn ($x) => $x !== null && $x !== ''), $v['recipients']);

        // No detalhe, os destinatários vêm um a um (na lista, só os nomes).
        $base = self::row($v);
        unset($base['destinatarios']);

        return $base + array_filter([
            'titulo' => $v['subject'],
            'mensagem' => $v['message'],
            'remetente' => $v['sender']['name'] ?? null,
            'ordemDeAssinatura' => $v['signingOrder'],
            'criadoEm' => self::when($v['createdAt']), 'enviadoEm' => self::when($v['sentAt']), 'anuladoEm' => self::when($v['voidedAt']),
            'recusadoEm' => self::when($v['declinedAt']), 'motivoDaAnulacao' => $v['voidReason'],
            'lembretes' => $v['reminders']['enabled'] ? 'a cada '.($v['reminders']['frequencyDays'] ?? '?').' dia(s), começando '.($v['reminders']['delayDays'] ?? '?').' dia(s) depois do envio' : 'desligados',
            'validade' => $v['expiration']['enabled'] ? 'expira '.($v['expiration']['afterDays'] ?? '?').' dia(s) depois do envio' : 'sem prazo',
            'documentos' => array_map(static fn ($d) => array_filter(['nome' => $d['name'], 'paginas' => $d['pages']], static fn ($x) => $x !== null), $v['documents']),
            'destinatarios' => $recipients,
            'assinadoNosDocumentos' => $v['signedDocument'] ? ['id' => $v['signedDocument']['id'], 'descricao' => $v['signedDocument']['description'], 'link' => '/app/documents/'.$v['signedDocument']['id'].'/edit'] : null,
            'acoesPossiveis' => self::actionList($v['actions']),
            'aviso' => $v['stale'] ? $v['staleReason'] : null,
            'historico' => $history,
        ], static fn ($x) => $x !== null && $x !== '' && $x !== []);
    }

    /**
     * @param  list<array<string, mixed>>  $proposals
     * @return array<string, mixed>
     */
    private function deliverFile(array $in, array &$proposals): array
    {
        $v = $this->view(self::str($in, 'id'));
        $kind = self::FILES[self::str($in, 'tipo')] ?? 'signed';
        if ($v['status'] !== 'completed') {
            return ['erro' => 'O ODSign só libera os arquivos quando todos concluem o envelope (situação agora: '.$v['statusLabel'].').'];
        }
        $file = $this->envelopes->file($v['id'], $kind);
        $contact = $v['contact'] ? Contact::query()->whereNull('deletedAt')->find($v['contact']['id'], ['id', 'name']) : null;
        $matter = $v['matter'] ? Matter::query()->find($v['matter']['id'], ['id', 'title']) : null;
        $label = OdsignCatalog::DOCUMENT_KIND_LABEL[$kind] ?? 'Documento';
        $delivered = $this->documents->deliver($label.' — '.$v['subject'], $file['name'], $file['body'], Http::PDF, $contact, $proposals, 'SIGNATURES', $matter);

        return ['ok' => 'PDF entregue no chat, pronto para baixar: '.$delivered['name'].'. Não repita o conteúdo na resposta.', 'titulo' => $label];
    }

    /** @return array<string, mixed> */
    private function sync(): array
    {
        $r = $this->envelopes->sync();

        return ['ok' => 'Lista conferida com o ODSign.', 'novos' => $r['imported'], 'atualizados' => $r['updated']];
    }

    // ================================================================ alterações

    /**
     * Confere o pedido e monta o cartão de confirmação, sem gravar nada.
     *
     * @param  array<string, mixed>  $in
     * @return array<string, mixed>
     */
    public function prepare(string $name, array $in): array
    {
        if (! self::available()) {
            return ['erro' => 'A Assinatura digital (ODSign) não está disponível para este escritório.'];
        }
        try {
            return match ($name) {
                'criar_envelope' => $this->prepareCreate($in),
                'enviar_envelope' => $this->prepareAction($in, 'send'),
                'reenviar_envelope' => $this->prepareAction($in, 'resend'),
                'anular_envelope' => $this->prepareAction($in, 'void'),
                'excluir_envelope' => $this->prepareAction($in, 'delete'),
                'restaurar_envelope' => $this->prepareAction($in, 'restore'),
                'editar_envelope' => $this->prepareEdit($in),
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
     * @return array<string, mixed>
     */
    public function apply(string $name, array $input): array
    {
        if (! self::available()) {
            return ['erro' => 'A Assinatura digital (ODSign) não está disponível para este escritório.'];
        }
        try {
            return match ($name) {
                'criar_envelope' => $this->applyCreate($input),
                'editar_envelope' => $this->applyEdit($input),
                'enviar_envelope', 'reenviar_envelope', 'anular_envelope', 'excluir_envelope', 'restaurar_envelope' => $this->applyAction($input),
                default => ['erro' => 'Ferramenta desconhecida.'],
            };
        } catch (Throwable $e) {
            return ['erro' => self::failure($e)];
        }
    }

    // ---------------------------------------------------------------- criar

    /** @return array<string, mixed> */
    private function prepareCreate(array $in): array
    {
        $this->connections->require();
        $source = self::str($in, 'copiarDe') !== '' ? $this->view(self::str($in, 'copiarDe')) : null;
        $replace = ($in['substituirRascunho'] ?? false) === true;
        if ($replace && ($source === null || $source['status'] !== 'created' || $source['deletedAt'] !== null)) {
            return ['erro' => 'substituirRascunho só vale com copiarDe de um envelope em rascunho.'];
        }
        // Destinatários: os mandados agora; sem eles, os do envelope copiado.
        $given = is_array($in['destinatarios'] ?? null) ? array_values(array_filter($in['destinatarios'], 'is_array')) : [];
        $recipients = [];
        $changed = [];
        if ($given !== []) {
            foreach ($given as $i => $r) {
                $built = $this->recipient($r, $i);
                if (isset($built['erro'])) {
                    return $built;
                }
                $recipients[] = $built;
            }
        } elseif ($source !== null) {
            $recipients = array_map(self::copiedRecipient(...), $source['recipients']);
            $changed = array_column(array_filter($source['recipients'], static fn ($r) => Js::truthy($r['authMethod'] ?? null) && ! in_array($r['authMethod'], OdsignCatalog::AUTH_METHODS, true)), 'name');
        } else {
            return ['erro' => 'Informe os destinatários (contatoId, ou nome com e-mail ou celular).'];
        }
        $order = array_key_exists('ordemDeAssinatura', $in) ? ($in['ordemDeAssinatura'] === true) : (bool) ($source['signingOrder'] ?? false);
        if ($order) {
            foreach ($recipients as $i => $r) {
                $recipients[$i]['routingOrder'] ??= $i + 1;
            }
        } else {
            foreach ($recipients as $i => $r) {
                $recipients[$i]['routingOrder'] = null;
            }
        }
        // Documentos: os pedidos; sem eles, o original do envelope concluído copiado.
        $refs = is_array($in['documentos'] ?? null) ? array_values(array_filter(array_map(static fn ($d) => is_scalar($d) ? trim((string) $d) : '', $in['documentos']), static fn ($d) => $d !== '')) : [];
        if ($refs === [] && $source !== null) {
            if ($source['status'] !== 'completed') {
                return ['erro' => 'O ODSign só libera os documentos de envelopes concluídos: informe os documentos de novo (documento:<id> ou arquivo:<nome> desta conversa).'];
            }
            $refs = ['envelope:'.$source['id']];
        }
        if ($refs === [] || count($refs) > OdsignCatalog::FILES_MAX) {
            return ['erro' => 'Informe de 1 a 10 documentos: "documento:<id>" (buscar_documentos), "arquivo:<nome>" (anexo ou arquivo desta conversa) ou "envelope:<id>".'];
        }
        $documents = [];
        $chatFiles = [];
        $shown = [];
        $signed = [];
        foreach ($refs as $ref) {
            $doc = $this->documentRef($ref);
            if (isset($doc['erro'])) {
                return $doc;
            }
            if (isset($doc['chat'])) {
                $documents[] = 'upload:'.count($chatFiles);
                $chatFiles[] = $doc['chat'];
            } else {
                $documents[] = $doc['ref'];
            }
            $shown[] = $doc['label'];
            if ($this->digitallySigned($doc)) {
                $signed[] = $doc['label'];
            }
        }
        // Vínculos: os pedidos ("nenhum" desvincula); sem eles, os do envelope copiado e, por fim, o 1º destinatário com contato.
        $contactId = $this->linkArg($in, 'contatoId', $source['contact']['id'] ?? null);
        $matterId = $this->linkArg($in, 'processoId', $source['matter']['id'] ?? null);
        if ($contactId === null && ! array_key_exists('contatoId', $in)) {
            foreach ($recipients as $r) {
                $contactId ??= $r['contactId'] ?? null;
            }
        }
        $contact = $contactId !== null ? Contact::query()->whereNull('deletedAt')->find($contactId, ['id', 'name']) : null;
        if ($contactId !== null && $contact === null) {
            return ['erro' => 'Contato vinculado não encontrado: busque com buscar_contatos.'];
        }
        $matter = $matterId !== null ? $this->matterFor($matterId) : null;
        $subject = self::str($in, 'assunto') !== '' ? self::str($in, 'assunto') : (string) ($source['subject'] ?? '');
        $message = array_key_exists('mensagem', $in) ? self::str($in, 'mensagem') : (string) ($source['message'] ?? '');
        $send = ($in['enviar'] ?? true) !== false;
        $payload = Controller::validated(OdsignSchemas::envelope(), [
            'subject' => mb_substr($subject, 0, 100), 'message' => $message !== '' ? $message : null, 'signingOrder' => $order, 'send' => $send,
            'recipients' => array_map(static fn ($r) => array_diff_key($r, ['label' => true]), $recipients), 'fields' => [], 'documents' => $documents,
            'contactId' => $contact?->id, 'matterId' => $matter?->id,
        ]);
        $kept = array_column(array_filter($payload['recipients'], static fn ($r) => (bool) ($r['saveContact'] ?? false)), 'name');
        $rows = [
            ['Assunto', null, $payload['subject']],
            ['Documentos', null, implode('; ', $shown)],
        ];
        foreach ($payload['recipients'] as $i => $r) {
            $rows[] = [$order ? ($r['routingOrder'] ?? ($i + 1)).'º a assinar' : 'Destinatário '.($i + 1), null, self::recipientText($r)];
        }
        array_push($rows,
            ['Ordem de assinatura', null, $order ? 'Sim, cada um na sua vez' : null],
            ['Mensagem', null, $payload['message'] !== null ? (string) $payload['message'] : null],
            ['Contato', null, $contact?->name],
            ['Processo', null, $matter?->title],
            ['Agenda do ODSign', null, $kept !== [] ? 'Guarda '.implode(', ', $kept).' nos contatos de lá' : null],
            ['Guardar o assinado', null, ($this->connections->connection()?->autoArchive ?? true) ? 'Sim, nos documentos do Orvya ao concluir' : 'Não: está desligado em Assinatura digital › Configurações'],
            ['Envio', null, $send ? 'Enviar agora aos destinatários' : 'Guardar como rascunho'],
            ['Rascunho anterior', null, $replace ? 'Sai do Orvya («'.$source['subject'].'»)' : null],
        );
        $warning = array_filter([
            $send ? 'Os destinatários recebem o convite assim que você confirmar, e o envio conta no plano do ODSign.' : null,
            $changed !== [] ? 'A Assinatura pelo WhatsApp só existe no ODSign: na cópia, '.implode(', ', $changed).(count($changed) === 1 ? ' fica' : ' ficam').' com Documento pessoal.' : null,
            $signed !== [] ? 'Já '.(count($signed) === 1 ? 'tem' : 'têm').' assinatura digital, que não vale no documento assinado: '.implode('; ', $signed).'.' : null,
            $replace ? 'No ODSign, o rascunho anterior continua como está (a API não exclui).' : null,
        ]);

        return [
            'card' => [
                'title' => $send ? 'Enviar para assinatura' : 'Criar rascunho de envelope',
                'item' => $payload['subject'],
                'warning' => $warning !== [] ? implode(' ', $warning) : null,
                'changes' => self::rows($rows),
            ],
            'input' => ['payload' => $payload, 'chatFiles' => $chatFiles, 'replaceId' => $replace ? $source['id'] : null],
        ];
    }

    /** @return array<string, mixed> */
    private function applyCreate(array $input): array
    {
        $payload = Controller::validated(OdsignSchemas::envelope(), (array) ($input['payload'] ?? []));
        $uploads = [];
        foreach ((array) ($input['chatFiles'] ?? []) as $f) {
            $key = (string) ($f['key'] ?? '');
            if (! OfficeChatScope::ownKey($key)) {
                return ['erro' => 'Arquivo da conversa inválido.'];
            }
            try {
                $bytes = Crypto::decryptBuffer($this->storage->getBuffer($key));
            } catch (Throwable) {
                return ['erro' => '«'.($f['name'] ?? 'arquivo').'» não está mais disponível na conversa. Anexe de novo.'];
            }
            $uploads[] = new UploadFile($bytes, (string) $f['name'], (string) $f['mime'], strlen($bytes));
        }
        $v = $this->envelopes->create($payload, $uploads);
        $notice = null;
        if (is_string($input['replaceId'] ?? null)) {
            try {
                $this->envelopes->delete($input['replaceId']);
            } catch (Throwable $e) {
                $notice = 'O rascunho anterior não saiu do Orvya: '.self::failure($e);
            }
        }

        return array_filter([
            'ok' => $payload['send'] ? 'Envelope criado e enviado para assinatura.' : 'Rascunho de envelope criado.',
            'id' => $v['id'], 'titulo' => $v['subject'], 'situacao' => $v['statusLabel'], 'link' => self::LINK.$v['id'], 'aviso' => $notice,
        ], static fn ($x) => $x !== null);
    }

    /**
     * Um destinatário pedido, com os padrões da tela (WhatsApp quando há celular, documento pessoal, CPF e agenda).
     *
     * @param  array<string, mixed>  $r
     * @return array<string, mixed>
     */
    private function recipient(array $r, int $i): array
    {
        $contact = null;
        if (self::str($r, 'contatoId') !== '') {
            $contact = Contact::query()->whereNull('deletedAt')->find(self::str($r, 'contatoId'), ['id', 'name', 'emails', 'phones']);
            if ($contact === null) {
                return ['erro' => 'Destinatário '.($i + 1).': contato não encontrado (buscar_contatos).'];
            }
        }
        $name = self::str($r, 'nome') !== '' ? self::str($r, 'nome') : (string) ($contact?->name ?? '');
        if ($name === '') {
            return ['erro' => 'Destinatário '.($i + 1).': informe o nome ou o contatoId.'];
        }
        $email = self::str($r, 'email') !== '' ? self::str($r, 'email') : self::contactEmail($contact);
        $phone = self::str($r, 'celular') !== '' ? self::str($r, 'celular') : self::contactPhone($contact);
        if ($email === null && $phone === null) {
            return ['erro' => 'Destinatário '.($i + 1).' ('.$name.'): '.($contact !== null ? 'a ficha do contato não tem e-mail nem celular' : 'informe o e-mail ou o celular').'. Pergunte à pessoa; não invente.'];
        }
        $type = self::TYPES[self::str($r, 'acao')] ?? 'signer';
        $signs = in_array($type, OdsignCatalog::SIGNER_TYPES, true);
        $channel = isset(OdsignCatalog::CHANNEL_LABEL[self::str($r, 'envio')]) ? self::str($r, 'envio') : ($phone !== null ? 'whatsapp' : 'email');
        $auth = [];
        foreach (is_array($r['autenticacao'] ?? null) ? $r['autenticacao'] : [] as $a) {
            $code = self::AUTH[(string) $a] ?? (in_array($a, OdsignCatalog::AUTH_METHODS, true) ? $a : null);
            if ($code === null) {
                return ['erro' => 'Destinatário '.($i + 1).': autenticação "'.$a.'" inválida. Use '.implode(', ', array_keys(self::AUTH)).'.'];
            }
            $auth[] = $code;
        }
        $signAs = [];
        foreach (is_array($r['papeis'] ?? null) ? $r['papeis'] : [] as $p) {
            $code = self::signAs((string) $p);
            if ($code === null) {
                return ['erro' => 'Destinatário '.($i + 1).': papel "'.$p.'" não existe. Use: '.implode(', ', OdsignCatalog::SIGN_AS).'.'];
            }
            $signAs[] = $code;
        }
        $open = self::str($r, 'codigoParaAbrir');

        return [
            'name' => mb_substr($name, 0, 150), 'email' => $email, 'type' => $type, 'routingOrder' => is_numeric($r['ordem'] ?? null) ? (int) $r['ordem'] : null,
            'channel' => $channel, 'phone' => $phone, 'authMethods' => $signs ? ($auth !== [] ? array_values(array_intersect(OdsignCatalog::AUTH_ORDER, $auth)) : ['document']) : [],
            'requireTaxId' => $signs && ($r['exigirCpf'] ?? true) !== false, 'saveContact' => ($r['salvarNaAgenda'] ?? true) !== false,
            'whatsappAuth' => $signs && $open === 'whatsapp', 'smsAuth' => $signs && $open === 'sms',
            'signAs' => $signs ? array_values(array_unique($signAs)) : [], 'signAsLabel' => self::str($r, 'papelOutro') !== '' ? self::str($r, 'papelOutro') : null,
            'initials' => $signs && ($r['rubrica'] ?? false) === true,
            'attachmentRequests' => $signs ? array_values(array_map(static fn ($a) => [
                'name' => is_scalar($a['nome'] ?? null) ? trim((string) $a['nome']) : '', 'help' => is_scalar($a['ajuda'] ?? null) && trim((string) $a['ajuda']) !== '' ? trim((string) $a['ajuda']) : null,
                'required' => ($a['obrigatorio'] ?? true) !== false,
            ], array_filter(is_array($r['documentosPedidos'] ?? null) ? $r['documentosPedidos'] : [], 'is_array'))) : [],
            'contactId' => $contact?->id,
        ];
    }

    /** Destinatário de um envelope copiado (como o Copiar da tela). @param array<string, mixed> $r */
    private static function copiedRecipient(array $r): array
    {
        $signs = in_array($r['type'], OdsignCatalog::SIGNER_TYPES, true);

        return [
            'name' => (string) $r['name'], 'email' => $r['email'] ?: null, 'type' => $r['type'], 'routingOrder' => $r['routingOrder'] ?? null,
            'channel' => isset(OdsignCatalog::CHANNEL_LABEL[$r['channel'] ?? '']) ? $r['channel'] : 'email', 'phone' => $r['phone'] ?: null,
            'authMethods' => $signs ? OdsignCatalog::copiedAuth($r['authMethods'], $r['authMethod'] ?? null) : [],
            'requireTaxId' => $signs && ($r['requireTaxId'] ?? true) !== false, 'saveContact' => false,
            'whatsappAuth' => $signs && (bool) $r['whatsappAuth'], 'smsAuth' => $signs && (bool) $r['smsAuth'],
            'signAs' => $signs ? $r['signAs'] : [], 'signAsLabel' => $r['signAsLabel'] ?? null, 'initials' => $signs && (bool) $r['initials'],
            'attachmentRequests' => $signs ? $r['attachmentRequests'] : [], 'contactId' => $r['contact']['id'] ?? null,
        ];
    }

    /**
     * Um documento pedido para o envelope: do Orvya, da conversa ou o original de um envelope concluído.
     *
     * @return array{ref?: string, chat?: array{key: string, name: string, mime: string}, label?: string, erro?: string}
     */
    private function documentRef(string $ref): array
    {
        [$kind, $value] = str_contains($ref, ':') ? array_map('trim', explode(':', $ref, 2)) : ['', $ref];
        $kind = Str::lower(Str::ascii($kind));
        if ($kind === 'envelope' || $kind === 'odsign') {
            $v = $this->view($value);
            if ($v['status'] !== 'completed') {
                return ['erro' => '«'.$v['subject'].'»: o ODSign só libera o original de envelopes concluídos.'];
            }

            return ['ref' => 'odsign:'.$v['id'], 'label' => 'Original de «'.$v['subject'].'»'];
        }
        if ($kind === 'documento' || $kind === 'document' || ($kind === '' && preg_match('/^[A-Za-z0-9_-]{20,64}$/D', $value))) {
            $doc = Document::query()->where('id', $value)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere(Ctx::member()))->first(['id', 'description', 'kind', 'fileName', 'storageKey', 'matterId']);
            if ($doc !== null && OfficeSecrecy::covers($doc)) {
                $doc = null;
            }
            if ($doc !== null) {
                if ($doc->kind === 'LINK') {
                    return ['erro' => '«'.$doc->description.'» é um link: escolha um documento com arquivo.'];
                }
                $ext = Str::lower(pathinfo((string) $doc->fileName, PATHINFO_EXTENSION));
                if (Js::truthy($doc->storageKey) && $doc->fileName && ! in_array($ext, OdsignCatalog::FILE_EXTENSIONS, true)) {
                    return ['erro' => '«'.$doc->description.'»: o ODSign aceita PDF, JPG, PNG, DOC ou DOCX.'];
                }

                return ['ref' => 'document:'.$doc->id, 'label' => $doc->description.(Js::truthy($doc->storageKey) ? '' : ' (em PDF)')];
            }
            if ($kind !== '') {
                return ['erro' => 'Documento '.$value.' não encontrado: busque com buscar_documentos.'];
            }
        }
        $files = OfficeChatScope::files();
        $wanted = self::fold($value);
        $match = null;
        foreach ([static fn ($f) => $f['name'] === $value, static fn ($f) => self::fold($f['name']) === $wanted, static fn ($f) => self::fold(pathinfo($f['name'], PATHINFO_FILENAME)) === $wanted, static fn ($f) => $wanted !== '' && str_contains(self::fold($f['name']), $wanted)] as $test) {
            foreach ($files as $f) {
                if ($test($f)) {
                    $match = $f;
                    break 2;
                }
            }
        }
        if ($match === null) {
            $names = array_values(array_unique(array_column($files, 'name')));

            return ['erro' => 'Arquivo «'.$value.'» não encontrado nesta conversa.'.($names !== [] ? ' Arquivos da conversa: '.implode(', ', array_slice($names, 0, 15)).'.' : ' Não há arquivos nesta conversa: peça para a pessoa anexar o documento ou use um documento do Orvya.')];
        }
        $ext = Str::lower(pathinfo($match['name'], PATHINFO_EXTENSION));
        if (! in_array($match['mime'], self::FILE_MIMES, true) && ! in_array($ext, OdsignCatalog::FILE_EXTENSIONS, true)) {
            return ['erro' => '«'.$match['name'].'»: o ODSign aceita PDF, JPG, PNG, DOC ou DOCX.'];
        }

        return ['chat' => ['key' => $match['key'], 'name' => $match['name'], 'mime' => $match['mime']], 'label' => $match['name'].($match['origin'] === 'anexo' ? ' (anexo)' : ' (desta conversa)')];
    }

    /**
     * O documento de {@see self::documentRef} é um PDF que já tem assinatura digital? O arquivo que não dá para ler fica sem o
     * aviso: o envio diz o motivo.
     *
     * @param  array<string, mixed>  $doc
     */
    private function digitallySigned(array $doc): bool
    {
        try {
            if (isset($doc['chat'])) {
                return Str::endsWith(Str::lower($doc['chat']['name']), '.pdf') && OdsignCatalog::digitallySigned(Crypto::decryptBuffer($this->storage->getBuffer($doc['chat']['key'])));
            }

            return str_starts_with($doc['ref'], 'document:') && $this->envelopes->documentSignature(substr($doc['ref'], 9))['digitallySigned'];
        } catch (Throwable) {
            return false;
        }
    }

    // ---------------------------------------------------------------- ações do envelope

    /** Ações e o que cada uma pede, pelas regras da tela ({@see OdsignEnvelopesService} `actions`). */
    private const ACTIONS = [
        'send' => ['Enviar envelope', 'Só envelope em rascunho é enviado.'],
        'resend' => ['Reenviar o convite', 'Só envelope em curso é reenviado.'],
        'void' => ['Anular envelope', 'Só envelope em curso ou a corrigir é anulado.'],
        'delete' => ['Excluir envelope', 'Este envelope não pode ser excluído agora.'],
        'restore' => ['Restaurar envelope', 'O envelope não está na pasta Excluídos.'],
    ];

    /** @return array<string, mixed> */
    private function prepareAction(array $in, string $action): array
    {
        $v = $this->view(self::str($in, 'id'));
        [$title, $refusal] = self::ACTIONS[$action];
        $connected = $this->connections->connection()?->refreshTokenEnc !== null && in_array($this->connections->connection()?->status, OdsignConnectionService::LIVE, true);
        $voidable = in_array($v['status'], OdsignCatalog::IN_PROGRESS, true);
        if (! ($v['actions'][$action] ?? false)) {
            if (! $connected && in_array($action, ['send', 'resend', 'void'], true)) {
                return ['erro' => 'A conta ODSign não está conectada: um administrador conecta em Assinatura digital › Configurações.'];
            }
            if ($v['deletedAt'] !== null && $action !== 'restore') {
                return ['erro' => 'O envelope está na pasta Excluídos: restaure antes (restaurar_envelope).'];
            }

            return ['erro' => $refusal.' Situação agora: '.$v['statusLabel'].'.'];
        }
        $reason = mb_substr(self::str($in, 'motivo'), 0, 200);
        $rows = [['Situação', null, $v['statusLabel']], ['Destinatários', null, $v['recipientsText'] ?: null]];
        $warning = null;
        $payload = ['action' => $action, 'id' => $v['id']];
        switch ($action) {
            case 'send':
                $warning = 'Os destinatários recebem o convite assim que você confirmar, e o envio conta no plano do ODSign.';
                break;
            case 'resend':
                $current = array_values(array_filter($v['recipients'], static fn ($r) => $r['current']));
                $rows[] = ['Recebe o convite', null, $current !== [] ? implode(', ', array_column($current, 'name')) : ($v['waitingFor'] === 'me' ? 'Você' : $v['waitingFor'])];
                $warning = 'Quem está na vez recebe o convite de novo; o link anterior continua valendo.';
                break;
            case 'void':
                if ($reason === '') {
                    return ['erro' => 'Informe o motivo da anulação (aparece para os destinatários).'];
                }
                $rows = [['Situação', $v['statusLabel'], 'Anulado'], ['Motivo', null, $reason], ['Destinatários', null, $v['recipientsText'] ?: null]];
                $warning = 'Os links de assinatura deixam de funcionar, e a anulação não tem volta.';
                $payload['reason'] = $reason;
                break;
            case 'delete':
                if ($voidable && $reason === '') {
                    return ['erro' => 'O envelope está em curso: para excluir, ele é anulado antes no ODSign. Informe o motivo da anulação.'];
                }
                if ($voidable) {
                    $title = 'Anular e excluir envelope';
                    $rows = [['Situação', $v['statusLabel'], 'Anulado'], ['Motivo', null, $reason], ['Destinatários', null, $v['recipientsText'] ?: null]];
                    $payload['reason'] = $reason;
                }
                $rows[] = ['Pasta', null, 'Excluídos (dá para restaurar)'];
                $warning = ($voidable ? 'Os links de assinatura deixam de funcionar. ' : '').'Na conta ODSign, o envelope continua como está.';
                break;
            case 'restore':
                $rows = [['Pasta', 'Excluídos', 'Volta para as listas']];
                break;
        }

        return [
            'card' => ['title' => $title, 'item' => $v['subject'], 'warning' => $warning, 'changes' => self::rows($rows)],
            'input' => $payload,
        ];
    }

    /** @return array<string, mixed> */
    private function applyAction(array $input): array
    {
        $id = (string) ($input['id'] ?? '');
        $action = (string) ($input['action'] ?? '');
        switch ($action) {
            case 'send':
                $v = $this->envelopes->send($id);

                return ['ok' => 'Envelope enviado para assinatura.', 'id' => $v['id'], 'titulo' => $v['subject'], 'situacao' => $v['statusLabel'], 'link' => self::LINK.$v['id']];
            case 'resend':
                $v = $this->envelopes->resend($id);

                return ['ok' => (string) ($v['notice'] ?? 'Envelope reenviado aos destinatários.'), 'id' => $v['id'], 'titulo' => $v['subject'], 'link' => self::LINK.$v['id']];
            case 'void':
                $v = $this->envelopes->void($id, (string) $input['reason']);

                return ['ok' => 'Envelope anulado.', 'id' => $v['id'], 'titulo' => $v['subject'], 'situacao' => $v['statusLabel'], 'link' => self::LINK.$v['id']];
            case 'delete':
                $r = $this->envelopes->delete($id, isset($input['reason']) ? (string) $input['reason'] : null);

                return array_filter([
                    'ok' => $r['voided'] ? 'Envelope anulado e excluído do Orvya (está na pasta Excluídos).' : 'Envelope excluído do Orvya (está na pasta Excluídos).',
                    'aviso' => $r['notice'], 'id' => $id, 'link' => self::LINK.$id,
                ], static fn ($x) => $x !== null);
            case 'restore':
                $v = $this->envelopes->restore($id);

                return ['ok' => 'Envelope restaurado.', 'id' => $v['id'], 'titulo' => $v['subject'], 'link' => self::LINK.$v['id']];
        }

        return ['erro' => 'Ação desconhecida.'];
    }

    // ---------------------------------------------------------------- vínculos

    /** @return array<string, mixed> */
    private function prepareEdit(array $in): array
    {
        $v = $this->view(self::str($in, 'id'));
        if ($v['deletedAt'] !== null) {
            return ['erro' => 'O envelope está na pasta Excluídos: restaure antes (restaurar_envelope).'];
        }
        $patch = [];
        $rows = [];
        if (array_key_exists('contatoId', $in)) {
            $id = $this->linkArg($in, 'contatoId', null);
            $contact = $id !== null ? Contact::query()->whereNull('deletedAt')->find($id, ['id', 'name']) : null;
            if ($id !== null && $contact === null) {
                return ['erro' => 'Contato não encontrado: busque com buscar_contatos.'];
            }
            if ($contact?->id !== ($v['contact']['id'] ?? null)) {
                $patch['contactId'] = $contact?->id;
                $rows[] = ['Contato', $v['contact']['name'] ?? null, $contact?->name ?? 'nenhum'];
            }
        }
        if (array_key_exists('processoId', $in)) {
            $id = $this->linkArg($in, 'processoId', null);
            $matter = $id !== null ? $this->matterFor($id) : null;
            if ($matter?->id !== ($v['matter']['id'] ?? null)) {
                $patch['matterId'] = $matter?->id;
                $rows[] = ['Processo', $v['matter']['title'] ?? null, $matter?->title ?? 'nenhum'];
            }
        }
        if ($patch === []) {
            return ['erro' => 'Nada muda. Depois de criado, só mudam o contato e o processo; para corrigir um rascunho, use criar_envelope com copiarDe e substituirRascunho.'];
        }

        return [
            'card' => ['title' => 'Alterar envelope', 'item' => $v['subject'], 'changes' => self::rows($rows)],
            'input' => ['id' => $v['id'], 'patch' => $patch],
        ];
    }

    /** @return array<string, mixed> */
    private function applyEdit(array $input): array
    {
        $v = $this->envelopes->link((string) $input['id'], Controller::validated(OdsignSchemas::linkBody(), (array) ($input['patch'] ?? [])));

        return ['ok' => 'Envelope alterado.', 'id' => $v['id'], 'titulo' => $v['subject'], 'link' => self::LINK.$v['id']];
    }

    // ================================================================ apoio

    /**
     * O envelope como a tela o mostra (lido agora no ODSign), fora do segredo de justiça.
     *
     * @return array<string, mixed>
     */
    private function view(string $id): array
    {
        if ($id === '') {
            throw self::no('Informe o id do envelope (buscar_envelopes).');
        }
        $v = $this->envelopes->get($id);
        if (self::secretEnvelopes([$v['id']]) !== []) {
            throw new AppError(422, 'CAPTAIN_SECRECY', OfficeContext::SECRECY);
        }

        return $v;
    }

    /**
     * Os envelopes de processo em segredo de justiça entre os dados, lidos do banco: a tela devolve sem o processo o
     * envelope de um que a pessoa não vê ou que está na lixeira.
     *
     * @param  list<string>  $ids
     * @return array<string, true>
     */
    private static function secretEnvelopes(array $ids): array
    {
        return array_fill_keys(OdsignEnvelope::query()->whereIn('id', $ids)->whereIn('matterId', OfficeSecrecy::matterIds())->pluck('id')->all(), true);
    }

    /** Processo visível e fora do segredo, para vincular ou filtrar. */
    private function matterFor(string $id): Matter
    {
        $m = $this->matters->getVisible($id);
        if ($m->judicialSecrecy) {
            throw new AppError(422, 'CAPTAIN_SECRECY', OfficeContext::SECRECY);
        }

        return $m;
    }

    /** Vínculo pedido: o id, null para "nenhum" e o padrão quando o argumento não veio. */
    private function linkArg(array $in, string $key, ?string $default): ?string
    {
        if (! array_key_exists($key, $in)) {
            return $default;
        }
        $v = self::str($in, $key);

        return $v === '' || in_array(self::fold($v), ['nenhum', 'nenhuma', 'null', 'desvincular'], true) ? null : $v;
    }

    /** A linha do envelope para o Assistente. @param array<string, mixed> $e */
    private static function row(array $e): array
    {
        return array_filter([
            'id' => $e['id'],
            'assunto' => $e['subject'],
            'situacao' => $e['statusLabel'],
            'progresso' => in_array($e['status'], ['sent', 'delivered', 'correct'], true) ? $e['progress'].'%' : null,
            'naVez' => in_array($e['status'], ['sent', 'delivered'], true) && Js::truthy($e['waitingFor'] ?? null) ? ($e['waitingFor'] === 'me' ? 'quem pergunta (você)' : $e['waitingFor']) : null,
            'destinatarios' => $e['recipientsText'] ?: null,
            'contato' => $e['contact'] ? ['id' => $e['contact']['id'], 'nome' => $e['contact']['name']] : null,
            'processo' => $e['matter'] ? ['id' => $e['matter']['id'], 'titulo' => $e['matter']['title']] : ($e['matterRestricted'] ? 'processo sem acesso' : null),
            'criadoPor' => $e['createdBy']['name'] ?? ($e['origin'] === 'ODSIGN' ? 'pelo app do ODSign' : null),
            'alteradoEm' => self::when($e['updatedAt']),
            'concluidoEm' => self::when($e['completedAt']),
            'expiraEm' => in_array($e['status'], OdsignCatalog::IN_PROGRESS, true) ? self::when($e['expiresAt']) : null,
            'assinadoNosDocumentos' => Js::truthy($e['signedDocumentId'] ?? null) ? $e['signedDocumentId'] : null,
            'excluidoEm' => self::when($e['deletedAt'] ?? null),
            'excluidoPor' => $e['deletedBy']['name'] ?? null,
            'link' => self::LINK.$e['id'],
        ], static fn ($v) => $v !== null && $v !== '');
    }

    /** @param array<string, bool> $actions @return list<string> */
    private static function actionList(array $actions): array
    {
        $names = [
            'send' => 'enviar (enviar_envelope)', 'resend' => 'reenviar o convite (reenviar_envelope)', 'void' => 'anular (anular_envelope)',
            'download' => 'baixar o assinado ou o comprovante (baixar_envelope)',
            'delete' => 'excluir do Orvya (excluir_envelope)', 'restore' => 'restaurar (restaurar_envelope)', 'sign' => 'assinar: é a vez de quem pergunta (pelo convite recebido)',
        ];

        return array_values(array_map(static fn ($k) => $names[$k], array_filter(array_keys($names), static fn ($k) => ($actions[$k] ?? false) === true)));
    }

    /** Resumo de um destinatário no cartão. @param array<string, mixed> $r */
    private static function recipientText(array $r): string
    {
        $parts = [$r['name'], OdsignCatalog::RECIPIENT_TYPE_LABEL[$r['type']] ?? $r['type']];
        $phone = $r['phone'] ?? null;
        $channel = OdsignCatalog::CHANNEL_LABEL[$r['channel']] ?? $r['channel'];
        $parts[] = $channel.' ('.($r['channel'] === 'email' ? ($r['email'] ?? '—') : ($r['phone'] ?? '—')).')';
        if ($r['channel'] !== 'email' && ($r['email'] ?? null) !== null) {
            $parts[] = $r['email'];
        }
        if ($r['authMethods'] !== []) {
            $parts[] = implode(' + ', array_map(static fn ($m) => OdsignCatalog::AUTH_METHOD_LABEL[$m] ?? $m, $r['authMethods']));
        }
        if ($r['signAs'] !== []) {
            $parts[] = 'como '.implode(', ', array_map(static fn ($c) => $c === 'other' ? ($r['signAsLabel'] ?? 'Outro') : (OdsignCatalog::SIGN_AS[$c] ?? $c), $r['signAs']));
        }
        if (! empty($r['requireTaxId']) || in_array('witness', $r['signAs'], true)) {
            $parts[] = 'pede CPF';
        }
        if (! empty($r['initials'])) {
            $parts[] = 'rubrica';
        }
        if (! empty($r['whatsappAuth']) || ! empty($r['smsAuth'])) {
            $parts[] = 'código '.(! empty($r['whatsappAuth']) ? 'pelo WhatsApp' : 'por SMS').' para abrir ('.$phone.')';
        } elseif ($r['channel'] === 'email' && array_intersect($r['authMethods'], OdsignCatalog::PHONE_AUTH_METHODS) !== []) {
            $parts[] = 'celular '.$phone;
        }
        if (! empty($r['attachmentRequests'])) {
            $parts[] = 'envia: '.implode(', ', array_map(static function (array $a): string {
                $note = implode('; ', array_filter([($a['required'] ?? true) ? null : 'opcional', $a['help'] ?? null]));

                return $a['name'].($note !== '' ? " ($note)" : '');
            }, $r['attachmentRequests']));
        }

        return implode(' · ', $parts);
    }

    private static function signAs(string $value): ?string
    {
        if (isset(OdsignCatalog::SIGN_AS[$value])) {
            return $value;
        }
        $wanted = self::fold($value);
        foreach (OdsignCatalog::SIGN_AS as $code => $label) {
            if (self::fold($label) === $wanted || self::fold((string) preg_replace('/\(.*?\)/u', '', $label)) === $wanted) {
                return $code;
            }
        }

        return null;
    }

    private static function contactEmail(?Contact $c): ?string
    {
        foreach (is_array($c?->emails) ? $c->emails : [] as $e) {
            if (is_array($e) && Js::truthy($e['address'] ?? null)) {
                return strtolower(trim((string) $e['address']));
            }
        }

        return null;
    }

    /** O celular da ficha: o primeiro do tipo celular; sem ele, o primeiro telefone. */
    private static function contactPhone(?Contact $c): ?string
    {
        $phones = array_values(array_filter(is_array($c?->phones) ? $c->phones : [], static fn ($p) => is_array($p) && Js::truthy($p['number'] ?? null)));
        foreach ($phones as $p) {
            if (str_contains(strtoupper((string) ($p['type'] ?? '')), 'MOBILE') || str_contains(strtoupper((string) ($p['type'] ?? '')), 'WHATSAPP')) {
                return trim((string) $p['number']);
            }
        }

        return $phones !== [] ? trim((string) $phones[0]['number']) : null;
    }

    /** Data e hora no fuso do escritório (dd/mm/aaaa hh:mm). */
    private static function when(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        try {
            return Carbon::parse($value)->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i');
        } catch (Throwable) {
            return null;
        }
    }

    private static function fold(string $text): string
    {
        return trim(Str::lower(Str::ascii($text)));
    }

    /** @param list<array{0: string, 1: ?string, 2: ?string}> $rows */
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

    private static function str(array $in, string $key): string
    {
        return is_scalar($in[$key] ?? null) ? trim((string) $in[$key]) : '';
    }

    private static function no(string $message): AppError
    {
        return new AppError(422, 'CAPTAIN_SIGNATURES', $message);
    }

    /** Nome do campo nos erros de validação do envelope (`recipients.0.email` → "destinatário 1, e-mail"). */
    private static function field(string $path): string
    {
        $names = [
            'subject' => 'assunto', 'message' => 'mensagem', 'documents' => 'documentos', 'recipients' => 'destinatários', 'email' => 'e-mail', 'phone' => 'celular',
            'authMethods' => 'autenticação', 'signAs' => 'papéis', 'signAsLabel' => 'papel', 'attachmentRequests' => 'documentos pedidos', 'routingOrder' => 'ordem',
            'name' => 'nome', 'contactId' => 'contato', 'matterId' => 'processo', 'channel' => 'envio', 'type' => 'ação',
        ];
        $parts = explode('.', $path);
        if (($parts[0] ?? '') === 'recipients' && isset($parts[1]) && ctype_digit($parts[1])) {
            return 'destinatário '.((int) $parts[1] + 1).(isset($parts[2]) ? ', '.($names[$parts[2]] ?? $parts[2]) : '');
        }
        if (($parts[0] ?? '') === 'documents' && isset($parts[1]) && ctype_digit($parts[1])) {
            return 'documento '.((int) $parts[1] + 1);
        }

        return $names[$parts[0] ?? ''] ?? $path;
    }

    /** Motivo da falha, para o Assistente e para o cartão. */
    private static function failure(Throwable $e): string
    {
        if ($e instanceof AppError) {
            $fields = $e->details['fieldErrors'] ?? null;
            if (is_array($fields) && $fields !== []) {
                $list = array_values(array_filter($fields, static fn ($f) => ($f['path'] ?? '') !== 'envelope'));
                $pending = array_values(array_filter($fields, static fn ($f) => ($f['path'] ?? '') === 'envelope'));
                $text = implode('; ', array_map(static fn ($f) => self::field((string) ($f['path'] ?? '')).': '.rtrim((string) ($f['message'] ?? 'inválido'), '.'), $list));
                $more = implode(' ', array_map(static fn ($f) => rtrim((string) ($f['message'] ?? ''), '.').'.', $pending));

                return trim(($text !== '' ? 'Dados inválidos: '.$text.'. ' : '').$more) ?: $e->getMessage();
            }

            return $e->getMessage();
        }
        report($e);

        return 'Não foi possível concluir agora no ODSign.';
    }
}
