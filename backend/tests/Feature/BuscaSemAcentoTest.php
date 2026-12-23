<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\Activity;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\Document;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Normalizer;
use Tests\TestCase;

/** Quem digita sem acento (ou em maiúsculas) acha o mesmo que quem digita com acento, em todas as listas. */
class BuscaSemAcentoTest extends TestCase
{
    /** @return array{0: array<string, mixed>, 1: Matter} */
    private function matter(array $extra = [], string $party = 'João Conceição'): array
    {
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'x', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $party, 'createdById' => $t['user']->id]);
        MatterParty::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'contactId' => $contact->id]);

        return [$t, $matter->refresh()];
    }

    public function test_processos_por_titulo_classe_juizo_assunto_e_parte(): void
    {
        [$t, $matter] = $this->matter(['actionType' => 'Execução de Título Extrajudicial', 'courtDivision' => '3ª Vara Cível de Maringá', 'subject' => 'Cédula de crédito bancário']);
        foreach (['execucao de titulo', 'EXECUÇÃO', 'vara civel de maringa', 'cedula de credito', 'joao conceicao', 'Conceição'] as $term) {
            $this->assertSame([$matter->id], array_column($t['client']->post('/matters/search', ['q' => $term])->assertOk()->json('items'), 'id'), $term);
        }
        // Curinga digitado continua sendo texto.
        $this->assertSame(0, $t['client']->post('/matters/search', ['q' => '%_%'])->json('total'));
    }

    public function test_atendimentos_por_assunto_e_registro(): void
    {
        [$t] = $this->matter();
        $contact = Contact::admin()->where('tenantId', $t['tenant']->id)->value('id');
        $t['client']->post('/consultations', ['clientIds' => [$contact], 'subject' => 'Rescisão indireta', 'noteHtml' => '<p>Pediu demissão após assédio</p>'])->assertStatus(201);
        foreach (['rescisao', 'demissao apos', 'ASSÉDIO'] as $term) {
            $this->assertSame(1, $t['client']->get('/consultations?q='.rawurlencode($term))->assertOk()->json('total'), $term);
        }
    }

    public function test_andamentos_documentos_atividades_e_publicacoes(): void
    {
        [$t, $matter] = $this->matter();
        $base = ['tenantId' => $t['tenant']->id, 'matterId' => $matter->id];
        Movement::admin()->create($base + ['source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>Homologação do cálculo</p>']);
        Document::admin()->create($base + ['kind' => 'FILE', 'description' => 'Petição de impugnação', 'fileName' => 'peticao.pdf', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        Publication::admin()->create(['tenantId' => $t['tenant']->id, 'source' => 'IMPORT', 'status' => 'RECEIVED', 'content' => 'Intimação para réplica', 'journal' => 'Diário de Justiça', 'publishedAt' => Carbon::now()]);
        Activity::admin()->create($base + ['type' => 'TASK', 'title' => 'Preparar contrarrazões', 'dueDate' => Carbon::parse('2027-01-20'), 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $total = static fn (string $url) => $t['client']->get($url)->assertOk()->json('total');
        $this->assertSame(1, $total("/matters/{$matter->id}/movements?q=homologacao"));
        $this->assertSame(1, $total('/movements?q=calculo'));
        $this->assertSame(1, $total('/documents?q=peticao%20de%20impugnacao'));
        $this->assertSame(1, $total('/publications?q=intimacao%20para%20replica'));
        $this->assertSame(1, $total('/activities?q=contrarrazoes'));
    }

    /** Texto longo não tem índice: a condição precisa achar o mesmo que `textLike` sem tirar o acento de cada linha. */
    public function test_texto_longo_acha_o_mesmo_e_nao_tira_o_acento_linha_a_linha(): void
    {
        $text = '<p>EXECUÇÃO fiscal: art. 5º, § 2º (100% de R$ 1.500,00) [doc_1] – “Žofia Muñoz” D\'Ávila a|b c\\d ^x$ {2} é+</p>';
        $terms = [
            'execucao', 'Execução', 'execuçao FISCAL', "execuc\u{0327}a\u{0303}o", 'fiscal: art. 5º', '100%', '1.500,00', '1x500', '%', '_', 'doc_1', 'docx1', '[doc', '(100%', 'fiscal.*art', 'zofia', 'Žofia',
            'munoz', '"zofia', "d'avila", 'd’avila', '- “', 'a|b', 'a|z', 'c\\d', '^x$', '{2}', 'e+', 'e+</p>', '***:exec', '(?i)exec', '\\y', 'fiscal  art', 'inexistente',
        ];
        $found = 0;
        foreach ($terms as $term) {
            $expected = Db::app()->selectOne('SELECT '.Db::textLike('t').' AS ok FROM (SELECT ?::text AS t) x', ['%'.Db::likeEscape(Normalizer::normalize($term)).'%', $text])->ok;
            [$sql, $bindings] = Db::longTextLike('t', $term);
            $this->assertSame($expected, Db::app()->selectOne("SELECT $sql AS ok FROM (SELECT ?::text AS t) x", [...$bindings, $text])->ok, $term);
            $found += $expected ? 1 : 0;
        }
        $this->assertSame(25, $found);

        [$t] = $this->matter();
        $queries = [];
        Database::listen(static function ($query) use (&$queries) {
            $queries[] = $query->sql;
        });
        $t['client']->get('/movements?q=calculo')->assertOk();
        $t['client']->get('/publications?q=calculo')->assertOk();
        $this->assertNotEmpty($queries);
        $this->assertSame([], preg_grep('/f_unaccent\(lower\("(contentHtml|content)"\)\)/', $queries));
    }

    public function test_faturas_honorarios_calculos_membros_e_super_admin(): void
    {
        $name = 'Advocacia Fundação Itaú '.self::uid();
        $t = $this->createTenantWithOwner(['name' => $name]);
        $tenantId = $t['tenant']->id;
        $client = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'COMPANY', 'name' => 'Indústria Pão de Açúcar', 'createdById' => $t['user']->id]);
        Bill::admin()->create(['tenantId' => $tenantId, 'number' => 7, 'clientId' => $client->id, 'issueDate' => Carbon::now(), 'dueDate' => Carbon::now(), 'grossValue' => '10', 'taxes' => [], 'netValue' => '10', 'status' => 'OPEN']);
        Honorary::admin()->create(['tenantId' => $tenantId, 'kind' => 'FIXED', 'description' => 'Sustentação oral', 'value' => '100.00', 'clientId' => $client->id, 'responsibleId' => $t['user']->id]);
        DebtCalculation::admin()->create(['tenantId' => $tenantId, 'description' => 'Condomínio em atraso', 'createdById' => $t['user']->id, 'updateDate' => '2026-11-01', 'indexCode' => 'NONE', 'interestRule' => ['kind' => 'NONE'], 'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE']]);
        User::admin()->where('id', $t['user']->id)->update(['name' => 'Antônio Araújo']);
        foreach (['/financial/bills?q=industria%20pao%20de%20acucar', '/honoraries?q=sustentacao', '/calculations?q=condominio', '/office/members?q=antonio%20araujo'] as $url) {
            $res = $t['client']->get($url)->assertOk()->json();
            $this->assertSame(1, count($res['items'] ?? $res), $url);
        }
        $found = Tenant::admin()->whereRaw(Db::textLike('name'), ['%'.str_replace(['Fundação', 'Itaú'], ['fundacao', 'ITAU'], $name).'%'])->pluck('id')->all();
        $this->assertSame([$tenantId], $found);
    }
}
