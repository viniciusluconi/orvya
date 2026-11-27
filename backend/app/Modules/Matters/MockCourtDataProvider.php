<?php

namespace App\Modules\Matters;

use App\Core\Shared\CourtCodes;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use Closure;
use Illuminate\Support\Carbon;

/** Implementação fictícia e determinística (mesma entrada → mesmo resultado), para testes e seed. Nenhum dado real de tribunal. */
class MockCourtDataProvider implements CourtDataProvider
{
    public string $name = 'mock';

    private const ACTIONS = ['Procedimento Comum Cível', 'Execução de Título Extrajudicial', 'Reclamação Trabalhista', 'Mandado de Segurança', 'Ação de Cobrança', 'Divórcio Litigioso', 'Usucapião', 'Ação Monitória'];

    private const BRANCHES = ['1ª Vara Cível', '2ª Vara Cível', '3ª Vara do Trabalho', '4ª Vara da Fazenda Pública', '5ª Vara de Família', 'Juizado Especial Cível'];

    private const FORUMS = ['Foro Central', 'Foro Regional I', 'Foro Regional II', 'Foro de Pinheiros', 'Foro Trabalhista'];

    private const NAMES = ['Ana Ribeiro Prado', 'Bruno Teixeira Lima', 'Carla Nunes Barros', 'Comercial Horizonte Ltda.', 'Distribuidora Vale Azul S.A.', 'Eduardo Pires Sales', 'Fernanda Costa Rocha', 'Indústria Pedra Branca Ltda.'];

    private const MOVES = [
        'Distribuído por sorteio.',
        'Conclusos para despacho.',
        'Despacho: cite-se a parte requerida para apresentar contestação no prazo legal.',
        'Juntada de petição intermediária.',
        'Expedição de mandado de citação.',
        'Certidão de decurso de prazo.',
        'Audiência de conciliação designada.',
        'Juntada de contestação.',
        'Decisão interlocutória proferida.',
        'Remetidos os autos ao contador judicial.',
    ];

    /** Gerador pseudoaleatório determinístico a partir de uma semente textual, idêntico ao original. */
    private static function seeded(string $seed): Closure
    {
        $h = unpack('N', substr(hash('sha256', $seed, true), 0, 4))[1] ?: 1;

        return static function () use (&$h) {
            $h ^= ($h << 13) & 0xFFFFFFFF;
            $h ^= $h >> 17;
            $h ^= ($h << 5) & 0xFFFFFFFF;

            return ($h % 100000) / 100000;
        };
    }

    private static function assertActive(?array $options): void
    {
        if (isset($options['assertActive'])) {
            ($options['assertActive'])();
        }
    }

    public function searchByCnj(string $cnjNumber, ?string $courtCode = null, ?array $options = null): ?array
    {
        self::assertActive($options);
        $d = Validators::onlyDigits($cnjNumber);
        if (strlen($d) !== 20) {
            return null;
        }
        // Números com origem "9999" simulam "processo não encontrado" (útil para testar falhas de vínculo).
        if (str_ends_with($d, '9999')) {
            return null;
        }
        $r = self::seeded("cnj:$d");
        $pick = static fn (array $a) => $a[(int) floor($r() * count($a))];
        $year = ((int) substr($d, 9, 4)) ?: 2024;
        $month = 1 + (int) floor($r() * 12);
        $day = 1 + (int) floor($r() * 27);
        $active = $pick(self::NAMES);
        $passive = $pick(self::NAMES);
        if ($passive === $active) {
            $passive = self::NAMES[(array_search($active, self::NAMES, true) + 1) % count(self::NAMES)];
        }
        $action = $pick(self::ACTIONS);
        $branch = $pick(self::BRANCHES);
        $forum = $pick(self::FORUMS);
        $claim = number_format(floor($r() * 200000 * 100 + 0.5) / 100 + 1000, 2, '.', '');

        return [
            'cnjNumber' => $d,
            'courtCode' => CourtCodes::normalize($courtCode),
            'instance' => 'FIRST',
            'title' => "$active x $passive",
            'actionType' => $action,
            'courtBranch' => $branch,
            'courtForum' => $forum,
            'subject' => "$action — dados fictícios do provedor de demonstração",
            'claimValue' => $claim,
            'distributedAt' => min($year, (int) gmdate('Y')).'-'.str_pad((string) $month, 2, '0', STR_PAD_LEFT).'-'.str_pad((string) $day, 2, '0', STR_PAD_LEFT),
            'parties' => [
                ['name' => $active, 'role' => 'Autor', 'pole' => 'ACTIVE'],
                ['name' => $passive, 'role' => 'Réu', 'pole' => 'PASSIVE'],
            ],
        ];
    }

    public function searchByOab(string $oabNumber, string $oabUf, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
    {
        self::assertActive($options);
        $r = self::seeded('oab:'.Validators::onlyDigits($oabNumber).':'.$oabUf);
        $n = 1 + (int) floor($r() * 4);
        $out = [];
        for ($i = 0; $i < $n; $i++) {
            self::assertActive($options);
            $n7 = str_pad((string) (int) floor($r() * 9999999), 7, '0', STR_PAD_LEFT);
            $year = (string) (2018 + (int) floor($r() * 8));
            $j = '8';
            $tr = str_pad((string) (1 + (int) floor($r() * 26)), 2, '0', STR_PAD_LEFT);
            $origin = str_pad((string) (1 + (int) floor($r() * 900)), 4, '0', STR_PAD_LEFT);
            $cnj = $n7.Validators::cnjCheckDigits($n7, $year, $j, $tr, $origin).$year.$j.$tr.$origin;
            $found = $this->searchByCnj($cnj, $courtCode);
            if ($found) {
                $out[] = $found;
                if (isset($options['onResults'])) {
                    ($options['onResults'])([$found]);
                }
            }
        }

        return $out;
    }

    public function fetchMovements(string $cnjNumber, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
    {
        $d = Validators::onlyDigits($cnjNumber);
        $r = self::seeded("mov:$d");
        $count = 3 + (int) floor($r() * 5);
        $now = Js::now();
        $list = [];
        for ($i = 0; $i < $count; $i++) {
            $daysAgo = (int) floor(($count - $i) * (10 + $r() * 20));
            $at = Carbon::createFromTimestampMsUTC($now - $daysAgo * 86400000);
            $hour = 13 + (int) floor($r() * 6);
            $minute = (int) floor($r() * 60);
            $at = $at->setTime($hour, $minute, 0, 0);
            $list[] = ['occurredAt' => $at->format('Y-m-d\TH:i:s.v\Z'), 'text' => self::MOVES[$i % count(self::MOVES)].' (Processo '.Validators::formatCnj($d).' — andamento fictício)'];
        }

        return $since ? array_values(array_filter($list, static fn ($m) => Carbon::parse($m['occurredAt'])->gt($since))) : $list;
    }
}
