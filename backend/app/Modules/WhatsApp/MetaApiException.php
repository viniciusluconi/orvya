<?php

namespace App\Modules\WhatsApp;

use RuntimeException;

/**
 * Erro da Graph API da Meta (porte do ODSign). getMessage() é a mensagem para a equipe do Super Admin (com o código da
 * Meta, sem token nem segredo); publicMessage() é a versão para quem é atendido, sem detalhes técnicos.
 */
class MetaApiException extends RuntimeException
{
    /** Códigos de limite de envio ou volume: vale tentar de novo depois. */
    public const TRANSIENT = [1, 2, 4, 17, 341, 613, 80007, 80008, 130429, 131000, 131016, 131056, 131057, 133004, 2494100];

    /** Conta sem permissão para criar o modelo (a Meta só libera Autenticação para contas elegíveis). */
    public const TEMPLATE_NOT_ALLOWED = 2388185;

    public function __construct(string $message, public readonly ?int $metaCode = null, public readonly ?int $subcode = null, public readonly ?string $details = null, public readonly int $httpStatus = 0)
    {
        parent::__construct($message);
    }

    /** Vale tentar de novo pela fila: limites, rede ou instabilidade da Meta. */
    public function transient(): bool
    {
        return $this->metaCode === null ? $this->httpStatus === 0 || $this->httpStatus >= 500 : in_array($this->metaCode, self::TRANSIENT, true);
    }

    public function publicMessage(): string
    {
        return match ($this->metaCode) {
            131026 => 'Este número não recebe mensagens pelo WhatsApp. Confira o número informado.',
            131056, 130429, 80007, 80008, 4, 613 => 'Muitas mensagens em pouco tempo. Aguarde um instante e tente de novo.',
            131030 => 'Este número ainda não pode receber mensagens da plataforma (conta da Meta em modo de teste).',
            default => 'Não foi possível enviar a mensagem pelo WhatsApp agora. Tente de novo em instantes.',
        };
    }

    /** Explicação em português dos erros mais comuns da Cloud API (exibida à equipe). */
    public static function describe(?int $code, string $metaMessage, ?string $details = null, ?int $subcode = null): string
    {
        $notAllowed = $subcode === self::TEMPLATE_NOT_ALLOWED || preg_match('/(n[aã]o tem permiss[aã]o para criar|does not have permission to create)/iu', $metaMessage);
        $hint = $notAllowed ? 'a conta ainda não pode criar este tipo de modelo: a Meta só libera modelos de Autenticação (códigos) para contas elegíveis, em geral com a verificação da empresa concluída no Gerenciador de Negócios (Central de segurança). Conclua a verificação e tente de novo' : match ($code) {
            0, 190 => 'token de acesso inválido ou expirado: gere um token permanente de usuário do sistema',
            3, 10, 200, 131005 => 'o token não tem permissão (whatsapp_business_management e whatsapp_business_messaging) ou não acessa esta conta ou número',
            100 => 'parâmetro inválido (confira os IDs da conta e do número e os dados enviados)',
            4, 613, 80007, 80008 => 'limite de chamadas da API atingido; tente de novo em instantes',
            130429 => 'limite de mensagens por segundo do número atingido',
            131000 => 'erro desconhecido na Meta; tente de novo',
            131008 => 'parâmetro obrigatório ausente',
            131009 => 'valor de parâmetro inválido',
            131016 => 'serviço da Meta sobrecarregado; tente de novo em instantes',
            131021 => 'o destinatário é o próprio número da plataforma',
            131045 => 'o número da plataforma não terminou o registro',
            131057 => 'conta em manutenção (aumento de capacidade); tente em 1 minuto',
            130497 => 'a Meta não permite mensagens para o país deste número',
            137000 => 'a identidade do destinatário mudou (verificação de identidade)',
            131026 => 'o número não tem WhatsApp, não aceitou os termos ou usa uma versão antiga do app',
            131030 => 'número fora da lista de destinatários permitidos (app da Meta em modo de desenvolvimento)',
            131031 => 'conta WhatsApp Business bloqueada pela Meta',
            131042 => 'problema de pagamento na conta WhatsApp Business (forma de pagamento da Meta)',
            131047 => 'mais de 24 h desde a última mensagem da pessoa: só modelos aprovados podem ser enviados',
            131048 => 'limite antispam: muitas mensagens bloqueadas ou denunciadas; reduza o volume',
            131049 => 'a Meta limitou mensagens de marketing para este número',
            131050 => 'a pessoa pediu ao WhatsApp para não receber mensagens de marketing da plataforma',
            131051 => 'tipo de mensagem não suportado',
            131052, 131053 => 'falha ao processar o arquivo',
            131056 => 'muitas mensagens para o mesmo número em pouco tempo (limite por par)',
            131059 => 'cursor de paginação inválido; sincronize de novo',
            131062 => 'modelos de autenticação só podem ser enviados para número de telefone',
            131064 => 'limite atingido por violações de classificação de modelos',
            132000 => 'a quantidade de parâmetros não corresponde ao modelo',
            132001 => 'modelo inexistente no idioma informado ou ainda não aprovado',
            132005 => 'o texto preenchido ficou longo demais para o modelo',
            132007 => 'o conteúdo viola a política de formatação do modelo',
            132012 => 'formato dos parâmetros diferente do modelo',
            132015 => 'modelo pausado por baixa qualidade',
            132016 => 'modelo desativado por baixa qualidade',
            132018 => 'parâmetro do modelo com formato inválido (sem quebras de linha e no máximo 4 espaços seguidos)',
            132068, 132069 => 'fluxo bloqueado ou com limite',
            133000 => 'o descadastro anterior do número falhou: descadastre de novo antes de registrar',
            133004 => 'servidor da Meta temporariamente indisponível; tente de novo em instantes',
            133005 => 'PIN incorreto: use o PIN da confirmação em duas etapas do número (para trocar, desligue a confirmação em duas etapas do número no WhatsApp Manager e crie outro PIN)',
            133006 => 'o número precisa ser verificado (código por SMS ou ligação no WhatsApp Manager) antes do registro',
            133008 => 'muitas tentativas de PIN para este número: aguarde o prazo informado pela Meta',
            133009 => 'PIN enviado rápido demais: aguarde um instante e tente de novo',
            133010 => 'o número da plataforma não está registrado na Cloud API (Integrações › WhatsApp › Visão geral › Registrar)',
            133015 => 'o número foi excluído há pouco e a exclusão ainda não terminou: aguarde 5 minutos',
            133016 => 'limite de 10 registros ou descadastros do número em 72 h atingido: aguarde a liberação',
            135000 => 'mensagem descartada (ritmo de envio do portfólio em avaliação de qualidade ou erro genérico)',
            368 => 'conta temporariamente bloqueada por violação de política',
            default => null,
        };
        $text = trim($metaMessage) !== '' ? trim($metaMessage) : 'erro na Graph API';
        if ($details && ! str_contains($text, $details)) {
            $text .= ' — '.$details;
        }

        return 'Meta'.($code !== null ? " ({$code})" : '').': '.($hint ? "{$hint}. " : '').$text;
    }
}
