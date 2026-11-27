<?php

namespace Database\Seeders\Demo;

use App\Core\Shared\Validators;
use App\Models\Court;
use App\Models\Demand;
use App\Models\EconomicIndexValue;
use App\Models\Folder;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\ProcessMonitoring;
use App\Models\StakeholderRole;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * seed/demo/matters.ts: 25 processos e casos fictícios por unidade de escala, com partes, históricos, valores, alguns encerrados,
 * importantes e vinculados ao tribunal (monitoramento simulado). Nenhum dado real.
 */
final class DemoMatters
{
    private const DAY = 86400000;

    private const LAWSUITS = [
        ['Ação de cobrança de duplicatas', 'Ação de Cobrança', 'Autor', 'Cobrança de duplicatas mercantis vencidas'],
        ['Reclamação trabalhista — horas extras', 'Reclamação Trabalhista', 'Reclamante', 'Horas extras e reflexos'],
        ['Indenização por danos morais', 'Procedimento Comum Cível', 'Autor', 'Negativação indevida'],
        ['Execução de título extrajudicial', 'Execução de Título Extrajudicial', 'Exequente', 'Cheques sem fundos'],
        ['Mandado de segurança — ICMS', 'Mandado de Segurança', 'Impetrante', 'Exclusão do ICMS da base do PIS/COFINS'],
        ['Divórcio litigioso', 'Divórcio Litigioso', 'Requerente', 'Partilha de bens e guarda'],
        ['Revisional de contrato bancário', 'Procedimento Comum Cível', 'Autor', 'Juros abusivos em financiamento'],
        ['Ação de despejo por falta de pagamento', 'Despejo', 'Autor', 'Aluguéis em atraso'],
        ['Usucapião extraordinária', 'Usucapião', 'Requerente', 'Imóvel urbano'],
        ['Embargos à execução fiscal', 'Embargos à Execução Fiscal', 'Embargante', 'Prescrição do crédito tributário'],
        ['Ação monitória', 'Ação Monitória', 'Autor', 'Contrato de prestação de serviços'],
        ['Reclamação trabalhista — rescisão indireta', 'Reclamação Trabalhista', 'Reclamante', 'Rescisão indireta'],
        ['Ação de alimentos', 'Alimentos', 'Requerente', 'Fixação de pensão alimentícia'],
        ['Obrigação de fazer — plano de saúde', 'Procedimento Comum Cível', 'Autor', 'Cobertura de cirurgia'],
        ['Ação declaratória de inexistência de débito', 'Procedimento Comum Cível', 'Autor', 'Cobrança indevida de telefonia'],
        ['Inventário judicial', 'Inventário', 'Inventariante', 'Partilha de bens do espólio'],
        ['Ação de reintegração de posse', 'Reintegração de Posse', 'Autor', 'Esbulho em área rural'],
        ['Reclamação trabalhista — insalubridade', 'Reclamação Trabalhista', 'Reclamado', 'Adicional de insalubridade'],
        ['Ação anulatória de débito fiscal', 'Procedimento Comum Cível', 'Autor', 'Auto de infração'],
    ];

    private const CASES = [
        ['Consultoria — contrato social', 'Revisão de contrato social e acordo de sócios'],
        ['Planejamento sucessório', 'Holding familiar e doações em vida'],
        ['Due diligence imobiliária', 'Análise documental para aquisição de imóvel'],
        ['Notificação extrajudicial — fornecedor', 'Descumprimento contratual de fornecedor'],
        ['Compliance trabalhista', 'Revisão de políticas internas e contratos'],
        ['Parecer — recuperação de créditos', 'Estratégia de recuperação de crédito'],
    ];

    private const BRANCHES = ['1ª Vara Cível', '2ª Vara Cível', '3ª Vara Cível', '1ª Vara do Trabalho', '2ª Vara da Família', '1ª Vara da Fazenda Pública', 'Juizado Especial Cível'];

    private const FORUMS = ['Foro Central', 'Foro Regional de Santana', 'Foro Regional de Pinheiros', 'Fórum Trabalhista Ruy Barbosa', 'Foro de Campinas'];

    private const MOVES = [
        'Distribuído por sorteio.',
        'Conclusos para despacho.',
        'Despacho: cite-se a parte requerida.',
        'Juntada de petição da parte autora.',
        'Audiência de conciliação designada.',
        'Juntada de contestação.',
        'Réplica apresentada.',
        'Decisão interlocutória: deferida a produção de prova pericial.',
        'Laudo pericial juntado aos autos.',
        'Sentença publicada: julgado parcialmente procedente.',
    ];

    private const DEMANDS = [['Danos morais', 15000], ['Danos materiais', 8200.5], ['Horas extras', 23450], ['Multa contratual', 5000], ['Lucros cessantes', 12000]];

    private static function ms(int $ms): Carbon
    {
        return Carbon::createFromTimestampMsUTC($ms);
    }

