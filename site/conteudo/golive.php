<?php
/* Publica o novo conteúdo: wp eval-file golive.php <pasta> (usa content/*.html e golive.json da pasta). */
$dir = rtrim($args[0] ?? '', '/');
$data = json_decode(file_get_contents("$dir/golive.json"), true);
if (!$data) { WP_CLI::error('golive.json inválido'); }
foreach (['8' => '8.html', '27' => '27.html'] as $id => $file) {
    $html = file_get_contents("$dir/$file");
    $r = wp_update_post(['ID' => (int) $id, 'post_content' => wp_slash($html)], true);
    if (is_wp_error($r)) { WP_CLI::error("post $id: " . $r->get_error_message()); }
    foreach ($data[$id]['meta'] as $k => $v) { update_post_meta((int) $id, $k, wp_slash($v)); }
    WP_CLI::log("atualizado $id");
}
$n = $data['new'];
$existing = get_page_by_path('campanhas/' . $n['slug']);
$args = ['post_type' => 'page', 'post_status' => 'publish', 'post_name' => $n['slug'], 'post_parent' => (int) $n['parent'],
         'post_title' => $n['title'], 'post_content' => wp_slash(file_get_contents("$dir/publicacoes-lp.html"))];
if ($existing) { $args['ID'] = $existing->ID; }
$id = $existing ? wp_update_post($args, true) : wp_insert_post($args, true);
if (is_wp_error($id)) { WP_CLI::error('nova página: ' . $id->get_error_message()); }
foreach ($n['meta'] as $k => $v) { update_post_meta($id, $k, wp_slash($v)); }
WP_CLI::success('nova página ' . $id . ' ' . get_permalink($id));
