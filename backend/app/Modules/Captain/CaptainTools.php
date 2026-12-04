<?php

namespace App\Modules\Captain;

use App\Core\Support\Crypto;
use App\Models\CaptainAssistant;
use App\Models\CaptainCustomTool;
use App\Models\SupportConversation;
use App\Models\SupportConversationLabel;
use App\Models\SupportLabel;
use App\Models\SupportNote;
use App\Modules\Support\SupportOrganizer;
use Throwable;

/**
 * Ferramentas do Captain (as de enterprise/app/services/captain/tools do Chatwoot), definidas no agente como
 * ferramentas próprias e executadas aqui no servidor:
 *
 * - `faq_lookup`: busca nos FAQs aprovados e nos documentos do assistente;
 * - `handoff`: passa a conversa para a equipe (aplicado depois que a resposta sai, como no Chatwoot);
 * - `resolve_conversation`: encerra a conversa quando a pessoa confirma que está resolvido;
 * - `add_private_note`: nota interna para a equipe;
 * - `add_label_to_conversation`: põe uma etiqueta que já existe no Atendimento;
 * - ferramentas HTTP próprias (`custom_<slug>`), cadastradas no assistente.
 *
 * No playground nada muda de verdade: a busca roda, e as outras ferramentas só dizem o que fariam.
 */
class CaptainTools
{
    public const CUSTOM_PREFIX = 'custom_';

    public function __construct(private CaptainKnowledge $knowledge, private SupportOrganizer $organizer) {}

    /**
     * Ferramentas do agente.
     *
     * @return list<array{name: string, description: string, input_schema: array<string, mixed>}>
     */
    public function definitions(CaptainAssistant $a): array
    {
        $cfg = CaptainPrompt::config($a);
        $str = static fn (string $d) => ['type' => 'string', 'description' => $d];
        $out = [];
        if ($cfg['featureFaq']) {
            $out[] = ['name' => CaptainPrompt::TOOL_FAQ, 'description' => 'Search the FAQ and knowledge base documents of the product. Use it before stating anything factual about the product.', 'input_schema' => ['type' => 'object', 'properties' => ['query' => $str('The question or keywords to search for, in the language of the content (usually Portuguese).')], 'required' => ['query']]];
        }
        $out[] = ['name' => CaptainPrompt::TOOL_HANDOFF, 'description' => 'Hand off the conversation to a human support agent. Use only after the user asks for or accepts human assistance, or a guideline requires it.', 'input_schema' => ['type' => 'object', 'properties' => ['reason' => $str('Why the conversation is being handed off, to help the human agent.')], 'required' => ['reason']]];
        if ($cfg['featureResolve']) {
            $out[] = ['name' => CaptainPrompt::TOOL_RESOLVE, 'description' => 'Mark the conversation as resolved when the user confirms the issue is solved and has nothing else to ask.', 'input_schema' => ['type' => 'object', 'properties' => ['reason' => $str('Short reason for resolving.')], 'required' => ['reason']]];
        }
        if ($cfg['featureNotes']) {
            $out[] = ['name' => CaptainPrompt::TOOL_NOTE, 'description' => 'Add a private note to the conversation, visible only to the support team. Use it to record relevant details for the team.', 'input_schema' => ['type' => 'object', 'properties' => ['note' => $str('The note text.')], 'required' => ['note']]];
        }
        if ($cfg['featureLabels'] && ($labels = SupportLabel::admin()->orderBy('name')->limit(50)->pluck('name')->all())) {
            $out[] = ['name' => CaptainPrompt::TOOL_LABEL, 'description' => 'Add a label to the conversation. Available labels: '.implode(', ', $labels).'.', 'input_schema' => ['type' => 'object', 'properties' => ['label' => ['type' => 'string', 'enum' => array_values($labels)]], 'required' => ['label']]];
        }
        foreach (CaptainCustomTool::admin()->where('assistantId', $a->id)->where('enabled', true)->orderBy('slug')->get() as $t) {
            $props = [];
            $required = [];
            foreach (is_array($t->params) ? $t->params : [] as $p) {
                if (! is_array($p) || ! is_string($p['name'] ?? null)) {
                    continue;
                }
                $type = in_array($p['type'] ?? 'string', ['string', 'number', 'boolean'], true) ? $p['type'] : 'string';
                $props[$p['name']] = ['type' => $type, 'description' => (string) ($p['description'] ?? '')];
                if (! empty($p['required'])) {
                    $required[] = $p['name'];
                }
            }
            $out[] = ['name' => self::CUSTOM_PREFIX.$t->slug, 'description' => $t->title.': '.$t->description, 'input_schema' => ['type' => 'object', 'properties' => $props, 'required' => $required]];
        }

        return $out;
    }

