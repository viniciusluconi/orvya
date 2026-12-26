<?php

namespace App\Modules\SupportMcp;

use App\Core\Shared\Dates;
use App\Models\Membership;
use App\Modules\Calculations\Dates as Instants;
use Illuminate\Support\Carbon;

/** Uma chamada de ferramenta: a pessoa confirmada, os dados que o modelo mandou e o acesso às rotas do app como ela. */
final class AtendeCall
{
    /** @param array<string, string> $input */
    public function __construct(public readonly SupportPerson $person, public readonly array $input, private readonly AppAsPerson $app) {}

    public function has(string $key): bool
    {
        return ($this->input[$key] ?? '') !== '';
    }

    public function text(string $key): string
    {
        return $this->input[$key] ?? '';
    }

    public function required(string $key, string $message): string
    {
        return $this->has($key) ? $this->input[$key] : throw new SupportToolDenied($message);
    }

    public function id(string $key, string $from): string
    {
        return SupportTools::id($this->required($key, "Informe $key, devolvido por $from."));
    }

    /** @param list<string> $values */
    public function choice(string $key, array $values, string $default = ''): string
    {
        $value = $this->has($key) ? $this->input[$key] : $default;
        if (! in_array($value, $values, true)) {
            throw new SupportToolDenied("Informe $key: ".implode(', ', $values).'.');
        }

        return $value;
    }

    /**
     * O valor do app para a opção escolhida.
     *
     * @param  array<string, string>  $map
     */
    public function pick(string $key, array $map, string $default = ''): string
    {
        return $map[$this->choice($key, array_keys($map), $default)];
    }

    public function yes(string $key, string $default = ''): bool
    {
        return $this->choice($key, ['sim', 'nao'], $default) === 'sim';
    }

    /** Um dia em AAAA-MM-DD, ou null se o dado não veio. */
    public function date(string $key): ?string
    {
        if (! $this->has($key)) {
            return null;
        }
        if (! Dates::isValidISODate($this->input[$key]) || $this->input[$key] < '1990') {
            throw new SupportToolDenied("Informe $key em AAAA-MM-DD.");
        }

        return $this->input[$key];
    }

    /** Data e hora de Brasília em AAAA-MM-DD HH:MM, devolvidas em UTC, ou null se o dado não veio. */
    public function moment(string $key): ?string
    {
        if (! $this->has($key)) {
            return null;
        }
        if (! preg_match('/^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)$/D', $this->input[$key], $m) || ! Dates::isValidISODate($m[1])) {
            throw new SupportToolDenied("Informe $key em AAAA-MM-DD HH:MM, no horário de Brasília.");
        }

        return Instants::iso(Carbon::parse("$m[1] $m[2]:$m[3]", 'America/Sao_Paulo'));
    }

    /** O vínculo da pessoa, exigindo que ela administre o escritório. */
    public function admin(): Membership
    {
        return $this->person->administrator();
    }

    /** @param array<string, scalar|null> $query */
    public function get(string $path, array $query = []): mixed
    {
        return $this->app->call($this->person, 'GET', $path, $query);
    }

    /** @param array<string, mixed> $body */
    public function send(string $method, string $path, array $body = []): mixed
    {
        return $this->app->call($this->person, $method, $path, [], $body);
    }
}
