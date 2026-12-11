<?php

namespace App\Modules\Captain\Office;

/**
 * Qual rota de modelo responde cada pergunta do chat ({@see OfficePolicy}):
 *
 * 1. Análise profunda (o botão ao lado do + ou /analisar): Forte.
 * 2. Minuta, preparar audiência, resumir processo e peças (PDF anexado ou documento citado): Forte.
 * 3. Contexto grande (histórico, itens citados e anexos somando mais de {@see BIG_CONTEXT} caracteres): Forte.
 * 4. O resto: o Leve lê a pergunta e diz se o Padrão dá conta; na dúvida (ou se a checagem falhar), Forte.
 *
 * O Leve também dá o título das conversas novas ({@see title()}).
 */
class OfficeRouter
{
    /** Habilidades que sempre vão para o Forte. */
    public const STRONG_SKILLS = ['minuta', 'audiencia', 'resumo'];

    /** Acima disto (em caracteres, ~15 mil tokens), a pergunta vai direto para o Forte. */
    public const BIG_CONTEXT = 60_000;

    /** Instruções da checagem da rota; o motor falso dos testes reconhece a chamada por este começo. */
    public const ROUTE_SYSTEM = 'Você classifica pedidos feitos ao assistente jurídico de um escritório de advocacia.';

    /** Instruções do título; o motor falso dos testes reconhece a chamada por este começo. */
    public const TITLE_SYSTEM = 'Você dá títulos curtos a conversas de um escritório de advocacia com o assistente.';

    public function __construct(private OfficeAccountService $account) {}

    /**
     * @param  list<array{mime: string}>  $files  anexos da pergunta
     * @param  list<string>  $mentionTypes  tipos dos itens citados com @
     */
    public function chatRoute(string $question, ?string $skill, bool $deep, array $files, array $mentionTypes, int $contextChars): string
    {
        if ($deep || ($skill !== null && in_array($skill, self::STRONG_SKILLS, true))) {
            return OfficePolicy::STRONG;
        }
        $pieces = in_array('document', $mentionTypes, true)
            || array_filter($files, static fn (array $f) => ($f['mime'] ?? '') === 'application/pdf') !== [];
        if ($pieces || $contextChars > self::BIG_CONTEXT) {
            return OfficePolicy::STRONG;
        }
        $answer = $this->account->light('rota', self::ROUTE_SYSTEM.<<<'TXT'

            Responda só com uma palavra:
            - PADRAO: perguntas do dia a dia, como consultar prazos, agenda, publicações, contatos ou o financeiro, explicar algo em poucas linhas, escrever um e-mail ou mensagem simples, corrigir um texto curto, saudações.
            - FORTE: o pedido exige raciocínio jurídico cuidadoso, análise de mérito, estratégia, comparação de documentos, peça processual, parecer, cálculo com várias etapas ou texto longo.
            Na dúvida, responda FORTE.
            TXT, 'Pedido: '.mb_substr(trim($question) !== '' ? $question : 'Sem texto.', 0, 2000)."\n\nTamanho do contexto: {$contextChars} caracteres.");
        $word = strtoupper(trim((string) preg_replace('/[^A-Za-z]/', '', (string) $answer)));

        return $word === 'PADRAO' ? OfficePolicy::STANDARD : OfficePolicy::STRONG;
    }

    /** Título curto para a conversa a partir da pergunta e da resposta; null se o Leve falhar ou não der um título. */
    public function title(string $question, string $answer): ?string
    {
        $text = $this->account->light('titulo', self::TITLE_SYSTEM.<<<'TXT'

            Escreva só o título, em português, com até 6 palavras, sem aspas, sem ponto final e sem nomes de tecnologia.
            Use o assunto jurídico ou o nome do processo/cliente quando houver.
            TXT, 'Pergunta: '.mb_substr($question, 0, 1500)."\n\nResposta: ".mb_substr($answer, 0, 1500));
        $title = trim((string) preg_replace(['/\s+/u', '/^[\s"\'“”]+|[\s"\'“”.]+$/u'], [' ', ''], (string) $text));

        return $title !== '' && mb_strlen($title) <= 80 ? $title : null;
    }
}
