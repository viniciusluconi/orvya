<?php

namespace App\Modules\Captain\Office;

/**
 * Os pedidos de ferramenta de uma volta enquanto o modelo ainda os escreve. Uma peça inteira vai dentro do pedido e leva
 * minutos: de tempos em tempos sai um evento `tool_input` ({id, name, json}) com o que já foi escrito, para guardar o
 * rascunho e para o botão Parar valer no meio dele.
 */
final class ToolInputStream
{
    /** Caracteres novos entre dois avisos; os pedidos curtos não avisam. */
    private const STEP = 1500;

    /** @var array<int, array{id: string, name: string, server: bool, json: string, sent: int}> */
    private array $blocks = [];

    public function start(int $index, string $id, string $name, bool $server): void
    {
        $this->blocks[$index] = ['id' => $id, 'name' => $name, 'server' => $server, 'json' => '', 'sent' => 0];
    }

    /** @return array{id: string, name: string, json: string}|null o evento, se já é hora de um */
    public function delta(int $index, string $json): ?array
    {
        if (! isset($this->blocks[$index])) {
            return null;
        }
        $b = &$this->blocks[$index];
        $b['json'] .= $json;
        if ($b['server'] || strlen($b['json']) - $b['sent'] < self::STEP) {
            return null;
        }
        $b['sent'] = strlen($b['json']);

        return ['id' => $b['id'], 'name' => $b['name'], 'json' => mb_scrub($b['json'], 'UTF-8')];
    }

    /** O pedido completo de uma ferramenta do servidor, pelo id. @return array<string, mixed> */
    public function input(string $id): array
    {
        foreach ($this->blocks as $b) {
            if ($b['id'] === $id) {
                $input = json_decode($b['json'], true);

                return is_array($input) ? $input : [];
            }
        }

        return [];
    }
}
