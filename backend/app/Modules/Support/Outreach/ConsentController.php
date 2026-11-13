<?php

namespace App\Modules\Support\Outreach;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Controller;
use App\Core\Support\Phone;
use App\Models\User;
use App\Modules\Support\Schemas;

/**
 * Aceite das mensagens automáticas no app (Meu perfil › Notificações e o aviso do primeiro acesso): o celular
 * confirmado da pessoa recebe os avisos da conta e, se ela quiser, as novidades. Só aparece com as mensagens
 * automáticas ligadas e o WhatsApp pronto. O aceite é da própria pessoa: na impersonação, só leitura.
 */
#[NoTenant]
#[AllowReadOnly]
class ConsentController extends Controller
{
    public function __construct(private OutreachConsent $consent, private OutreachSettings $settings, private OutreachService $outreach) {}

    public function view()
    {
        return $this->payload(User::admin()->where('id', Ctx::userId())->firstOrFail());
    }

    public function save()
    {
        $user = User::admin()->where('id', Ctx::userId())->firstOrFail();
        if (Ctx::get()->impersonatedBy) {
            throw Errors::forbidden('O aceite das mensagens pelo WhatsApp é da própria pessoa.');
        }
        if ($user->platformRole !== 'NONE' || ! $this->settings->active()) {
            throw new AppError(409, 'WHATSAPP_NOTICES_OFF', 'Os avisos pelo WhatsApp ainda não estão disponíveis.');
        }
        $phone = OutreachConsent::phoneOf($user) ?? throw Errors::field('phone', 'Confirme o seu celular em Meu perfil › Identificação para receber pelo WhatsApp.');
        $input = $this->body(Schemas::consent());
        $welcome = false;
        foreach (['account' => 'ACCOUNT', 'marketing' => 'MARKETING'] as $field => $purpose) {
            if (array_key_exists($field, $input) && $input[$field] !== null) {
                $changed = $this->consent->set($phone, $purpose, (bool) $input[$field], 'APP', $user->id);
                $welcome = $welcome || ($purpose === 'ACCOUNT' && $changed && $input[$field]);
            }
        }
        if ($welcome) {
            $this->outreach->queueWelcome($user->id);
        }

        return $this->payload($user);
    }

    /** @return array<string, mixed> */
    private function payload(User $user): array
    {
        $phone = OutreachConsent::phoneOf($user);
        $state = $this->consent->state($phone);

        return [
            'available' => $user->platformRole === 'NONE' && $this->settings->active(),
            'phone' => $user->phone ? Phone::formatE164(Phone::e164((string) $user->phone)) : null,
            'phoneVerified' => $phone !== null,
            'account' => $phone ? $state['ACCOUNT'] : null,
            'marketing' => $phone ? $state['MARKETING'] : null,
            'texts' => ['account' => ['label' => OutreachConsent::TEXTS['ACCOUNT']['label'], 'text' => OutreachConsent::TEXTS['ACCOUNT']['text']], 'marketing' => ['label' => OutreachConsent::TEXTS['MARKETING']['label'], 'text' => OutreachConsent::TEXTS['MARKETING']['text']]],
        ];
    }
}
