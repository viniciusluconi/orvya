<?php

namespace App\Modules\Support;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Support\Crypto;
use App\Core\Support\Phone;
use App\Models\PendingSignup;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Throwable;

/**
 * Contatos do atendimento: a pessoa, a mesma em todos os canais, identificada pelo celular (E.164) e, no WhatsApp,
 * pelo BSUID. Nunca junta contatos por nome nem por telefone parecido: só quando a própria Meta traz o número e o
 * BSUID na mesma mensagem.
 *
 * Nome do contato, do mais confiável para o menos: o salvo pela equipe (MANUAL); o usuário do Orvya com o mesmo
 * celular, confirmado ou não (USER; só uma pista, não confirma identidade, e Super Admin não entra); o cadastro em
 * andamento (SIGNUP); o perfil do WhatsApp (WHATSAPP). Contatos dos escritórios (`Contact`, sob RLS) nunca entram aqui.
 */
class SupportContactsService
{
    public const SOURCES = ['MANUAL' => 'Contato salvo', 'USER' => 'Usuário', 'SIGNUP' => 'Cadastro em andamento', 'WHATSAPP' => 'Perfil do WhatsApp'];

    private const RANK = ['MANUAL' => 0, 'USER' => 1, 'SIGNUP' => 2, 'WHATSAPP' => 3];

    /** Cadastros em andamento lidos na hora (o cadastro guarda o celular cifrado e some depois de 24 h). */
    private const SIGNUP_SCAN = 200;

