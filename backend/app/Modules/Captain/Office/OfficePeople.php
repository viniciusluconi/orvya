<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Support\Js;
use App\Models\Membership;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use Closure;
use Illuminate\Support\Str;

/**
 * Pessoas e equipes do escritório para o Assistente, lidas uma vez por pedido.
 *
 * Responde por três coisas:
 * - quem pode ser responsável por uma atividade ou por um processo: um membro ativo (fora do portal) ou uma equipe com
 *   membros, as mesmas regras do formulário e de `ActivitiesService::assertRefs`;
 * - o nome do responsável como a tela mostra: "Ana Souza" ou "Equipe Trabalhista";
 * - o responsável que a pessoa pediu em texto: "Ana", "Equipe Trabalhista", "minha equipe".
 */
final class OfficePeople
{
    /** Pessoas e equipes listadas no prompt. Acima disso, o resto é achado pelo nome quando a ferramenta resolve. */
    private const PROMPT_PEOPLE = 80;

    private const PROMPT_TEAMS = 30;

    private const PROMPT_TEAM_MEMBERS = 15;

    /** Opções listadas no erro, quando o nome não é achado ou combina com mais de um. */
    private const OPTIONS = 30;

    /** Palavras que pedem uma equipe ("Equipe Trabalhista", "o time do cível"). */
    private const TEAM_WORDS = '(?:equipe|time|setor|grupo|nucleo|departamento)';

    /** @var array<string, string>|null Membros ativos do escritório (id => nome), em ordem de nome. */
    private ?array $members = null;

    /** @var array<string, array{name: string, memberIds: list<string>}>|null Equipes do escritório, em ordem de nome. */
    private ?array $teams = null;

    /** @var array<string, string> Nome de quem não está entre os membros ativos (desligado, por exemplo), lido sob demanda. */
    private array $others = [];

    /** @return array<string, string> id => nome */
    public function members(): array
    {
        if ($this->members === null) {
            $ids = Membership::admin()->where('tenantId', Ctx::tenantId())->where('status', 'ACTIVE')->where('isCustomerPortal', false)->pluck('userId')->all();
            $this->members = $ids === [] ? [] : User::admin()->whereIn('id', $ids)->orderBy('name')->pluck('name', 'id')->map(static fn ($n) => (string) $n)->all();
        }

        return $this->members;
    }

    /**
     * Todas as equipes do escritório, com os membros (as sem membros também, para o nome das atividades antigas).
     *
     * @return array<string, array{name: string, memberIds: list<string>}>
     */
    public function teams(): array
    {
        if ($this->teams === null) {
            $this->teams = [];
            foreach (Team::query()->with('members:teamId,userId')->orderBy('name')->get(['id', 'name']) as $t) {
                $this->teams[(string) $t->id] = ['name' => (string) $t->name, 'memberIds' => array_values(array_map('strval', $t->members->pluck('userId')->all()))];
            }
        }

        return $this->teams;
    }

    /**
     * Equipes que podem ser responsáveis: as que têm membros.
     *
     * @return array<string, array{name: string, memberIds: list<string>}>
     */
    public function assignableTeams(): array
    {
        return array_filter($this->teams(), static fn (array $t) => $t['memberIds'] !== []);
    }

    /**
     * Lê de uma vez o nome de quem não está entre os membros ativos, para as listas não fazerem uma consulta por linha.
     *
     * @param  iterable<string|null>  $userIds
     */
    public function prime(iterable $userIds): void
    {
        $members = $this->members();
        $missing = [];
        foreach ($userIds as $id) {
            if (Js::truthy($id) && ! isset($members[$id]) && ! array_key_exists((string) $id, $this->others)) {
                $missing[(string) $id] = true;
            }
        }
        if ($missing === []) {
            return;
        }
        $names = User::admin()->whereIn('id', array_keys($missing))->pluck('name', 'id')->all();
        foreach (array_keys($missing) as $id) {
            $this->others[$id] = isset($names[$id]) ? (string) $names[$id] : '—';
        }
    }

