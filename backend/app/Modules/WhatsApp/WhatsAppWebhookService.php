<?php

namespace App\Modules\WhatsApp;

use App\Core\Errors\AppError;
use App\Models\SupportMessage;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/**
 * Webhook da Meta (WhatsApp Business), porte de `WhatsAppService::handleWebhook` do ODSign.
 *
 * - GET: verificação do endereço. O PHP troca "." por "_" nos nomes (`hub.mode` chega como `hub_mode`); exige
 *   `subscribe` e o token de verificação certo (tempo constante) e devolve o `hub_challenge` em texto. Sem token ou com
 *   token errado: 403.
 * - POST: corpo bruto, `X-Hub-Signature-256` (HMAC-SHA256 com o segredo do app) conferido em tempo constante; sem
 *   segredo, tudo é recusado (401). Responde 200 em milissegundos: na hora só grava a mensagem e os status; o resto
 *   (arquivo, resposta, aviso) vai para a fila. Cada `entry[].changes[]` tem o próprio try/catch, porque a Meta só
 *   reenvia o que não recebe 200. Só valem os eventos da conta configurada (WABA): com o app compartilhado com outro
 *   produto, os eventos das outras contas são ignorados.
 */
class WhatsAppWebhookService
{
    /** Ordem das situações de uma mensagem enviada: só avançam ("lida" não volta a "entregue"). */
    public const PROGRESS = ['queued' => 0, 'accepted' => 1, 'sent' => 2, 'delivered' => 3, 'read' => 4];

    public function __construct(
        private WhatsAppSettings $settings,
        private WhatsAppInbound $inbound,
        private WhatsAppTemplatesService $templates,
    ) {}

    /** @param  array<string, mixed>  $query */
    public function verify(array $query): Response
    {
        // O PHP do servidor entrega `hub_mode`; um cliente que preserve o ponto entrega `hub.mode`.
        $param = static fn (string $name) => $query['hub_'.$name] ?? $query['hub.'.$name] ?? null;
        $expected = (string) $this->settings->verifyToken();
        $token = is_string($param('verify_token')) ? $param('verify_token') : '';
        if ($expected === '' || $param('mode') !== 'subscribe' || ! hash_equals($expected, $token)) {
            throw new AppError(403, 'WEBHOOK_FORBIDDEN', 'Token de verificação inválido.');
        }
        $challenge = is_scalar($param('challenge')) ? mb_substr((string) $param('challenge'), 0, 200) : '';

        return new Response($challenge, 200, ['Content-Type' => 'text/plain; charset=utf-8', 'X-Content-Type-Options' => 'nosniff']);
    }

    /** @return array<string, mixed> */
    public function receive(string $raw, ?string $signature): array
    {
        $secret = $this->settings->appSecret();
        if (! $secret) {
            throw new AppError(401, 'WEBHOOK_SECRET_MISSING', 'Configure o segredo do app da Meta para receber o webhook.');
        }
        if (! MetaClient::validSignature($raw, $signature, $secret)) {
            throw new AppError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Assinatura do webhook inválida.');
        }
        $payload = json_decode($raw, true);
        if (! is_array($payload)) {
            throw new AppError(400, 'INVALID_PAYLOAD', 'Evento inválido.');
        }
        if (($payload['object'] ?? null) !== 'whatsapp_business_account') {
            return ['received' => true, 'ignored' => true];
        }
        $waba = $this->settings->value('wabaId');
        $first = null;
        foreach ((array) ($payload['entry'] ?? []) as $entry) {
            if (! is_array($entry)) {
                continue;
            }
            // Só a conta configurada: eventos de outra WABA do mesmo app não são do Orvya.
            if (! $waba || (string) ($entry['id'] ?? '') !== $waba) {
                continue;
            }
            foreach ((array) ($entry['changes'] ?? []) as $change) {
                $field = is_array($change) && is_string($change['field'] ?? null) ? $change['field'] : null;
                $first ??= $field;
                try {
                    $this->handle($field, is_array($change['value'] ?? null) ? $change['value'] : []);
                } catch (Throwable $e) {
                    $this->settings->recordFailure($field, null, $e->getMessage());
                    Log::error('WhatsApp: item do webhook não processado', ['field' => $field, 'error' => $e->getMessage()]);
                }
            }
        }
        try {
            $this->settings->recordDelivery($first);
        } catch (Throwable) {
            // o registro da última entrega não pode derrubar o recebimento
        }

        return ['received' => true];
    }

