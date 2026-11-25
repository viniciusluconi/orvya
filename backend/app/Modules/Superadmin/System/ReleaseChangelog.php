<?php

namespace App\Modules\Superadmin\System;

use Illuminate\Support\Carbon;
use RuntimeException;

/**
 * Entrada da versão no CHANGELOG.md da pasta da instalação. O executor de revisões a grava quando o Super Admin salva as
 * notas em Alterar versão (tarefa release.changelog), antes do commit e do envio ao GitHub: a entrada entra no commit
 * da versão. A entrada da mesma versão é trocada, nunca repetida, e a de outra versão salva antes e ainda não publicada
 * (`$replaces`, ex.: número digitado errado) sai. O agente de troca de versão só acrescenta a entrada quando ela não
 * está no arquivo (sem o executor, as notas vão com o pedido).
 */
class ReleaseChangelog
{
    public const TITLE = '# Histórico de versões';

    public function __construct(protected string $root) {}

    public function path(): string
    {
        return rtrim($this->root, '/').'/CHANGELOG.md';
    }

    /** "## [1.8.2] — 25/11/2026", uma linha em branco e as notas como foram salvas. */
    public static function entry(string $version, string $notes, Carbon $at): string
    {
        $date = $at->copy()->setTimezone(config('orvya.commercial_timezone', 'America/Sao_Paulo'))->format('d/m/Y');

        return "## [{$version}] — {$date}\n\n".trim(str_replace("\r\n", "\n", $notes))."\n";
    }

    /** Grava a entrada no topo, abaixo do título, no lugar da que já houver para a mesma versão (e da de `$replaces`). */
    public function save(string $version, string $notes, Carbon $at, ?string $replaces = null): void
    {
        $file = $this->path();
        if (is_link($file) || (file_exists($file) && ! is_file($file))) {
            throw new RuntimeException('O CHANGELOG.md da instalação não é um arquivo comum. Grave a entrada da versão no servidor.');
        }
        $current = is_file($file) ? @file_get_contents($file) : '';
        if ($current === false) {
            throw new RuntimeException('Não foi possível ler o CHANGELOG.md da instalação.');
        }
        $rest = $this->without($this->body($current), array_values(array_unique(array_filter([$version, $replaces]))));
        $content = self::TITLE."\n\n".self::entry($version, $notes, $at).($rest !== '' ? "\n".$rest : '');

        // Arquivo temporário na mesma pasta e troca atômica: o arquivo nunca fica pela metade.
        $tmp = $file.'.tmp-'.bin2hex(random_bytes(4));
        if (@file_put_contents($tmp, $content) === false) {
            throw new RuntimeException('Não foi possível gravar o CHANGELOG.md da instalação (sem permissão de escrita na pasta?).');
        }
        @chmod($tmp, is_file($file) ? (fileperms($file) & 0777) : 0644);
        if (! @rename($tmp, $file)) {
            @unlink($tmp);
            throw new RuntimeException('Não foi possível substituir o CHANGELOG.md da instalação.');
        }
    }

    /** Conteúdo sem o título e sem as linhas em branco do início. */
    protected function body(string $text): string
    {
        $text = str_replace("\r\n", "\n", $text);
        $text = (string) preg_replace('/\A\s*'.preg_quote(self::TITLE, '/').'[ \t]*(\n|\z)/u', '', $text);

        return ltrim($text, "\n");
    }

    /**
     * Tira as entradas das versões informadas: cada entrada vai do seu "## [versão]" até o próximo "## [".
     *
     * @param  string[]  $versions
     */
    protected function without(string $body, array $versions): string
    {
        $parts = preg_split('/^(?=## \[)/m', $body) ?: [$body];
        $kept = array_filter($parts, static fn (string $part) => ! (preg_match('/^## \[([^\]\n]+)\]/', $part, $m) && in_array(trim($m[1]), $versions, true)));
        $rest = rtrim(implode('', $kept));

        return $rest !== '' ? $rest."\n" : '';
    }
}
