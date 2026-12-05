<?php

namespace App\Modules\Support;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\HeaderUtils;
use Symfony\Component\HttpFoundation\Response;

/**
 * Super Admin › Atendimento (suporte do Orvya; não confundir com o módulo Atendimentos dos escritórios): lista de
 * conversas, conversa aberta (atualizadas pela tela por consulta, porque o Super Admin não tem SSE), resposta da equipe
 * (texto, emoji, arquivo e modelo aprovado), agenda e contatos, assumir, devolver e encerrar, e respostas rápidas.
 *
 * Área Clientes. Ler: `platform.read`. Responder, assumir, devolver, salvar contato, enviar modelo e editar respostas
 * rápidas: `platform.support.reply` (Super Admin e Suporte). Ajustes e exclusão a pedido do titular: `platform.write`.
 */
#[RequirePlatformAreas('CLIENTS')]
class SupportController extends Controller
{
    public function __construct(
        private SupportConversationsService $conversations,
        private SupportTimelineService $timeline,
        private SupportContactsService $contacts,
        private SupportSettings $settings,
        private SupportRetentionService $retention,
        private SupportChannels $channels,
        private SupportReportsService $reports,
        private RateLimitService $rate,
        private SupportOrganizer $organizer,
    ) {}

    private static function me(): User
    {
        return User::admin()->where('id', Ctx::userId())->firstOrFail();
    }

    /**
     * Conversa, contadores e itens. `since` é o que a tela manda na próxima atualização: a hora do servidor com folga
     * de 10 s, para não perder o que outra transação gravou enquanto esta lia (repetir uma mensagem não faz mal).
     *
     * @return array<string, mixed>
     */
    private function thread(SupportConversation $c, ?string $before = null, ?string $after = null, ?string $since = null): array
    {
        return ['conversation' => $this->timeline->detail($c), 'counts' => $this->timeline->counts(self::me())]
            + $this->timeline->items($c, $before, $after, $since)
            + ['since' => Carbon::now()->subSeconds(10)->toIso8601ZuluString('millisecond')];
    }

    #[RequirePlatform('platform.read')]
    public function list()
    {
        $q = $this->query(Schemas::listQuery());

        $whatsapp = $this->channels->has('WHATSAPP') ? $this->channels->get('WHATSAPP') : null;
        $outreach = app(Outreach\OutreachSettings::class);

        return $this->timeline->listing(self::me(), (string) ($q['q'] ?? ''), (int) $q['limit'], (string) $q['filter'], isset($q['label']) ? (string) $q['label'] : null, isset($q['inbox']) ? (string) $q['inbox'] : null) + [
            'inboxes' => app(Inbox\SupportInboxesService::class)->list(),
            'labels' => $this->organizer->labels(),
            'team' => $this->organizer->team(),
            'quickReplies' => $this->settings->quickReplies(),
            'hours' => $this->settings->hours(),
            // Nova conversa e envio dependem do canal: a tela explica quando o WhatsApp não está pronto.
            'channel' => ['ready' => $whatsapp?->ready() ?? false, 'reason' => $whatsapp ? $whatsapp->unavailableReason() : 'Conecte o WhatsApp em Atendimento › WhatsApp.'],
            // Mensagens automáticas: o botão da lista mostra se estão ligadas (uma API anterior não envia a chave).
            'outreach' => ['enabled' => $outreach->enabled(), 'active' => $outreach->active()],
        ];
    }

    #[RequirePlatform('platform.read')]
    public function counts()
    {
        return $this->timeline->counts(self::me());
    }

    /** Conversa aberta: cabeçalho e itens. Abrir com mensagens novas marca a última como lida, depois da resposta. */
    #[RequirePlatform('platform.read')]
    public function show(string $id)
    {
        $q = $this->query(Schemas::threadQuery());
        $c = $this->conversations->find($id);
        if (! isset($q['before']) && $c->unread > 0) {
            SupportConversation::admin()->where('id', $c->id)->update(['unread' => 0]);
            $c->unread = 0;
            // ✓✓ azuis para a pessoa, depois da resposta: a tela não espera a Meta.
            defer(fn () => $this->conversations->markRead($c));
        }

        return $this->thread($c, $q['before'] ?? null, $q['after'] ?? null, $q['since'] ?? null);
    }

