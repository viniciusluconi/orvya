<?php

namespace App\Core\Shared\Calc\Engine;

/**
 * Constantes de engine/types.ts. As estruturas (CalculationInput, CalculationResult etc.) são arrays associativos
 * com as mesmas chaves do original; números financeiros são texto decimal ("1234.56") e datas são 'YYYY-MM-DD'.
 */
final class Types
{
    public const INDEX_CODES = ['IPCA', 'IPCA_15', 'IPCA_E', 'INPC', 'IGP_M', 'IGP_DI', 'IPA_DI', 'IPC_DI', 'IPC_FIPE', 'IPC_IBGE', 'CDI_MENSAL', 'CDI_DIARIO', 'NONE'];

    public const MONTHLY_INDEXES = ['IPCA', 'IPCA_15', 'IPCA_E', 'INPC', 'IGP_M', 'IGP_DI', 'IPA_DI', 'IPC_DI', 'IPC_FIPE', 'IPC_IBGE', 'CDI_MENSAL'];

    /** Séries de juros armazenadas (RateSeriesCode). */
    public const RATE_SERIES_CODES = ['TAXA_LEGAL', 'SELIC_DIARIA', 'SELIC_META'];

    public const INTEREST_KINDS = ['NONE', 'COUNTING', 'LEGAL_RATE_TEMA1368', 'LEGAL_RATE_12_6', 'SAVINGS', 'SELIC_DAILY'];

    public const ARTICLE_523_MODES = ['NONE', 'FINE', 'FINE_AND_FEES'];

    public const ITEM_KINDS = ['DEBIT', 'COST'];

    public const WARNING_CODES = ['ROW_WITHOUT_DATE_IGNORED', 'INTEREST_FROM_AFTER_UPDATE', 'FUTURE_ITEMS', 'SELIC_WITH_CORRECTION'];
}