    /**
     * Contato de quem escreveu ou de quem vai receber: pelo BSUID e pelo celular, criando quando não existe e ligando
     * os dois quando a Meta traz ambos. Serializado por identidade (vários webhooks ao mesmo tempo).
     *
     * @param  array{phone?: string|null, bsuid?: string|null, waId?: string|null, username?: string|null, profileName?: string|null}  $identity
     */
    public function resolve(array $identity): SupportContact
    {
        $phone = isset($identity['phone']) && $identity['phone'] !== '' ? (string) $identity['phone'] : null;
        $bsuid = isset($identity['bsuid']) && $identity['bsuid'] !== '' ? (string) $identity['bsuid'] : null;
        $email = isset($identity['email']) && is_string($identity['email']) && $identity['email'] !== '' ? mb_strtolower(trim($identity['email'])) : null;
        if (! $phone && ! $bsuid && $email) {
            return $this->resolveEmail($email, $identity);
        }
        if (! $phone && ! $bsuid) {
            throw Errors::rule('SUPPORT_CONTACT_UNKNOWN', 'Contato sem número nem identificador.');
        }

        return Db::adminTx(function () use ($phone, $bsuid, $identity) {
            foreach (array_filter([$phone ? "p:$phone" : null, $bsuid ? "b:$bsuid" : null]) as $lock) {
                Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['support-contact:'.$lock]);
            }
            $byBsuid = $bsuid ? SupportContact::admin()->where('bsuid', $bsuid)->first() : null;
            $byPhone = $phone ? SupportContact::admin()->where('phone', $phone)->first() : null;
            $now = Carbon::now();
            if ($byBsuid && $byPhone && $byBsuid->id !== $byPhone->id) {
                // A Meta trouxe o número e o BSUID na mesma mensagem: é a mesma pessoa. Fica o contato do número.
                $contact = $this->merge($byBsuid, $byPhone);
            } else {
                $contact = $byPhone ?? $byBsuid;
            }
            $changes = [];
            if (! $contact) {
                $contact = SupportContact::admin()->create(['phone' => $phone, 'bsuid' => $bsuid, 'waId' => $identity['waId'] ?? null, 'username' => $identity['username'] ?? null, 'firstSeenAt' => $now, 'lastSeenAt' => $now]);
            } else {
                if ($phone && ! $contact->phone) {
                    $changes['phone'] = $phone;
                }
                // O BSUID muda quando a pessoa troca de número: vale o mais recente.
                if ($bsuid && $contact->bsuid !== $bsuid) {
                    $changes['bsuid'] = $bsuid;
                }
                $changes['lastSeenAt'] = $now;
                $changes['firstSeenAt'] = $contact->firstSeenAt ?? $now;
            }
            foreach (['waId', 'username'] as $field) {
                $value = isset($identity[$field]) && is_string($identity[$field]) && $identity[$field] !== '' ? mb_substr($identity[$field], 0, 120) : null;
                if ($value !== null && $contact->{$field} !== $value) {
                    $changes[$field] = $value;
                }
            }
            $profile = isset($identity['profileName']) ? trim((string) $identity['profileName']) : '';
            if ($profile !== '' && $contact->profileName !== mb_substr($profile, 0, 120)) {
                $changes['profileName'] = mb_substr($profile, 0, 120);
            }
            if ($changes) {
                $contact->update($changes);
            }
            $this->remember($contact);

            return $contact;
        });
    }

    /**
     * Contato de quem escreveu por e-mail (canal EMAIL): pelo endereço, ligado ao usuário do Orvya com o mesmo e-mail.
     *
     * @param  array<string, mixed>  $identity
     */
    private function resolveEmail(string $email, array $identity): SupportContact
    {
        return Db::adminTx(function () use ($email, $identity) {
            Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['support-contact:e:'.$email]);
            $now = Carbon::now();
            $contact = SupportContact::admin()->whereRaw('lower("email") = ?', [$email])->orderByRaw('"phone" IS NULL')->first();
            $profile = isset($identity['profileName']) ? mb_substr(trim((string) $identity['profileName']), 0, 120) : '';
            $user = User::admin()->whereRaw('lower(email) = ?', [$email])->first(['id', 'name']);
            if (! $contact) {
                $contact = SupportContact::admin()->create(array_filter([
                    'email' => $email, 'profileName' => $profile ?: null, 'firstSeenAt' => $now, 'lastSeenAt' => $now,
                    'userId' => $user?->id, 'name' => $user?->name ?: ($profile ?: null), 'nameSource' => $user ? 'USER' : null,
                ], static fn ($v) => $v !== null));
            } else {
                $changes = ['lastSeenAt' => $now, 'firstSeenAt' => $contact->firstSeenAt ?? $now];
                if ($profile !== '' && $contact->profileName !== $profile) {
                    $changes['profileName'] = $profile;
                }
                if ($user && ! $contact->userId) {
                    $changes['userId'] = $user->id;
                }
                $contact->update($changes);
            }

            return $contact;
        });
    }

    /** Junta o contato do BSUID ao do número: conversas, nome do perfil e nome de usuário passam para o do número. */
    private function merge(SupportContact $from, SupportContact $into): SupportContact
    {
        SupportConversation::admin()->where('contactId', $from->id)->update(['contactId' => $into->id]);
        $keep = ['username' => $into->username ?? $from->username, 'profileName' => $into->profileName ?? $from->profileName, 'firstSeenAt' => min($into->firstSeenAt ?? $from->firstSeenAt, $from->firstSeenAt ?? $into->firstSeenAt)];
        if (! $into->name && $from->name) {
            $keep += ['name' => $from->name, 'nameSource' => $from->nameSource];
        }
        $bsuid = $from->bsuid;
        $from->delete();

        $into->update($keep + ($into->bsuid ? [] : ['bsuid' => $bsuid]));

        return $into;
    }

    /** A pessoa trocou de número (mensagem de sistema da Meta): o BSUID novo substitui o anterior no mesmo contato. */
    public function changeBsuid(string $previous, string $current): void
    {
        if ($previous === $current) {
            return;
        }
        Db::adminTx(function () use ($previous, $current) {
            Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['support-contact:b:'.$current]);
            $old = SupportContact::admin()->where('bsuid', $previous)->first();
            if ($old && ! SupportContact::admin()->where('bsuid', $current)->exists()) {
                $old->update(['bsuid' => $current]);
            }
        });
    }

    /**
     * Cadastro com o mesmo número: o usuário do Orvya com esse celular, confirmado ou não (pista, sem confirmar
     * identidade; o SMS saiu em 11/2026), e, sem usuário nem nome salvo, o cadastro em andamento. Com mais de um
     * usuário no número, vale o que confirmou o celular por SMS e depois o último a entrar. O perfil do WhatsApp fica por
     * último.
     */
    public function remember(SupportContact $c): void
    {
        $changes = [];
        $variants = Phone::variants($c->phone);
        if ($variants && $c->userLink !== 'VERIFIED') {
            $user = User::admin()->whereIn('phone', $variants)->where('platformRole', 'NONE')
                ->orderByRaw('"phoneVerifiedAt" DESC NULLS LAST, "lastLoginAt" DESC NULLS LAST, "createdAt" DESC')->first(['id', 'name', 'email']);
            if ($user && $c->userId !== $user->id) {
                $changes += ['userId' => $user->id, 'userLink' => 'PHONE_MATCH'];
            }
            if (! $user && $c->userId && $c->userLink === 'PHONE_MATCH') {
                $changes += ['userId' => null, 'userLink' => null]; // o usuário trocou de celular
            }
            if ($user && $c->nameSource !== 'MANUAL' && ($c->nameSource !== 'USER' || $c->name !== $user->name)) {
                $changes += ['name' => mb_substr($user->name, 0, 120), 'nameSource' => 'USER'];
            }
            if ($user && ! $c->email) {
                $changes += ['email' => $user->email];
            }
            if (! $user && ! in_array($c->nameSource, ['MANUAL', 'USER'], true) && ($signup = $this->pendingSignup($variants))) {
                $changes += ['name' => mb_substr($signup['name'], 0, 120), 'nameSource' => 'SIGNUP'] + ($c->email ? [] : ['email' => $signup['email']]);
            }
        }
        if (! $c->name && ! isset($changes['name']) && $c->profileName) {
            $changes += ['name' => $c->profileName, 'nameSource' => 'WHATSAPP'];
        }
        if ($c->nameSource === 'WHATSAPP' && $c->profileName && $c->name !== $c->profileName && ! isset($changes['name'])) {
            $changes += ['name' => $c->profileName];
        }
        if ($changes) {
            $c->update($changes);
        }
    }

    /**
     * Cadastro em andamento com o celular (os dados ficam cifrados no cadastro; só os do último dia existem).
     *
     * @param  list<string>  $variants  celular em 11 dígitos (com e sem o 9)
     * @return array{name: string, email: string|null, phone: string}|null
     */
    private function pendingSignup(array $variants): ?array
    {
        foreach ($this->pendingSignups() as $s) {
            if (in_array($s['phone'], $variants, true)) {
                return $s;
            }
        }

        return null;
    }

    /** @return list<array{name: string, email: string|null, phone: string}> */
    private function pendingSignups(): array
    {
        $out = [];
        $rows = PendingSignup::admin()->whereNull('completedUserId')->orderByDesc('createdAt')->limit(self::SIGNUP_SCAN)->get(['payloadEnc']);
        foreach ($rows as $row) {
            try {
                $payload = json_decode(Crypto::decrypt((string) $row->payloadEnc), true, 512, JSON_THROW_ON_ERROR);
            } catch (Throwable) {
                continue;
            }
            $user = is_array($payload['user'] ?? null) ? $payload['user'] : [];
            $phone = Phone::digits((string) ($user['phone'] ?? ''));
            $name = trim((string) ($user['name'] ?? ''));
            if (Phone::isMobile($phone) && $name !== '') {
                $out[] = ['name' => $name, 'email' => is_string($user['email'] ?? null) ? $user['email'] : null, 'phone' => $phone];
            }
        }

        return $out;
    }

    /** Nome salvo pela equipe (vale sobre os cadastros); vazio volta ao nome do cadastro ou do perfil. */
    public function saveName(SupportContact $c, ?string $name): bool
    {
        $name = mb_substr(trim((string) preg_replace('/\s+/u', ' ', (string) $name)), 0, 120);
        if ($name === '') {
            if ($c->nameSource !== 'MANUAL') {
                return false;
            }
            $c->update(['name' => null, 'nameSource' => null]);
            $this->remember($c);

            return true;
        }
        if ($c->nameSource === 'MANUAL' && $c->name === $name) {
            return false;
        }
        $c->update(['name' => $name, 'nameSource' => 'MANUAL']);

        return true;
    }

    /** Nome para as telas, como na agenda do celular. */
    public static function title(SupportContact $c, ?User $user = null): string
    {
        if ($c->nameSource === 'MANUAL' && $c->name) {
            return $c->name;
        }
        if ($user && $c->nameSource === 'USER') {
            return $user->name;
        }
        if ($c->name) {
            return $c->name;
        }
        if ($c->profileName) {
            return $c->profileName;
        }
        if ($c->phone) {
            return Phone::formatE164($c->phone);
        }
        if ($c->username) {
            return '@'.$c->username;
        }

        if (! $c->bsuid && $c->email) {
            return $c->email;
        }

        // Visitante do widget que ainda não se identificou.
        return $c->bsuid ? 'Sem número' : 'Visitante '.strtoupper(substr($c->id, -4));
    }

    // ---------------------------------------------------------------- agenda da Nova conversa

    /**
     * Agenda da "Nova conversa", lida na hora e sem cópia: contatos salvos e conversas, usuários com celular
     * (confirmado ou não, sem os Super Admins) e cadastros em andamento com celular, um por número, com o nome mais confiável,
     * em ordem alfabética. `typed`: o número digitado na busca, para conversar com quem não está aqui.
     *
     * @return array{contacts: list<array<string, mixed>>, more: bool, typed: array{number: string, phone: string}|null}
     */
    public function agenda(string $search = '', int $limit = 40): array
    {
        $search = trim($search);
        $digits = (string) preg_replace('/\D+/', '', $search);
        $like = '%'.Db::likeEscape($search).'%';
        $phoneLike = strlen($digits) >= 4 ? '%'.$digits.'%' : null;
        $rows = [];
        $add = static function (?string $number, ?string $bsuid, string $name, string $source, ?string $extra, ?string $conversationId) use (&$rows) {
            $key = $number ?: ($bsuid ? 'bsuid:'.$bsuid : null);
            if (! $key) {
                return;
            }
            $current = $rows[$key] ?? null;
            if (! $current || self::RANK[$source] < $current['rank']) {
                $rows[$key] = [
                    'number' => $number, 'bsuid' => $number ? null : $bsuid, 'phone' => $number ? Phone::formatE164($number) : null,
                    'name' => $name, 'detail' => self::SOURCES[$source].($extra ? ' · '.$extra : ''), 'source' => $source, 'rank' => self::RANK[$source],
                    'conversationId' => $conversationId ?? $current['conversationId'] ?? null,
                ];
            } elseif (! $current['conversationId'] && $conversationId) {
                $rows[$key]['conversationId'] = $conversationId;
            }
        };

        $contacts = SupportContact::admin()->with('conversations:id,contactId,channel,channelKey,lastMessageAt')
            ->where(static fn ($q) => $q->whereHas('conversations')->orWhere('nameSource', 'MANUAL'))
            ->when($search !== '', static fn ($q) => $q->where(static function ($w) use ($like, $phoneLike) {
                $w->where('name', 'ilike', $like)->orWhere('profileName', 'ilike', $like)->orWhere('email', 'ilike', $like)->orWhere('username', 'ilike', $like);
                if ($phoneLike) {
                    $w->orWhere('phone', 'like', $phoneLike);
                }
            }))->orderByDesc('lastSeenAt')->limit(500)->get();
        $users = User::admin()->whereIn('id', $contacts->pluck('userId')->filter()->unique()->all())->get(['id', 'name'])->keyBy('id');
        foreach ($contacts as $c) {
            $conversation = $c->conversations->sortByDesc(static fn ($v) => $v->lastMessageAt?->getTimestamp() ?? 0)->first();
            $source = $c->nameSource && isset(self::RANK[$c->nameSource]) ? $c->nameSource : 'WHATSAPP';
            $add($c->phone, $c->bsuid, self::title($c, $users[$c->userId] ?? null), $source, null, $conversation?->id);
        }
        $userRows = User::admin()->whereNotNull('phone')->where('platformRole', 'NONE')
            ->when($search !== '', static fn ($q) => $q->where(static function ($w) use ($like, $phoneLike) {
                $w->where('name', 'ilike', $like)->orWhere('email', 'ilike', $like);
                if ($phoneLike) {
                    $w->orWhere('phone', 'like', $phoneLike);
                }
            }))->orderBy('name')->limit($limit + 1)->get(['id', 'name', 'email', 'phone']);
        foreach ($userRows as $u) {
            $add(Phone::e164((string) $u->phone), null, (string) $u->name, 'USER', (string) $u->email, null);
        }
        $term = Str::lower(Str::ascii($search));
        foreach ($this->pendingSignups() as $s) {
            $haystack = Str::lower(Str::ascii($s['name'].' '.($s['email'] ?? '')));
            if ($search === '' || str_contains($haystack, $term) || ($phoneLike && str_contains($s['phone'], $digits))) {
                $add(Phone::e164($s['phone']), null, $s['name'], 'SIGNUP', $s['email'], null);
            }
        }

        $sorted = collect($rows)->sortBy(static fn ($r) => (str_starts_with($r['name'], '+') || str_starts_with($r['name'], '@') ? '~' : '').Str::lower(Str::ascii($r['name'])))->values();
        $number = strlen($digits) >= 8 ? Phone::e164($search) : null;
        $typed = $number && ! isset($rows[$number]) ? ['number' => $number, 'phone' => Phone::formatE164($number)] : null;

        return ['contacts' => $sorted->take($limit)->map(static fn ($r) => array_diff_key($r, ['rank' => true]))->all(), 'more' => $sorted->count() > $limit, 'typed' => $typed];
    }
}
