<?php
// Executa os schemas PHP sobre os mesmos casos. Lido via stdin dentro do container (php -- < run_php.php), casos em env CASES_JSON (base64).
require '/var/www/html/vendor/autoload.php';
$app = require '/var/www/html/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$cases = json_decode(stream_get_contents(STDIN), true);
$out = [];
foreach ($cases as $c) {
    [$cls, $m] = explode('::', $c['php']);
    try {
        $rm = new ReflectionMethod($cls, $m);
        $rm->setAccessible(true);
        $schema = $rm->invoke(null);
        $input = array_key_exists('input', $c) ? $c['input'] : [];
        $r = $schema->safeParse($input ?? []);
        $out[] = $r['success'] ? ['success' => true, 'data' => $r['data']] : ['success' => false, 'issues' => $r['error']->fieldErrors()];
    } catch (Throwable $e) {
        $out[] = ['error' => get_class($e).': '.$e->getMessage()];
    }
}
echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
if (json_last_error()) fwrite(STDERR, json_last_error_msg());