    /** Reação da equipe a uma mensagem da conversa (um emoji; o mesmo de novo, ou nulo, tira). */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function react(string $id, string $item)
    {
        $this->rate->hit('support:react:'.Ctx::userId(), 60, 60);
        $input = $this->body(Schemas::reaction());
        $c = $this->conversations->find($id);
        $m = SupportMessage::admin()->where('conversationId', $c->id)->where('id', $item)->first() ?? throw Errors::notFound('Mensagem não encontrada.');

        return ['reactions' => SupportReactions::set($m, 'team', $input['emoji'] ?? null)];
    }

    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function send(string $id)
    {
        $this->rate->hit('support:send:'.Ctx::userId(), 60, 60);
        $input = $this->body(Schemas::message());
        $c = $this->conversations->find($id);
        $last = $this->lastSeq($c);
        $this->conversations->send($c, self::me(), $input['text']);

        return $this->thread($c->refresh(), null, $last);
    }

    /** Arquivo da equipe (multipart com `file` e `caption`), só quando o canal aceita mensagem livre. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function sendFile(Request $request, string $id)
    {
        $this->rate->hit('support:file:'.Ctx::userId(), 30, 60);
        $file = $this->uploaded('file', SupportMedia::MAX_UPLOAD) ?? throw Errors::field('file', 'Escolha o arquivo.');
        $input = self::validated(Schemas::caption(), self::rawBody($request));
        $c = $this->conversations->find($id);
        $last = $this->lastSeq($c);
        $this->conversations->sendMedia($c, self::me(), $file, $input['caption'] ?? null);

        return $this->thread($c->refresh(), null, $last);
    }

    /** Arquivo de uma mensagem: imagem, vídeo e áudio na página; o resto só baixa. */
    #[RequirePlatform('platform.read')]
    public function file(Request $request, string $id, string $item)
    {
        $c = $this->conversations->find($id);
        [$contents, $mime, $name] = $this->conversations->file($c, $item);
        $inline = ! $request->boolean('download') && SupportMedia::inline($mime);
        // O nome vem de quem enviou: sem barras, aspas, "%" nem caracteres de controle no cabeçalho.
        $name = trim((string) preg_replace('/[\x00-\x1F\x7F\/\\\\"%]+/u', ' ', $name)) ?: 'arquivo';
        $fallback = trim((string) preg_replace('/[^\x20-\x7E]+/', '', Str::ascii($name))) ?: 'arquivo';

        return new Response($contents, 200, [
            'Content-Type' => $inline ? $mime : 'application/octet-stream',
            'Content-Disposition' => HeaderUtils::makeDisposition($inline ? 'inline' : 'attachment', $name, $fallback),
            'Content-Security-Policy' => "default-src 'none'; img-src 'self'; media-src 'self'; sandbox",
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, max-age=3600',
        ]);
    }

    #[RequirePlatform('platform.read')]
    public function templates(string $id)
    {
        $c = $this->conversations->find($id);

        return ['templates' => $this->conversations->templates($c, self::me())];
    }

