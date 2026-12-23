<?php

namespace App\Core\Console;

use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Tenant;
use Illuminate\Console\Command;

/**
 * Conta os escritórios que perderam dado do cadastro quando o Super Admin salvava só uma parte da ficha: guardar as
 * observações apagava CPF/CNPJ, telefone, site, OAB e CCM; editar o cadastro apagava as observações e o CEP. O valor
 * anterior vem da auditoria, e só entra o campo que ninguém preencheu depois e continua vazio. Só lê: repor o dado é
 * decisão do dono.
 *
 *   php artisan orvya:cadastro-apagado             quantos escritórios, por campo
 *   php artisan orvya:cadastro-apagado --valores   lista também o valor anterior e a data (dado pessoal)
 */
class LostOfficeDataCommand extends Command
{
    /** Campos apagados ao salvar as observações. */
    private const CADASTRO = ['document' => 'CPF/CNPJ', 'phone' => 'Telefone', 'website' => 'Site', 'oabNumber' => 'OAB', 'ccm' => 'CCM'];

    protected $signature = 'orvya:cadastro-apagado
        {--valores : Mostra o valor anterior e a data de cada campo (dado pessoal)}
        {--escritorio= : Só o escritório com este ID}';

    protected $description = 'Conta os escritórios com dado do cadastro apagado por uma edição parcial no Super Admin (só leitura)';

    public function handle(): int
    {
        $lost = [];
        $log = AuditLog::admin()->whereIn('action', ['tenant.update', 'office.update'])->when($this->option('escritorio'), static fn ($q, $id) => $q->where('entityId', $id))
            ->orderBy('createdAt')->orderBy('id')->select(['id', 'action', 'entityId', 'before', 'after', 'createdAt'])->lazy(500);
        foreach ($log as $row) {
            $before = (array) ($row->before ?? []);
            $after = (array) ($row->after ?? []);
            // Preenchido de novo, no Super Admin ou pelo próprio escritório: o que se apagar depois é outra história.
            $lost[$row->entityId] = array_diff_key($lost[$row->entityId] ?? [], self::filled($before), self::filled($after));
            foreach ($row->action === 'tenant.update' ? self::erased($before, $after) : [] as $field => $value) {
                $lost[$row->entityId][$field] = ['value' => $value, 'at' => $row->createdAt];
            }
        }
        $labels = self::CADASTRO + ['internalNotes' => 'Observações internas', 'zipCode' => 'CEP'];
        $counts = array_fill_keys(array_keys($labels), 0);
        $rows = [];
        $offices = 0;
        foreach (array_chunk(array_keys(array_filter($lost)), 500) as $ids) {
            foreach (Tenant::admin()->whereIn('id', $ids)->whereNull('deletedAt')->whereNull('purgedAt')->orderBy('name')->get() as $t) {
                $missing = array_diff_key($lost[$t->id], self::filled($t->only([...array_keys(self::CADASTRO), 'internalNotes', 'address'])));
                $offices += $missing === [] ? 0 : 1;
                foreach ($missing as $field => ['value' => $value, 'at' => $at]) {
                    $counts[$field]++;
                    $rows[] = [$t->id, $t->name, $labels[$field], $value, $at->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i')];
                }
            }
        }
        $this->table(['Campo', 'Escritórios'], array_map(static fn (string $field) => [$labels[$field], $counts[$field]], array_keys($labels)));
        if ($this->option('valores') && $rows !== []) {
            $this->table(['ID', 'Escritório', 'Campo', 'Valor anterior', 'Apagado em'], $rows);
        }
        $this->info("Escritórios com dado apagado e ainda vazio: $offices. Nada foi gravado.");

        return self::SUCCESS;
    }

    /** O CEP do endereço; a tela antiga do Super Admin o gravava como `postalCode`. */
    private static function zip(mixed $address): mixed
    {
        $address = (array) $address;

        return Js::truthy($address['zipCode'] ?? null) ? $address['zipCode'] : $address['postalCode'] ?? null;
    }

    /** @return array<string, mixed> campos do cadastro com valor nestes dados */
    private static function filled(array $data): array
    {
        return array_filter(array_intersect_key($data, self::CADASTRO + ['internalNotes' => true]) + ['zipCode' => self::zip($data['address'] ?? null)], Js::truthy(...));
    }

    /**
     * O que a edição apagou sem que a pessoa pedisse. Quem edita o cadastro manda o nome, então telefone vazio ali é
     * escolha da pessoa; quem guarda as observações não o manda.
     *
     * @return array<string, string> campo => valor anterior
     */
    private static function erased(array $before, array $after): array
    {
        $out = [];
        $record = array_key_exists('name', $after);
        foreach ($record ? ['internalNotes'] : array_keys(self::CADASTRO) as $field) {
            if (array_key_exists($field, $after) && ! Js::truthy($after[$field]) && Js::truthy($before[$field] ?? null)) {
                $out[$field] = (string) $before[$field];
            }
        }
        $zip = ((array) ($before['address'] ?? []))['zipCode'] ?? null;
        if (Js::truthy($zip) && isset($after['address']) && ! array_key_exists('zipCode', (array) $after['address']) && ! Js::truthy(self::zip($after['address']))) {
            $out['zipCode'] = (string) $zip;
        }

        return $out;
    }
}
