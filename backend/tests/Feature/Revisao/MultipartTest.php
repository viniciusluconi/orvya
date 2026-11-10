<?php

namespace Tests\Feature\Revisao;

use App\Core\Http\Multipart;
use Illuminate\Http\UploadedFile;
use Tests\Feature\FinancialFixtures;
use Tests\TestCase;

/** REV-003: arquivos repetidos no multipart sem `[]` (o multer do original recebe todos). */
class MultipartTest extends TestCase
{
    use FinancialFixtures;

    /** @param list<array{0: string, 1: string, 2?: string}> $parts [nome, conteúdo, nome do arquivo] */
    private static function body(string $boundary, array $parts): string
    {
        $out = '';
        foreach ($parts as $part) {
            $out .= "--$boundary\r\n";
            if (isset($part[2])) {
                $out .= "Content-Disposition: form-data; name=\"{$part[0]}\"; filename=\"{$part[2]}\"\r\nContent-Type: text/plain\r\n\r\n";
            } else {
                $out .= "Content-Disposition: form-data; name=\"{$part[0]}\"\r\n\r\n";
            }
            $out .= $part[1]."\r\n";
        }

        return $out."--$boundary--\r\n";
    }

    public function test_parser_mantem_arquivos_repetidos_e_a_semantica_do_php(): void
    {
        $parsed = Multipart::parse(self::body('XyZ', [
            ['files', "primeiro\r\ncom quebra", 'a.txt'],
            ['files', 'segundo', 'b.txt'],
            ['lista[]', 'um', 'c.txt'],
            ['lista[]', 'dois', 'd.txt'],
            ['files.0', 'linha', 'e.txt'],
            ['meta[nome]', 'x'],
            ['tags[]', 't1'],
            ['tags[]', 't2'],
            ['titulo', 'antigo'],
            ['titulo', 'novo'],
            ['vazio', '', ''],
        ]), 'XyZ');

        $files = $parsed['files'];
        $this->assertCount(2, $files['files']);
        $this->assertSame(['a.txt', 'b.txt'], array_map(static fn (UploadedFile $f) => $f->getClientOriginalName(), $files['files']));
        $this->assertSame("primeiro\r\ncom quebra", file_get_contents($files['files'][0]->getRealPath()));
        $this->assertTrue($files['files'][0]->isValid());
        $this->assertCount(2, $files['lista']);
        $this->assertInstanceOf(UploadedFile::class, $files['files_0']); // ponto vira sublinhado, como no PHP
        $this->assertArrayNotHasKey('vazio', $files);
        $this->assertSame(['meta' => ['nome' => 'x'], 'tags' => ['t1', 't2'], 'titulo' => 'novo'], $parsed['fields']);
    }

    public function test_dois_campos_files_no_lancamento_gravam_dois_anexos(): void
    {
        $o = $this->office();
        $entry = $o['client']->post('/financial/entries', ['direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id, 'description' => 'REV anexos', 'value' => '10', 'categoryId' => self::cat($o, 'Rendimentos financeiros')['id'], 'accountId' => $o['defaultAccount']['id']]);
        $entry->assertStatus(201);
        $boundary = 'rev'.self::uid();
        $r = $o['client']->raw('POST', "/financial/entries/{$entry->json('id')}/attachments", self::body($boundary, [['files', 'A', 'rev-a.txt'], ['files', 'B', 'rev-b.txt']]), "multipart/form-data; boundary=$boundary");
        $r->assertStatus(201);
        $names = array_map(static fn ($a) => is_array($a) ? ($a['fileName'] ?? $a['name'] ?? '') : $a, $r->json('attachments'));
        sort($names);
        $this->assertSame(['rev-a.txt', 'rev-b.txt'], $names);
    }
}
