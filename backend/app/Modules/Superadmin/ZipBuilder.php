<?php

namespace App\Modules\Superadmin;

/** ZIP mínimo (deflate) em memória para as exportações (superadmin.util.ts). */
final class ZipBuilder
{
    /** @var list<string> */
    private array $parts = [];

    /** @var list<string> */
    private array $central = [];

    private int $offset = 0;

    public function add(string $name, string $content): void
    {
        $compressed = gzdeflate($content);
        $crc = crc32($content);
        $local = pack('VvvvVVVVvv', 0x04034B50, 20, 0x0800, 8, 0, $crc, strlen($compressed), strlen($content), strlen($name), 0);
        $central = pack('VvvvvVVVVvvvvvVV', 0x02014B50, 20, 20, 0x0800, 8, 0, $crc, strlen($compressed), strlen($content), strlen($name), 0, 0, 0, 0, 0, $this->offset);
        array_push($this->parts, $local, $name, $compressed);
        array_push($this->central, $central, $name);
        $this->offset += strlen($local) + strlen($name) + strlen($compressed);
    }

    public function toBuffer(): string
    {
        $directory = implode('', $this->central);
        $count = (int) (count($this->central) / 2);

        return implode('', $this->parts).$directory.pack('VvvvvVVv', 0x06054B50, 0, 0, $count, $count, strlen($directory), $this->offset, 0);
    }
}