    public function userName(string $id): string
    {
        $this->prime([$id]);

        return $this->members()[$id] ?? $this->others[$id] ?? '—';
    }

    public function teamName(string $id): string
    {
        return $this->teams()[$id]['name'] ?? '—';
    }

    /** O responsável como a tela mostra: o nome da pessoa ou "Equipe <nome>"; `null` sem responsável. */
    public function label(?string $userId, ?string $teamId): ?string
    {
        if (Js::truthy($teamId)) {
            return self::teamLabel($this->teamName((string) $teamId));
        }

        return Js::truthy($userId) ? $this->userName((string) $userId) : null;
    }

    /** "Equipe <nome>", sem repetir a palavra quando a equipe já se chama "Equipe Cível". */
    public static function teamLabel(string $name): string
    {
        return preg_match('/^equipe\b/', self::key($name)) === 1 ? $name : 'Equipe '.$name;
    }

    /**
     * Nome dos membros de uma equipe; quem saiu do escritório fica de fora.
     *
     * @return list<string>
     */
    public function teamMembers(string $teamId): array
    {
        $members = $this->members();

        return array_values(array_filter(array_map(static fn (string $id) => $members[$id] ?? null, $this->teams()[$teamId]['memberIds'] ?? [])));
    }

    /**
     * O responsável pedido em texto: uma pessoa do escritório ou uma equipe com membros.
     *
     * - Compara sem acento nem caixa.
     * - "Equipe X" (ou time, setor, grupo, núcleo, departamento) procura só entre as equipes.
     * - "eu" é quem pede; "minha equipe" é a equipe dele.
     * - Primeiro o nome inteiro; depois as palavras do pedido no começo das palavras do nome, quando só um combina.
     * - Sem achar, ou com mais de um, o erro traz as opções.
     *
     * @return array{kind: 'USER'|'TEAM', id: string, name: string, label: string}
     */
    public function resolve(string $text): array
    {
        $key = self::key($text);
        $key = trim((string) preg_replace('/^(?:dr|dra|doutor|doutora|sr|sra|senhor|senhora)\.?\s+/u', '', $key));
        if ($key === '' || in_array($key, ['eu', 'mim', 'comigo', 'quem pede', 'quem pediu', 'quem pergunta'], true)) {
            return $this->user(Ctx::userId());
        }
        $teams = $this->assignableTeams();
        if (preg_match('/^(?:a |o )?(?:minha|meu|nossa|nosso) '.self::TEAM_WORDS.'$/u', $key) === 1) {
            return $this->myTeam($teams);
        }
        $short = $key;
        $onlyTeams = false;
        if (preg_match('/^(?:a |o )?'.self::TEAM_WORDS.'(?: d[aeo]s?)? (.+)$/u', $key, $m) === 1) {
            $short = trim($m[1]);
            $onlyTeams = true;
        }
        $people = $onlyTeams ? [] : $this->members();
        $teamNames = array_map(static fn (array $t) => $t['name'], $teams);

        // 1. O nome inteiro (a equipe também pelo nome sem a palavra "equipe").
        $samePeople = array_filter($people, static fn (string $n) => self::key($n) === $key);
        $sameTeams = array_filter($teamNames, static fn (string $n) => in_array(self::key($n), [$key, $short], true));
        if (count($samePeople) + count($sameTeams) === 1) {
            return $samePeople !== [] ? $this->user((string) array_key_first($samePeople)) : $this->team((string) array_key_first($sameTeams));
        }
        if (count($samePeople) + count($sameTeams) > 1) {
            throw self::fail('Mais de um responsável combina com "'.mb_substr($text, 0, 80).'": '.self::options($samePeople, $sameTeams).'. Para a equipe, mande "Equipe <nome>".');
        }

        // 2. As palavras do pedido no começo das palavras do nome ("Ana Souza" acha "Ana Maria Souza"; "trab" acha "Trabalhista").
        $words = array_values(array_filter(explode(' ', $short), static fn (string $w) => mb_strlen($w) >= 2));
        if ($words === []) {
            throw self::fail('Diga o nome da pessoa ou da equipe responsável. '.self::options($this->members(), $teamNames, true).'.');
        }
        $matches = static fn (string $name) => array_reduce($words, static fn (bool $ok, string $w) => $ok && preg_match('/(?:^| )'.preg_quote($w, '/').'/u', self::key($name)) === 1, true);
        $somePeople = array_filter($people, $matches);
        $someTeams = array_filter($teamNames, $matches);
        if (count($somePeople) + count($someTeams) === 1) {
            return $somePeople !== [] ? $this->user((string) array_key_first($somePeople)) : $this->team((string) array_key_first($someTeams));
        }
        if (count($somePeople) + count($someTeams) > 1) {
            throw self::fail('Mais de um responsável combina com "'.mb_substr($text, 0, 80).'": '.self::options($somePeople, $someTeams).'. Mande o nome inteiro; para a equipe, "Equipe <nome>".');
        }

        throw self::fail(($onlyTeams ? 'Nenhuma equipe com membros se chama "' : 'Ninguém do escritório (pessoa ou equipe) se chama "').mb_substr($text, 0, 80).'". '
            .self::options($onlyTeams ? [] : $this->members(), $teamNames, true).'.');
    }

