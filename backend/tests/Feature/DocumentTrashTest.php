<?php

namespace Tests\Feature;

use App\Core\Services\StorageService;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\OdsignEnvelope;
use App\Models\Tenant;
use App\Modules\Trash\TrashService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Tests\ApiClient;
use Tests\TestCase;

/** Documento excluído: 30 dias na lixeira, com restauração; depois, o registro e o arquivo saem de vez. */
class DocumentTrashTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        app(StorageService::class)->ensureBucket();
    }

    private function upload(ApiClient $c, string $name, array $fields = []): Document
    {
        return Document::admin()->find($c->upload('/documents', 'file', "conteúdo de $name", "$name.txt", ['description' => $name] + $fields)->assertCreated()->json('0.id'));
    }

    private function used(string $tenantId): int
    {
        return (int) Tenant::admin()->where('id', $tenantId)->value('storageUsedBytes');
    }

    /** Marca como excluído há `$days` dias, a contar de `$now`. */
    private static function age(Document $d, Carbon $now, int $days): void
    {
        Document::admin()->where('id', $d->id)->update(['deletedAt' => $now->copy()->subDays($days)]);
    }

    public function test_documento_excluido_vai_para_a_lixeira_e_volta(): void
    {
        ['client' => $c, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $doc = $this->upload($c, 'Procuração');
        $used = $this->used($tenant->id);
        $c->del("/documents/{$doc->id}")->assertNoContent();
        $this->assertSame($used - $doc->sizeBytes, $this->used($tenant->id));

        $item = $c->get('/trash?type=DOCUMENT')->assertOk()->json('0');
        $this->assertSame([$doc->id, 'DOCUMENT', 'Procuração', 'Procuração.txt', $user->name], [$item['id'], $item['type'], $item['title'], $item['subtitle'], $item['deletedByName']]);
        $this->assertSame(1, $c->get('/trash?type=DOCUMENT&limit=20')->assertOk()->json('total'));

        $c->post("/trash/DOCUMENT/{$doc->id}/restore")->assertOk();
        $this->assertSame('conteúdo de Procuração', $c->get("/documents/{$doc->id}/download")->assertOk()->streamedContent());
        $this->assertSame($used, $this->used($tenant->id));
        $this->assertSame([], $c->get('/trash?type=DOCUMENT')->json());
        // Restaurar duas vezes não conta o espaço em dobro.
        $c->post("/trash/DOCUMENT/{$doc->id}/restore")->assertNotFound();
        $this->assertSame($used, $this->used($tenant->id));
    }

    /** Restaura quem podia excluir: quem criou, o responsável ou quem edita o que é dos outros; e só o que a pessoa vê. */
    public function test_lixeira_de_documentos_segue_quem_pode_excluir_e_ver(): void
    {
        ['client' => $c, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $member = $this->addMember($tenant->id, 'COLLABORATOR');
        $private = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Reservado', 'visibility' => 'PRIVATE', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $own = $this->upload($member['client'], 'Do colaborador');
        $assigned = $this->upload($c, 'Sob responsabilidade dele', ['responsibleId' => $member['user']->id]);
        $others = $this->upload($c, 'De outra pessoa');
        $hidden = $this->upload($c, 'De processo reservado', ['matterId' => $private->id, 'responsibleId' => $member['user']->id]);
        foreach ([$own, $assigned, $others, $hidden] as $d) {
            $c->del("/documents/{$d->id}")->assertNoContent();
        }
        $this->assertEqualsCanonicalizing([$own->id, $assigned->id], array_column($member['client']->get('/trash?type=DOCUMENT')->assertOk()->json(), 'id'));
        $member['client']->post("/trash/DOCUMENT/{$others->id}/restore")->assertNotFound();
        $member['client']->post("/trash/DOCUMENT/{$hidden->id}/restore")->assertNotFound();
        $this->assertCount(4, $c->get('/trash?type=DOCUMENT')->json());
        ['client' => $foreign] = $this->createTenantWithOwner();
        $this->assertSame([], $foreign->get('/trash?type=DOCUMENT')->json());
    }

    public function test_depois_de_30_dias_o_arquivo_sai_do_armazenamento(): void
    {
        ['client' => $c, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $now = Carbon::parse(TrashService::DOCUMENTS_SINCE)->addDays(60);
        [$old, $recent, $live, $slip, $signed] = array_map(fn ($n) => $this->upload($c, $n), ['Antigo', 'Recente', 'Ativo', 'Boleto', 'Assinado']);
        Document::admin()->where('id', $slip->id)->update(['sourceKey' => 'boleto:asaas:'.self::uid()]);
        OdsignEnvelope::admin()->create(['tenantId' => $tenant->id, 'odsignId' => self::uid(), 'subject' => 'Contrato', 'status' => 'completed', 'createdById' => $user->id, 'signedDocumentId' => $signed->id]);
        foreach ([$old, $slip, $signed] as $d) {
            self::age($d, $now, 31);
        }
        self::age($recent, $now, 29);
        $result = app(TrashService::class)->purge($now, $tenant->id);
        $this->assertSame(3, $result['purged']);

        $storage = app(StorageService::class);
        $this->assertSame([null, null, null], [$storage->size($old->storageKey), $storage->size($slip->storageKey), $storage->size($signed->storageKey)]);
        $this->assertNotNull($storage->size($recent->storageKey));
        $this->assertNotNull($storage->size($live->storageKey));
        $this->assertNull(Document::admin()->find($old->id));
        // O boleto e o contrato assinado não podem ser guardados de novo: fica só a marca, sem o arquivo.
        $this->assertNull(Document::admin()->findOrFail($slip->id)->storageKey);
        $this->assertNull(Document::admin()->findOrFail($signed->id)->storageKey);
        $this->assertSame(0, app(TrashService::class)->purge($now, $tenant->id)['purged']);
    }

    public function test_falha_no_armazenamento_deixa_o_documento_para_a_proxima_rodada(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $now = Carbon::parse(TrashService::DOCUMENTS_SINCE)->addDays(60);
        $doc = $this->upload($c, 'Antigo');
        self::age($doc, $now, 31);
        $this->partialMock(StorageService::class, static fn ($m) => $m->shouldReceive('remove')->andThrow(new \RuntimeException('armazenamento fora do ar')));
        $this->app->forgetInstance(TrashService::class);
        $this->assertSame(0, app(TrashService::class)->purge($now, $tenant->id)['purged']);
        $this->assertSame($doc->storageKey, Document::admin()->findOrFail($doc->id)->storageKey);
    }

    /** A data de "apagado de vez" só aparece para o que a rotina de fato apaga nesse dia. */
    public function test_data_de_saida_so_para_o_que_a_rotina_apaga(): void
    {
        $since = Carbon::parse(TrashService::DOCUMENTS_SINCE);
        Carbon::setTestNow($since->copy()->addDays(2));
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        [$before, $after] = [$this->upload($c, 'Anterior'), $this->upload($c, 'Posterior')];
        Document::admin()->where('id', $before->id)->update(['deletedAt' => $since->copy()->subDays(13)]);
        Document::admin()->where('id', $after->id)->update(['deletedAt' => $since->copy()->addDay()]);
        $items = array_column($c->get('/trash?type=DOCUMENT')->assertOk()->json(), 'purgeAt', 'id');
        $this->assertNull($items[$before->id]);
        $this->assertSame($since->copy()->addDays(31)->format('Y-m-d\TH:i:s.v\Z'), $items[$after->id]);

        $this->assertSame(1, app(TrashService::class)->purge($since->copy()->addDays(32), $tenant->id)['purged']);
        $this->assertNotNull(Document::admin()->find($before->id));
        // Os outros tipos não têm marco: a rotina sempre apagou.
        $contact = $c->post('/contacts', ['kind' => 'PERSON', 'name' => 'Contato antigo'])->assertCreated()->json('id');
        Contact::admin()->where('id', $contact)->update(['deletedAt' => $since->copy()->subDays(13)]);
        $this->assertNotNull($c->get('/trash?type=CONTACT')->json('0.purgeAt'));
    }

    /** O que foi excluído antes de existir a lixeira de documentos só sai pelo comando, que por padrão apenas conta. */
    public function test_acumulado_anterior_so_sai_pelo_comando(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $doc = $this->upload($c, 'Muito antigo');
        Document::admin()->where('id', $doc->id)->update(['deletedAt' => Carbon::parse(TrashService::DOCUMENTS_SINCE)->subDays(45)]);
        $now = Carbon::parse(TrashService::DOCUMENTS_SINCE)->addDays(60);
        $this->assertSame(0, app(TrashService::class)->purge($now, $tenant->id)['purged']);

        Carbon::setTestNow($now);
        Artisan::call('orvya:expurgar-documentos-excluidos', ['--escritorio' => $tenant->id]);
        $this->assertStringContainsString('1 documento', Artisan::output());
        $this->assertNotNull(Document::admin()->find($doc->id));
        Artisan::call('orvya:expurgar-documentos-excluidos', ['--escritorio' => $tenant->id, '--executar' => true]);
        $this->assertNotNull(Document::admin()->find($doc->id));
        Artisan::call('orvya:expurgar-documentos-excluidos', ['--escritorio' => $tenant->id, '--executar' => true, '--confirmar' => 'EXPURGAR']);
        $this->assertNull(Document::admin()->find($doc->id));
        $this->assertNull(app(StorageService::class)->size($doc->storageKey));
    }
}
