<?php

namespace App\Modules\Support\Inbox;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Crypto;
use App\Models\CaptainAssistant;
use App\Models\SupportConversation;
use App\Models\SupportInbox;
use App\Modules\Support\SupportRetentionService;
use Illuminate\Support\Facades\DB as Database;

/**
 * Caixas de entrada do Atendimento (Super Admin › Atendimento › Caixas de entrada), como as do Chatwoot: a do WhatsApp
 * da plataforma (uma só, criada pela migration) e as de website, cada uma com um widget que pode ser instalado em
 * quantos sites e apps quiser. Criar, editar, gerar outro segredo do HMAC e excluir (só website, com as conversas).
 */
class SupportInboxesService
{
    public const WHATSAPP_ID = 'inbox-whatsapp';

    public const MAX_WEBSITE = 50;

    public const MAX_DOMAINS = 30;

    public function __construct(private AuditService $audit) {}

    /** A caixa do WhatsApp (recriada se alguém a tiver apagado do banco). */
    public function whatsapp(): SupportInbox
    {
        return SupportInbox::admin()->where('channel', 'WHATSAPP')->first()
            ?? SupportInbox::upsertOne(['id' => self::WHATSAPP_ID], ['channel' => 'WHATSAPP', 'name' => 'WhatsApp', 'position' => 0], [], 'admin');
    }

    public function find(string $id): SupportInbox
    {
        return SupportInbox::admin()->where('id', $id)->first() ?? throw Errors::notFound('Caixa de entrada não encontrada.');
    }

    public function byToken(string $token): ?SupportInbox
    {
        return preg_match('/^[A-Za-z0-9_-]{20,64}$/D', $token) ? SupportInbox::admin()->where('websiteToken', $token)->where('channel', 'WEBSITE')->first() : null;
    }

    /**
     * Lista das caixas com as conversas abertas de cada uma.
     *
     * @return list<array<string, mixed>>
     */
    public function list(): array
    {
        $this->whatsapp();
        $open = SupportConversation::admin()->whereNotNull('lastMessageAt')->whereNull('closedAt')->whereNotNull('inboxId')
            ->groupBy('inboxId')->select('inboxId', Database::raw('count(*) as n'))->pluck('n', 'inboxId');

        return SupportInbox::admin()->orderBy('position')->orderBy('createdAt')->get()
            ->map(fn (SupportInbox $i) => $this->summary($i) + ['openConversations' => (int) ($open[$i->id] ?? 0)])->values()->all();
    }

    /** @return array<string, mixed> */
    public function summary(SupportInbox $i): array
    {
        return [
            'id' => $i->id,
            'channel' => $i->channel,
            'name' => $i->name,
            'enabled' => (bool) $i->enabled,
            'color' => $i->channel === 'WEBSITE' ? InboxSettings::of($i)['color'] : null,
            'captainAssistantId' => $i->getAttribute('captainAssistantId'),
        ];
    }

    /**
     * A caixa inteira, para a tela de ajustes (com o segredo do HMAC: só quem edita lê).
     *
     * @return array<string, mixed>
     */
    public function detail(SupportInbox $i): array
    {
        $out = $this->summary($i);
        if ($i->channel !== 'WEBSITE') {
            return $out;
        }

        return $out + [
            'websiteToken' => $i->websiteToken,
            'hmacSecret' => $i->hmacSecretEnc ? Crypto::decrypt($i->hmacSecretEnc) : null,
            'hmacMandatory' => (bool) $i->hmacMandatory,
            'allowedDomains' => is_array($i->allowedDomains) ? array_values($i->allowedDomains) : [],
            'allowMobileWebview' => (bool) $i->allowMobileWebview,
            'settings' => InboxSettings::of($i),
            'script' => self::script($i),
        ];
    }

    /**
     * Chat do suporte dentro do app dos escritórios (`supportChat` do /auth/me): a primeira caixa de website ligada com
     * "o identificador é o usuário do Orvya" e o HMAC do id do usuário, como o `identifier_hash` do Chatwoot. Sem
     * caixa assim, null (o app não carrega o widget).
     *
     * @return array{websiteToken: string, identifier: string, identifierHash: string}|null
     */
    public function appChat(string $userId): ?array
    {
        $inbox = SupportInbox::admin()->where('channel', 'WEBSITE')->where('enabled', true)->orderBy('position')->get()
            ->first(static fn (SupportInbox $i) => InboxSettings::of($i)['linkOrvyaUsers'] && $i->hmacSecretEnc);
        if (! $inbox) {
            return null;
        }

        return [
            'websiteToken' => $inbox->websiteToken,
            'identifier' => $userId,
            'identifierHash' => hash_hmac('sha256', $userId, Crypto::decrypt($inbox->hmacSecretEnc)),
        ];
    }

    /** Script de instalação, como o do Chatwoot (com `window.orvyaSettings` e `window.orvyaSDK.run`). */
    public static function script(SupportInbox $i): string
    {
        $base = rtrim((string) config('orvya.app_url'), '/');

        return implode("\n", [
            '<script>',
            '  (function(d,t) {',
            "    var BASE_URL=\"{$base}\";",
            '    var g=d.createElement(t),s=d.getElementsByTagName(t)[0];',
            '    g.src=BASE_URL+"/widget/sdk.js";',
            '    g.defer = true;',
            '    g.async = true;',
            '    s.parentNode.insertBefore(g,s);',
            '    g.onload=function(){',
            '      window.orvyaSDK.run({',
            "        websiteToken: '{$i->websiteToken}',",
            '        baseUrl: BASE_URL',
            '      })',
            '    }',
            '  })(document,"script");',
            '</script>',
        ]);
    }

