<?php

namespace App\Modules\Support\Outreach;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Support\Phone;
use App\Models\SupportConsent;
use App\Models\User;
use Illuminate\Support\Carbon;

/**
 * Consentimento para as mensagens automáticas do WhatsApp do Orvya, por número (E.164 só com dígitos, como em
 * SupportContact.phone) e finalidade:
 *
 * - ACCOUNT: avisos da conta e da assinatura (boas-vindas, fim do teste, faturas, vencimentos, pagamentos e acesso).
 *   Categoria Utilidade na Meta.
 * - MARKETING: novidades, dicas de uso e ofertas. Categoria Marketing na Meta; só com este aceite (LGPD e política do
 *   WhatsApp Business).
 *
 * O aceite é do número, porque é ele que recebe: dado no cadastro (o texto legal da tela de cadastro, só para os
 * avisos da conta e sem passar por cima de uma decisão anterior do número), pelo app (o celular da conta, confirmado ou
 * não), pela própria conversa (parar) ou pela equipe (só para tirar). Recusas ficam guardadas, e cada mudança vai para a auditoria com o
 * número mascarado e a versão do texto.
 */
class OutreachConsent
{
    public const PURPOSES = ['ACCOUNT', 'MARKETING'];

    public const SOURCES = ['SIGNUP', 'APP', 'WHATSAPP', 'TEAM'];

    /**
     * Aceite dos avisos da conta no cadastro: ao concluir o cadastro, a pessoa aceita o texto legal da tela (SignupPage,
     * `SignupLegal`). A versão fica gravada no aceite de origem SIGNUP.
     */
    public const SIGNUP_TEXT = [
        'version' => 'cadastro-2026-11',
        'text' => 'Ao continuar, você concorda com os Termos de Uso e a Política de Privacidade do Orvya e aceita receber pelo WhatsApp, no celular informado no cadastro, os avisos da sua conta e da assinatura. Para parar, é só responder PARAR.',
    ];

    /** Textos que a pessoa aceita no app (a versão fica gravada no aceite). */
    public const TEXTS = [
        'ACCOUNT' => [
            'version' => 'conta-2026-11',
            'label' => 'Avisos da conta e da assinatura',
            'text' => 'Receber no WhatsApp do Orvya os avisos da minha conta e da assinatura do escritório: boas-vindas, fim do teste, faturas, vencimentos, pagamentos e acesso.',
        ],
        'MARKETING' => [
            'version' => 'novidades-2026-11',
            'label' => 'Novidades, dicas e ofertas',
            'text' => 'Receber no WhatsApp do Orvya novidades, dicas de uso e ofertas, no máximo uma vez por semana. Para parar, é só responder PARAR.',
        ],
    ];

    public function __construct(private AuditService $audit) {}

    /**
     * Celular da conta no formato do atendimento (E.164 só com dígitos), ou null. Desde a remoção do SMS (11/2026) o
     * celular não é confirmado: vale o número informado no cadastro ou em Meu perfil.
     */
    public static function phoneOf(?User $user): ?string
    {
        if (! $user || ! $user->phone || ! $user->isActive || $user->platformRole !== 'NONE') {
            return null;
        }

        return Phone::e164((string) $user->phone);
    }

    /** @return array{ACCOUNT: bool|null, MARKETING: bool|null} null = sem decisão */
    public function state(?string $phone): array
    {
        return $this->states($phone ? [$phone] : [])[$phone ?? ''] ?? ['ACCOUNT' => null, 'MARKETING' => null];
    }

    /**
     * @param  list<string>  $phones
     * @return array<string, array{ACCOUNT: bool|null, MARKETING: bool|null}>
     */
    public function states(array $phones): array
    {
        $phones = array_values(array_unique(array_filter($phones)));
        $out = [];
        foreach ($phones as $p) {
            $out[$p] = ['ACCOUNT' => null, 'MARKETING' => null];
        }
        if (! $phones) {
            return $out;
        }
        foreach (SupportConsent::admin()->whereIn('phone', $phones)->get(['phone', 'purpose', 'granted']) as $row) {
            $out[$row->phone][$row->purpose] = (bool) $row->granted;
        }

        return $out;
    }

    public function granted(?string $phone, string $purpose): bool
    {
        return $phone !== null && ($this->state($phone)[$purpose] ?? null) === true;
    }

    /**
     * Grava a decisão (aceite ou recusa) do número para a finalidade. Devolve true quando mudou. Com
     * `$onlyIfUndecided`, só grava quando o número ainda não decidiu (o aceite do cadastro não desfaz um PARAR).
     */
    public function set(string $phone, string $purpose, bool $granted, string $source, ?string $userId = null, bool $onlyIfUndecided = false): bool
    {
        if (! in_array($purpose, self::PURPOSES, true) || ! in_array($source, self::SOURCES, true) || ($source === 'SIGNUP' && $purpose !== 'ACCOUNT')) {
            return false;
        }
        $version = $source === 'SIGNUP' ? self::SIGNUP_TEXT['version'] : self::TEXTS[$purpose]['version'];

        return Db::adminTx(function () use ($phone, $purpose, $granted, $source, $userId, $onlyIfUndecided, $version) {
            Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['support-consent:'.$phone]);
            $row = SupportConsent::admin()->where('phone', $phone)->where('purpose', $purpose)->first();
            if ($row && ($onlyIfUndecided || (bool) $row->granted === $granted)) {
                return false;
            }
            $data = ['granted' => $granted, 'source' => $source, 'userId' => $userId, 'textVersion' => $version, 'changedAt' => Carbon::now()];
            if ($row) {
                $row->update($data);
            } else {
                $row = SupportConsent::admin()->create(['phone' => $phone, 'purpose' => $purpose] + $data);
            }
            $this->audit->log([
                'action' => $granted ? 'support.consent.grant' : 'support.consent.revoke',
                'entity' => 'SupportConsent', 'entityId' => $row->id, 'tenantId' => null,
                'after' => ['celular' => Phone::maskE164($phone), 'finalidade' => $purpose, 'origem' => $source, 'texto' => $version],
            ]);

            return true;
        });
    }

    /**
     * A pessoa pediu para parar (PARAR, botão "Parar promoções", a IA ou a equipe): tira o aceite das finalidades e
     * grava a recusa mesmo sem aceite anterior (a prova de que pediu). Devolve as finalidades que mudaram.
     *
     * @param  list<string>  $purposes
     * @return list<string>
     */
    public function optOut(string $phone, array $purposes, string $source, ?string $userId = null): array
    {
        $changed = [];
        foreach (array_intersect(self::PURPOSES, $purposes) as $purpose) {
            if ($this->set($phone, $purpose, false, $source, $userId)) {
                $changed[] = $purpose;
            }
        }

        return $changed;
    }

    /** Números com aceite de uma finalidade (para os números da tela). */
    public function count(string $purpose): int
    {
        return SupportConsent::admin()->where('purpose', $purpose)->where('granted', true)->count();
    }

    /** Apaga as decisões do número (exclusão a pedido do titular). */
    public function forget(string $phone): int
    {
        return SupportConsent::admin()->where('phone', $phone)->delete();
    }
}
