<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Database\Model;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\Matter;
use App\Models\ProcessMonitoring;
use App\Modules\Tenants\TenantProvisioningService;
use App\Modules\Trash\TrashService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Matriz coluna × rotina dos vínculos com contato, processo e atendimento, guiada pelo schema.prisma: toda coluna que
 * aponta para um deles passa pela mescla, exclusão, restauração e expurgo sem se perder nem ficar visível a quem não
 * via o processo. Coluna nova sem tratamento derruba o teste: acrescente-a em `criar()` e nas rotinas (mescla em
 * `ContactsService::moveLinks`, exclusão em `MatterRemoval`, restauração e expurgo em `TrashService`).
 */
class VinculosDosCadastrosTest extends TestCase
{
    /** Saem de vez com o contato: são dele e não servem sem ele. */
    private const SAEM_COM_O_CONTATO = ['ContactNotification.contactId', 'ContactMessage.contactId', 'Comment.contactId', 'CaptainContactInsight.contactId'];

    /** Lançamento financeiro impede a exclusão do processo. */
    private const IMPEDE_A_EXCLUSAO = ['FinancialEntry.matterId'];

    /** O vínculo com o tribunal cai na exclusão e não volta sozinho: libera a vaga do plano. */
    private const NAO_VOLTA = ['MonitoringTarget.matterId'];

    /**
     * Ficam sem o vínculo e não revelam o processo: a publicação é do escritório todo com ou sem processo, e o apenso e
     * o processo convertido têm a própria visibilidade.
     */
    private const SOLTOS_DE_PROPOSITO = ['Publication.matterId', 'Matter.parentMatterId', 'Matter.fromConsultationId'];

    /** @return array<string, list<string>> alvo (Contact, Matter, Consultation) => colunas "Model.coluna" */
    private static function colunas(): array
    {
        $schema = (string) file_get_contents(dirname(__DIR__, 2).'/database/prisma/schema.prisma');
        preg_match_all('/^model (\w+) \{\n(.*?)^\}/ms', $schema, $models, PREG_SET_ORDER);
        $out = ['Contact' => [], 'Matter' => [], 'Consultation' => []];
        foreach ($models as [, $model, $body]) {
            preg_match_all('/^\s*(\w+)\s+String(?:\?|\[\])?(?:\s|$)/m', $body, $fields);
            foreach ($fields[1] as $field) {
                $target = match (1) {
                    preg_match('/(contact|client|counterpart)Ids?$/i', $field) => 'Contact',
                    preg_match('/matterIds?$/i', $field) => 'Matter',
                    preg_match('/consultationIds?$/i', $field) => 'Consultation',
                    default => null,
                };
                if ($target) {
                    $out[$target]["$model.$field"] = true;
                }
            }
            // Coluna com outro nome, mas com a relação declarada.
            preg_match_all('/\s(Contact|Matter|Consultation)\??\s+@relation\([^)]*fields: \[(\w+)/', $body, $relations, PREG_SET_ORDER);
            foreach ($relations as [, $target, $field]) {
                $out[$target]["$model.$field"] = true;
            }
        }

        return array_map(array_keys(...), $out);
    }

