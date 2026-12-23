<?php

declare(strict_types=1);

namespace Tests;

use RuntimeException;

/**
 * Porta para o servidor HTTP de um teste. Fica abaixo da faixa que o sistema usa nas conexões de saída (32768 em diante),
 * e só vale depois de confirmada livre: a porta calculada pelo número do processo às vezes já estava ocupada.
 */
final class PortaLivre
{
    public static function escolhe(): int
    {
        for ($i = 0; $i < 50; $i++) {
            $port = random_int(20000, 32000);
            $socket = @stream_socket_server("tcp://127.0.0.1:{$port}");
            if ($socket) {
                fclose($socket);

                return $port;
            }
        }
        throw new RuntimeException('Nenhuma porta livre para o servidor de teste.');
    }
}
