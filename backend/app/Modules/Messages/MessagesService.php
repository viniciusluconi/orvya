<?php

namespace App\Modules\Messages;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Shared\Validators;
use App\Core\Support\Pagination;
use App\Models\Contact;
use App\Models\ContactMessage;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\MessageTemplate;
use App\Models\OutboundMessage;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Documents\TemplatesService;
use App\Modules\Email\Suppressions;
use App\Modules\Matters\MatterAccess;
use Illuminate\Support\Carbon;

/**
 * Mensagens individuais do escritório ao cliente, a partir da ficha do contato ou do processo. Sempre um contato por vez
 * e um endereço que está no cadastro dele: nada de envio em massa (Provimento 205/2021 da OAB).
 *
 * - E-mail: sai pelo `MailService` em nome do escritório, com o descadastro do cliente no rodapé. Endereço bloqueado
 *   (devolução, `Suppressions`) ou cliente descadastrado não recebe; o envio confere de novo antes de sair.
 * - WhatsApp: o Orvya não envia; devolve o link `wa.me` com o texto e registra a mensagem no clique.
 *
 * Tudo fica no histórico do contato e, quando escolhido, do processo. Quem não vê o processo não vê as mensagens dele.
 */
class MessagesService
{
    /** Teto por pessoa: o bastante para o dia a dia e um freio para quem tentar usar a ficha como mala direta. */
    public const MAX_PER_HOUR = 60;

    public function __construct(
        private MailService $mail,
        private AuditService $audit,
        private MatterAccess $matters,
        private TemplatesService $templates,
    ) {}

    // ---------------------------------------------------------------- modelos

    /** @return list<array<string, mixed>> */
    public function listTemplates(): array
    {
        return MessageTemplate::query()->orderByRaw("kind = 'QUICK'")->orderByRaw('lower(name)')->orderBy('id')
            ->get(['id', 'kind', 'name', 'subject', 'body', 'updatedAt'])->map(static fn (MessageTemplate $t) => $t->toArray())->all();
    }

    /** @param array{kind: string, name: string, subject?: string|null, body: string} $b */
    public function createTemplate(array $b): MessageTemplate
    {
        if (MessageTemplate::query()->count() >= Schemas::MAX_TEMPLATES) {
            throw Errors::rule('MESSAGE_TEMPLATE_LIMIT', 'O escritório pode ter até '.Schemas::MAX_TEMPLATES.' modelos de mensagem.');
        }
        $t = MessageTemplate::query()->create(['tenantId' => Ctx::tenantId(), 'createdById' => Ctx::userId()] + self::templateData($b));
        $this->audit->log(['action' => 'message.template.create', 'entity' => 'MessageTemplate', 'entityId' => $t->id, 'after' => self::templateData($b)]);

        return $t;
    }

    /** @param array{kind: string, name: string, subject?: string|null, body: string} $b */
    public function updateTemplate(string $id, array $b): MessageTemplate
    {
        $t = $this->template($id);
        $before = ['kind' => $t->kind, 'name' => $t->name, 'subject' => $t->subject, 'body' => $t->body];
        $t->update(self::templateData($b));
        $this->audit->log(['action' => 'message.template.update', 'entity' => 'MessageTemplate', 'entityId' => $id, 'before' => $before, 'after' => self::templateData($b)]);

        return $t;
    }

    public function removeTemplate(string $id): void
    {
        $t = $this->template($id);
        $t->delete();
        $this->audit->log(['action' => 'message.template.delete', 'entity' => 'MessageTemplate', 'entityId' => $id, 'before' => ['name' => $t->name, 'kind' => $t->kind]]);
    }

    /** @param array<string, mixed> $b @return array{kind: string, name: string, subject: string|null, body: string} */
    private static function templateData(array $b): array
    {
        $subject = isset($b['subject']) && is_string($b['subject']) && trim($b['subject']) !== '' ? $b['subject'] : null;

        return ['kind' => $b['kind'], 'name' => $b['name'], 'subject' => $b['kind'] === 'QUICK' ? null : $subject, 'body' => $b['body']];
    }

    private function template(string $id): MessageTemplate
    {
        $t = MessageTemplate::query()->where('id', $id)->first();
        if (! $t) {
            throw Errors::notFound('Modelo não encontrado.');
        }

        return $t;
    }

    // ---------------------------------------------------------------- envio