    /** Modelo aprovado: começa a conversa com um número ou contato e retoma depois da janela de atendimento. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function sendTemplate(string $id)
    {
        $this->rate->hit('support:template:'.Ctx::userId(), 30, 60);
        $input = $this->body(Schemas::template());
        $c = $this->conversations->find($id);
        $values = [];
        foreach ($input['values'] as $v) {
            $values[$v['key']] = (string) ($v['value'] ?? '');
        }
        $last = $this->lastSeq($c);
        $this->conversations->sendTemplate($c, self::me(), $input['templateId'], $values);

        return $this->thread($c->refresh(), null, $last);
    }

    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function take(string $id)
    {
        $c = $this->conversations->find($id);
        $this->conversations->takeOver($c, self::me());

        return $this->thread($c->refresh());
    }

    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function release(string $id)
    {
        $c = $this->conversations->find($id);
        $this->conversations->handBack($c, self::me());

        return $this->thread($c->refresh());
    }

    /** Encerra o atendimento e, com a janela aberta, pede a nota de 1 a 5. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function close(string $id)
    {
        $c = $this->conversations->find($id);
        $this->conversations->closeByTeam($c, self::me());

        return $this->thread($c->refresh());
    }

    #[RequirePlatform('platform.support.reply')]
    public function contact(string $id)
    {
        $input = $this->body(Schemas::contact());
        $c = $this->conversations->find($id);
        $this->conversations->saveContact($c, $input['name'] ?? null);

        return $this->thread($c->refresh());
    }

    /** "Digitando…" para a pessoa enquanto a equipe escreve (a tela pede no máximo a cada 20 s). */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(204)]
    public function typing(string $id)
    {
        $this->rate->hit('support:typing:'.Ctx::userId(), 10, 60);
        $c = $this->conversations->find($id);
        $this->conversations->markRead($c, true);

        return null;
    }

    /** Agenda da Nova conversa: contatos salvos e conversas, usuários com celular (confirmado ou não) e cadastros em andamento. */
    /** Relatórios do atendimento: novos atendimentos por dia, primeira resposta, resolução, atendentes e notas. */
    #[RequirePlatform('platform.read')]
    public function reports()
    {
        $q = $this->query(Schemas::reportsQuery());

        return $this->reports->report((int) $q['days'], isset($q['channel']) && $q['channel'] !== '' ? $q['channel'] : null);
    }

    #[RequirePlatform('platform.read')]
    public function contactsList()
    {
        $q = $this->query(Schemas::contactsQuery());

        return $this->contacts->agenda((string) ($q['q'] ?? ''), (int) $q['limit']);
    }

    /** Abre a conversa com um número ou contato (a primeira mensagem é um modelo); com o nome, salva o contato. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function start()
    {
        $input = $this->body(Schemas::start());
        $c = $this->conversations->start($input['phone'], $input['name'] ?? null);

        return $this->thread($c);
    }

    /** Exclusão a pedido do titular: o contato, as conversas, as mensagens e os arquivos. */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function deleteContact(Request $request, string $id)
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $input = self::validated(Schemas::deleteContact(), $request->query->all());

        return $this->retention->deleteContact($id, $input['reason'] ?? null);
    }

    #[RequirePlatform('platform.read')]
    public function quickReplies()
    {
        return ['replies' => $this->settings->quickReplies()];
    }

    /** Respostas rápidas da equipe (atalho "/" na caixa de mensagem): a lista inteira é salva de uma vez. */
    #[RequirePlatform('platform.support.reply')]
    public function saveQuickReplies()
    {
        $input = $this->body(Schemas::quickReplies());

        return ['replies' => $this->settings->saveQuickReplies($input['replies'], Ctx::userId())];
    }

    /** Ajustes: horário da equipe em texto e retenção. */
    #[RequirePlatform('platform.read')]
    public function settingsView()
    {
        return ['hours' => $this->settings->hours(), 'defaultHours' => SupportSettings::DEFAULT_HOURS, 'retentionDays' => $this->settings->retentionDays(), 'supportEmail' => SupportSettings::SUPPORT_EMAIL];
    }

    /** Salva o horário da equipe em texto (vazio volta ao padrão). */
    #[RequirePlatform('platform.write')]
    public function saveSettings()
    {
        $input = $this->body(Schemas::settings());
        if (array_key_exists('hours', $input)) {
            $this->settings->saveHours($input['hours'], Ctx::userId());
        }

        return $this->settingsView();
    }

    // ---------------------------------------------------------------- etiquetas, notas internas e adiar

    #[RequirePlatform('platform.read')]
    public function labels()
    {
        return ['labels' => $this->organizer->labels()];
    }

    /** Etiquetas da equipe: a lista inteira é salva de uma vez. */
    #[RequirePlatform('platform.support.reply')]
    public function saveLabels()
    {
        $input = $this->body(Schemas::labels());

        return ['labels' => $this->organizer->saveLabels($input['labels'])];
    }

    /** Etiquetas da conversa (a lista inteira); devolve a conversa atualizada. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function conversationLabels(string $id)
    {
        $input = $this->body(Schemas::conversationLabels());
        $c = $this->conversations->find($id);
        $last = $this->lastSeq($c);
        $this->organizer->setConversationLabels($c, $input['labelIds']);

        return $this->thread($c->refresh(), null, $last);
    }

    /** Nota interna (só a equipe vê; quem for @mencionado é avisado). */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function note(string $id)
    {
        $this->rate->hit('support:note:'.Ctx::userId(), 60, 60);
        $input = $this->body(Schemas::note());
        $c = $this->conversations->find($id);
        $last = $this->lastSeq($c);
        $this->organizer->addNote($c, self::me(), $input['text']);

        return $this->thread($c->refresh(), null, $last);
    }

    /** Adia a conversa até `until` ou reativa (`until` vazio). */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function snooze(string $id)
    {
        $input = $this->body(Schemas::snooze());
        $c = $this->conversations->find($id);
        $last = $this->lastSeq($c);
        $this->organizer->snooze($c, $input['until'] ?? null);

        return $this->thread($c->refresh(), null, $last);
    }

    private function lastSeq(SupportConversation $c): ?string
    {
        $seq = SupportMessage::admin()->where('conversationId', $c->id)->max('seq');

        return $seq !== null ? (string) $seq : null;
    }
}
