<?php

namespace App\Modules\SupportMcp;

/** O que o assistente alcança pelas rotas do app. Só entra o que é leitura, conserto ou reversível: nada que exclua dados. */
final class AppCatalog
{
    /**
     * Áreas de consulta: rota da lista, rota de um registro e filtros fixos.
     *
     * @var array<string, array{list?: string, item?: string, method?: string, defaults?: array<string, string>}>
     */
    public const AREAS = [
        'perfil' => ['list' => 'me/profile'],
        'preferencias' => ['list' => 'me/preferences'],
        'sessoes_abertas' => ['list' => 'auth/sessions'],
        'avisos' => ['list' => 'alerts', 'item' => 'alerts/{id}'],
        'escritorio' => ['list' => 'office'],
        'uso_do_plano' => ['list' => 'office/usage'],
        'dados_de_faturamento' => ['list' => 'office/billing-settings'],
        'usuarios' => ['list' => 'office/members'],
        'equipes' => ['list' => 'office/teams', 'item' => 'office/teams/{id}'],
        'clientes_do_portal' => ['list' => 'office/portal-clients'],
        'contatos' => ['list' => 'contacts', 'item' => 'contacts/{id}'],
        'processos' => ['list' => 'matters/search', 'item' => 'matters/{id}/overview', 'method' => 'POST', 'defaults' => ['status' => 'ALL']],
        'andamentos' => ['list' => 'movements', 'item' => 'matters/{id}/movements'],
        'atividades' => ['list' => 'activities', 'item' => 'activities/{id}'],
        'historico_da_atividade' => ['item' => 'activities/{id}/history'],
        'lixeira_de_atividades' => ['list' => 'activities/trash'],
        'atendimentos' => ['list' => 'consultations', 'item' => 'consultations/{id}', 'defaults' => ['status' => 'ALL']],
        'workflows' => ['list' => 'workflows'],
        'publicacoes' => ['list' => 'publications', 'item' => 'publications/{id}'],
        'nomes_de_publicacoes' => ['list' => 'publication-searches'],
        'buscas_de_processos' => ['list' => 'lawsuit-monitors', 'item' => 'lawsuit-monitors/{id}'],
        'vagas_de_monitoramento' => ['list' => 'lawsuit-monitors/quota'],
        'situacao_dos_tribunais' => ['list' => 'court-status'],
        'tribunais_atendidos' => ['list' => 'court-status/coverage'],
        'documentos' => ['list' => 'documents', 'item' => 'documents/{id}'],
        'modelos_de_documento' => ['list' => 'document-templates', 'item' => 'document-templates/{id}'],
        'conexao_odsign' => ['list' => 'odsign/connection'],
        'envelopes' => ['list' => 'odsign/envelopes', 'item' => 'odsign/envelopes/{id}'],
        'eventos_do_envelope' => ['item' => 'odsign/envelopes/{id}/events'],
        'contas_financeiras' => ['list' => 'financial/accounts', 'item' => 'financial/accounts/{id}'],
        'conexao_de_cobranca' => ['item' => 'financial/accounts/{id}/charge-provider'],
        'certificado_efi' => ['item' => 'financial/efi/{id}/certificate'],
        'lancamentos' => ['list' => 'financial/entries', 'item' => 'financial/entries/{id}'],
        'cobrancas_de_clientes' => ['list' => 'financial/charges', 'item' => 'financial/charges/{id}/detail'],
        'faturas_de_clientes' => ['list' => 'financial/bills', 'item' => 'financial/bills/{id}'],
        'honorarios' => ['list' => 'honoraries', 'item' => 'honoraries/{id}'],
        'despesas' => ['list' => 'expenses', 'item' => 'expenses/{id}'],
        'calculos' => ['list' => 'calculations', 'item' => 'calculations/{id}'],
    ];

    /**
     * Ações: método, rota e campos do corpo (campo da rota => parâmetro da ferramenta).
     *
     * @var array<string, array{0: string, 1: string, 2?: array<string, string>, 3?: array<string, string>}>
     */
    public const ACTIONS = [
        'reenviar_convite_de_usuario' => ['POST', 'office/members/{id}/resend-invite'],
        'reenviar_convite_do_portal' => ['POST', 'office/portal-clients/{id}/resend-invite'],
        'repetir_busca_de_processos' => ['POST', 'lawsuit-monitors/{id}/retry'],
        'repetir_importacao_da_busca' => ['POST', 'lawsuit-monitors/{id}/retry-auto-import'],
        'pausar_busca_de_processos' => ['POST', 'lawsuit-monitors/{id}/pause'],
        'retomar_busca_de_processos' => ['POST', 'lawsuit-monitors/{id}/resume'],
        'vincular_processo_ao_tribunal' => ['POST', 'matters/{id}/monitor'],
        'reabrir_processo' => ['POST', 'matters/{id}/reopen'],
        'reabrir_atendimento' => ['POST', 'consultations/{id}/reopen'],
        'restaurar_atividade' => ['POST', 'activities/{id}/restore'],
        'reabrir_atividade' => ['POST', 'activities/{id}/reopen'],
        'remarcar_atividade' => ['POST', 'activities/{id}/reschedule', ['date' => 'data'], ['preset' => 'DATE']],
        'restaurar_publicacao' => ['POST', 'publications/{id}/restore'],
        'testar_conexao_odsign' => ['POST', 'odsign/connection/test'],
        'sincronizar_odsign' => ['POST', 'odsign/sync'],
        'reenviar_envelope' => ['POST', 'odsign/envelopes/{id}/resend'],
        'restaurar_envelope' => ['POST', 'odsign/envelopes/{id}/restore'],
        'verificar_avisos_de_pagamento' => ['POST', 'financial/accounts/{id}/charge-provider/webhook/verify'],
        'testar_certificado_efi' => ['POST', 'financial/efi/{id}/certificate/test'],
        'sincronizar_extrato_efi' => ['POST', 'financial/efi/{id}/statement/sync'],
        'sincronizar_cobrancas_de_clientes' => ['POST', 'financial/charges/sync', ['accountId' => 'conta_id']],
        'reenviar_cobranca_ao_cliente' => ['POST', 'financial/charges/{id}/resend', ['accountId' => 'conta_id', 'email' => 'email_de_destino']],
        'mudar_vencimento_da_cobranca' => ['POST', 'financial/charges/{id}/due-date', ['accountId' => 'conta_id', 'dueDate' => 'data']],
        'recalcular_calculo' => ['POST', 'calculations/{id}/run'],
    ];
}
