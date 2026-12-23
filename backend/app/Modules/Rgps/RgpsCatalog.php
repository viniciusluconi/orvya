<?php

namespace App\Modules\Rgps;

/**
 * Constantes dos cálculos previdenciários (RGPS): tipos salvos no Orvya, situações, campos aceitos por cada rota da
 * Fábrica de Cálculos (os contratos recusam campo extra: `additionalProperties: false`) e os tipos de leitura.
 */
final class RgpsCatalog
{
    /** Função do plano (features.rgpsCalculations no /auth/me): sem ela, as telas previdenciárias não aparecem. */
    public const FEATURE = 'rgpsCalculations';

    /** RGPS Benefícios (tempo de contribuição, análise de benefícios e RMI), RGPS Atrasados e valor da causa. */
    public const KINDS = ['BENEFICIOS', 'ATRASADOS', 'VALOR_CAUSA'];

    public const KIND_LABELS = [
        'BENEFICIOS' => 'RGPS Benefícios',
        'ATRASADOS' => 'RGPS Atrasados',
        'VALOR_CAUSA' => 'Valor da causa (RGPS)',
    ];

    public const STATUSES = ['DRAFT', 'QUEUED', 'RUNNING', 'COMPUTED', 'FAILED'];

    /** Campos de CalculoTempoApi. */
    public const TEMPO_KEYS = ['dataApuracao', 'der', 'fatoGerador', 'dataAcidente', 'dadosSegurado', 'opcoesContagem', 'periodosContribuicao', 'periodosPcd', 'salarios', 'salariosAnoCivil', 'processo'];

    /** Campos de CalculoRmiApi (sem `processo`; com marco temporal, descarte manual e benefícios recebidos). */
    public const RMI_KEYS = ['dataApuracao', 'der', 'fatoGerador', 'dataAcidente', 'marcoTemporal', 'aplicarIrsmFev94', 'calcularRmiPcdComRegraAnterior', 'criterioSalarioMaternidade', 'descarteManual', 'dadosSegurado', 'opcoesContagem', 'periodosContribuicao', 'periodosPcd', 'salarios', 'salariosAnoCivil', 'beneficios'];

    /** Campos de CalculoAtrasadosApi. */
    public const ATRASADOS_KEYS = ['dadosProcesso', 'opcoesCalculo', 'beneficiosDevidos', 'beneficiosPagos', 'periodosBeneficioVantajoso', 'descontos', 'acrescimos', 'outroDebitos', 'honorarios', 'honorariosContratuais', 'multa'];

    /** Campos de CalculoValorCausaApi: os de atrasados, com o processo sem a citação. */
    public const VALOR_CAUSA_KEYS = self::ATRASADOS_KEYS;

    /** Listas que a API exige mesmo vazias nos atrasados. */
    public const ATRASADOS_LISTS = ['beneficiosDevidos', 'beneficiosPagos', 'periodosBeneficioVantajoso', 'descontos', 'acrescimos', 'outroDebitos'];

    /** Partes em PDF guardadas no armazenamento: demonstrativos devolvidos pela Fábrica. */
    public const PDF_PARTS = ['tempo', 'rmi', 'atrasados', 'alcada'];

    public const PDF_LABELS = [
        'tempo' => 'Demonstrativo de tempo de contribuição',
        'rmi' => 'Demonstrativo de RMI',
        'atrasados' => 'Demonstrativo de atrasados',
        'alcada' => 'Demonstrativo de alçada (valor da causa)',
    ];

    /** Leituras de documentos e arquivos das calculadoras da Fábrica (multipart `file`). */
    public const READINGS = [
        'cnis' => ['path' => '/rgps/api/v1/documentos/cnis/ler', 'label' => 'Extrato CNIS', 'mimes' => ['application/pdf', 'text/plain']],
        'carta' => ['path' => '/rgps/api/v1/documentos/carta/ler', 'label' => 'Carta de concessão', 'mimes' => ['application/pdf', 'text/plain']],
        'rdctc' => ['path' => '/rgps/api/v1/documentos/rdctc/ler', 'label' => 'Resumo de Documentos para Cálculo de Tempo de Contribuição (RDCTC)', 'mimes' => ['application/pdf', 'text/plain']],
        'pap' => ['path' => '/rgps/api/v1/documentos/pap/ler', 'label' => 'Processo administrativo previdenciário (PAP)', 'mimes' => ['application/pdf']],
        'prevjud' => ['path' => '/rgps/api/v1/documentos/prevjud/ler', 'label' => 'JSON do PrevJud/PDPJ-br', 'mimes' => ['application/json', 'text/plain']],
        'calc-tempo' => ['path' => '/rgps/api/v1/calculos-tempo/arquivo-calc/ler', 'label' => 'Arquivo .calc de RGPS Benefícios (tempo)', 'mimes' => []],
        'calc-rmi' => ['path' => '/rgps/api/v1/calculos-rmi/arquivo-calc/ler', 'label' => 'Arquivo .calc de RGPS Benefícios (RMI)', 'mimes' => []],
        'calc-atrasados' => ['path' => '/rgps/api/v1/calculos-atrasados/arquivo-calc/ler', 'label' => 'Arquivo .calc de RGPS Atrasados', 'mimes' => []],
    ];

    /** Limite de arquivo da classe Público da Fábrica (20 MB). */
    public const READING_MAX_BYTES = 20 * 1024 * 1024;

    /** Tabelas públicas de índices usadas pelas utilidades (Simulador RMA). */
    public const TABLES = [
        'limites' => '/indices/api/v1/limites',
        'reajuste' => '/indices/api/v1/reajuste',
    ];

    /** Catálogos de enquadramento de tempo especial da Fábrica. */
    public const DECRETOS = ['decreto-53831-agentes', 'decreto-53831-ocupacoes', 'decreto-83080-agentes', 'decreto-83080-atividades', 'decreto-2172', 'decreto-3048'];

    public const SPECIAL_TIME_TYPES = ['AGENTE_NOCIVO', 'CATEGORIA_PROFISSIONAL'];

    /** Espécies aceitas pela Fábrica. */
    public const ESPECIES = [21, 25, 31, 32, 36, 41, 42, 46, 57, 80, 87, 88, 91, 92, 93, 94, 95];

    /**
     * Tamanho máximo da entrada salva (JSON), folgado para extratos CNIS longos. Fica abaixo do corpo aceito pela API
     * (ParseRequest, 2 MiB), que recusa antes do módulo e sem a explicação do cálculo.
     */
    public const INPUT_MAX_BYTES = 2_000_000;
}