    /** @param  array<string, mixed>  $value */
    private function handle(?string $field, array $value): void
    {
        match ($field) {
            'messages' => $this->messages($value),
            'message_template_status_update' => $this->templates->statusEvent($value),
            'message_template_quality_update' => $this->templates->qualityEvent($value),
            'template_category_update' => $this->templates->categoryEvent($value),
            'phone_number_quality_update', 'phone_number_name_update', 'account_update', 'account_review_update', 'business_capability_update' => $this->settings->snapshotChanged($field, $value),
            // O "parar ofertas" do próprio WhatsApp (user_preferences) fica com a Meta: ela não entrega Marketing a quem
            // parou por lá (erro 131050 na situação da mensagem).
            default => null,
        };
    }

    /** @param  array<string, mixed>  $value  situação das mensagens enviadas e mensagens recebidas */
    private function messages(array $value): void
    {
        foreach ((array) ($value['statuses'] ?? []) as $status) {
            if (! is_array($status)) {
                continue;
            }
            try {
                $this->status($status);
            } catch (Throwable $e) {
                $this->settings->recordFailure('statuses', is_string($status['id'] ?? null) ? $status['id'] : null, $e->getMessage());
            }
        }
        if (! empty($value['messages']) && is_array($value['messages'])) {
            $this->inbound->receive($value);
        }
    }

    /**
     * Situação de uma mensagem enviada, casada pelo `wamid` (nunca pelo telefone: a Meta pode tirar o 9 de números
     * antigos). Só avança; "lida" preenche "entregue"; a falha guarda o erro em português; `pricing.type` "regular"
     * marca cobrança (`billable` está obsoleto). Campos fora do formato esperado são ignorados, sem perder o resto.
     *
     * @param  array<string, mixed>  $s
     */
    private function status(array $s): void
    {
        $m = is_string($s['id'] ?? null) ? SupportMessage::admin()->where('wamid', $s['id'])->where('direction', 'OUT')->first() : null;
        if (! $m) {
            return;
        }
        $status = is_string($s['status'] ?? null) ? $s['status'] : '';
        $at = isset($s['timestamp']) && is_numeric($s['timestamp']) ? Carbon::createFromTimestamp((int) $s['timestamp']) : Carbon::now();
        $data = [];
        $pricing = is_array($s['pricing'] ?? null) ? $s['pricing'] : [];
        if (is_string($pricing['category'] ?? null)) {
            $data['pricingCategory'] = mb_substr($pricing['category'], 0, 40);
        }
        if (is_string($pricing['type'] ?? null)) {
            $data['pricingType'] = mb_substr($pricing['type'], 0, 40);
            $data['billable'] = $pricing['type'] === 'regular';
        } elseif (array_key_exists('billable', $pricing) && is_bool($pricing['billable'])) {
            $data['billable'] = $pricing['billable'];
        }
        if (! $m->bsuid && is_string($s['recipient_user_id'] ?? null) && MetaClient::isBsuid($s['recipient_user_id'])) {
            $data['bsuid'] = $s['recipient_user_id'];
        }
        if ($status === 'failed') {
            $err = is_array($s['errors'][0] ?? null) ? $s['errors'][0] : [];
            $code = isset($err['code']) && is_numeric($err['code']) ? (int) $err['code'] : null;
            $title = $err['title'] ?? $err['message'] ?? null;
            $details = is_array($err['error_data'] ?? null) ? ($err['error_data']['details'] ?? null) : null;
            $data += ['status' => 'failed', 'failedAt' => $at, 'errorCode' => $code !== null ? (string) $code : null,
                'error' => mb_substr(MetaApiException::describe($code, is_string($title) ? $title : 'falha na entrega', is_string($details) ? $details : null), 0, 500)];
        } elseif (isset(self::PROGRESS[$status]) && $m->status !== 'failed') {
            if (self::PROGRESS[$status] > (self::PROGRESS[$m->status ?? ''] ?? -1)) {
                $data['status'] = $status;
            }
            $column = $status.'At';
            if (in_array($column, ['sentAt', 'deliveredAt', 'readAt'], true) && ! $m->{$column}) {
                $data[$column] = $at;
            }
            // "Lida" implica "entregue" (a Meta pode mandar só o read).
            if ($status === 'read' && ! $m->deliveredAt) {
                $data['deliveredAt'] = $at;
            }
        }
        if ($data) {
            $m->update($data);
        }
    }
}
