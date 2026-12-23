import { formatCnjNumber } from '../../lib/cnj';
import { db } from '../db';
import { logServerFailure } from '../securityLog';
import type { AppealGrade } from './courts';
import type { PublicProcess } from './types';

/**
 * Recurso em andamento de um processo do 1º grau: quando a coleta do 1º grau também lê a instância de
 * recurso (o 2º grau do tribunal ou a turma/colégio recursal), com o mesmo número CNJ (o recurso de
 * apelação, inominado ou ordinário mantém o número; ações originárias do tribunal têm a origem "0000"
 * e vão direto ao 2º grau, `publicRouteFromCnj`).
 *
 * Sinais, nesta ordem:
 * 1. andamentos do 1º grau: a remessa mais recente ao tribunal ou à turma recursal é posterior à
 *    última volta dos autos (`appealFromMovements`);
 * 2. o que o Orvya já sabe do número (`appealHint`): o grau do retrato de uma fonte, o "Grau" do
 *    cadastro do processo ou a instância da lista diária de alterações do CNJ — os mesmos sinais que
 *    o monitoramento usava para mandar a instância superior ao JUS.BR (`jusbr/monitoring.ts`).
 * A instância superior aos tribunais (STJ, STF, TST) não entra aqui: o STJ e o TST têm conector próprio
 * desde 21/10/2026 (a rota automática só traz a eles os números do `J.TR` deles, as ações originárias),
 * mas o recurso a eles fica com o JUS.BR na coleta automática; a modalidade da
 * Consulta processual os consulta pelo número da origem (`chosenCourtRoute`).
 */

const SEND =
  /remetid[oa]s?\s+(?:os\s+)?autos?\b[^.;]{0,90}?(?:recurs|tribunal|inst[aâ]ncia\s+superior|segundo\s+grau|2[ºo°]\s*grau|turma\s+recursal|col[eé]gio\s+recursal|\bTJ[A-Z]{0,3}\b|\bTRF\d?\b|\bTRT\d{0,2}\b)|remessa\b[^.;]{0,60}?(?:tribunal|inst[aâ]ncia\s+superior|2[ºo°]\s*grau|segundo\s+grau|turma\s+recursal|col[eé]gio\s+recursal|grau\s+de\s+recurso)|(?:apela[cç][aã]o|recurso\s+(?:inominado|ordin[aá]rio))[^.;]{0,50}?(?:remetid|encaminhad|enviad)|autos?\s+(?:remetid|encaminhad|enviad)[oa]s?\s+(?:ao|[aà])\s+(?:tribunal|turma\s+recursal|col[eé]gio\s+recursal|2[ºo°]\s*grau)/i;
const BACK =
  /recebid[oa]s?\s+(?:os\s+)?autos?\b[^.;]{0,60}?(?:d[oa]s?\s+)(?:tribunal|inst[aâ]ncia\s+superior|turma\s+recursal|col[eé]gio\s+recursal|2[ºo°]\s*grau|segundo\s+grau|\bTJ[A-Z]{0,3}\b|\bTRF\d?\b|\bTRT\d{0,2}\b|\bstj\b|\bstf\b|\btst\b)|recebid[oa]s?\s+os\s+autos\s+para\s+prosseguir|baixa\s+definitiva|retorno\s+dos\s+autos|autos?\s+(?:devolvid|retornad|baixad)[oa]s?|tr[aâ]nsito\s+em\s+julgado\s+do\s+ac[oó]rd[aã]o/i;
const RECURSAL = /turma\s+recursal|col[eé]gio\s+recursal|recurso\s+inominado/i;

