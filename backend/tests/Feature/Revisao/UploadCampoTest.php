<?php

namespace Tests\Feature\Revisao;

use Illuminate\Support\Str;
use Tests\ApiClient;
use Tests\Feature\FinancialFixtures;
use Tests\TestCase;

/**
 * Item 4b da revisão: arquivo num campo que a rota não espera. O multer do original (`FileInterceptor`,
 * `FilesInterceptor`, `FileFieldsInterceptor`) responde 400 "Unexpected field" antes do handler, e o envelope do
 * projeto o mostra como `BAD_REQUEST`; o porte ignorava o arquivo e respondia 422 ou seguia sem ele. As rotas com
 * `AnyFilesInterceptor` (documentos, despesas, atividades, modelos) aceitam qualquer campo, como no original.
 */
class UploadCampoTest extends TestCase
{
    use FinancialFixtures;

    /** @param list<array{0: string, 1: string, 2?: string, 3?: string}> $parts [campo, conteúdo, nome do arquivo, tipo] */
    private static function multipart(ApiClient $client, string $method, string $path, array $parts)
    {
        $boundary = 'rev'.self::uid();
        $out = '';
        foreach ($parts as $part) {
            $out .= "--$boundary\r\n";
            $out .= isset($part[2])
                ? "Content-Disposition: form-data; name=\"{$part[0]}\"; filename=\"{$part[2]}\"\r\nContent-Type: ".($part[3] ?? 'application/octet-stream')."\r\n\r\n"
                : "Content-Disposition: form-data; name=\"{$part[0]}\"\r\n\r\n";
            $out .= $part[1]."\r\n";
        }

        return $client->raw($method, $path, $out."--$boundary--\r\n", "multipart/form-data; boundary=$boundary");
    }

    private function assertUnexpected($response, string $route): void
    {
        $this->assertSame(400, $response->status(), $route.': '.$response->getContent());
        $this->assertSame('BAD_REQUEST', $response->json('error.code'), $route);
        $this->assertSame('Requisição inválida.', $response->json('error.message'), $route);
    }

    public function test_rotas_de_um_arquivo_recusam_outro_campo_e_um_segundo_arquivo(): void
    {
        $o = $this->createTenantWithOwner();
        $c = $o['client'];
        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
        foreach ([['POST', '/contacts/import'], ['POST', '/me/photo'], ['PUT', '/me/photo'], ['POST', '/office/certificates'], ['POST', '/financial/efi/'.Str::uuid().'/certificate']] as [$method, $path]) {
            $this->assertUnexpected(self::multipart($c, $method, $path, [['arquivo', $png, 'foto.png']]), "$method $path com outro campo");
            $this->assertUnexpected(self::multipart($c, $method, $path, [['file', $png, 'a.png'], ['file', $png, 'b.png']]), "$method $path com dois arquivos");
        }
        // O campo esperado continua funcionando, também como `file[]` (o cliente web manda assim os campos repetidos).
        self::multipart($c, 'POST', '/me/photo', [['file', $png, 'foto.png', 'image/png']])->assertOk();
        self::multipart($c, 'PUT', '/me/photo', [['file[]', $png, 'foto.png', 'image/png']])->assertOk();
        // Sem arquivo nenhum, a validação do handler segue como antes.
        $this->assertSame(422, self::multipart($c, 'POST', '/contacts/import', [['nome', 'x']])->status());
    }

    public function test_rotas_da_plataforma(): void
    {
        $sa = $this->createSuperAdmin();
        $this->assertUnexpected(self::multipart($sa['client'], 'POST', '/superadmin/economic-indexes/import', [['csv', "a;b\n", 'i.csv']]), 'economic-indexes/import');
        $this->assertUnexpected(self::multipart($sa['client'], 'POST', '/superadmin/ops/cli/images', [['imagem', 'x', 'clip.png']]), 'ops/cli/images');
        // `limits.files: 1`: o segundo arquivo esbarra no limite de quantidade antes, como no busboy.
        $tooMany = self::multipart($sa['client'], 'POST', '/superadmin/ops/cli/images', [['file', 'x', 'a.png'], ['file', 'y', 'b.png']]);
        $this->assertSame(400, $tooMany->status(), $tooMany->getContent());
    }

    public function test_anexos_do_lancamento_aceitam_so_files_ate_20(): void
    {
        $o = $this->office();
        $entry = $o['client']->post('/financial/entries', ['direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id, 'description' => 'REV campo', 'value' => '10', 'categoryId' => self::cat($o, 'Rendimentos financeiros')['id'], 'accountId' => $o['defaultAccount']['id']]);
        $entry->assertStatus(201);
        $path = "/financial/entries/{$entry->json('id')}/attachments";

        // Antes: 422 "Selecione ao menos um arquivo", e com `files` junto o arquivo de outro campo sumia sem erro.
        $this->assertUnexpected(self::multipart($o['client'], 'POST', $path, [['file', 'A', 'rev-a.txt']]), 'campo file');
        $this->assertUnexpected(self::multipart($o['client'], 'POST', $path, [['files', 'A', 'rev-a.txt'], ['anexo', 'B', 'rev-b.txt']]), 'files e outro campo');
        $this->assertUnexpected(self::multipart($o['client'], 'POST', $path, array_map(static fn ($i) => ['files', "c$i", "rev-$i.txt"], range(1, 21))), '21 arquivos');

        $ok = self::multipart($o['client'], 'POST', $path, [['files[]', 'A', 'rev-a.txt'], ['files[]', 'B', 'rev-b.txt'], ['observacao', 'campo de texto não conta']]);
        $ok->assertStatus(201);
        $this->assertCount(2, $ok->json('attachments'));
    }

    public function test_assinatura_aceita_files_e_um_file_e_recusa_o_resto_antes_do_handler(): void
    {
        $o = $this->createTenantWithOwner();
        $pdf = "%PDF-1.4\n%%EOF\n";
        $this->assertUnexpected(self::multipart($o['client'], 'POST', '/signatures/upload', [['documento', $pdf, 'a.pdf']]), 'outro campo');
        $this->assertUnexpected(self::multipart($o['client'], 'POST', '/signatures/upload', [['file', $pdf, 'a.pdf'], ['file', $pdf, 'b.pdf']]), 'dois em file');
        // Sem campo inesperado, o handler decide (aqui recusa o envelope vazio, com outro status).
        $this->assertNotSame(400, self::multipart($o['client'], 'POST', '/signatures/upload', [['files', $pdf, 'a.pdf'], ['file', $pdf, 'b.pdf']])->status());
    }

    public function test_rotas_com_any_files_seguem_aceitando_qualquer_campo(): void
    {
        $o = $this->createTenantWithOwner();
        $r = self::multipart($o['client'], 'POST', '/documents', [['outro', 'conteudo', 'a.txt']]);
        $this->assertSame(422, $r->status(), 'como no original: o AnyFilesInterceptor aceita, e o handler não acha `files`');
    }
}
