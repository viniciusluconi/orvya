<?php

namespace App\Modules\Documents;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Money;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Consultation;
use App\Models\ConsultationNote;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Contacts\Schemas as ContactSchemas;
use Illuminate\Support\Carbon;

/** Valores das variáveis dos modelos .docx: adaptação dos dados aos cadastros e permissões (docx-values.ts). */
final class DocxValues
{
    private const CIVIL = ['SINGLE' => 'solteiro(a)', 'MARRIED' => 'casado(a)', 'DIVORCED' => 'divorciado(a)', 'WIDOWED' => 'viúvo(a)', 'SEPARATED' => 'separado(a)', 'STABLE_UNION' => 'em união estável'];

    private static function first(mixed $value, string $key): mixed
    {
        $item = is_array($value) && array_is_list($value) ? ($value[0] ?? null) : null;
        if (is_string($item)) {
            return $item;
        }

        return is_array($item) ? ($item[$key] ?? $item['value'] ?? '') : '';
    }

    private static function date(?Carbon $value): string
    {
        return $value ? $value->copy()->utc()->format('d/m/Y') : '';
    }

    /** @param list<string> $values */
    private static function names(array $values): string
    {
        return count($values) > 1 ? implode(', ', array_slice($values, 0, -1)).' e '.$values[count($values) - 1] : ($values[0] ?? '');
    }

    private static function text(mixed $value): string
    {
        return match (true) {
            $value === null => '',
            is_bool($value) => $value ? 'true' : 'false',
            is_scalar($value) => (string) $value,
            default => '[object Object]',
        };
    }

    /** @param list<mixed> $parts */
    private static function join(array $parts, string $glue): string
    {
        return implode($glue, array_filter($parts, Js::truthy(...)));
    }

    /**
     * @param  array{clientId?: ?string, matterId?: ?string, consultationId?: ?string, responsibleId?: ?string}  $ctx
     * @return array<string, string> nome da variável => valor
     */
    public static function docxValues(array $ctx): array
    {
        $tenantId = Ctx::tenantId();
        $member = Ctx::member();
        $clientId = $ctx['clientId'] ?? null;
        $matterId = $ctx['matterId'] ?? null;
        $consultationId = $ctx['consultationId'] ?? null;
        $office = Tenant::admin()->findOrFail($tenantId);
        $person = Js::truthy($clientId) ? Contact::query()->where('id', $clientId)->whereNull('deletedAt')->first() : null;
        $matter = Js::truthy($matterId)
            ? Matter::query()->where('id', $matterId)->where(ActivityUtils::visibleMatterWhere($member))->with(['parties' => static fn ($q) => $q->orderBy('id')->with('contact')])->first()
            : null;
        $consultation = Js::truthy($consultationId) ? Consultation::query()->where('id', $consultationId)->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($member))->first() : null;
        $responsible = Membership::admin()->where('tenantId', $tenantId)->where('userId', Js::truthy($ctx['responsibleId'] ?? null) ? $ctx['responsibleId'] : Ctx::userId())->where('status', 'ACTIVE')->where('isCustomerPortal', false)->with('user')->first();
        if (Js::truthy($clientId) && ! $person) {
            throw Errors::field('contactId', 'Pessoa não encontrada');
        }
        if (Js::truthy($matterId) && ! $matter) {
            throw Errors::field('matterId', 'Processo não encontrado');
        }
        if (Js::truthy($consultationId) && ! $consultation) {
            throw Errors::field('consultationId', 'Atendimento não encontrado');
        }
        if (! $responsible) {
            throw Errors::field('responsibleId', 'Responsável não encontrado');
        }

        $values = [];
        $set = static function (array $entries) use (&$values) {
            foreach ($entries as $key => $value) {
                $values[$key] = self::text($value);
            }
        };
        $address = (array) ($office->address ?? []);
        $today = TemplatesService::todayParts();
        $set([
            'Nome_escritório' => $office->name,
            'CPF/CNPJ_escritório' => Js::truthy($office->document) ? Validators::formatCpfCnpj($office->document) : '',
            'OAB_escritório' => $office->oabNumber,
            'CCM_escritório' => $office->ccm,
            'Email_escritório' => $office->email,
            'Telefone_escritório' => $office->phone,
            'Site_escritório' => $office->website,
            'Endereço_escritório' => TemplatesService::formatAddress($address),
            'Local' => self::join([$address['city'] ?? null, $address['state'] ?? null], '/'),
            'Data_atual' => $today['short'],
            'Data_atual_extenso' => $today['long'],
            'Nome_responsavel' => $responsible->user->name,
            'Email_responsavel' => $responsible->user->email,
        ]);

