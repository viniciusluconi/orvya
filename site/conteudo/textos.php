<?php
/*
 * Troca trechos dos textos que vivem no banco do WordPress, a partir de textos/<data>.json (antes e depois por página).
 *
 *   wp eval-file textos.php <arquivo.json>                          só simula: confere e conta, sem gravar
 *   wp eval-file textos.php <arquivo.json> aplicar <copia.json>     guarda a cópia do que muda e grava
 *   wp eval-file textos.php <arquivo.json> aplicar <copia.json> juridico    inclui os textos jurídicos já aprovados
 *   wp eval-file textos.php <copia.json> reverter                   devolve o que estava antes
 *
 * Se um trecho não for encontrado na quantidade esperada, nada é gravado em página nenhuma: alguém mudou o texto.
 */
if (!defined('ABSPATH')) {
    exit;
}

/** Troca dentro de textos JSON (dados estruturados), inclusive JSON guardado como texto dentro de outro JSON. */
function orvya_textos_trocar_json(mixed $valor, string $antes, string $depois, int &$n): mixed
{
    if (is_array($valor)) {
        return array_map(function ($v) use ($antes, $depois, &$n) {
            return orvya_textos_trocar_json($v, $antes, $depois, $n);
        }, $valor);
    }
    if ($valor instanceof stdClass) {
        foreach (get_object_vars($valor) as $k => $v) {
            $valor->$k = orvya_textos_trocar_json($v, $antes, $depois, $n);
        }
        return $valor;
    }
    return is_string($valor) ? orvya_textos_trocar($valor, $antes, $depois, $n) : $valor;
}

