<?php

namespace Tests\Feature;

use App\Core\Services\StorageService;
use App\Models\FinancialEntry;
use App\Modules\DocEditor\DocEditorJwt;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Facades\Http;
use Tests\ApiClient;
use Tests\TestCase;

/** Anexo do lançamento aberto e editado pela identidade: a lista pode ter mudado desde que a tela foi carregada. */
class LancamentosAnexosTest extends TestCase
{
    use FinancialFixtures;

    /** @return array{0: ApiClient, 1: string, 2: list<array<string, mixed>>} */
    private function comAnexos(array $files): array
    {
        $o = $this->office();
        $id = $o['client']->post('/financial/entries', ['direction' => 'OUT', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id, 'description' => 'Anexos', 'value' => '10', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'accountId' => $o['defaultAccount']['id']])->json('id');
        $list = [];
        foreach ($files as $name => $body) {
            $list = $o['client']->upload("/financial/entries/$id/attachments", 'files', $body, $name)->assertStatus(201)->json('attachments');
        }

        return [$o['client'], $id, $list];
    }

    public function test_abre_o_anexo_escolhido_mesmo_com_a_lista_desatualizada(): void
    {
        [$c, $id, $list] = $this->comAnexos(['primeiro.txt' => 'um', 'segundo.txt' => 'dois', 'terceiro.txt' => 'três']);
        $path = "/financial/entries/$id/attachments";
        $c->del("$path/{$list[0]['id']}")->assertOk();
        // A tela antiga ainda mostra "segundo.txt" na posição 1, que agora é do terceiro.
        $this->assertSame('dois', $c->get("$path/{$list[1]['id']}")->assertOk()->streamedContent());
        $c->get("$path/{$list[0]['id']}")->assertStatus(404);
        // Os apps antigos seguem abrindo pela posição.
        $this->assertSame('dois', $c->get("$path/0")->assertOk()->streamedContent());
        $c->get("$path/-1")->assertStatus(422);
        $this->office()['client']->get("$path/{$list[1]['id']}")->assertStatus(404);
    }

    public function test_editor_abre_e_grava_o_docx_escolhido(): void
    {
        config(['orvya.doc_editor.secret' => 'segredo-de-teste']);
        [$c, $id, $list] = $this->comAnexos(['a.docx' => "PK\x03\x04a", 'b.docx' => "PK\x03\x04b", 'c.docx' => "PK\x03\x04c"]);
        $path = "/financial/entries/$id/attachments";
        $c->del("$path/{$list[0]['id']}")->assertOk();
        $config = $c->post('/doc-editor/sessions', ['type' => 'entryAttachment', 'id' => $id, 'index' => 1, 'attachmentId' => $list[1]['id']])->assertOk();
        $config->assertJsonPath('config.document.title', 'b.docx');

        // Outra pessoa exclui um anexo durante a edição: os salvamentos seguintes continuam no mesmo arquivo.
        $callback = parse_url($config->json('config.editorConfig.callbackUrl'), PHP_URL_PATH);
        $key = $config->json('key');
        $save = function (string $bytes) use ($callback, $key) {
            Http::fake(['*' => Http::response($bytes)]);
            $token = DocEditorJwt::encode(['status' => 6, 'key' => $key, 'url' => 'http://onlyoffice/cache/files/x/output.docx'], 'segredo-de-teste');
            $this->postJson($callback, ['token' => $token])->assertOk()->assertJsonPath('error', 0);
        };
        $extra = $c->upload($path, 'files', 'x', 'z.txt')->json('attachments');
        $c->del("$path/{$extra[1]['id']}")->assertOk();
        $save("PK\x03\x04b1");
        $contents = fn () => array_map(fn (string $k) => stream_get_contents(app(StorageService::class)->get($k)['body']->detach()), FinancialEntry::admin()->find($id)->attachmentKeys);
        $this->assertSame(["PK\x03\x04b1", 'x'], $contents());
        Http::swap(new Factory);
        $save("PK\x03\x04b2");
        $this->assertSame(["PK\x03\x04b2", 'x'], $contents());
    }

    /** O visualizador guarda a identidade da abertura, e cada gravação do editor troca o arquivo por outro. */
    public function test_visualizador_segue_o_docx_depois_de_concluir_a_edicao(): void
    {
        config(['orvya.doc_editor.secret' => 'segredo-de-teste']);
        [$c, $id, $list] = $this->comAnexos(['a.docx' => "PK\x03\x04a", 'b.docx' => "PK\x03\x04b"]);
        $path = "/financial/entries/$id/attachments";
        $viewer = "$path/{$list[1]['id']}";
        $target = ['type' => 'entryAttachment', 'id' => $id, 'index' => 1, 'attachmentId' => $list[1]['id']];
        foreach (['primeira', 'segunda'] as $text) {
            // Editar de novo no mesmo visualizador, sem fechar.
            $session = $c->post('/doc-editor/sessions', $target)->assertOk()->assertJsonPath('config.document.title', 'b.docx')->json();
            Http::swap(new Factory);
            Http::fake(['*' => Http::response("PK\x03\x04$text")]);
            $token = DocEditorJwt::encode(['status' => 6, 'key' => $session['key'], 'url' => 'http://onlyoffice/cache/files/x/output.docx'], 'segredo-de-teste');
            $this->postJson(parse_url($session['config']['editorConfig']['callbackUrl'], PHP_URL_PATH), ['token' => $token])->assertOk()->assertJsonPath('error', 0);
            $this->assertSame("PK\x03\x04$text", $c->get($viewer)->assertOk()->streamedContent());
        }
        // Segue o anexo mesmo com a lista mudada, e nunca abre o vizinho nem o de outro escritório.
        $c->del("$path/{$list[0]['id']}")->assertOk();
        $this->assertSame("PK\x03\x04segunda", $c->get($viewer)->assertOk()->streamedContent());
        $c->get("$path/{$list[0]['id']}")->assertStatus(404);
        $this->office()['client']->get($viewer)->assertStatus(404);
        // Excluir pela lista antiga continua recusado: a pessoa não viu a versão editada.
        $c->del($viewer)->assertStatus(404);
        $c->del("$path/{$c->get("/financial/entries/$id")->json('attachments.0.id')}")->assertOk();
        $c->get($viewer)->assertStatus(404);
    }
}