        if ($person) {
            $addresses = $person->addresses;
            $a = is_array($addresses) && array_is_list($addresses) ? (array) ($addresses[0] ?? []) : [];
            $docs = (array) $person->documents;
            $doc = static fn (string $key) => is_string($docs[$key] ?? null) ? $docs[$key] : (is_array($docs[$key] ?? null) ? ($docs[$key]['number'] ?? '') : '');
            $set([
                'Nome_pessoa' => $person->name,
                'Nome_fantasia_pessoa' => $person->nickname,
                'Tratamento_pessoa' => ContactSchemas::CONTACT_TREATMENT_LABEL[$person->treatment ?? ''] ?? $person->treatment,
                'Data_nasc_pessoa' => self::date($person->birthDate),
                'Estado_civil_pessoa' => self::CIVIL[$person->maritalStatus ?? ''] ?? $person->maritalStatus,
                'Nacionalidade_pessoa' => $person->nationality,
                'Naturalidade_pessoa' => self::join([$person->birthplaceCity, $person->birthplaceCountry], '/'),
                'Profissao_pessoa' => $person->profession,
                'Empresa_pessoa' => $person->company,
                'Atv_economica_pessoa' => $person->economicActivity,
                'Nome_pai_pessoa' => $person->fatherName,
                'Nome_mae_pessoa' => $person->motherName,
                'Email_pessoa' => self::first($person->emails, 'address'),
                'Telefone_pessoa' => self::first($person->phones, 'number'),
                'Site_pessoa' => self::first($person->websites, 'url'),
                'Comentarios_pessoa' => $person->comments,
                'Rua_pessoa' => $a['street'] ?? null,
                'Numero_pessoa' => $a['number'] ?? null,
                'Complemento_pessoa' => $a['complement'] ?? null,
                'Bairro_pessoa' => $a['district'] ?? null,
                'Cidade_pessoa' => $a['city'] ?? null,
                'Estado_pessoa' => $a['state'] ?? null,
                'CEP_pessoa' => $a['zipCode'] ?? null,
                'Pais_pessoa' => $a['country'] ?? null,
                'CPF/CNPJ_pessoa' => Validators::formatCpfCnpj(self::text($doc($person->kind === 'COMPANY' ? 'cnpj' : 'cpf'))),
                'RG_pessoa' => $doc('rg'),
                'CTPS_pessoa' => $doc('ctps'),
                'PIS_pessoa' => $doc('pis'),
                // O cadastro grava o título em `voter.number`; `voterId` era a chave antiga, que o formulário nunca gravou.
                'Titulo_eleitor_pessoa' => Js::truthy($doc('voter')) ? $doc('voter') : $doc('voterId'),
                'CNH_pessoa' => $doc('cnh'),
                'IE_pessoa' => $doc('stateRegistration'),
            ]);
        }

        if ($matter) {
            // Responsável do processo: o usuário ou, quando é uma equipe, o nome da equipe.
            $owner = Js::truthy($matter->responsibleId)
                ? User::admin()->where('id', $matter->responsibleId)->value('name')
                : Team::query()->where('id', $matter->responsibleTeamId)->value('name');
            $court = Js::truthy($matter->courtId) ? Court::admin()->find($matter->courtId) : null;
            $role = StakeholderRole::admin()->where(static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId))->pluck('name', 'id')->all();
            $roleOf = static fn ($party) => $role[$party->roleId ?? ''] ?? '';
            $contacts = static fn ($parties) => $parties->map(static fn ($party) => $party->contact->name)->all();
            $roles = static fn ($parties) => array_values(array_unique(array_filter($parties->map($roleOf)->all(), Js::truthy(...))));
            // Polo de cada parte: o escolhido no cadastro ou, sem ele, o da qualificação, com a mesma lista do título do
            // processo (Matters::matterPartyPole e a função matter_party_pole do banco: Apelante/Apelado, Requerida etc.).
            $poleOf = static fn ($party) => $party->pole ?? Matters::matterPartyPole($roleOf($party));
            $inPole = static fn (string $pole) => $matter->parties->filter(static fn ($party) => $poleOf($party) === $pole)->values();
            $active = $inPole('ACTIVE');
            $passive = $inPole('PASSIVE');
            $thirds = $matter->parties->filter(static fn ($party) => $poleOf($party) === 'THIRD' || ($party->pole === null && preg_match('/terceiro|interessado/iu', $roleOf($party))))->values();
            $set([
                'Ficha_processo' => Matters::formatMatterRecordNumber($matter->recordNumber),
                'Titulo_processo' => $matter->title,
                'Tipo_processo' => $matter->type === 'LAWSUIT' ? 'Processo' : 'Caso',
                'Numero_processo' => Js::truthy($matter->cnjNumber) ? Validators::formatCnj($matter->cnjNumber) : '',
                'Tribunal_processo' => $court?->code,
                'Juizo_processo' => $matter->courtDivision,
                'Classe_processo' => $matter->actionType,
                'Assunto_processo' => $matter->subject,
                'Grau_processo' => Js::truthy($matter->instance) ? (Enums::INSTANCE_LABEL[$matter->instance] ?? $matter->instance) : '',
                'Valor_causa_processo' => $matter->claimValue === null ? '' : Money::formatBRL($matter->claimValue),
                'Data_distribuicao_processo' => self::date($matter->distributedAt),
                'Responsavel_processo' => $owner,
                'Polo_ativo' => self::names($contacts($active)),
                'Polo_passivo' => self::names($contacts($passive)),
                'Qualificacao_polo_ativo' => self::names($roles($active)),
                'Qualificacao_polo_passivo' => self::names($roles($passive)),
                'Terceiros_interessados' => self::names($contacts($thirds)),
            ]);
        }

        if ($consultation) {
            // Na ordem em que as pessoas foram escolhidas no atendimento: a consulta não tem ORDER BY.
            $names = Contact::query()->whereIn('id', $consultation->clientIds)->whereNull('deletedAt')->pluck('name', 'id')->all();
            $people = array_values(array_filter(array_map(static fn (string $id) => $names[$id] ?? null, array_values(array_unique($consultation->clientIds))), static fn ($n) => $n !== null));
            $note = ConsultationNote::query()->where('consultationId', $consultation->id)->orderBy('occurredAt')->value('contentHtml');
            $set([
                'Assunto_atendimento' => $consultation->subject,
                'Pessoas_atendidas' => self::names($people),
                'Primeiro_registro_atendimento' => $note === null ? '' : preg_replace('/<[^>]*>/', '', $note),
            ]);
        }

        return $values;
    }
}