/** Troca num campo de texto ou de JSON e soma em $n quantas trocas fez. */
function orvya_textos_trocar(string $texto, string $antes, string $depois, int &$n): string
{
    if (in_array($texto[0] ?? '', ['{', '['], true)) {
        $json = json_decode($texto);
        if (is_array($json) || $json instanceof stdClass) {
            $m = 0;
            $novo = orvya_textos_trocar_json($json, $antes, $depois, $m);
            if ($m === 0) {
                return $texto;
            }
            $n += $m;
            return (string) wp_json_encode($novo, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }
    }
    $texto = str_replace($antes, $depois, $texto, $m);
    $n += $m;
    return $texto;
}

/** Campos da página: título, resumo, conteúdo e os metadados do Orvya. */
function orvya_textos_campos(int $id): array
{
    $post = get_post($id);
    if (!$post) {
        return [];
    }
    $campos = ['post_title' => $post->post_title, 'post_excerpt' => $post->post_excerpt, 'post_content' => $post->post_content];
    foreach (array_keys((array) get_post_meta($id)) as $k) {
        if (str_starts_with((string) $k, 'orvya_')) {
            $campos["meta:$k"] = (string) get_post_meta($id, $k, true);
        }
    }
    return $campos;
}

function orvya_textos_gravar(int $id, array $campos): void
{
    $post = ['ID' => $id];
    foreach ($campos as $k => $v) {
        if (str_starts_with($k, 'meta:')) {
            update_post_meta($id, substr($k, 5), wp_slash($v));
        } else {
            $post[$k] = $v;
        }
    }
    if (count($post) > 1) {
        $r = wp_update_post(wp_slash($post), true);
        if (is_wp_error($r)) {
            WP_CLI::error("página $id: " . $r->get_error_message());
        }
    }
}

$arquivo = (string) ($args[0] ?? '');
$acao = (string) ($args[1] ?? 'simular');
$dados = json_decode((string) @file_get_contents($arquivo), true);
if (!is_array($dados) || !$dados || !in_array($acao, ['simular', 'aplicar', 'reverter'], true)) {
    WP_CLI::error('Uso: wp eval-file textos.php <arquivo.json> [aplicar <copia.json> [juridico] | reverter]');
}
kses_remove_filters(); // sem isto, a gravação sem usuário logado apaga os desenhos e as classes do conteúdo

if ($acao === 'reverter') {
    foreach ($dados as $id => $campos) {
        orvya_textos_gravar((int) $id, $campos);
        WP_CLI::log("devolvida a página $id: " . implode(', ', array_keys($campos)));
    }
    WP_CLI::success('Páginas como antes: ' . count($dados) . '.');
    return;
}

$copia = [];
$mudar = [];
$erros = [];
foreach ($dados as $pagina) {
    $id = (int) $pagina['id'];
    $caminho = (string) $pagina['caminho'];
    if (!empty($pagina['juridico']) && ($args[3] ?? '') !== 'juridico') {
        WP_CLI::log("$caminho: texto jurídico, fica de fora até a aprovação");
        continue;
    }
    $campos = orvya_textos_campos($id);
    if (!$campos || (string) wp_parse_url((string) get_permalink($id), PHP_URL_PATH) !== $caminho) {
        $erros[] = "$caminho: a página $id não está nesse endereço";
        continue;
    }
    $novo = $campos;
    $total = 0;
    $feitas = 0;
    $faltas = [];
    foreach ($pagina['pares'] as $par) {
        $dentro = 0;
        $fora = 0;
        $jaTem = 0;
        foreach ($novo as $v) {
            orvya_textos_trocar($v, $par['depois'], $par['depois'], $jaTem);
        }
        $trocado = $novo;
        foreach ($novo as $k => $v) {
            if ($k === 'post_content') {
                $trocado[$k] = orvya_textos_trocar($v, $par['antes'], $par['depois'], $dentro);
            } else {
                $trocado[$k] = orvya_textos_trocar($v, $par['antes'], $par['depois'], $fora);
            }
        }
        // Já feita: o texto novo está lá e o velho não (ou só aparece dentro do novo, quando ele acrescenta uma frase).
        if ($jaTem > 0 && ($dentro + $fora === 0 || str_contains($par['depois'], $par['antes']))) {
            $feitas++;
            continue;
        }
        $novo = $trocado;
        if ($dentro !== (int) $par['conteudo'] || $fora < (int) ($par['fora'] ?? 0)) {
            $faltas[] = "$caminho: esperava {$par['conteudo']} no conteúdo e pelo menos " . (int) ($par['fora'] ?? 0)
                . " fora dele, achei $dentro e $fora, em «" . mb_substr($par['antes'], 0, 80) . '»';
        }
        $total += $dentro + $fora;
    }
    if ($faltas) {
        array_push($erros, ...$faltas);
        continue;
    }
    $mudou = array_filter($novo, fn ($v, $k) => $v !== $campos[$k], ARRAY_FILTER_USE_BOTH);
    WP_CLI::log("$caminho: trocas: $total" . ($feitas ? "; já feitas: $feitas" : '') . ($mudou ? ' em ' . implode(', ', array_keys($mudou)) : ''));
    if ($mudou) {
        $mudar[$id] = $mudou;
        $copia[$id] = array_intersect_key($campos, $mudou);
    }
}
if ($erros) {
    WP_CLI::error("Nada foi gravado.\n" . implode("\n", $erros));
}
if ($acao === 'simular') {
    WP_CLI::success('Páginas a mudar: ' . count($mudar) . '. Nada foi gravado.');
    return;
}
$destino = (string) ($args[2] ?? '');
if ($destino === '' || file_exists($destino) || !$mudar) {
    WP_CLI::error($mudar ? 'Informe um arquivo novo para a cópia do que muda.' : 'Nada a mudar.');
}
if (file_put_contents($destino, wp_json_encode($copia, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) === false) {
    WP_CLI::error('Não consegui guardar a cópia. Nada foi gravado.');
}
foreach ($mudar as $id => $campos) {
    orvya_textos_gravar($id, $campos);
}
WP_CLI::success('Páginas gravadas: ' . count($mudar) . ". Para voltar: wp eval-file textos.php $destino reverter");