    /**
     * Para quem dá para enviar: e-mails e telefones do cadastro (com o motivo, quando o e-mail não recebe) e os processos
     * visíveis em que o contato é parte, para ligar a mensagem a um deles.
     *
     * @return array<string, mixed>
     */
    public function context(string $contactId, ?string $matterId = null): array
    {
        $contact = $this->contact($contactId);
        $optOut = $contact->messagesOptOutAt;
        $emails = [];
        foreach (self::emails($contact) as $address) {
            $blocked = Suppressions::activeFor($address);
            $emails[] = [
                'address' => $address,
                'blocked' => $optOut !== null ? 'OPT_OUT' : ($blocked ? 'SUPPRESSED' : null),
            ];
        }
        $phones = [];
        foreach ((array) $contact->phones as $p) {
            $number = is_array($p) ? (string) ($p['number'] ?? '') : '';
            if ($number !== '' && self::waNumber($number) !== null) {
                $phones[] = ['number' => $number, 'type' => is_array($p) ? ($p['type'] ?? null) : null];
            }
        }
        $matterIds = MatterParty::query()->where('contactId', $contact->id)->pluck('matterId')->unique()->values()->all();
        if ($matterId !== null && $matterId !== '') {
            $matterIds[] = $this->matters->getVisible($matterId)->id;
        }
        $query = Matter::query()->whereIn('id', array_values(array_unique($matterIds)))->whereNull('deletedAt')->where($this->matters->visibilityWhere());
        $mattersTotal = (clone $query)->count();
        $matters = $query->orderByDesc('updatedAt')->orderBy('id')->limit(50)->get(['id', 'title', 'cnjNumber'])
            ->map(static fn (Matter $m) => ['id' => $m->id, 'title' => $m->title, 'cnjNumber' => $m->cnjNumber ? Validators::formatCnj($m->cnjNumber) : null])->all();

        return [
            'contact' => ['id' => $contact->id, 'name' => $contact->name],
            'optOutAt' => $optOut?->toIso8601String(),
            'emails' => $emails,
            'phones' => $phones,
            'matters' => $matters,
            // A lista traz os 50 atualizados por último; a tela avisa quando há mais.
            'mattersTotal' => $mattersTotal,
        ];
    }

    /** @param array{contactId: string, matterId?: string|null, subject?: string|null, body?: string} $b @return array{subject: string|null, body: string} */
    public function render(array $b): array
    {
        $contact = $this->contact($b['contactId']);
        $matterId = $this->matterId($b['matterId'] ?? null);
        $values = $this->templates->values(['clientId' => $contact->id, 'matterId' => $matterId]);
        $subject = $b['subject'] ?? null;

        return [
            'subject' => is_string($subject) ? self::fill($subject, $values) : null,
            'body' => self::fill((string) ($b['body'] ?? ''), $values),
        ];
    }

    /** @param array{contactId: string, matterId?: string|null, templateId?: string|null, to: string, subject: string, body: string} $b */
    public function sendEmail(array $b): array
    {
        $contact = $this->contact($b['contactId']);
        $matterId = $this->matterId($b['matterId'] ?? null);
        $templateId = $this->templateId($b['templateId'] ?? null);
        if (! in_array($b['to'], self::emails($contact), true)) {
            throw Errors::field('to', 'Escolha um e-mail do cadastro do contato.');
        }
        if ($contact->messagesOptOutAt !== null) {
            throw Errors::rule('MESSAGE_OPT_OUT', 'O cliente pediu para não receber mais e-mails do escritório.');
        }
        if (Suppressions::activeFor($b['to'])) {
            throw Errors::rule('MESSAGE_SUPPRESSED', 'Este e-mail não recebe mensagens: os envios anteriores voltaram. Confira o endereço com o cliente.');
        }
        $this->checkRate();
        $values = $this->templates->values(['clientId' => $contact->id, 'matterId' => $matterId]);
        $subject = self::fill($b['subject'], $values);
        $body = self::fill($b['body'], $values);
        $tenant = Tenant::admin()->where('id', Ctx::tenantId())->first(['id', 'name', 'email', 'phone']);
        $office = ['name' => (string) ($tenant?->name ?? ''), 'email' => $tenant?->email, 'phone' => $tenant?->phone];
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $id = Cuid::generate();
        [$message, $out] = Db::adminTx(function () use ($id, $tenantId, $userId, $contact, $matterId, $templateId, $b, $subject, $body, $office) {
            $out = $this->mail->persist([
                'tenantId' => $tenantId,
                'to' => $b['to'],
                'template' => MessageMail::TEMPLATE,
                'subject' => $subject,
                'html' => MessageMail::html($office, $subject, $body),
                'contactMessageId' => $id,
                'unsubscribeUrl' => MessageUnsubscribe::url($id),
                'replyTo' => is_string($office['email']) && filter_var($office['email'], FILTER_VALIDATE_EMAIL) ? $office['email'] : null,
            ]);
            $message = ContactMessage::admin()->create([
                'id' => $id, 'tenantId' => $tenantId, 'contactId' => $contact->id, 'matterId' => $matterId, 'channel' => 'EMAIL',
                'toAddress' => $b['to'], 'subject' => $subject, 'body' => $body, 'templateId' => $templateId, 'sentById' => $userId,
                'outboundMessageId' => $out->id,
            ]);

            return [$message, $out];
        });
        $this->mail->enqueuePersisted($out);
        $this->logSent($message);

        return $this->present([$message])[0];
    }

