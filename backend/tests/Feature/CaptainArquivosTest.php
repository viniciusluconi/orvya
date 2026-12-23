<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Core\Services\StorageService;
use App\Models\CaptainChatMessage;
use App\Modules\Captain\Office\OfficeChat;
use App\Modules\Captain\Office\OfficeCopilot;
use App\Modules\Captain\Office\OfficeDocuments;
use App\Modules\Documents\DocumentEngine;
use Illuminate\Support\Facades\Http;
use Tests\ApiClient;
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

    /** @param array<string, mixed> $input */
    private function refusalIn(ApiClient $client, string $chatId, array $input): string
    {
        $this->propose($client, [['salvar_documento', $input]], $chatId);

        return (string) end($this->llm->toolResults)['result']['erro'];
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
