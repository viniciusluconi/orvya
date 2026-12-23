<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\CaptainContactInsight;
use App\Models\Comment;
use App\Models\Contact;
use App\Models\ContactNotification;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\OdsignEnvelope;
use App\Models\RgpsCalculation;
use App\Models\StakeholderRole;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Mescla de contatos: nada do que apontava para os mesclados se perde. */
class ContactsMergeTest extends TestCase
{
    private function contact(array $t, string $name, array $extra = []): Contact
    {
        return Contact::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id]);
    }

    private function matter(array $t): Matter
    {
        return Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Processo '.self::uid(), 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
    }

    private function party(array $t, Matter $m, Contact $c, array $extra = []): MatterParty
    {
        return MatterParty::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'contactId' => $c->id]);
    }

    private function merge(array $t, Contact $keep, array $others, array $choices = []): array
    {
        return $t['client']->post('/contacts/merge', ['keepId' => $keep->id, 'mergeIds' => array_map(static fn ($c) => $c->id, $others), 'fieldChoices' => (object) $choices])->assertOk()->json();
    }

    public function test_comentarios_calculo_previdenciario_envelope_e_resumo_seguem_o_mantido(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        [$keep, $dup, $older] = [$this->contact($t, 'José da Silva'), $this->contact($t, 'Jose da Silva'), $this->contact($t, 'J. Silva')];
        $comment = Comment::admin()->create(['tenantId' => $tenantId, 'contactId' => $dup->id, 'authorId' => $u, 'text' => 'Prefere ligação à tarde', 'mentions' => []]);
        $calc = RgpsCalculation::admin()->create(['tenantId' => $tenantId, 'contactId' => $dup->id, 'createdById' => $u, 'kind' => 'BENEFICIOS']);
        $envelope = OdsignEnvelope::admin()->create(['tenantId' => $tenantId, 'odsignId' => self::uid(), 'subject' => 'Procuração', 'status' => 'completed', 'contactId' => $dup->id]);
        $colleague = $this->addMember($tenantId, 'COORDINATOR')['user']->id;
        $insight = static fn (Contact $c, string $userId, string $topic) => CaptainContactInsight::admin()->create(['tenantId' => $tenantId, 'contactId' => $c->id, 'userId' => $userId, 'result' => ['topics' => [$topic]], 'notes' => []]);
        $insight($older, $u, 'antigo');
        CaptainContactInsight::admin()->where('contactId', $older->id)->toBase()->update(['updatedAt' => Carbon::now()->subDay()]);
        $insight($dup, $u, 'recente');
        $mine = $insight($keep, $colleague, 'do mantido');
        $insight($dup, $colleague, 'descartado');

        $moved = $this->merge($t, $keep, [$dup, $older])['moved'];

        $this->assertSame([$keep->id, $keep->id, $keep->id], [Comment::admin()->findOrFail($comment->id)->contactId, RgpsCalculation::admin()->findOrFail($calc->id)->contactId, OdsignEnvelope::admin()->findOrFail($envelope->id)->contactId]);
        $this->assertSame([1, 1, 1], [$moved['comments'], $moved['calculations'], $moved['envelopes']]);
        $this->assertSame(['Prefere ligação à tarde'], array_column($t['client']->get("/comments?entity=CONTACT&id={$keep->id}")->assertOk()->json(), 'text'));
        $insights = CaptainContactInsight::admin()->where('tenantId', $tenantId)->get();
        $this->assertSame([$keep->id], $insights->pluck('contactId')->unique()->values()->all());
        $this->assertSame(['recente'], $insights->firstWhere('userId', $u)->result['topics']);
        $this->assertSame($mine->id, $insights->firstWhere('userId', $colleague)->id);
    }

    public function test_dois_contatos_no_mesmo_processo_nao_perdem_qualificacao_polo_nem_cliente(): void
    {
        $t = $this->createTenantWithOwner();
        $role = static fn (string $name) => StakeholderRole::admin()->create(['tenantId' => $t['tenant']->id, 'name' => $name])->id;
        [$autor, $reu] = [$role('Autor'), $role('Réu')];
        [$keep, $dup, $third] = [$this->contact($t, 'José da Silva'), $this->contact($t, 'Jose da Silva', ['isClient' => true]), $this->contact($t, 'J. Silva')];
        // No processo importado o mantido entrou sem qualificação; a qualificação e a marca de cliente estão no repetido.
        $same = $this->matter($t);
        $this->party($t, $same, $keep);
        $this->party($t, $same, $dup, ['roleId' => $autor, 'pole' => 'ACTIVE', 'isClient' => true, 'isMainClient' => true]);
        // Só os repetidos no processo: viram uma parte só.
        $others = $this->matter($t);
        $this->party($t, $others, $dup, ['roleId' => $reu, 'pole' => 'PASSIVE']);
        $this->party($t, $others, $third, ['roleId' => $reu, 'pole' => 'PASSIVE', 'isClient' => true, 'isMainClient' => true]);
        // Qualificações diferentes (autor e reconvindo): as duas ficam.
        $both = $this->matter($t);
        $this->party($t, $both, $keep, ['roleId' => $autor, 'pole' => 'ACTIVE']);
        $this->party($t, $both, $dup, ['roleId' => $reu, 'pole' => 'PASSIVE', 'isClient' => true]);

        $r = $this->merge($t, $keep, [$dup, $third]);

        $parties = static fn (Matter $m) => MatterParty::admin()->where('matterId', $m->id)->orderBy('pole')->get()
            ->map(static fn ($p) => [$p->contactId, $p->roleId, $p->pole, $p->isClient, $p->isMainClient])->all();
        $this->assertSame([[$keep->id, $autor, 'ACTIVE', true, true]], $parties($same));
        $this->assertSame([[$keep->id, $reu, 'PASSIVE', true, true]], $parties($others));
        $this->assertSame([[$keep->id, $autor, 'ACTIVE', false, false], [$keep->id, $reu, 'PASSIVE', true, false]], $parties($both));
        $this->assertTrue($r['contact']['isClient'], 'O contato que é cliente num processo continua cliente');
    }

    public function test_documentos_se_somam_e_a_escolha_vale_para_o_cpf(): void
    {
        $t = $this->createTenantWithOwner();
        $new = fn () => [
            // A ficha salva pela tela guarda os documentos vazios como nulos.
            $this->contact($t, 'José da Silva', ['documents' => ['cpf' => null, 'cnpj' => null, 'rg' => ['number' => '11.111.111-1', 'issuer' => null], 'cnh' => ['number' => null]]]),
            $this->contact($t, 'Jose da Silva', ['documents' => ['cpf' => '52998224725', 'rg' => ['number' => '22.222.222-2'], 'cnh' => ['number' => '123']], 'isDeceased' => true, 'deathDate' => '2026-01-10']),
        ];
        [$keep, $dup] = $new();
        $c = $this->merge($t, $keep, [$dup])['contact'];
        $this->assertSame(['52998224725', '11.111.111-1', '123'], [$c['documents']['cpf'] ?? null, $c['documents']['rg']['number'], $c['documents']['cnh']['number']]);
        $this->assertTrue($c['isDeceased'], 'A data do óbito não vem sem a marca');

        [$keep, $dup] = $new();
        $c = $this->merge($t, $keep, [$dup], ['documents' => $dup->id, 'name' => $dup->id])['contact'];
        $this->assertSame(['José da Silva', 'Jose da Silva'], AuditLog::admin()->where('action', 'contact.merge')->where('entityId', $keep->id)->firstOrFail()->before['names']);
        $this->assertSame(['52998224725', '22.222.222-2'], [$c['documents']['cpf'], $c['documents']['rg']['number']]);

        // Escolheu a ficha sem CPF: o CPF sai, o resto se soma.
        [$keep, $dup] = $new();
        $c = $this->merge($t, $keep, [$dup], ['documents' => $keep->id])['contact'];
        $this->assertSame([null, '123'], [$c['documents']['cpf'] ?? null, $c['documents']['cnh']['number']]);
    }

    public function test_sem_escolha_cpf_e_cnpj_valem_como_um_campo_so(): void
    {
        $t = $this->createTenantWithOwner();
        $company = fn (string $name, array $documents) => $this->contact($t, $name, ['kind' => 'COMPANY', 'documents' => $documents]);
        $taxIds = fn (array $documents) => [$documents['cpf'] ?? null, $documents['cnpj'] ?? null];

        // Empresa e sócio: a tela mostra o CNPJ do mantido como escolhido, e o CPF do outro não entra na empresa.
        $keep = $company('Silva Construções', ['cpf' => null, 'cnpj' => '11222333000181']);
        $documents = $this->merge($t, $keep, [$this->contact($t, 'José da Silva', ['documents' => ['cpf' => '52998224725', 'rg' => ['number' => '22.222.222-2']]])])['contact']['documents'];
        $this->assertSame([null, '11222333000181'], $taxIds($documents));
        $this->assertSame('22.222.222-2', $documents['rg']['number'], 'Os demais documentos seguem somados');

        $keep = $this->contact($t, 'José da Silva', ['documents' => ['cpf' => '52998224725']]);
        $documents = $this->merge($t, $keep, [$company('Silva Construções', ['cnpj' => '11222333000181'])])['contact']['documents'];
        $this->assertSame(['52998224725', null], $taxIds($documents));

        // Mantido sem nenhum dos dois: vale o primeiro que tem.
        $keep = $company('Silva Construções', ['cpf' => null, 'cnpj' => null]);
        $documents = $this->merge($t, $keep, [$this->contact($t, 'Silva'), $company('Silva Construcoes', ['cnpj' => '11222333000181']), $this->contact($t, 'José da Silva', ['documents' => ['cpf' => '52998224725']])])['contact']['documents'];
        $this->assertSame([null, '11222333000181'], $taxIds($documents));
    }

    public function test_avisos_iguais_viram_um_so_e_o_descadastro_vale(): void
    {
        $t = $this->createTenantWithOwner();
        [$keep, $dup] = [$this->contact($t, 'José da Silva'), $this->contact($t, 'Jose da Silva')];
        $notify = static fn (Contact $c, string $type, array $extra = []) => ContactNotification::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'contactId' => $c->id, 'type' => $type, 'email' => 'jose@exemplo.com.br']);
        $sent = Carbon::parse('2026-12-20T10:30:00Z');
        $notify($keep, 'MOVEMENTS');
        $notify($dup, 'MOVEMENTS', ['lastSentAt' => $sent]);
        $notify($keep, 'BILLS');
        $notify($dup, 'BILLS', ['isActive' => false]);
        $notify($dup, 'HEARINGS');

        $this->assertSame(3, $this->merge($t, $keep, [$dup])['moved']['notifications']);

        $rows = ContactNotification::admin()->where('tenantId', $t['tenant']->id)->orderBy('type')->get();
        $this->assertSame([[$keep->id, 'BILLS', false], [$keep->id, 'HEARINGS', true], [$keep->id, 'MOVEMENTS', true]], $rows->map(static fn ($n) => [$n->contactId, $n->type, $n->isActive])->all());
        $this->assertTrue($rows[2]->lastSentAt->equalTo($sent));
    }
}
