<?php

namespace App\Modules\Contacts;

use Illuminate\Console\Command;

/**
 * Rodada dos avisos ao cliente (aba Notificações do contato) pelo terminal. Sem opções, só simula: monta os e-mails que
 * sairiam agora e mostra quantos, sem gravar nem enviar. O destinatário aparece mascarado.
 *
 *   php artisan orvya:avisos-clientes                     simula a rodada
 *   php artisan orvya:avisos-clientes --previa=/tmp/av    simula e grava o HTML de cada e-mail na pasta
 *   php artisan orvya:avisos-clientes --escritorio=<id>   só um escritório
 *   php artisan orvya:avisos-clientes --enviar            roda a rodada de verdade (grava, envia e marca o último envio)
 */
class ContactNotificationsCommand extends Command
{
    protected $signature = 'orvya:avisos-clientes
        {--enviar : Roda a rodada de verdade, como o cron das 7h30}
        {--escritorio= : Só o escritório com este ID}
        {--previa= : Pasta onde gravar o HTML dos e-mails simulados}';

    protected $description = 'Simula (ou roda) o envio dos avisos ao cliente cadastrados nos contatos';

    public function handle(ContactNotifications $notifications): int
    {
        $tenant = $this->option('escritorio') ?: null;
        if ($this->option('enviar')) {
            $r = $notifications->run(null, is_string($tenant) ? $tenant : null, false);
            $this->info("Enviados: {$r['sent']} · sem novidade: {$r['empty']} · falhas: {$r['failed']}");

            return $r['failed'] > 0 ? self::FAILURE : self::SUCCESS;
        }
        $r = $notifications->run(null, is_string($tenant) ? $tenant : null, true);
        $dir = $this->option('previa');
        if (is_string($dir) && $dir !== '' && ! is_dir($dir)) {
            mkdir($dir, 0700, true);
        }
        $rows = [];
        foreach ($r['preview'] as $i => $p) {
            $rows[] = [$p['tenantId'], $p['type'], self::mask($p['to']), $p['count'], $p['subject']];
            if (is_string($dir) && $dir !== '') {
                file_put_contents(rtrim($dir, '/').'/'.($i + 1).'-'.strtolower($p['type']).'.html', $p['html']);
            }
        }
        $this->table(['Escritório', 'Tipo', 'Para', 'Itens', 'Assunto'], $rows);
        $this->info('Simulação: '.count($r['preview'])." e-mail(s) sairiam agora · sem novidade: {$r['empty']} · falhas: {$r['failed']}. Nada foi gravado nem enviado.");

        return $r['failed'] > 0 ? self::FAILURE : self::SUCCESS;
    }

    private static function mask(string $email): string
    {
        [$user, $domain] = array_pad(explode('@', $email, 2), 2, '');

        return mb_substr($user, 0, 1).'***@'.$domain;
    }
}
