<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Novidades dos módulos e funções do Orvya no mural das telas públicas (login, cadastro, recuperação de senha e
 * convite), com as datas em que cada recurso chegou ao app. As notas das versões saíram do mural nesta versão.
 *
 * - IDs fixos e `ON CONFLICT DO NOTHING`: rodar de novo não duplica nem desfaz o que o Super Admin editou ou excluiu
 *   depois (Super Admin › Configurações › Notícias).
 * - "orvya-agenda" (da migration 2026_11_22_150000) recebe o texto e a data da novidade da Agenda só se ainda estiver
 *   como foi criada (sem edição no Super Admin).
 * - Horário das datas: 9h de Brasília (12h UTC).
 */
return new class extends Migration
{
    private const NEWS = [
        ['orvya-novidade-processos', '2026-10-20', 'Processos importados pelo número CNJ ou pela OAB',
            'Busque o processo pelo número CNJ ou encontre os processos de um advogado pela OAB. O Orvya importa as partes por polo, o juízo e os andamentos, e tudo fica reunido na ficha do processo, com as atividades, os documentos e o financeiro do caso.'],
        ['orvya-novidade-monitoramento', '2026-10-22', 'Andamentos dos tribunais chegam sozinhos',
            'Vincule o processo ao tribunal e o Orvya passa a consultar os andamentos todos os dias. Cada andamento novo entra na ficha do processo, e o responsável recebe o aviso no sino e por e-mail.'],
        ['orvya-novidade-publicacoes', '2026-10-27', 'Publicações do Diário de Justiça Eletrônico Nacional em uma lista',
            'Cadastre os nomes e as OABs do escritório, e o Orvya reúne as publicações encontradas no Diário de Justiça Eletrônico Nacional. Ligue cada publicação ao processo e crie o prazo a partir do texto, sem redigitar.'],
        ['orvya-novidade-workflows', '2026-10-29', 'Workflows criam as tarefas que se repetem',
            'Monte uma lista de tarefas com prazos e responsáveis e aplique em um prazo, em uma audiência ou ao tratar uma publicação. O Orvya cria as tarefas com as datas calculadas, e a simulação mostra as datas antes de aplicar.'],
        ['orvya-novidade-crm', '2026-10-31', 'Atendimentos acompanhados em quadros por etapas',
            'Registre a conversa com o cliente, acompanhe as próximas ações num quadro com as etapas do escritório e, quando o caso fechar, transforme o atendimento em processo sem digitar tudo de novo.'],
        ['orvya-novidade-contatos', '2026-11-03', 'Clientes e contatos em um só cadastro',
            'Pessoas físicas e jurídicas ficam ligadas aos processos, aos atendimentos e ao financeiro. Importe uma planilha, mescle cadastros duplicados e consulte na ficha tudo o que o escritório tem de cada cliente.'],
        ['orvya-novidade-documentos', '2026-11-05', 'Modelos de documentos gerados em PDF ou Word',
            'Crie procurações, contratos e outros modelos com as variáveis do cliente, do processo e do escritório. Na hora de gerar, o Orvya preenche os dados e entrega o documento em PDF ou Word, pronto para baixar ou compartilhar com o cliente.'],
        ['orvya-novidade-financeiro', '2026-11-06', 'Financeiro com honorários, faturas e fluxo de caixa',
            'Lance entradas, saídas e transferências ligadas aos clientes e aos processos, controle os honorários e as despesas de cada caso, emita faturas com as retenções calculadas e acompanhe o fluxo de caixa mês a mês.'],
        ['orvya-novidade-calculos', '2026-11-07', 'Cálculos de atualização com memória em PDF',
            'Informe as parcelas, escolha o índice de correção e a regra de juros, e o Orvya calcula cada parcela, com multa e honorários. A memória de cálculo sai em PDF, pronta para juntar ao processo.'],
        ['orvya-novidade-cobrancas', '2026-11-08', 'Cobranças por boleto e Pix pelo Asaas ou pela Efí Bank',
            'Use a conta que o escritório já tem no Asaas ou na Efí Bank para emitir boletos e Pix a partir do lançamento, da fatura ou de forma avulsa. O dinheiro vai direto para a conta do escritório, e o pagamento confirmado aparece no Orvya.'],
        ['orvya-novidade-relatorios', '2026-11-09', 'Relatórios em PDF e planilha e painéis de gestão',
            'Escolha o relatório, aplique os filtros e baixe em PDF ou planilha. Nos painéis, acompanhe os processos, os andamentos e as atividades por responsável, mês a mês.'],
        ['orvya-novidade-portal', '2026-11-10', 'Portal do Cliente para acompanhar o processo',
            'Com um convite por e-mail, o cliente cria a senha e passa a ver os próprios processos, as próximas audiências, os documentos compartilhados e as faturas com boleto e Pix. O escritório decide quem entra e o que aparece.'],
        ['orvya-novidade-assinatura', '2026-11-12', 'Envio para assinatura eletrônica com o ODSign',
            'Conecte a conta do ODSign e envie para assinatura os documentos que já estão no Orvya. Acompanhe cada destinatário pela lista de envelopes e receba o documento assinado de volta no processo.'],
        ['orvya-novidade-filtros', '2026-11-13', 'Botão Filtrar em todas as listagens',
            'Nas listas do Orvya, o botão Filtrar reúne os filtros em um painel, e as etiquetas acima da lista mostram o que está ativo. Para tirar um filtro, basta clicar no X da etiqueta.'],
        ['orvya-novidade-notificacoes', '2026-11-14', 'Notificações reunidas no sino do cabeçalho',
            'O sino reúne os andamentos, as publicações e as atividades que pedem a sua atenção. Na página Notificações, os avisos ficam separados em Hoje, Ontem e Anteriores.'],
        ['orvya-novidade-agenda-email', '2026-11-17', 'Compromissos do dia por e-mail',
            'O Orvya envia os compromissos do dia às 7h e o relatório do dia às 19h, no fuso do seu perfil. Cada e-mail tem a própria frequência nas preferências de notificação.'],
        ['orvya-novidade-prazos', '2026-11-18', 'Sugestão de prazo com feriados e suspensão de fim de ano',
            'Ao tratar uma publicação, a sugestão de prazo mostra como a data foi calculada. O escritório também consulta os feriados e configura a suspensão de fim de ano.'],
        ['orvya-novidade-armazenamento', '2026-11-23', 'Armazenamento ilimitado em todos os planos',
            'Os arquivos do escritório não têm mais limite de espaço: documentos, anexos das atividades e arquivos dos processos podem ser enviados sem se preocupar com a cota do plano.'],
    ];

    private const AGENDA = ['2026-10-24', 'Agenda reúne prazos, audiências, tarefas e eventos',
        'Cada atividade tem um responsável e pode ficar ligada a um processo ou a um atendimento. Na Agenda, a equipe vê os compromissos em lista, por semana ou por mês, filtra por tipo e por responsável e conversa nos comentários da própria atividade.'];

    public function up(): void
    {
        $db = DB::connection('owner');
        foreach (self::NEWS as [$id, $date, $title, $body]) {
            $db->insert(
                'INSERT INTO "PlatformNews" ("id", "title", "category", "body", "publishedAt", "createdAt", "updatedAt")
                 VALUES (?, ?, \'NEWS\', ?, ?::timestamp, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT ("id") DO NOTHING',
                [$id, $title, $body, "$date 12:00:00"],
            );
        }
        [$date, $title, $body] = self::AGENDA;
        $db->update(
            'UPDATE "PlatformNews" SET "title" = ?, "body" = ?, "publishedAt" = ?::timestamp, "updatedAt" = CURRENT_TIMESTAMP
             WHERE "id" = \'orvya-agenda\' AND "updatedAt" = "createdAt"',
            [$title, $body, "$date 12:00:00"],
        );
    }

    public function down(): void
    {
        DB::connection('owner')->table('PlatformNews')->whereIn('id', array_column(self::NEWS, 0))->delete();
    }
};
