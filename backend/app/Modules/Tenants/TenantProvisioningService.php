<?php

namespace App\Modules\Tenants;

use App\Core\Shared\Money;
use App\Models\ActivityTitleItem;
use App\Models\CostCenter;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\OfficeBillingSettings;
use App\Models\Tag;
use App\Models\TaskList;

/**
 * Seed por escritório, executado na criação do tenant (instalação, cadastro, Super Admin).
 * Grava pela conexão administrativa: chame dentro de `Db::adminTx`, como no original.
 */
class TenantProvisioningService
{
    private const CATEGORIES = [
        ['name' => 'Adiantamento de despesas', 'color' => '#999A00', 'defaultFor' => 'ADVANCE_EXPENSE', 'isSystem' => true],
        ['name' => 'Aluguel', 'color' => '#FF0000'], ['name' => 'Anuidade OAB', 'color' => '#FF6562'], ['name' => 'CSLL', 'color' => '#000000'],
        ['name' => 'Capitalização sócios', 'color' => '#CE62CE'], ['name' => 'Condomínio', 'color' => '#FF6562'], ['name' => 'Contador', 'color' => '#9B0000'],
        ['name' => 'Despesa do cliente', 'color' => '#999A00', 'defaultFor' => 'EXPENSE', 'isSystem' => true], ['name' => 'GPS - INSS', 'color' => '#C0C0C0'],
        ['name' => 'Honorários', 'color' => '#5DFFFF', 'defaultFor' => 'HONORARY', 'isSystem' => true], ['name' => 'IPTU', 'color' => '#666666'],
        ['name' => 'Impostos', 'color' => '#000000', 'children' => ['COFINS', 'IRRF', 'PIS']], ['name' => 'Limpeza', 'color' => '#6563CF'],
        ['name' => 'Marketing', 'color' => '#FF6600'], ['name' => 'PróLabore', 'color' => '#CD9A24'], ['name' => 'Rendimentos financeiros', 'color' => '#15FFFF'],
        ['name' => 'Saldo inicial', 'color' => '#014070', 'defaultFor' => 'STARTING_BALANCE', 'isSystem' => true], ['name' => 'Salários', 'color' => '#FF0000'],
        ['name' => 'Suprimentos escritório', 'color' => '#FF9960'], ['name' => 'Tarifas Bancárias', 'color' => '#6563CF'], ['name' => 'Taxa assistencial', 'color' => '#2E60FF'],
    ];

    /**
     * Tabelas de títulos (Configurações › Tabelas) com que todo escritório começa: as do escritório "Orvya Digital"
     * em 12/11/2026, sem observação padrão. Depois de criadas, pertencem ao escritório.
     */
    public const ACTIVITY_TITLES = [
        'TASK' => ['Aguardar decurso de prazo', 'Atendimento', 'Citação', 'Cópia do Processo', 'Diligências', 'Enviar mensagem', 'Solicitar documentos'],
        'EVENT' => ['Atendimento presencial', 'Reunião', 'Videoconferência'],
        'DEADLINE' => [
            'Alegações finais', 'Contestação', 'Cumprimento de determinação', 'Defesa prévia', 'Embargos de declaração', 'Impugnação à contestação',
            'Manifestação', 'Petição', 'Recurso de apelação', 'Resposta à acusação', 'Réplica',
        ],
        'HEARING' => [
            'Audiência Preliminar', 'Audiência Una', 'Audiência de Conciliação', 'Audiência de Instrução', 'Audiência de Instrução e Julgamento', 'Audiência de Mediação',
        ],
    ];

    /**
     * Etiquetas com que todo escritório começa (16/12/2026, pedido do dono). Depois de criadas, pertencem ao escritório:
     * podem ser renomeadas, recoloridas ou excluídas. Os escritórios anteriores receberam as mesmas pela migração
     * 20261217160000_default_tags, sem repetir nome que já tinham.
     */
    public const DEFAULT_TAGS = [
        ['name' => 'Urgente', 'color' => 'red'],
        ['name' => 'Importante', 'color' => 'amber'],
        ['name' => 'Resolvido', 'color' => 'green'],
        ['name' => 'Em análise', 'color' => 'yellow'],
    ];

    public function provision(string $tenantId, string $ownerUserId): void
    {
        $titles = [];
        foreach (self::ACTIVITY_TITLES as $type => $names) {
            foreach ($names as $name) {
                $titles[] = ['tenantId' => $tenantId, 'type' => $type, 'name' => $name, 'defaultDescription' => null];
            }
        }
        ActivityTitleItem::insertRows($titles, 'admin');
        foreach (self::CATEGORIES as $c) {
            $parent = FinancialCategory::admin()->create([
                'tenantId' => $tenantId, 'name' => $c['name'], 'color' => $c['color'], 'defaultFor' => $c['defaultFor'] ?? null,
                'isSystem' => ! empty($c['isSystem']), 'allowsEntries' => ! isset($c['children']),
            ]);
            foreach ($c['children'] ?? [] as $child) {
                FinancialCategory::admin()->create(['tenantId' => $tenantId, 'name' => $child, 'color' => $c['color'], 'parentId' => $parent->id, 'isSystem' => false]);
            }
        }
        CostCenter::insertRows(array_map(static fn ($name) => ['tenantId' => $tenantId, 'name' => $name], ['Trabalhista', 'Família', 'Tributário', 'Civil']), 'admin');
        FinancialAccount::admin()->create(['tenantId' => $tenantId, 'name' => 'Conta padrão', 'kind' => 'OTHER', 'isDefault' => true]);
        $this->ensureUserDefaults($tenantId, $ownerUserId);
        OfficeBillingSettings::admin()->create(['tenantId' => $tenantId, 'nextInvoiceNumber' => 1, 'taxes' => Money::DEFAULT_TAX_RULES]);
        foreach (self::DEFAULT_TAGS as $tag) {
            Tag::admin()->create(['tenantId' => $tenantId, 'name' => $tag['name'], 'color' => $tag['color']]);
        }
    }

    /** Lista de tarefas padrão do usuário no escritório (criada ao entrar/ser convidado). */
    public function ensureUserDefaults(string $tenantId, string $userId): void
    {
        $exists = TaskList::admin()->where('tenantId', $tenantId)->where('ownerId', $userId)->where('isDefault', true)->first();
        if (! $exists) {
            TaskList::admin()->create(['tenantId' => $tenantId, 'ownerId' => $userId, 'name' => 'Lista de tarefas', 'isDefault' => true]);
        }
    }
}
