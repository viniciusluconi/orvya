<?php

namespace App\Modules\SupportMcp;

/** As ferramentas como o assistente as vê. `cliente` é preenchido pelo Chatwoot com a identidade confirmada. */
final class ToolDefinitions
{
    public const ACCESS_ACTIONS = ['desbloquear_login', 'enviar_redefinicao_de_senha', 'liberar_emails', 'reenviar_meu_convite', 'encerrar_todas_as_sessoes'];

    public const INVOICE_ACTIONS = ['listar_faturas', 'gerar_pix', 'gerar_boleto', 'enviar_por_email', 'conferir_pagamento', 'mudar_vencimento'];

    public const SUBSCRIPTION_ACTIONS = ['ver_planos', 'mudar_plano', 'cancelar_renovacao', 'desfazer_cancelamento', 'desistir_da_mudanca_agendada', 'desistir_da_contratacao', 'mudar_forma_de_pagamento', 'estender_teste', 'conferir_assinatura'];

    public const PAYMENT_METHODS = ['PIX', 'BOLETO', 'CREDIT_CARD'];

    /** @return list<array<string, mixed>> */
    public static function all(): array
    {
        $confirmed = self::choice(['sim'], 'Só envie depois que a pessoa leu a prévia desta ação em uma mensagem anterior e respondeu que confirma.');

        return [
            self::tool('resumo_da_conta', 'Resumo da conta',
                'Quem é a pessoa, os escritórios dela, o perfil de acesso, a situação do escritório, do plano e do teste grátis, o uso dos limites e bloqueios de login ou de e-mail. Comece por aqui quando a resposta depende da conta.',
                [], [], true),
            self::tool('diagnosticar_conta', 'Diagnosticar a conta',
                'Verifica de uma vez acesso, plano, limites, faturas, convites, buscas de processos, nomes de publicações, conexão com o ODSign e contas de cobrança, e lista os problemas encontrados com a solução. Use quando algo não funciona, sumiu, não chega ou dá erro.',
                [], [], true),
            self::tool('consultar_app', 'Consultar o app',
                'Lê os dados de uma área do Orvya com as permissões da própria pessoa. Sem id, lista; com id, mostra o registro. Atividades são a agenda e as tarefas: para os próximos compromissos, informe de = hoje. Áreas que só existem com id: historico_da_atividade, eventos_do_envelope (id do envelope), conexao_de_cobranca e certificado_efi (id da conta financeira). Em andamentos, o id é o do processo. Em cobrancas_de_clientes, informe conta_id.',
                [
                    'area' => self::choice(array_keys(AppCatalog::AREAS), 'Área do app.'),
                    'id' => self::text('Id de um registro devolvido por outra consulta.'),
                    'busca' => self::text('Texto procurado na lista, como nome, número CNJ ou título.'),
                    'de' => self::text('Primeiro dia do período, em AAAA-MM-DD. Vale em atividades, lancamentos, honorarios e despesas.'),
                    'ate' => self::text('Último dia do período, em AAAA-MM-DD.'),
                    'conta_id' => self::text('Id da conta financeira.'),
                    'pagina' => self::text('Valor de nextCursor da consulta anterior, para ver os próximos.'),
                ], ['area'], true),
            self::tool('executar_no_app', 'Executar no app',
                'Faz no Orvya, em nome da pessoa e com as permissões dela, uma ação que conserta ou reverte algo. Descubra o id com consultar_app ou diagnosticar_conta, diga o que vai fazer e só execute com a concordância da pessoa.',
                [
                    'acao' => self::choice(array_keys(AppCatalog::ACTIONS), 'Ação.'),
                    'id' => self::text('Id do registro, exigido em todas as ações, menos testar_conexao_odsign, sincronizar_odsign e sincronizar_cobrancas_de_clientes.'),
                    'conta_id' => self::text('Id da conta financeira, nas ações de cobranças de clientes.'),
                    'data' => self::text('Nova data, em AAAA-MM-DD, para remarcar ou mudar vencimento.'),
                    'email_de_destino' => self::text('E-mail que recebe a cobrança reenviada.'),
                ], ['acao'], false),
            self::tool('corrigir_acesso', 'Corrigir o acesso',
                'Resolve o acesso da própria pessoa: desbloqueia o login após muitas tentativas, envia o link para redefinir a senha ao e-mail cadastrado, libera o envio de e-mails que voltaram, reenvia o convite dela ou encerra todas as sessões abertas (ela terá de entrar de novo).',
                ['acao' => self::choice(self::ACCESS_ACTIONS, 'Ação.')], ['acao'], false),
            self::tool('cobranca_do_plano', 'Cobranças do plano',
                'Faturas da assinatura do Orvya, só para administradores do escritório: listar, gerar o Pix ou o boleto, enviar a fatura por e-mail, conferir no provedor se um pagamento entrou (libera o acesso quando entrou) e mudar o vencimento de uma fatura em aberto para até '.SupportBilling::DUE_DATE_DAYS.' dias à frente, uma vez por fatura.',
                [
                    'acao' => self::choice(self::INVOICE_ACTIONS, 'Ação.'),
                    'fatura_id' => self::text('Id da fatura, exigido em todas as ações, menos listar_faturas.'),
                    'data' => self::text('Novo vencimento, em AAAA-MM-DD.'),
                ], ['acao'], false),
            self::tool('alterar_assinatura', 'Alterar a assinatura',
                'Plano do escritório, só para administradores. mudar_plano, cancelar_renovacao, desistir_da_contratacao e mudar_forma_de_pagamento funcionam em duas etapas: sem confirmado, só devolvem a prévia; mostre a prévia e espere a resposta. Quando a pessoa confirmar, chame de novo com os mesmos dados e confirmado = sim. estender_teste dá mais '.SupportBilling::TRIAL_DAYS.' dias, uma vez por escritório. A primeira contratação é feita pela pessoa em Configurações › Plano de uso.',
                [
                    'acao' => self::choice(self::SUBSCRIPTION_ACTIONS, 'Ação.'),
                    'plano' => self::text('Código do plano, como aparece em ver_planos.'),
                    'ciclo' => self::choice(['MONTHLY', 'YEARLY'], 'Mensal ou anual.'),
                    'forma_de_pagamento' => self::choice(self::PAYMENT_METHODS, 'Nova forma de pagamento.'),
                    'motivo' => self::text('Motivo do cancelamento, nas palavras da pessoa, em até 100 caracteres.'),
                    'confirmado' => $confirmed,
                ], ['acao'], false, true),
            self::tool('estornar_fatura', 'Estornar uma fatura',
                'Estorna uma fatura do plano paga por Pix ou cartão, só para administradores. Vale para pagamento em duplicidade (estorna a repetida e mantém o plano) e para arrependimento em até '.SupportBilling::REFUND_DAYS.' dias do pagamento (estorna tudo e encerra a assinatura na hora). Funciona em duas etapas: sem confirmado, só devolve a prévia; mostre a prévia e espere a resposta. Quando a pessoa confirmar, chame de novo com os mesmos dados e confirmado = sim.',
                [
                    'fatura_id' => self::text('Id da fatura, obtido em cobranca_do_plano.'),
                    'motivo' => self::text('Motivo do estorno, nas palavras da pessoa.'),
                    'confirmado' => $confirmed,
                ], ['fatura_id', 'motivo'], false, true),
        ];
    }

    /**
     * @param  array<string, array<string, mixed>>  $properties
     * @param  list<string>  $required
     * @return array<string, mixed>
     */
    private static function tool(string $name, string $title, string $description, array $properties, array $required, bool $readOnly, bool $destructive = false): array
    {
        return [
            'name' => $name, 'title' => $title, 'description' => $description,
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'cliente' => self::text('Identidade confirmada da pessoa.'),
                    'escritorio' => self::text('Nome do escritório, só quando a pessoa participa de mais de um. Em branco, vale o último que ela usou.'),
                ] + $properties,
                'required' => ['cliente', ...$required],
                'additionalProperties' => false,
            ],
            'annotations' => ['title' => $title, 'readOnlyHint' => $readOnly, 'destructiveHint' => $destructive, 'openWorldHint' => false],
        ];
    }

    /** @return array<string, mixed> */
    private static function text(string $description): array
    {
        return ['type' => 'string', 'description' => $description];
    }

    /**
     * @param  list<string>  $values
     * @return array<string, mixed>
     */
    private static function choice(array $values, string $description): array
    {
        return ['type' => 'string', 'enum' => $values, 'description' => $description];
    }
}