    /**
     * Atividades de um responsável, como o filtro da Agenda: a pessoa responde direto ou por uma equipe dela; a equipe,
     * pelo campo da equipe.
     *
     * @param  array{kind: string, id: string}  $who
     */
    public static function activityWhere(array $who): Closure
    {
        return $who['kind'] === 'TEAM'
            ? static fn ($q) => $q->where('responsibleTeamId', $who['id'])
            : ActivityUtils::responsibleWhere([$who['id']]);
    }

    /**
     * Processos de um responsável, como o filtro da lista de processos: a pessoa responde direto ou por uma equipe dela.
     *
     * @param  array{kind: string, id: string}  $who
     */
    public static function matterWhere(array $who): Closure
    {
        return $who['kind'] === 'TEAM'
            ? static fn ($q) => $q->where('responsibleTeamId', $who['id'])
            : static fn ($q) => $q->where('responsibleId', $who['id'])->orWhereIn('responsibleTeamId', TeamMember::query()->where('userId', $who['id'])->select('teamId'));
    }

    /**
     * Pessoas e equipes do escritório para o prompt, com a linha em branco antes: quem pergunta e as equipes dele, as
     * pessoas e as equipes com os membros. Fica na parte do prompt que muda por escritório (as ferramentas são iguais
     * para todos, pelo cache).
     */
    public function prompt(): string
    {
        $members = $this->members();
        $teams = $this->assignableTeams();
        $me = Ctx::userId();
        $mine = array_values(array_map(static fn (array $t) => $t['name'], array_intersect_key($teams, array_flip(Ctx::member()->teamIds))));
        $lines = [
            '## Pessoas e equipes do escritório',
            'O responsável por uma atividade ou um processo é uma destas pessoas ou uma destas equipes. Nas ferramentas, a equipe aparece e é pedida como "Equipe <nome>".',
            'Quem pergunta: '.($members[$me] ?? Ctx::get()->userName ?? 'um membro da equipe').($mine !== [] ? (count($mine) === 1 ? ', da equipe ' : ', das equipes ').self::join($mine) : ', sem equipe').'.',
        ];
        $names = array_slice(array_values($members), 0, self::PROMPT_PEOPLE);
        $more = count($members) - count($names);
        $lines[] = 'Pessoas: '.($names !== [] ? implode(', ', $names).($more > 0 ? " e mais $more" : '') : 'nenhuma').'.';
        if ($teams === []) {
            $lines[] = 'Equipes: nenhuma com membros.';
        } else {
            $items = [];
            foreach (array_slice($teams, 0, self::PROMPT_TEAMS, true) as $id => $t) {
                $who = $this->teamMembers((string) $id);
                $shown = array_slice($who, 0, self::PROMPT_TEAM_MEMBERS);
                $rest = count($who) - count($shown);
                $items[] = '"'.$t['name'].'" ('.($shown !== [] ? implode(', ', $shown).($rest > 0 ? " e mais $rest" : '') : 'sem membros ativos').')';
            }
            $moreTeams = count($teams) - count($items);
            $lines[] = 'Equipes: '.implode('; ', $items).($moreTeams > 0 ? "; e mais $moreTeams" : '').'.';
        }

        return "\n\n".implode("\n", $lines);
    }