    /** Linha de cada model que aponta para o registro. @return array<string, mixed> campos obrigatórios */
    private function campos(array $t, string $model): array
    {
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $contact = fn () => $this->contato($t)->id;

        return match ($model) {
            'Activity' => ['type' => 'TASK', 'title' => 'Tarefa', 'responsibleId' => $u, 'createdById' => $u],
            // A série guarda o vínculo com o registro na lixeira; quem cria cada ocorrência confere a restrição (Lote03SeriesTest).
            'ActivitySeries' => ['recurrenceRule' => 'WEEKLY', 'dueDate' => '2026-12-01', 'lastAt' => '2026-12-01', 'template' => ['type' => 'TASK']],
            'Alert' => ['userId' => $u, 'category' => 'OTHER', 'title' => 'Aviso'],
            'Bill' => ['number' => random_int(1, 999999), 'issueDate' => '2026-12-01', 'dueDate' => '2026-12-10', 'grossValue' => '10.00', 'netValue' => '10.00', 'taxes' => [], 'status' => 'OPEN'],
            'CaptainContactInsight' => ['userId' => $u, 'result' => ['topics' => []], 'notes' => []],
            'Comment' => ['authorId' => $u, 'text' => 'Comentário', 'mentions' => []],
            'Consultation' => ['subject' => 'Atendimento', 'clientIds' => [], 'responsibleId' => $u, 'createdById' => $u],
            'ConsultationNote' => ['contentHtml' => '<p>x</p>', 'occurredAt' => Carbon::now(), 'authorId' => $u],
            'ContactMessage' => ['contactId' => $contact(), 'channel' => 'WHATSAPP', 'toAddress' => '11987654321', 'body' => 'Mensagem', 'sentById' => $u],
            'ContactNotification' => ['type' => 'BILLS', 'email' => 'cliente@exemplo.com.br'],
            'DebtCalculation' => ['createdById' => $u, 'updateDate' => '2026-11-01', 'indexCode' => 'NONE', 'interestRule' => ['kind' => 'NONE'], 'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE']],
            'Demand' => ['subject' => 'Dano moral', 'originalValue' => '10.00', 'baseDate' => '2026-01-01'],
            'Document' => ['kind' => 'LINK', 'description' => 'Procuração', 'url' => 'https://exemplo.com.br/p', 'responsibleId' => $u, 'createdById' => $u],
            'Expense' => ['kind' => 'EXPENSE', 'date' => '2026-12-01', 'value' => '10.00', 'description' => 'Custas', 'clientId' => $contact(), 'responsibleId' => $u],
            'FinancialAccount' => ['name' => 'Conta '.self::uid(), 'kind' => 'BANK'],
            'FinancialEntry' => ['direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => '2026-12-10', 'description' => 'Honorários', 'value' => '10.00', 'createdById' => $u,
                'categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->value('id'), 'accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->value('id')],
            'Honorary' => ['kind' => 'FIXED', 'description' => 'Consulta', 'value' => '10.00', 'clientId' => $contact(), 'responsibleId' => $u],
            'LawsuitMonitor' => ['mode' => 'CNJ', 'status' => 'DONE'],
            'Matter' => ['type' => 'CASE', 'title' => 'Outro processo', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC'],
            'MatterInstance' => ['kind' => 'APPEAL', 'instance' => 'SECOND'],
            'MatterParty' => ['matterId' => null, 'contactId' => null, 'isClient' => true],
            'Membership' => ['userId' => $this->pessoa(), 'profile' => 'COLLABORATOR', 'status' => 'INACTIVE'],
            'MonitoringTarget' => ['monitoringId' => ProcessMonitoring::admin()->create(['tenantId' => $tenantId, 'cnjNumber' => str_pad((string) random_int(1, 999999999), 20, '0', STR_PAD_LEFT)])->id],
            'Movement' => ['source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>x</p>'],
            'OdsignEnvelope' => ['odsignId' => self::uid(), 'subject' => 'Contrato', 'status' => 'completed'],
            'ProviderCharge' => ['accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->value('id'), 'provider' => 'ASAAS', 'externalId' => self::uid(), 'status' => 'PENDING', 'billingType' => 'PIX', 'value' => '10.00', 'payment' => []],
            'ProviderCustomerLink' => ['accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->value('id'), 'externalCustomerId' => self::uid()],
            'Publication' => ['source' => 'DJEN', 'publishedAt' => '2026-12-01', 'content' => 'Intimação'],
            'RecordFollower' => ['userId' => $u],
            'RgpsCalculation' => ['createdById' => $u, 'kind' => 'BENEFICIOS'],
            default => $this->fail("Coluna nova em $model: trate-a na mescla, exclusão, restauração e expurgo, e acrescente-a aqui."),
        };
    }

    private function pessoa(): string
    {
        return $this->createTenantWithOwner()['user']->id;
    }

    private function contato(array $t, array $extra = []): Contact
    {
        return Contact::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Contato '.self::uid(), 'createdById' => $t['user']->id]);
    }

    private function processo(array $t, string $visibility = 'PRIVATE'): Matter
    {
        return Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Processo '.self::uid(), 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => $visibility]);
    }

    private function criar(array $t, string $column, string $id): Model
    {
        [$model, $field] = explode('.', $column);
        $data = [$field => str_ends_with($field, 'Ids') ? [$id] : $id] + $this->campos($t, $model);
        if ($model === 'MatterParty') {
            $data['matterId'] ??= $this->processo($t)->id;
            $data['contactId'] ??= $this->contato($t)->id;
            Matter::admin()->where('id', $data['matterId'])->update(['status' => 'CLOSED']);
        }
        if ($model === 'MonitoringTarget') {
            $data['targetKey'] = "matter:$id";
        }

        return ('App\\Models\\'.$model)::admin()->create(['tenantId' => $t['tenant']->id] + $data);
    }

    private function escritorio(): array
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(static fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));

        return $t;
    }

    public function test_mescla_leva_todas_as_colunas_de_contato(): void
    {
        $t = $this->escritorio();
        [$keep, $dup] = [$this->contato($t), $this->contato($t)];
        $rows = [];
        foreach (self::colunas()['Contact'] as $column) {
            $rows[$column] = $this->criar($t, $column, $dup->id);
        }
        $this->assertGreaterThan(15, count($rows));
        $t['client']->post('/contacts/merge', ['keepId' => $keep->id, 'mergeIds' => [$dup->id]])->assertOk();
        $left = array_filter($rows, static fn (Model $row, string $column) => (array) $row->fresh()?->{explode('.', $column)[1]} !== [$keep->id], ARRAY_FILTER_USE_BOTH);
        $this->assertSame([], array_keys($left), 'A mescla deixou vínculo para trás');
    }

