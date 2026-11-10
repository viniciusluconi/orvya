<?php

namespace Tests\Feature;

use App\Core\Shared\Schemas\Activities;
use App\Core\Shared\Schemas\Kanban;
use App\Core\Shared\Schemas\Workspace;
use PHPUnit\Framework\TestCase;

/** Contratos compartilhados da rotina (packages/shared/src/contracts.test.ts e shared.test.ts). */
class ActivitiesContractsTest extends TestCase
{
    public function test_valida_intervalos_de_atividades_e_cartoes(): void
    {
        foreach ([Activities::activityListQuery(), Kanban::kanbanCardsQuery()] as $schema) {
            $this->assertFalse($schema->safeParse(['from' => 'não-é-data'])['success']);
            $this->assertTrue($schema->safeParse(['from' => '2026-10-27', 'to' => '2026-10-28T23:59:59-03:00'])['success']);
        }
    }

    public function test_atualizacao_parcial_nao_aplica_defaults_de_criacao(): void
    {
        $activity = Activities::activityUpdate()->parse(['title' => 'Novo título']);
        $this->assertSame('Novo título', $activity['title']);
        $this->assertArrayNotHasKey('priority', $activity);
        $this->assertArrayNotHasKey('allDay', $activity);
    }

    public function test_distingue_totais_ocultos_de_totais_zerados_e_exige_serializacao_monetaria_textual(): void
    {
        $base = ['activeConsultations' => 0, 'honorariesToBill' => null, 'expensesToBill' => null, 'documents30d' => 0, 'movements30d' => 0, 'updatedAt' => '2026-11-03T00:00:00Z'];
        $schema = Workspace::workspaceStatistics();
        $this->assertTrue($schema->safeParse($base)['success']);
        $this->assertTrue($schema->safeParse(['honorariesToBill' => '123.45', 'expensesToBill' => '0'] + $base)['success']);
        $this->assertFalse($schema->safeParse(['honorariesToBill' => 123.45] + $base)['success']);
        $this->assertFalse($schema->safeParse(['updatedAt' => 'inválida'] + $base)['success']);
    }

    public function test_recusa_metricas_incompletas_ou_contadores_negativos(): void
    {
        $base = ['commitments' => ['today' => 0, 'overdue' => 0, 'next7Days' => 0], 'matters' => ['newMovementsToday' => 0, 'withoutMovements30dActive' => 0, 'withoutMovements60dActive' => 0], 'signatures' => ['pending' => 0, 'signedToday' => 0, 'canceled' => 0]];
        $schema = Workspace::workspaceSummary();
        $this->assertTrue($schema->safeParse($base)['success']);
        $this->assertFalse($schema->safeParse(['signatures' => []] + $base)['success']);
        $this->assertFalse($schema->safeParse(['commitments' => ['today' => -1] + $base['commitments']] + $base)['success']);
    }

    public function test_acao_rapida_normaliza_data_vazia_e_exige_ao_menos_um_campo(): void
    {
        $schema = Activities::activityQuick();
        $this->assertSame(['priority' => 2], $schema->parse(['priority' => 2]));
        $this->assertSame(['dueDate' => null], $schema->parse(['dueDate' => null]));
        $this->assertSame(['dueDate' => null], $schema->parse(['dueDate' => '']));
        $this->assertFalse($schema->safeParse([])['success']);
    }
}