    /**
     * WhatsApp: o Orvya não envia, abre a conversa. A mensagem entra no histórico no clique, com o texto como saiu.
     *
     * @param  array{contactId: string, matterId?: string|null, templateId?: string|null, to: string, body: string}  $b
     * @return array{message: array<string, mixed>, url: string}
     */
    public function whatsapp(array $b): array
    {
        $contact = $this->contact($b['contactId']);
        $matterId = $this->matterId($b['matterId'] ?? null);
        $templateId = $this->templateId($b['templateId'] ?? null);
        $digits = preg_replace('/\D/', '', $b['to']) ?? '';
        $phone = null;
        foreach ((array) $contact->phones as $p) {
            $number = is_array($p) ? (string) ($p['number'] ?? '') : '';
            if ($number !== '' && preg_replace('/\D/', '', $number) === $digits) {
                $phone = $number;
            }
        }
        $wa = $phone !== null ? self::waNumber($phone) : null;
        if ($wa === null) {
            throw Errors::field('to', 'Escolha um celular do cadastro do contato, com DDD.');
        }
        $this->checkRate();
        $values = $this->templates->values(['clientId' => $contact->id, 'matterId' => $matterId]);
        $body = self::fill($b['body'], $values);
        $message = ContactMessage::query()->create([
            'tenantId' => Ctx::tenantId(), 'contactId' => $contact->id, 'matterId' => $matterId, 'channel' => 'WHATSAPP',
            'toAddress' => (string) $phone, 'subject' => null, 'body' => $body, 'templateId' => $templateId, 'sentById' => Ctx::userId(),
        ]);
        $this->logSent($message);

        return ['message' => $this->present([$message])[0], 'url' => 'https://wa.me/'.$wa.'?text='.rawurlencode($body)];
    }

    /** O escritório volta a enviar e-mails a quem tinha se descadastrado (a pedido do próprio cliente). */
    public function optIn(string $contactId): void
    {
        $contact = $this->contact($contactId);
        if ($contact->messagesOptOutAt === null) {
            return;
        }
        $before = $contact->messagesOptOutAt->toIso8601String();
        Contact::query()->where('id', $contact->id)->update(['messagesOptOutAt' => null]);
        $this->audit->log(['action' => 'contact.messages.optin', 'entity' => 'Contact', 'entityId' => $contact->id, 'before' => ['messagesOptOutAt' => $before], 'after' => ['messagesOptOutAt' => null]]);
    }

    // ---------------------------------------------------------------- histórico

    /** @param array{contactId?: string, matterId?: string, limit?: int, cursor?: string} $q @return array<mixed> lista, ou página com `limit` */
    public function list(array $q): array
    {
        $query = ContactMessage::query();
        if (! empty($q['matterId'])) {
            $query->where('matterId', $this->matters->getVisible($q['matterId'])->id);
        }
        if (! empty($q['contactId'])) {
            $query->where('contactId', $this->contact($q['contactId'])->id);
        }
        // Mensagem ligada a processo que a pessoa não vê fica de fora, como o próprio processo.
        $visible = Matter::query()->select('id')->where($this->matters->visibilityWhere());
        $query->where(static fn ($w) => $w->whereNull('matterId')->orWhereIn('matterId', $visible));

        $limit = $q['limit'] ?? null;
        $offset = $limit ? Pagination::decodeCursor($q['cursor'] ?? null) : 0;
        $total = $limit ? (clone $query)->count() : null;
        $rows = $this->present($query->orderByDesc('createdAt')->orderByDesc('id')->offset($offset)->limit($limit ? $limit + 1 : 200)->get()->all());

        return $limit ? Pagination::toPage($rows, $offset, $limit, $total) : $rows;
    }