    public function test_expurgo_do_contato_nao_solta_vinculo(): void
    {
        $t = $this->escritorio();
        $cases = [];
        foreach (self::colunas()['Contact'] as $column) {
            $contact = $this->contato($t, ['deletedAt' => Carbon::now()->subDays(40)]);
            $cases[$column] = [$contact, $this->criar($t, $column, $contact->id)];
        }
        app(TrashService::class)->purge(Carbon::now(), $t['tenant']->id);
        $gone = [];
        foreach ($cases as $column => [$contact, $row]) {
            $row = $row->fresh();
            if (in_array($column, self::SAEM_COM_O_CONTATO, true)) {
                $this->assertNull($row, "$column sai com o contato");
                $this->assertNull($contact->fresh(), "$column não segura o contato");
            } elseif ($contact->fresh() === null || (array) $row?->{explode('.', $column)[1]} !== [$contact->id]) {
                $gone[] = $column;
            }
        }
        $this->assertSame([], $gone, 'O contato saiu de vez e o registro perdeu de quem é');
    }

    /** O registro não ficou visível a quem não via o processo restrito: segue preso a ele, restrito ou na lixeira. */
    private static function protegido(?Model $row, string $field, string $matterId): bool
    {
        return $row === null || $row->{$field} === $matterId || ($row->restrictedMatterId ?? null) === $matterId || ($row->deletedAt ?? null) !== null;
    }

    public function test_excluir_restaurar_e_expurgar_processo_restrito_nao_solta_vinculo(): void
    {
        $t = $this->escritorio();
        $loose = $lost = [];
        $purge = [];
        foreach (self::colunas()['Matter'] as $column) {
            $field = explode('.', $column)[1];
            $matter = $this->processo($t);
            $row = $this->criar($t, $column, $matter->id);
            if (in_array($column, self::IMPEDE_A_EXCLUSAO, true)) {
                $t['client']->del("/matters/{$matter->id}")->assertStatus(409);

                continue;
            }
            $t['client']->del("/matters/{$matter->id}")->assertStatus(204);
            if (! in_array($column, self::SOLTOS_DE_PROPOSITO, true) && ! self::protegido($row->fresh(), $field, $matter->id)) {
                $loose[] = "$column na exclusão";
            }
            $t['client']->post("/trash/MATTER/{$matter->id}/restore")->assertOk();
            if (! in_array($column, self::NAO_VOLTA, true) && $row->fresh()?->{$field} !== $matter->id && $field !== 'restrictedMatterId') {
                $lost[] = $column;
            }
            $t['client']->del("/matters/{$matter->id}")->assertStatus(204);
            Matter::admin()->where('id', $matter->id)->update(['deletedAt' => Carbon::now()->subDays(40)]);
            $purge[$column] = [$matter, $row];
        }
        $this->assertSame([], $lost, 'A restauração não reatou o vínculo');
        app(TrashService::class)->purge(Carbon::now(), $t['tenant']->id);
        foreach ($purge as $column => [$matter, $row]) {
            if (! in_array($column, self::SOLTOS_DE_PROPOSITO, true) && ! self::protegido($row->fresh(), explode('.', $column)[1], $matter->id)) {
                $loose[] = "$column no expurgo";
            }
        }
        $this->assertSame([], $loose, 'Item de processo restrito ficou solto, visível a todo o escritório');
    }

    public function test_excluir_restaurar_e_expurgar_atendimento_de_processo_restrito_nao_solta_vinculo(): void
    {
        $t = $this->escritorio();
        $matter = $this->processo($t);
        $purge = $lost = $loose = [];
        foreach (self::colunas()['Consultation'] as $column) {
            $consultation = Consultation::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id] + $this->campos($t, 'Consultation'));
            $row = $this->criar($t, $column, $consultation->id);
            $t['client']->del("/consultations/{$consultation->id}")->assertStatus(204);
            $t['client']->post("/trash/CONSULTATION/{$consultation->id}/restore")->assertOk();
            if ($row->fresh()?->{explode('.', $column)[1]} !== $consultation->id) {
                $lost[] = $column;
            }
            Consultation::admin()->where('id', $consultation->id)->update(['deletedAt' => Carbon::now()->subDays(40)]);
            $purge[$column] = [$consultation, $row];
        }
        $this->assertSame([], $lost, 'A restauração não reatou o vínculo');
        app(TrashService::class)->purge(Carbon::now(), $t['tenant']->id);
        foreach ($purge as $column => [$consultation, $row]) {
            $row = $row->fresh();
            $held = $row === null || $row->{explode('.', $column)[1]} === $consultation->id || ($row->restrictedMatterId ?? null) === $matter->id;
            if (! $held && ! in_array($column, self::SOLTOS_DE_PROPOSITO, true)) {
                $loose[] = $column;
            }
        }
        $this->assertSame([], $loose, 'Item do atendimento restrito ficou solto, visível a todo o escritório');
    }
}