    /**
     * Executa uma ferramenta. $effects recebe o que fica para depois da resposta (handoff, resolve).
     *
     * @param  array<string, mixed>  $input
     * @param  array{handoff?: string, resolve?: string, notes?: int, labels?: list<string>}  $effects
     * @return array{0: string, 1: bool}
     */
    public function execute(CaptainAssistant $a, ?SupportConversation $c, string $name, array $input, array &$effects): array
    {
        $text = static fn (string $k, int $max) => mb_substr(trim((string) ($input[$k] ?? '')), 0, $max);
        switch ($name) {
            case CaptainPrompt::TOOL_FAQ:
                $q = $text('query', 300);

                return $q === '' ? ['Provide a query.', true] : [$this->knowledge->lookupText($a->id, $q), false];
            case CaptainPrompt::TOOL_HANDOFF:
                $effects['handoff'] = $text('reason', 200) ?: 'Captain passou a conversa para a equipe';

                return ['Conversation handed off to a human agent.', false];
            case CaptainPrompt::TOOL_RESOLVE:
                $effects['resolve'] = $text('reason', 200) ?: 'Resolvida pelo Captain';

                return ['Conversation will be marked as resolved.', false];
            case CaptainPrompt::TOOL_NOTE:
                $note = $text('note', 2000);
                if ($note === '') {
                    return ['Provide the note text.', true];
                }
                if ($c) {
                    SupportNote::admin()->create(['conversationId' => $c->id, 'authorId' => null, 'body' => '[Captain] '.$note, 'mentions' => null]);
                }
                $effects['notes'] = ($effects['notes'] ?? 0) + 1;

                return ['Private note added.', false];
            case CaptainPrompt::TOOL_LABEL:
                $label = SupportLabel::admin()->whereRaw('lower("name") = ?', [mb_strtolower($text('label', 40))])->first();
                if (! $label) {
                    return ['Label not found. Use one of the available labels.', true];
                }
                if ($c) {
                    $ids = SupportConversationLabel::admin()->where('conversationId', $c->id)->pluck('labelId')->all();
                    $this->organizer->setConversationLabels($c, array_values(array_unique([...$ids, $label->id])));
                }
                $effects['labels'][] = $label->name;

                return ['Label added: '.$label->name, false];
        }
        if (str_starts_with($name, self::CUSTOM_PREFIX)) {
            $tool = CaptainCustomTool::admin()->where('assistantId', $a->id)->where('slug', substr($name, strlen(self::CUSTOM_PREFIX)))->where('enabled', true)->first();

            return $tool ? $this->http($tool, $input) : ['Unknown tool.', true];
        }

        return ['Unknown tool.', true];
    }

    /**
     * Ferramenta HTTP própria (Captain::CustomTool do Chatwoot): GET com os parâmetros na query, ou POST com o corpo do
     * modelo (`{{param}}` trocado pelo valor em JSON) ou com os parâmetros em JSON. Resposta cortada em 8 mil caracteres.
     *
     * @param  array<string, mixed>  $input
     * @return array{0: string, 1: bool}
     */
    public function http(CaptainCustomTool $t, array $input): array
    {
        $params = [];
        foreach (is_array($t->params) ? $t->params : [] as $p) {
            if (is_array($p) && is_string($p['name'] ?? null) && array_key_exists($p['name'], $input) && is_scalar($input[$p['name']])) {
                $params[$p['name']] = $input[$p['name']];
            }
        }
        try {
            $url = (string) preg_replace_callback('/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/', static fn ($m) => rawurlencode((string) ($params[$m[1]] ?? '')), $t->endpointUrl);
            $req = OutboundUrl::client($url, 15)->acceptJson();
            $secret = $t->authSecretEnc ? Crypto::decrypt($t->authSecretEnc) : null;
            if ($secret !== null) {
                $req = match ($t->authType) {
                    'bearer' => $req->withToken($secret),
                    'basic' => $req->withHeaders(['Authorization' => 'Basic '.base64_encode($secret)]),
                    'header' => $req->withHeaders([(string) ($t->authHeader ?: 'X-Api-Key') => $secret]),
                    default => $req,
                };
            }
            if ($t->httpMethod === 'POST') {
                if (is_string($t->requestTemplate) && trim($t->requestTemplate) !== '') {
                    $body = (string) preg_replace_callback('/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/', static fn ($m) => (string) json_encode($params[$m[1]] ?? null, JSON_UNESCAPED_UNICODE), $t->requestTemplate);
                    $res = $req->withBody($body, 'application/json')->post($url);
                } else {
                    $res = $req->post($url, $params);
                }
            } else {
                $res = $req->get($url, $params);
            }
            $body = mb_substr((string) $res->body(), 0, 8000);

            return $res->successful() ? [$body === '' ? 'ok' : $body, false] : ['HTTP '.$res->status().': '.mb_substr($body, 0, 500), true];
        } catch (Throwable $e) {
            return ['Request failed: '.mb_substr($e->getMessage(), 0, 200), true];
        }
    }
}