    /** @param list<ContactMessage> $rows @return list<array<string, mixed>> */
    private function present(array $rows): array
    {
        if ($rows === []) {
            return [];
        }
        $users = User::admin()->whereIn('id', array_values(array_unique(array_map(static fn ($r) => $r->sentById, $rows))))->pluck('name', 'id');
        $outIds = array_values(array_filter(array_map(static fn ($r) => $r->outboundMessageId, $rows)));
        $outs = $outIds === [] ? collect() : OutboundMessage::admin()->whereIn('id', $outIds)->get(['id', 'status', 'sentAt'])->keyBy('id');
        $matterIds = array_values(array_unique(array_filter(array_map(static fn ($r) => $r->matterId, $rows))));
        $matters = $matterIds === [] ? collect() : Matter::query()->whereIn('id', $matterIds)->whereNull('deletedAt')->get(['id', 'title'])->keyBy('id');
        $contactIds = array_values(array_unique(array_map(static fn ($r) => $r->contactId, $rows)));
        $contacts = Contact::query()->whereIn('id', $contactIds)->pluck('name', 'id');

        return array_map(static function (ContactMessage $r) use ($users, $outs, $matters, $contacts) {
            $out = $r->outboundMessageId ? $outs->get($r->outboundMessageId) : null;

            return [
                'id' => $r->id,
                'channel' => $r->channel,
                'toAddress' => $r->toAddress,
                'subject' => $r->subject,
                'body' => $r->body,
                'createdAt' => $r->createdAt?->toIso8601String(),
                // Registro de envio apagado pela retenção (enviado, cancelado ou falhou há muito): a situação final se perdeu.
                'status' => $r->channel === 'WHATSAPP' ? 'OPENED' : ($out->status ?? ($r->outboundMessageId ? 'UNKNOWN' : 'QUEUED')),
                'sentAt' => $out?->sentAt?->toIso8601String(),
                'sentBy' => ['id' => $r->sentById, 'name' => $users[$r->sentById] ?? null],
                'contact' => ['id' => $r->contactId, 'name' => $contacts[$r->contactId] ?? null],
                'matter' => $r->matterId && $matters->has($r->matterId) ? ['id' => $r->matterId, 'title' => $matters[$r->matterId]->title] : null,
            ];
        }, $rows);
    }

    // ---------------------------------------------------------------- apoio

    /** Ainda vale enviar? O cliente pode ter se descadastrado, ou o contato ter ido para a lixeira, depois da fila. */
    public static function stillAllowed(string $contactMessageId): bool
    {
        $m = ContactMessage::admin()->where('id', $contactMessageId)->first(['id', 'tenantId', 'contactId']);

        return $m !== null && Contact::admin()->where('id', $m->contactId)->where('tenantId', $m->tenantId)
            ->whereNull('deletedAt')->whereNull('messagesOptOutAt')->exists();
    }

    /** Troca `{{grupo.campo}}` pelo valor; variável desconhecida fica como está, para a pessoa ver e corrigir. @param array<string, string> $values */
    public static function fill(string $text, array $values): string
    {
        return (string) preg_replace_callback('/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/iu', static function (array $m) use ($values) {
            $key = mb_strtolower($m[1], 'UTF-8');

            return array_key_exists($key, $values) ? $values[$key] : $m[0];
        }, $text);
    }

    /** Número no formato do wa.me: com DDI; os de 10 ou 11 dígitos são do Brasil. Sem DDD, null. */
    public static function waNumber(string $phone): ?string
    {
        $digits = preg_replace('/\D/', '', $phone) ?? '';
        $digits = ltrim($digits, '0');
        if (strlen($digits) === 10 || strlen($digits) === 11) {
            return '55'.$digits;
        }

        return strlen($digits) >= 12 && strlen($digits) <= 15 ? $digits : null;
    }

    /** @return list<string> */
    private static function emails(Contact $contact): array
    {
        $out = [];
        foreach ((array) $contact->emails as $e) {
            $address = is_array($e) ? mb_strtolower(trim((string) ($e['address'] ?? ''))) : '';
            if ($address !== '' && ! in_array($address, $out, true)) {
                $out[] = $address;
            }
        }

        return $out;
    }

    private function contact(string $id): Contact
    {
        $contact = Contact::query()->where('id', $id)->whereNull('deletedAt')->first();
        if (! $contact) {
            throw Errors::notFound('Contato não encontrado.');
        }

        return $contact;
    }

    private function matterId(?string $id): ?string
    {
        return $id !== null && $id !== '' ? $this->matters->getVisible($id)->id : null;
    }

    private function templateId(?string $id): ?string
    {
        return $id !== null && $id !== '' ? MessageTemplate::query()->where('id', $id)->value('id') : null;
    }

    private function checkRate(): void
    {
        $recent = ContactMessage::query()->where('sentById', Ctx::userId())->where('createdAt', '>', Carbon::now()->subHour())->count();
        if ($recent >= self::MAX_PER_HOUR) {
            throw Errors::rateLimited('Limite de '.self::MAX_PER_HOUR.' mensagens por hora atingido. As mensagens são individuais: aguarde um pouco para enviar outras.');
        }
    }

    private function logSent(ContactMessage $m): void
    {
        $this->audit->log(['action' => 'contact.message.send', 'entity' => 'Contact', 'entityId' => $m->contactId, 'after' => [
            'messageId' => $m->id, 'channel' => $m->channel, 'to' => $m->toAddress, 'matterId' => $m->matterId,
        ]]);
    }
}
