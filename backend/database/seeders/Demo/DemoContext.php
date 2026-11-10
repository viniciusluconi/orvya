<?php

namespace Database\Seeders\Demo;

use Closure;

/**
 * Contrato do seed demo por módulo (seed/demo/types.ts). O orquestrador (DemoSeeder) cria Super Admin, escritórios e usuários
 * e chama, em ordem, contatos → processos → atendimentos → atividades → documentos → faturamento → financeiro → publicações.
 * Cada etapa grava pela conexão do escritório (RLS) e acumula ids aqui para as etapas seguintes.
 */
final class DemoContext
{
    /** @var list<string> */
    public array $contactIds = [];

    /** @var list<string> */
    public array $clientIds = [];

    /** @var list<string> */
    public array $matterIds = [];

    /** @var list<string> */
    public array $consultationIds = [];

    /** @var list<string> */
    public array $activityIds = [];

    private Closure $rng;

    /** @param list<array{id: string, name: string, profile: string}> $users */
    public function __construct(
        public string $tenantId,
        public string $tenantName,
        public string $ownerId,
        public array $users,
        public int $index,
        public int $scale,
        int $seed,
    ) {
        $this->rng = self::mulberry32($seed);
    }

    public function rand(): float
    {
        return ($this->rng)();
    }

    /** `arr[Math.floor(r() * arr.length)]` */
    public function pick(array $arr): mixed
    {
        $arr = array_values($arr);

        return $arr[(int) floor($this->rand() * count($arr))];
    }

    /** `n` dígitos aleatórios. */
    public function digits(int $n): string
    {
        $s = '';
        for ($i = 0; $i < $n; $i++) {
            $s .= (string) (int) floor($this->rand() * 10);
        }

        return $s;
    }

    /** @return list<array{id: string, name: string, profile: string}> */
    public function lawyers(): array
    {
        return array_values(array_filter($this->users, static fn ($u) => $u['profile'] !== 'COLLABORATOR'));
    }

    /** `Math.round` para valores positivos. */
    public static function round(float $v): float
    {
        return floor($v + 0.5);
    }

    /** `toFixed(2)` */
    public static function fixed(float $v, int $d = 2): string
    {
        return number_format($v, $d, '.', '');
    }

    /** Gerador pseudoaleatório determinístico (mulberry32), idêntico ao original com inteiros de 32 bits. */
    public static function mulberry32(int $seed): Closure
    {
        $a = self::i32($seed);

        return static function () use (&$a): float {
            $a = self::i32($a + 0x6D2B79F5);
            $t = self::imul($a ^ self::urs($a, 15), 1 | $a);
            $t = self::i32(self::i32($t + self::imul($t ^ self::urs($t, 7), 61 | $t)) ^ $t);

            return (($t ^ self::urs($t, 14)) & 0xFFFFFFFF) / 4294967296;
        };
    }

    private static function i32(int $x): int
    {
        $x &= 0xFFFFFFFF;

        return $x >= 0x80000000 ? $x - 0x100000000 : $x;
    }

    private static function urs(int $x, int $n): int
    {
        return ($x & 0xFFFFFFFF) >> $n;
    }

    private static function imul(int $a, int $b): int
    {
        $a &= 0xFFFFFFFF;
        $b &= 0xFFFFFFFF;
        $al = $a & 0xFFFF;
        $ah = $a >> 16;
        $bl = $b & 0xFFFF;
        $bh = $b >> 16;

        return self::i32(((($ah * $bl + $al * $bh) & 0xFFFF) << 16) + $al * $bl);
    }
}
