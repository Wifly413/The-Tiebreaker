/**
 * Historial local (`tiebreaker-history`).
 *
 * Guarda `{ schema: 2, items }` y restaura también los casos del formato
 * anterior que conservan factores o cuadrantes y una conclusión.
 */

import type {
  AnalysisEnvelope,
  AnalysisResult,
  AnalysisType,
  BalanceFactor,
  BalanceResult,
  HistoryItem,
  StrategyQuadrants,
  StrategyResult,
} from '../types/analysis';
import { createId, isRecord, readNumber, readStringArray, readText, type UnknownRecord } from '../utils/shared';
import { AnalysisValidationError, normalizeAnalysisResult } from './analysisResult';

export const HISTORY_KEY = 'tiebreaker-history';
const HISTORY_SCHEMA = 2;
export const MAX_ENTRIES = 50;

/** Conserva el campo que ya incluían el archivo en disco y las descargas. */
export function historyPayload(items: HistoryItem[]) {
  return {
    schema: HISTORY_SCHEMA,
    items: items.map((item) => ({ ...item, analysisType: item.result.type })),
  };
}

const LEGACY_DECISIVE_NOTE =
  'Análisis migrado del formato anterior: no registró un factor decisivo.';
const LEGACY_OPEN_QUESTION_NOTE =
  'Análisis migrado del formato anterior: no registró una pregunta abierta.';
const LEGACY_NEXT_STEP_NOTE =
  'Análisis migrado del formato anterior: no registró un primer paso.';

const ANALYSIS_TYPES: readonly AnalysisType[] = ['balance', 'head-to-head', 'strategy'];

function isAnalysisType(value: unknown): value is AnalysisType {
  return ANALYSIS_TYPES.some((type) => type === value);
}

function readTimestamp(value: unknown): number {
  const parsed = readNumber(value);
  return parsed > 0 && Number.isFinite(new Date(parsed).getTime()) ? parsed : Date.now();
}

/** Valida contra el contrato sin dejar que una entrada rota rompa el archivo. */
function normalizeStored(result: UnknownRecord, type: AnalysisType): AnalysisResult | null {
  // El esquema 2 ya guardaba las lecturas migradas con estas tres notas.
  const allowLegacyGaps =
    type !== 'head-to-head' &&
    result.decisiveFactor === LEGACY_DECISIVE_NOTE &&
    result.openQuestion === LEGACY_OPEN_QUESTION_NOTE &&
    result.nextStep === LEGACY_NEXT_STEP_NOTE;

  try {
    return normalizeAnalysisResult(result, type, { allowLegacyGaps });
  } catch (error) {
    if (error instanceof AnalysisValidationError) return null;
    throw error;
  }
}

/* -------------------------------------------------------------------------
   Migración del formato anterior
   ------------------------------------------------------------------------- */

function legacyFactor(text: string, side: 'for' | 'against'): BalanceFactor {
  return { text, side, weight: 2, certainty: 'media', horizon: 'medio' };
}

/** Sobre común de una lectura migrada: el formato anterior no lo registraba. */
function legacyEnvelope(verdict: string): Omit<AnalysisEnvelope, 'tilt'> {
  return {
    verdict,
    confidence: 0,
    decisiveFactor: LEGACY_DECISIVE_NOTE,
    assumptions: [],
    openQuestion: LEGACY_OPEN_QUESTION_NOTE,
    nextStep: LEGACY_NEXT_STEP_NOTE,
  };
}

/** Alterna a favor / en contra para no mostrar una columna entera primero. */
function interleaveFactors(pros: string[], cons: string[]): BalanceFactor[] {
  const factors: BalanceFactor[] = [];
  const length = Math.max(pros.length, cons.length);
  for (let index = 0; index < length; index += 1) {
    const pro = pros[index];
    if (pro) factors.push(legacyFactor(pro, 'for'));
    const con = cons[index];
    if (con) factors.push(legacyFactor(con, 'against'));
  }
  return factors;
}

function tiltFromFactors(factors: BalanceFactor[]): number {
  let positive = 0;
  let negative = 0;
  for (const factor of factors) {
    if (factor.side === 'for') positive += factor.weight;
    else negative += factor.weight;
  }
  const total = positive + negative;
  if (total === 0) return 0;
  return Math.round(((positive - negative) / total) * 100);
}

function migrateProsCons(result: UnknownRecord): BalanceResult | null {
  const conclusion = readText(result.conclusion);
  if (!conclusion) return null;

  const pros = readStringArray(result.pros, 12);
  const cons = readStringArray(result.cons, 12);
  const factors = interleaveFactors(pros, cons).slice(0, 12);
  if (factors.length === 0) return null;

  return {
    type: 'balance',
    ...legacyEnvelope(conclusion),
    tilt: tiltFromFactors(factors),
    factors,
  };
}

function migrateSwot(result: UnknownRecord): StrategyResult | null {
  const conclusion = readText(result.conclusion);
  if (!conclusion) return null;

  const quadrants: StrategyQuadrants = {
    strengths: readStringArray(result.strengths, 8),
    weaknesses: readStringArray(result.weaknesses, 8),
    opportunities: readStringArray(result.opportunities, 8),
    threats: readStringArray(result.threats, 8),
  };
  const itemCount =
    quadrants.strengths.length +
    quadrants.weaknesses.length +
    quadrants.opportunities.length +
    quadrants.threats.length;
  if (itemCount === 0) return null;

  return {
    type: 'strategy',
    ...legacyEnvelope(conclusion),
    tilt: 0,
    quadrants,
    // El formato anterior no derivaba jugadas: no se inventan.
    moves: [],
  };
}

/**
 * `pros-cons` y `swot` conservan su cuerpo real. `comparative` se descarta: sus
 * "evaluaciones" son prosa y convertirlas a puntuaciones 0-10 inventaría el dato
 * que decide el método.
 */
function migrateLegacyResult(result: UnknownRecord): AnalysisResult | null {
  switch (readText(result.type)) {
    case 'pros-cons':
      return migrateProsCons(result);
    case 'swot':
      return migrateSwot(result);
    default:
      return null;
  }
}

export function normalizeHistoryItem(candidate: unknown): HistoryItem | null {
  if (!isRecord(candidate)) return null;

  const decision = readText(candidate.decision);
  if (!decision) return null;

  const resultRecord = isRecord(candidate.result) ? candidate.result : null;
  if (!resultRecord) return null;

  const resultType = readText(resultRecord.type);
  const customInstructions = readText(candidate.customInstructions);
  const id = readText(candidate.id) || createId();
  const timestamp = readTimestamp(candidate.timestamp);

  // Esquema actual: se vuelve a normalizar para que localStorage corrupto o
  // manual no pueda romper las vistas. Formato anterior: se migra.
  const result = isAnalysisType(resultType)
    ? normalizeStored(resultRecord, resultType)
    : migrateLegacyResult(resultRecord);
  if (!result) return null;

  return {
    id,
    timestamp,
    decision,
    customInstructions,
    result,
  };
}

function extractCandidates(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed; // formato antiguo: array pelado
  if (isRecord(parsed) && Array.isArray(parsed.items)) return parsed.items;
  return [];
}

/** Lee el texto guardado (esquema 2 o formato anterior) sin lanzar nunca. */
export function parseStoredHistory(raw: string): HistoryItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const items: HistoryItem[] = [];
  for (const candidate of extractCandidates(parsed)) {
    if (items.length >= MAX_ENTRIES) break;
    const item = normalizeHistoryItem(candidate);
    if (item) items.push(item);
  }
  return items;
}