    /**
     * Nova caixa de website: o token público e o segredo do HMAC são gerados aqui.
     *
     * @param  array{name: string, allowedDomains?: list<string>, settings?: array<string, mixed>}  $input
     */
    public function create(array $input): SupportInbox
    {
        if (SupportInbox::admin()->where('channel', 'WEBSITE')->count() >= self::MAX_WEBSITE) {
            throw Errors::rule('SUPPORT_INBOX_LIMIT', 'Limite de '.self::MAX_WEBSITE.' caixas de website.');
        }
        $inbox = SupportInbox::admin()->create([
            'channel' => 'WEBSITE',
            'name' => $input['name'],
            'websiteToken' => Crypto::token(18),
            'hmacSecretEnc' => Crypto::encrypt(Crypto::token(32)),
            'allowedDomains' => self::domains($input['allowedDomains'] ?? []),
            'settings' => InboxSettings::normalize($input['settings'] ?? []),
            'position' => (int) SupportInbox::admin()->max('position') + 1,
        ]);
        $this->audit->log(['action' => 'support.inbox.create', 'entity' => 'SupportInbox', 'entityId' => $inbox->id, 'tenantId' => null, 'after' => ['nome' => $inbox->name, 'canal' => 'WEBSITE']]);

        return $inbox;
    }

    /**
     * Edita a caixa. Na do WhatsApp, só o nome.
     *
     * @param  array<string, mixed>  $input
     */
    public function update(SupportInbox $i, array $input): SupportInbox
    {
        $before = ['nome' => $i->name, 'ligada' => (bool) $i->enabled];
        $changes = array_intersect_key($input, array_flip(['name']));
        // Assistente do Captain que responde na caixa (WhatsApp ou website); null tira o Captain.
        if (array_key_exists('captainAssistantId', $input)) {
            $assistant = $input['captainAssistantId'];
            if ($assistant !== null && ! CaptainAssistant::admin()->where('id', $assistant)->exists()) {
                throw Errors::field('captainAssistantId', 'Assistente não encontrado.');
            }
            $changes['captainAssistantId'] = $assistant;
        }
        if ($i->channel === 'WEBSITE') {
            $changes += array_intersect_key($input, array_flip(['enabled', 'hmacMandatory', 'allowMobileWebview']));
            if (array_key_exists('allowedDomains', $input)) {
                $changes['allowedDomains'] = self::domains($input['allowedDomains']);
            }
            if (array_key_exists('settings', $input)) {
                $changes['settings'] = InboxSettings::normalize(array_replace_recursive(InboxSettings::of($i), (array) $input['settings']));
            }
        }
        if ($changes) {
            $i->update($changes);
            $this->audit->log(['action' => 'support.inbox.update', 'entity' => 'SupportInbox', 'entityId' => $i->id, 'tenantId' => null, 'before' => $before, 'after' => ['nome' => $i->name, 'ligada' => (bool) $i->enabled, 'campos' => array_keys($changes)]]);
        }

        return $i->refresh();
    }

    /** Novo segredo do HMAC: os sites que assinam com o antigo deixam de ter a identidade confirmada. */
    public function rotateHmac(SupportInbox $i): SupportInbox
    {
        if ($i->channel !== 'WEBSITE') {
            throw Errors::rule('SUPPORT_INBOX_NOT_WEBSITE', 'Só as caixas de website têm verificação de identidade.');
        }
        $i->update(['hmacSecretEnc' => Crypto::encrypt(Crypto::token(32))]);
        $this->audit->log(['action' => 'support.inbox.hmac', 'entity' => 'SupportInbox', 'entityId' => $i->id, 'tenantId' => null]);

        return $i->refresh();
    }

    /** Exclui a caixa de website com as conversas, as mensagens e os arquivos (os contatos ficam). */
    public function delete(SupportInbox $i): int
    {
        if ($i->channel !== 'WEBSITE') {
            throw Errors::rule('SUPPORT_INBOX_WHATSAPP', 'A caixa do WhatsApp não pode ser excluída.');
        }
        $ids = SupportConversation::admin()->where('inboxId', $i->id)->pluck('id')->all();
        $retention = app(SupportRetentionService::class);
        foreach ($ids as $id) {
            $retention->deleteConversationFiles($id);
        }
        Db::adminTx(static function () use ($i, $ids) {
            foreach (array_chunk($ids, 500) as $chunk) {
                SupportConversation::admin()->whereIn('id', $chunk)->delete();
            }
            $i->delete();
        });
        $this->audit->log(['action' => 'support.inbox.delete', 'entity' => 'SupportInbox', 'entityId' => $i->id, 'tenantId' => null, 'before' => ['nome' => $i->name, 'conversas' => count($ids)]]);

        return count($ids);
    }

    /**
     * Domínios permitidos, como o `frame-ancestors` aceita: `https://site.com.br`, `*.site.com.br` ou `site.com.br`
     * (sem caminho), sem repetição.
     *
     * @param  list<string>  $domains
     * @return list<string>
     */
    public static function domains(array $domains): array
    {
        $out = [];
        foreach ($domains as $d) {
            $d = strtolower(trim((string) $d));
            if ($d === '') {
                continue;
            }
            if (! preg_match('#^(?:https?://)?(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::\d{2,5})?$#D', $d)) {
                throw Errors::field('allowedDomains', "Domínio inválido: {$d}. Use, por exemplo, https://orvya.net ou *.orvya.net.");
            }
            $out[$d] = true;
        }
        if (count($out) > self::MAX_DOMAINS) {
            throw Errors::field('allowedDomains', 'Use até '.self::MAX_DOMAINS.' domínios.');
        }

        return array_keys($out);
    }
}