    /** @return array{kind: 'USER', id: string, name: string, label: string} */
    private function user(string $id): array
    {
        $name = $this->members()[$id] ?? ($id === Ctx::userId() ? (Ctx::get()->userName ?? 'Quem pediu') : $this->userName($id));

        return ['kind' => 'USER', 'id' => $id, 'name' => $name, 'label' => $name];
    }

    /** @return array{kind: 'TEAM', id: string, name: string, label: string} */
    private function team(string $id): array
    {
        $name = $this->teamName($id);

        return ['kind' => 'TEAM', 'id' => $id, 'name' => $name, 'label' => self::teamLabel($name)];
    }

    /**
     * @param  array<string, array{name: string, memberIds: list<string>}>  $teams
     * @return array{kind: 'TEAM', id: string, name: string, label: string}
     */
    private function myTeam(array $teams): array
    {
        $mine = array_intersect_key($teams, array_flip(Ctx::member()->teamIds));
        if (count($mine) === 1) {
            return $this->team((string) array_key_first($mine));
        }
        $names = array_map(static fn (array $t) => $t['name'], $mine !== [] ? $mine : $teams);

        throw self::fail($mine === []
            ? 'Quem pede não está em nenhuma equipe com membros. '.self::options([], $names, true).'.'
            : 'Quem pede está em mais de uma equipe: '.self::join(array_values($names)).'. Diga qual, como "Equipe <nome>".');
    }

    /**
     * As opções de pessoas e equipes, para o erro.
     *
     * @param  array<string, string>  $people
     * @param  array<string, string>  $teams
     */
    private static function options(array $people, array $teams, bool $labels = false): string
    {
        $parts = [];
        if ($people !== []) {
            $list = array_slice(array_values($people), 0, self::OPTIONS);
            $parts[] = ($labels ? 'Pessoas: ' : '').implode(', ', $list).(count($people) > count($list) ? ' e mais '.(count($people) - count($list)) : '');
        }
        if ($teams !== []) {
            $list = array_map(static fn (string $n) => self::teamLabel($n), array_slice(array_values($teams), 0, self::OPTIONS));
            $parts[] = ($labels ? 'Equipes: ' : '').implode(', ', $list).(count($teams) > count($list) ? ' e mais '.(count($teams) - count($list)) : '');
        }
        if ($parts === []) {
            return $labels ? 'Equipes: nenhuma com membros' : '';
        }

        return implode($labels ? '. ' : ', ', $parts);
    }

    /** @param list<string> $items "A", "A e B", "A, B e C" */
    private static function join(array $items): string
    {
        if (count($items) <= 1) {
            return implode('', $items);
        }

        return implode(', ', array_slice($items, 0, -1)).' e '.end($items);
    }

    /** Chave de comparação: sem acentos, caixa nem espaços repetidos. */
    public static function key(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', Str::lower(Str::ascii($text))));
    }

    private static function fail(string $message): AppError
    {
        return new AppError(422, 'CAPTAIN_RESPONSIBLE', $message);
    }
}
