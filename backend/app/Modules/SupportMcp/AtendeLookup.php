<?php

namespace App\Modules\SupportMcp;

use App\Models\Membership;
use App\Modules\Captain\Office\OfficePeople;

/** Transforma o nome que a pessoa disse no registro do escritório, sem adivinhar: zero ou vários resultados viram pergunta. */
final class AtendeLookup
{
    /** Quem responde pelo registro: o nome informado, ou a própria pessoa. @return array{id: string, name: string} */
    public static function responsible(AtendeCall $call): array
    {
        if (! $call->has('responsavel')) {
            return ['id' => $call->person->user->id, 'name' => $call->person->user->name];
        }
        $members = Membership::admin()->with('user:id,name')->where('tenantId', $call->person->member()->tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->get()
            ->map(static fn (Membership $m) => ['id' => $m->userId, 'name' => $m->user->name])->all();

        return self::one($members, $call->text('responsavel'), 'usuário ativo do escritório');
    }

    /** @return array{id: string, name: string} o contato pelo id de orvya_buscar_contatos */
    public static function contact(AtendeCall $call, string $key): array
    {
        $contact = $call->get('contacts/'.$call->id($key, 'orvya_buscar_contatos'));

        return ['id' => $contact['id'], 'name' => $contact['name']];
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return array<string, mixed>
     */
    public static function byId(array $rows, string $id, string $missing): array
    {
        foreach ($rows as $row) {
            if ($row['id'] === $id) {
                return $row;
            }
        }
        throw new SupportToolDenied($missing);
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return array<string, mixed>
     */
    public static function one(array $rows, string $name, string $what): array
    {
        $plain = OfficePeople::key(...);
        $exact = array_values(array_filter($rows, static fn (array $r) => $plain($r['name']) === $plain($name)));
        $found = $exact !== [] ? $exact : array_values(array_filter($rows, static fn (array $r) => str_contains($plain($r['name']), $plain($name))));
        if (count($found) === 1) {
            return $found[0];
        }
        $options = implode(', ', array_slice(array_column($found === [] ? $rows : $found, 'name'), 0, 15));
        throw new SupportToolDenied($found === [] ? "Nenhum $what com esse nome. Opções: $options." : "Mais de um $what com esse nome. Pergunte qual: $options.");
    }
}
