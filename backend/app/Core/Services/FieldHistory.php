<?php

namespace App\Core\Services;

use DateTimeInterface;
use Illuminate\Contracts\Support\Arrayable;
use Illuminate\Support\Carbon;

/**
 * Campos com histórico em cada ficha (contato, processo, atendimento e lançamento): rótulo de cada um, o retrato dos
 * valores antes e depois de uma alteração e só o que mudou, para gravar na auditoria.
 */
final class FieldHistory
{
    /** Ficha → modelo auditado. */
    public const ENTITIES = ['CONTACT' => 'Contact', 'MATTER' => 'Matter', 'CONSULTATION' => 'Consultation', 'ENTRY' => 'FinancialEntry'];

    /** @var array<string, array<string, string>> Campos com histórico e o rótulo de cada um. */
    public const FIELDS = [
        'Contact' => [
            'name' => 'Nome', 'nickname' => 'Apelido', 'kind' => 'Tipo de pessoa', 'isClient' => 'Cliente', 'code' => 'Código',
            'origin' => 'Origem', 'treatment' => 'Tratamento', 'birthDate' => 'Nascimento', 'gender' => 'Gênero',
            'maritalStatus' => 'Estado civil', 'profession' => 'Profissão', 'company' => 'Empresa', 'nationality' => 'Nacionalidade',
            'contactPerson' => 'Pessoa de contato', 'contactRole' => 'Cargo do contato', 'comments' => 'Observações',
            'phones' => 'Telefones', 'emails' => 'E-mails', 'addresses' => 'Endereços', 'documents' => 'Documentos',
        ],
        'Matter' => [
            'title' => 'Título', 'type' => 'Tipo', 'status' => 'Situação', 'cnjNumber' => 'Número CNJ', 'instance' => 'Instância',
            'courtDivision' => 'Juízo', 'actionType' => 'Classe', 'subject' => 'Assunto', 'claimValue' => 'Valor da causa',
            'convictionValue' => 'Valor da condenação', 'tribunalUrl' => 'Link no tribunal', 'notes' => 'Observações', 'parties' => 'Partes',
            'distributedAt' => 'Distribuição', 'responsibleId' => 'Responsável', 'responsibleTeamId' => 'Equipe responsável',
            'visibility' => 'Visibilidade', 'teamId' => 'Equipe', 'judicialSecrecy' => 'Segredo de justiça', 'courtId' => 'Tribunal',
            'parentMatterId' => 'Apensado a',
        ],
        'Consultation' => [
            'subject' => 'Assunto', 'status' => 'Situação', 'responsibleId' => 'Responsável', 'matterId' => 'Processo',
            'clientIds' => 'Clientes', 'waitingOn' => 'De quem é a vez',
        ],
        'FinancialEntry' => [
            'description' => 'Descrição', 'value' => 'Valor', 'dueDate' => 'Vencimento', 'categoryId' => 'Categoria',
            'counterpartId' => 'Contato', 'accountId' => 'Conta', 'documentNumber' => 'Documento', 'matterId' => 'Processo',
            'costCenterId' => 'Centro de custo',
        ],
    ];

    /**
     * Campos que "Restaurar" não volta sozinho: dependem de regras que só a ficha completa confere (vínculo com o
     * tribunal, cobrança emitida no provedor, situação com efeitos próprios) ou vêm de outro cadastro (o título do
     * processo sai das partes, e o banco o refaz a cada gravação).
     *
     * @var array<string, list<string>>
     */
    public const NOT_RESTORABLE = [
        'Contact' => ['kind'],
        'Matter' => ['title', 'parties', 'type', 'status', 'cnjNumber', 'courtId', 'instance', 'visibility', 'teamId', 'judicialSecrecy', 'parentMatterId'],
        'Consultation' => ['status', 'waitingOn', 'clientIds', 'matterId'],
        'FinancialEntry' => ['value', 'dueDate', 'accountId', 'matterId'],
    ];

    /** Valor comparável e gravável: datas em ISO, decimais e objetos como texto ou lista. */
    public static function normalize(mixed $value): mixed
    {
        if ($value instanceof DateTimeInterface) {
            $c = Carbon::instance($value)->utc();

            return $c->format('H:i:s.v') === '00:00:00.000' ? $c->format('Y-m-d') : $c->format('Y-m-d\TH:i:s.v\Z');
        }
        if ($value instanceof Arrayable) {
            $value = $value->toArray();
        }
        if (is_object($value)) {
            $value = method_exists($value, '__toString') ? (string) $value : get_object_vars($value);
        }
        if (is_array($value)) {
            return array_map([self::class, 'normalize'], $value);
        }

        return $value === '' ? null : $value;
    }

    /**
     * Retrato dos campos com histórico de um registro.
     *
     * @param  array<string, mixed>|object  $row
     * @return array<string, mixed>
     */
    public static function snapshot(string $model, array|object $row): array
    {
        $out = [];
        foreach (array_keys(self::FIELDS[$model] ?? []) as $field) {
            // As partes ficam em outra tabela: quem as altera grava o antes e o depois (MatterHistory).
            if ($field === 'parties') {
                continue;
            }
            $value = is_array($row) ? ($row[$field] ?? null) : ($row->{$field} ?? null);
            $out[$field] = self::normalize($value);
        }

        return $out;
    }

    /**
     * Só os campos que mudaram, no antes e no depois.
     *
     * @param  array<string, mixed>  $before
     * @param  array<string, mixed>  $after
     * @return array{0: array<string, mixed>, 1: array<string, mixed>}
     */
    public static function changes(string $model, array $before, array $after): array
    {
        $old = [];
        $new = [];
        foreach (array_keys(self::FIELDS[$model] ?? []) as $field) {
            if (! array_key_exists($field, $after)) {
                continue;
            }
            $a = self::normalize($before[$field] ?? null);
            $b = self::normalize($after[$field]);
            if (self::same($a, $b, $field)) {
                continue;
            }
            $old[$field] = $a;
            $new[$field] = $b;
        }

        return [$old, $new];
    }

    public static function same(mixed $a, mixed $b, ?string $field = null): bool
    {
        // Só os valores em reais (lançamento, causa e condenação) comparam como número ("100" = "100.00"); nos demais, "001" e "1" são diferentes.
        if (in_array($field, ['value', 'claimValue', 'convictionValue'], true) && is_numeric($a) && is_numeric($b)) {
            return abs((float) $a - (float) $b) < 0.000001;
        }

        return json_encode($a) === json_encode($b);
    }
}
