<?php

namespace App\Modules\Trash;

use App\Models\Activity;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Matter;
use Illuminate\Console\Command;

/**
 * Devolve a marca de origem (`restrictedMatterId`) a tarefas, eventos, atendimentos e documentos soltos na exclusão de
 * processos em segredo de justiça públicos no escritório, feita antes de a exclusão gravar essa marca: sem ela, o
 * Assistente os lê como itens comuns. A lista do que cada exclusão soltou vem da auditoria, e só muda o que continua
 * solto. Ninguém passa a ver ou deixa de ver nada no Orvya.
 *
 *   php artisan orvya:segredo-na-lixeira              simula: conta o que mudaria, por tipo
 *   php artisan orvya:segredo-na-lixeira --executar   grava
 */
class SecretMatterLinksCommand extends Command
{
    private const KINDS = ['activities' => ['Atividades', Activity::class], 'consultations' => ['Atendimentos', Consultation::class], 'documents' => ['Documentos', Document::class]];

    protected $signature = 'orvya:segredo-na-lixeira
        {--executar : Grava; sem a opção, só simula}
        {--escritorio= : Só o escritório com este ID}';

    protected $description = 'Marca o que foi solto de processos em segredo de justiça excluídos, para ficar fora do Assistente';

    public function handle(): int
    {
        $tenant = $this->option('escritorio') ?: null;
        $write = (bool) $this->option('executar');
        $matters = Matter::admin()->where('judicialSecrecy', true)->whereNotNull('deletedAt')->when($tenant, static fn ($q) => $q->where('tenantId', $tenant))->orderBy('id')->get(['id', 'tenantId']);
        $counts = array_fill_keys(array_keys(self::KINDS), 0);
        foreach ($matters as $m) {
            $after = AuditLog::admin()->where('tenantId', $m->tenantId)->where('entity', 'Matter')->where('entityId', $m->id)->where('action', 'matter.delete')->orderByDesc('createdAt')->first(['id', 'after'])?->after;
            $unlinked = is_array($after) && is_array($after['unlinked'] ?? null) ? $after['unlinked'] : [];
            foreach (self::KINDS as $key => [, $model]) {
                $rows = $model::admin()->where('tenantId', $m->tenantId)->whereIn('id', (array) ($unlinked[$key] ?? []))->whereNull('matterId')->whereNull('restrictedMatterId');
                $counts[$key] += $write ? $rows->update(['restrictedMatterId' => $m->id]) : $rows->count();
            }
        }
        $this->table(['Tipo', 'Itens'], array_map(static fn (string $key) => [self::KINDS[$key][0], $counts[$key]], array_keys(self::KINDS)));
        $this->info(($write ? 'Itens marcados: ' : 'Simulação: itens a marcar: ').array_sum($counts).' · processos em segredo de justiça na lixeira: '.$matters->count().'.'.($write ? '' : ' Nada foi gravado; para gravar, use --executar.'));

        return self::SUCCESS;
    }
}