    private static function cnj(DemoContext $c, string $tr, string $j = '8'): string
    {
        $n7 = (string) ((int) floor($c->rand() * 9_000_000) + 1_000_000);
        $year = (string) (2019 + (int) floor($c->rand() * 7));
        $origin = str_pad((string) (1 + (int) floor($c->rand() * 400)), 4, '0', STR_PAD_LEFT);

        return $n7.Validators::cnjCheckDigits($n7, $year, $j, $tr, $origin).$year.$j.$tr.$origin;
    }

    public static function seed(DemoContext $c): void
    {
        $tenantId = $c->tenantId;
        $roles = StakeholderRole::query()->whereNull('tenantId')->get();
        $role = static fn (string $name) => $roles->first(fn ($x) => $x->name === $name);
        try {
            $courts = Court::query()->whereIn('code', ['TJSP', 'TRT-2', 'TJRJ', 'TJMG', 'TRF-3'])->get(['id', 'code'])->all();
        } catch (Throwable) {
            $courts = [];
        }
        $lawyers = $c->lawyers();
        $clients = $c->clientIds ?: $c->contactIds;
        $others = array_values(array_filter($c->contactIds, static fn ($id) => ! in_array($id, $clients, true)));
        if (! $clients) {
            return;
        }
        $folders = [];
        foreach (['Contencioso cível', 'Trabalhista', 'Tributário', 'Família e sucessões'] as $i => $name) {
            $folders[] = Folder::query()->create(['tenantId' => $tenantId, 'name' => $name, 'number' => (string) (100 + $i)]);
        }

        $total = 25 * $c->scale;
        $now = (int) floor(microtime(true) * 1000);
        $cases = count(self::CASES);
        for ($i = 0; $i < $total; $i++) {
            $isCase = $i >= $total - $cases;
            $resp = $c->pick($lawyers ?: $c->users);
            $creator = $c->pick($c->users);
            $clientId = $clients[$i % count($clients)];
            $createdAtMs = $now - (20 + (int) floor($c->rand() * 500)) * self::DAY;
            $createdAt = self::ms($createdAtMs);
            $closed = $i % 9 === 4;
            $important = $i % 5 === 0;
            $visibility = $i % 11 === 7 ? 'PRIVATE' : 'PUBLIC';
            $folder = $c->rand() < 0.6 ? $c->pick($folders) : null;
            if ($isCase) {
                [$title, $subject] = self::CASES[$i - ($total - $cases)];
                $clientRole = 'Requerente';
                $data = ['type' => 'CASE', 'title' => $c->index ? "$title (".($i + 1).')' : $title, 'subject' => $subject];
            } else {
                [$title, $action, $cRole, $subject] = self::LAWSUITS[$i % count(self::LAWSUITS)];
                $clientRole = $cRole;
                $trab = $action === 'Reclamação Trabalhista';
                // `courts.find(...)` reavalia o sorteio a cada órgão visitado, como no original.
                $court = null;
                foreach ($courts as $candidate) {
                    if ($candidate->code === ($trab ? 'TRT-2' : $c->pick(['TJSP', 'TJSP', 'TJRJ', 'TJMG']))) {
                        $court = $candidate;
                        break;
                    }
                }
                $monitored = ! $closed && $i % 4 === 1;
                $data = ['type' => 'LAWSUIT', 'title' => $c->index ? "$title (".($i + 1).')' : $title, 'instance' => $i % 7 === 3 ? 'SECOND' : 'FIRST'];
                $data['cnjNumber'] = $trab ? self::cnj($c, '02', '5') : self::cnj($c, '26');
                $data['courtId'] = $court?->id;
                $data['courtDivision'] = null;
                $data['courtBranch'] = $trab ? $c->pick(['1ª Vara do Trabalho', '45ª Vara do Trabalho']) : $c->pick(self::BRANCHES);
                $data['courtForum'] = $trab ? 'Fórum Trabalhista Ruy Barbosa' : $c->pick(self::FORUMS);
                $data['actionType'] = $action;
                $data['subject'] = $subject;
                $data['claimValue'] = DemoContext::fixed(DemoContext::round((5000 + $c->rand() * 150000) * 100) / 100);
                $data['distributedAt'] = Carbon::parse(self::ms($createdAtMs - 10 * self::DAY)->format('Y-m-d').'T00:00:00Z')->utc();
                $data['isMonitored'] = $monitored;
                $data['monitorStatus'] = $monitored ? 'LINKED' : null;
            }
            $data += ['tenantId' => $tenantId, 'folderId' => $folder?->id, 'responsibleId' => $resp['id'], 'createdById' => $creator['id'], 'visibility' => $visibility, 'isImportant' => $important, 'status' => $closed ? 'CLOSED' : 'ACTIVE'];
            $data['closedAt'] = $closed ? self::ms($now - (int) floor($c->rand() * 60) * self::DAY) : null;
            $data['honoraryBannerDismissed'] = $c->rand() < 0.3;
            $data['createdAt'] = $createdAt;
            $m = Matter::query()->create($data);
            $c->matterIds[] = $m->id;

            // Partes: cliente principal + (às vezes) um segundo cliente + parte contrária com a qualificação oposta.
            $cr = $role($clientRole);
            $opposite = $cr?->oppositeId ? $roles->first(fn ($x) => $x->id === $cr->oppositeId) : null;
            MatterParty::query()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $clientId, 'roleId' => $cr?->id, 'isClient' => true, 'isMainClient' => true]);
            if ($i % 6 === 2 && count($clients) > 1) {
                $second = $clients[($i + 3) % count($clients)];
                if ($second !== $clientId) {
                    MatterParty::query()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $second, 'roleId' => $cr?->id, 'isClient' => true]);
                }
            }
            if ($others) {
                MatterParty::query()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $others[$i % count($others)], 'roleId' => $opposite?->id, 'isClient' => false]);
            }

            if ($isCase) {
                continue;
            }
            // Históricos (manuais e, se monitorado, automáticos)
            $n = 1 + (int) floor($c->rand() * 5);
            $last = null;
            for ($k = 0; $k < $n; $k++) {
                $atMs = $createdAtMs + ($k + 1) * (2 + (int) floor($c->rand() * 25)) * self::DAY;
                if ($atMs > $now) {
                    break;
                }
                $at = self::ms($atMs)->setTime(12 + (int) floor($c->rand() * 8), (int) floor($c->rand() * 60), 0, 0);
                $auto = $data['isMonitored'] && $k % 2 === 1;
                Movement::query()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'source' => $auto ? 'AUTOMATIC' : 'MANUAL', 'occurredAt' => $at, 'contentHtml' => '<p>'.self::MOVES[($k + $i) % count(self::MOVES)].'</p>', 'responsibleId' => $auto ? null : $resp['id'], 'createdById' => $auto ? null : $resp['id']]);
                if (! $last || $at->gt($last)) {
                    $last = $at;
                }
            }
            if ($last) {
                $m->update(['lastMovementAt' => $last]);
            }
            if ($data['isMonitored'] && $data['cnjNumber']) {
                $monitoring = ProcessMonitoring::upsertOne(['tenantId' => $tenantId, 'cnjNumber' => $data['cnjNumber']], ['initialized' => true, 'lastCompleteAt' => Carbon::now()]);
                MonitoringTarget::upsertOne(['tenantId' => $tenantId, 'targetKey' => 'matter:'.$m->id], ['matterId' => $m->id, 'monitoringId' => $monitoring->id, 'initialized' => true]);
            }
            // Valores
            if ($i % 3 !== 2) {
                $count = 1 + (int) floor($c->rand() * 2);
                for ($k = 0; $k < $count; $k++) {
                    [$subject, $base] = self::DEMANDS[($i + $k) % count(self::DEMANDS)];
                    $original = DemoContext::round($base * (0.6 + $c->rand()) * 100) / 100;
                    $year = 2023 + (int) floor($c->rand() * 3);
                    $month = 1 + (int) floor($c->rand() * 12);
                    Demand::query()->create([
                        'tenantId' => $tenantId, 'matterId' => $m->id, 'subject' => $subject, 'originalValue' => DemoContext::fixed($original),
                        'baseDate' => Carbon::parse(sprintf('%d-%02d-01T00:00:00Z', $year, $month))->utc(),
                        'indexCode' => 'IPCA', 'interestType' => 1, 'interestPct' => '1',
                        'risk' => 1 + (int) floor($c->rand() * 3),
                        'provisionPct' => (string) [25, 50, 75, 100][(int) floor($c->rand() * 4)],
                        'correctedValue' => null,
                    ]);
                }
            }
            // Um recurso de 2º grau em alguns processos
            if ($i % 7 === 3) {
                $tj = null;
                foreach ($courts as $candidate) {
                    if ($candidate->code === 'TJSP') {
                        $tj = $candidate;
                        break;
                    }
                }
                MatterInstance::query()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'kind' => 'APPEAL', 'instance' => 'SECOND', 'courtId' => $tj?->id, 'status' => 'ACTIVE']);
            }
        }
        // Apenso: o segundo processo apensado ao primeiro
        if (count($c->matterIds) > 2) {
            Matter::query()->where('id', $c->matterIds[2])->firstOrFail()->update(['parentMatterId' => $c->matterIds[0]]);
        }
    }

    /**
     * Série mensal FICTÍCIA do IPCA (número-índice) de 2020-01 a 2026-09 em EconomicIndexValue (tabela global).
     * Os valores são ilustrativos para o cálculo de "Atualizar valores" — NÃO são os índices oficiais do IBGE.
     */
    public static function seedEconomicIndexes(): int
    {
        $rows = [];
        $value = 5331.42;
        $seed = 7;
        for ($y = 2020; $y <= 2026; $y++) {
            for ($mo = 1; $mo <= 12; $mo++) {
                if ($y === 2026 && $mo > 9) {
                    break;
                }
                $rows[] = ['indexCode' => 'IPCA', 'month' => Carbon::createFromTimestampUTC(gmmktime(0, 0, 0, $mo, 1, $y)), 'value' => number_format($value, 8, '.', '')];
                $seed = ($seed * 9301 + 49297) % 233280;
                $value *= 1 + (0.15 + ($seed / 233280) * 0.75) / 100;
            }
        }
        EconomicIndexValue::insertRows($rows, 'admin', true);

        return count($rows);
    }
}
