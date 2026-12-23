<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Core\Services\StorageService;
use App\Models\CaptainChatMessage;
use App\Models\Matter;
use App\Modules\Captain\Office\OfficeChat;
use App\Modules\Captain\Office\OfficeCopilot;
use App\Modules\Captain\Office\OfficeDocuments;
use App\Modules\Documents\DocumentEngine;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;
use ZipArchive;

/** Arquivos que o Assistente gera na conversa: guardados enquanto ela os cita e salvos nos documentos só com o OK da pessoa. */
class CaptainArquivosTest extends TestCase
{
    use CaptainCartoes;

    protected function setUp(): void
    {
        parent::setUp();
        $this->startCaptain();
        // O serviço de documentos não faz parte do que se confere aqui.
        Http::fake(['*/v1/documents/piece' => Http::response(['docxBase64' => base64_encode(self::docx('Notificação')), 'warnings' => []])]);
        $this->mock(DocumentEngine::class)->shouldReceive('docxToPdf')->andReturn("%PDF-1.7\n%%EOF");
    }

    protected function tearDown(): void
    {
        OfficeChat::$aborted = null;
        $this->stopCaptain();
        parent::tearDown();
    }

    private static function docx(string $text): string
    {
        $path = (string) tempnam(sys_get_temp_dir(), 'docx');
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::OVERWRITE);
        $zip->addFromString('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>'.$text.'</w:t></w:r></w:p></w:body></w:document>');
        $zip->close();
        $bytes = (string) file_get_contents($path);
        unlink($path);

        return $bytes;
    }

    /** @param array<string, mixed> $extra */
    private static function piece(array $extra = []): array
    {
        return ['gerar_documento', $extra + ['titulo' => 'Notificação', 'formato' => 'PDF_E_DOCX', 'conteudo' => "@TITULO: NOTIFICAÇÃO\nPrezado Senhor,"]];
    }

    /** @return list<string> */
    private static function keys(string $chatId): array
    {
        return CaptainChatMessage::admin()->where('chatId', $chatId)->pluck('proposals')->flatMap(OfficeDocuments::keys(...))->all();
    }

    private static function stored(string $key): bool
    {
        try {
            return app(StorageService::class)->getBuffer($key) !== '';
        } catch (\Throwable) {
            return false;
        }
    }

    public function test_refazer_a_resposta_apaga_os_arquivos_da_anterior(): void
    {
        $t = $this->createTenantWithOwner();
        $chatId = $this->propose($t['client'], [self::piece()])['chatId'];
        $old = self::keys($chatId);
        $this->assertSame([true, true], array_map(self::stored(...), $old));

        $this->llm->script = [['tools' => [self::piece()], 'text' => 'Outra versão.']];
        $t['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'regenerate' => true])->assertOk()->streamedContent();
        $this->assertSame([false, false], array_map(self::stored(...), $old));
        $this->assertSame([true, true], array_map(self::stored(...), self::keys($chatId)));
    }

    public function test_refazer_uma_resposta_interrompida_mantem_o_que_ela_entregou(): void
    {
        $t = $this->createTenantWithOwner();
        $chatId = $this->propose($t['client'], [self::piece()])['chatId'];
        CaptainChatMessage::admin()->where('chatId', $chatId)->where('role', 'ASSISTANT')->update(['status' => 'STOPPED']);
        $old = self::keys($chatId);
        $this->llm->script = [['text' => 'Pronto.']];
        $t['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'regenerate' => true])->assertOk()->streamedContent();
        $this->assertSame($old, self::keys($chatId));
        $this->assertSame([true, true], array_map(self::stored(...), $old));
    }

    public function test_excluir_a_conversa_durante_a_continuacao_nao_deixa_arquivo(): void
    {
        $t = $this->createTenantWithOwner();
        $m = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'x', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $p = $this->propose($t['client'], [['editar_processo', ['id' => $m->id, 'assunto' => 'Cobrança']]]);
        $made = [];
        // A conversa sai enquanto o arquivo é gerado: antes de ele entrar na mensagem.
        $this->mock(DocumentEngine::class)->shouldReceive('docxToPdf')->andReturnUsing(function () use ($t, $p) {
            $t['client']->del("/captain/chats/{$p['chatId']}")->assertStatus(204);

            return "%PDF-1.7\n%%EOF";
        });
        $this->llm->script = [['tools' => [self::piece()], 'text' => 'Pronto.']];
        $body = (string) $t['client']->post("/captain/chat/messages/{$p['messageId']}/decide", ['decisions' => [['callId' => $p['cards'][0]['callId'], 'approved' => true]]])->assertOk()->streamedContent();
        foreach (self::frames($body) as [$event, $data]) {
            foreach ($event === 'proposal' ? $data['proposal']['files'] : [] as $f) {
                $made[] = json_decode((string) base64_decode(strtr(explode('.', $f['id'])[0], '-_', '+/')), true)[0];
            }
        }
        $this->assertCount(2, $made);
        $this->assertSame([false, false], array_map(self::stored(...), $made));
    }

    public function test_word_grande_demais_e_recusado_sem_ir_para_a_memoria(): void
    {
        $this->assertSame('Contrato', OfficeCopilot::docxText(self::docx('Contrato')));
        $bytes = self::docx(str_repeat('a', 26 * 1024 * 1024));
        $this->assertLessThan(200_000, strlen($bytes));
        try {
            OfficeCopilot::docxText($bytes);
            $this->fail('Deveria ter recusado.');
        } catch (AppError $e) {
            $this->assertSame('DOCUMENT_TOO_LARGE', $e->errorCode);
        }
    }
}