/** Instância do recurso pelos andamentos do 1º grau (do mais recente para o mais antigo), ou `null`. */
export function appealFromMovements(movements: PublicProcess['movements']): AppealGrade | null {
  for (const movement of movements) {
    if (movement.grade && movement.grade !== 'G1') continue;
    const text = `${movement.description} ${movement.detail ?? ''}`;
    // A volta mais recente que a remessa encerra o recurso (o mesmo andamento não conta como volta).
    if (BACK.test(text) && !SEND.test(text)) return null;
    // "Tribunal de Justiça/Colégio Recursal" (TJSP) não diz qual: o 2º grau primeiro, a turma depois
    // (`externalPublicQuery` tenta a outra instância sem o número).
    if (SEND.test(text)) return RECURSAL.test(text) && !/tribunal/i.test(text) ? 'TR' : 'G2';
  }
  return null;
}

/**
 * Sinal de instância de recurso que o Orvya já tem do número (qualquer escritório; só decide se o
 * recurso é consultado, nenhum dado de outro escritório entra na coleta). Falha da consulta: sem sinal.
 *
 * Fontes do esquema atual: processo ou instância cadastrada no 2º grau e o sinal mais recente da lista
 * diária no segundo grau. A versão anterior lia tabelas do esquema legado (`MatterSourceSnapshot`,
 * `CatalogItem`, `Matter.numberDigits`), que não existem aqui: a consulta falhava em toda coleta e o
 * sinal se perdia. O esquema atual não registra turma recursal; ela segue vindo dos andamentos
 * (`appealFromMovements`).
 */
export async function appealHint(digits: string): Promise<AppealGrade | null> {
  // Número comparado como está gravado (só dígitos; com a máscara nos registros antigos): uma função sobre a coluna
  // obrigaria a ler a tabela inteira a cada coleta.
  const masked = formatCnjNumber(digits);
  try {
    const [row] = await db.$queryRaw<{ superior: boolean }[]>`
      SELECT
        EXISTS (SELECT 1 FROM "Matter" m
          WHERE m."cnjNumber" IN (${digits}, ${masked}) AND m."deletedAt" IS NULL AND m."instance" = 'SECOND')
        OR EXISTS (SELECT 1 FROM "MatterInstance" mi
          WHERE mi."cnjNumber" IN (${digits}, ${masked}) AND mi."instance" = 'SECOND')
        OR EXISTS (SELECT 1 FROM "ProcessChangeSignal" ps WHERE ps."numberDigits" = ${digits}
          AND ps."instance" = 'SEGUNDO_GRAU'
          AND ps."day" = (SELECT max(p2."day") FROM "ProcessChangeSignal" p2 WHERE p2."numberDigits" = ${digits})) AS superior`;
    return row?.superior ? 'G2' : null;
  } catch (error) {
    logServerFailure('publicCourts/appeal:hint', error);
    return null;
  }
}

/**
 * Junta o recurso ao processo do 1º grau: a capa continua a do 1º grau, com o resumo do recurso em
 * `appellate`; os andamentos são os das duas instâncias, do mais recente para o mais antigo, cada um
 * com o grau (as chaves do recurso já trazem o grau, `gradeMovementKey`). A coleta só é completa
 * quando as duas são; com o 1º grau inteiro, o recurso pela metade continua na próxima (`movementsCursor`).
 */
export function mergeAppeal(first: PublicProcess, appeal: PublicProcess): PublicProcess {
  const grade = appeal.grade === 'TR' ? 'TR' : 'G2';
  const movements = new Map(first.movements.map((movement) => [movement.key, movement]));
  for (const movement of appeal.movements) movements.set(movement.key, { ...movement, grade });
  return {
    ...first,
    appellate: {
      grade,
      system: appeal.system,
      division: appeal.division,
      judge: appeal.judge,
      classe: appeal.classe,
      status: appeal.status,
      filedAt: appeal.filedAt,
    },
    movements: [...movements.values()].sort((a, b) => b.at.localeCompare(a.at)),
    movementsComplete: first.movementsComplete && appeal.movementsComplete,
    partialReason: first.partialReason ?? appeal.partialReason ?? null,
    movementsCursor: first.movementsComplete ? appeal.movementsCursor : null,
    movementsRetry: first.movementsRetry || appeal.movementsRetry,
  };
}
