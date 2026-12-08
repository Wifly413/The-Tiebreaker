/** Normaliza respuestas del servidor y lecturas del archivo. */
import { clampInteger, headToHeadTotals, isRecord, readStringArray, readText, type UnknownRecord } from '../utils/shared';
import type {
  AnalysisEnvelope,
  AnalysisResult,
  AnalysisType,
  BalanceFactor,
  BalanceResult,
  Certainty,
  HeadToHeadCriterion,
  HeadToHeadOption,
  HeadToHeadResult,
  Horizon,
  StrategyMove,
  StrategyMoveKind,
  StrategyQuadrants,
  StrategyResult,
} from '../types/analysis';

const MAX_BALANCE_FACTORS = 12;
const MAX_ASSUMPTIONS = 6;
const MAX_HEAD_TO_HEAD_OPTIONS = 4;
const MAX_CRITERIA = 6;
const MAX_QUADRANT_ITEMS = 8;
const MAX_MOVES = 4;

const BALANCE_SIDES = ['for', 'against'] as const;
const CERTAINTIES: readonly Certainty[] = ['alta', 'media', 'baja'];
const HORIZONS: readonly Horizon[] = ['corto', 'medio', 'largo'];
const MOVE_KINDS: readonly StrategyMoveKind[] = ['atacar', 'defender', 'corregir', 'mitigar'];

const MSG_INVALID_JSON = 'La IA devolvió una respuesta que no es JSON válido. Vuelve a intentarlo.';
const MSG_INCOMPLETE = 'La IA devolvió una lectura incompleta para este método. Vuelve a intentarlo.';

/* -------------------------------------------------------------------------
   Utilidades de normalización
   ------------------------------------------------------------------------- */

function readEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return allowed.find((entry) => entry === value) ?? null;
}

/** Peso de un criterio y prioridad de una jugada comparten la misma escala 1-3. */
function normalizeScale(value: unknown): 1 | 2 | 3 {
  const scale = clampInteger(value, 1, 3, 2);
  return scale === 1 || scale === 3 ? scale : 2;
}

/** Error de datos: su mensaje ya está listo para mostrarse en pantalla. */
export class AnalysisValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnalysisValidationError';
  }
}

function normalizeEnvelope(raw: UnknownRecord, allowLegacyGaps: boolean): AnalysisEnvelope {
  const verdict = readText(raw.verdict);
  const decisiveFactor = readText(raw.decisiveFactor);
  const openQuestion = readText(raw.openQuestion);
  const nextStep = readText(raw.nextStep);
  const assumptions = readStringArray(raw.assumptions, MAX_ASSUMPTIONS);

  if (
    !verdict ||
    !decisiveFactor ||
    !openQuestion ||
    !nextStep ||
    (!allowLegacyGaps && assumptions.length === 0)
  ) {
    throw new AnalysisValidationError(MSG_INCOMPLETE);
  }

  return {
    verdict,
    tilt: clampInteger(raw.tilt, -100, 100, 0),
    confidence: clampInteger(raw.confidence, 0, 100, 0),
    decisiveFactor,
    assumptions,
    openQuestion,
    nextStep,
  };
}

function normalizeBalanceResult(raw: UnknownRecord, envelope: AnalysisEnvelope): BalanceResult {
  const rawFactors = Array.isArray(raw.factors) ? raw.factors : [];
  const factors: BalanceFactor[] = [];

  for (const entry of rawFactors) {
    if (!isRecord(entry)) continue;
    const text = readText(entry.text);
    const side = readEnum(entry.side, BALANCE_SIDES);
    // Un factor sin lado no se puede colocar: se descarta antes que inventarlo.
    if (!text || !side) continue;
    factors.push({
      text,
      side,
      weight: normalizeScale(entry.weight),
      certainty: readEnum(entry.certainty, CERTAINTIES) ?? 'media',
      horizon: readEnum(entry.horizon, HORIZONS) ?? 'medio',
    });
    if (factors.length >= MAX_BALANCE_FACTORS) break;
  }

  if (factors.length === 0) throw new AnalysisValidationError(MSG_INCOMPLETE);

  return { type: 'balance', ...envelope, factors };
}

function normalizeHeadToHeadResult(
  raw: UnknownRecord,
  envelope: AnalysisEnvelope,
): HeadToHeadResult {
  const rawOptions = Array.isArray(raw.options) ? raw.options : [];
  const rawCriteria = Array.isArray(raw.criteria) ? raw.criteria : [];

  const indexedOptions: { sourceIndex: number; option: HeadToHeadOption }[] = [];
  for (const [sourceIndex, entry] of rawOptions.entries()) {
    if (!isRecord(entry)) continue;
    const name = readText(entry.name);
    if (!name) continue;
    indexedOptions.push({ sourceIndex, option: { name, summary: readText(entry.summary) } });
    if (indexedOptions.length >= MAX_HEAD_TO_HEAD_OPTIONS) break;
  }
  if (indexedOptions.length < 2) throw new AnalysisValidationError(MSG_INCOMPLETE);

  const indexedCriteria: { sourceIndex: number; criterion: HeadToHeadCriterion }[] = [];
  for (const [sourceIndex, entry] of rawCriteria.entries()) {
    if (!isRecord(entry)) continue;
    const name = readText(entry.name);
    if (!name) continue;
    indexedCriteria.push({ sourceIndex, criterion: { name, weight: normalizeScale(entry.weight) } });
    if (indexedCriteria.length >= MAX_CRITERIA) break;
  }
  if (indexedCriteria.length === 0) throw new AnalysisValidationError(MSG_INCOMPLETE);

  // Conserva los índices de origen y rellena con 0 las puntuaciones ausentes.
  const rawScores = Array.isArray(raw.scores) ? raw.scores : [];
  const scores = indexedOptions.map(({ sourceIndex: optionIndex }) => {
    const row: unknown = rawScores[optionIndex];
    const rawRow = Array.isArray(row) ? row : [];
    return indexedCriteria.map(({ sourceIndex: criterionIndex }) =>
      clampInteger(rawRow[criterionIndex], 0, 10, 0),
    );
  });

  const options = indexedOptions.map(({ option }) => option);
  const criteria = indexedCriteria.map(({ criterion }) => criterion);
  const ranking = headToHeadTotals({ options, criteria, scores })
    .map((total, index) => ({ total, index }))
    .sort((a, b) => b.total - a.total || a.index - b.index);

  // Los totales mandan sobre los índices que devuelve el modelo.
  const winner = ranking[0].index;
  const runnerUp = ranking[1].index;

  const tradeoff = readText(raw.tradeoff);
  if (!tradeoff) throw new AnalysisValidationError(MSG_INCOMPLETE);

  return { type: 'head-to-head', ...envelope, options, criteria, scores, winner, runnerUp, tradeoff };
}

function normalizeStrategyResult(
  raw: UnknownRecord,
  envelope: AnalysisEnvelope,
  allowLegacyGaps: boolean,
): StrategyResult {
  const rawQuadrants = isRecord(raw.quadrants) ? raw.quadrants : null;
  if (!rawQuadrants) throw new AnalysisValidationError(MSG_INCOMPLETE);

  const quadrants: StrategyQuadrants = {
    strengths: readStringArray(rawQuadrants.strengths, MAX_QUADRANT_ITEMS),
    weaknesses: readStringArray(rawQuadrants.weaknesses, MAX_QUADRANT_ITEMS),
    opportunities: readStringArray(rawQuadrants.opportunities, MAX_QUADRANT_ITEMS),
    threats: readStringArray(rawQuadrants.threats, MAX_QUADRANT_ITEMS),
  };
  const populatedQuadrants = Object.values(quadrants).filter((items) => items.length > 0).length;
  const requiredQuadrants = allowLegacyGaps ? 1 : 4;
  if (populatedQuadrants < requiredQuadrants) throw new AnalysisValidationError(MSG_INCOMPLETE);

  const rawMoves = Array.isArray(raw.moves) ? raw.moves : [];
  const moves: StrategyMove[] = [];
  for (const entry of rawMoves) {
    if (!isRecord(entry)) continue;
    const kind = readEnum(entry.kind, MOVE_KINDS);
    const title = readText(entry.title);
    const detail = readText(entry.detail);
    if (!kind || !title || !detail) continue;
    moves.push({ kind, title, detail, priority: normalizeScale(entry.priority) });
    if (moves.length >= MAX_MOVES) break;
  }
  if (!allowLegacyGaps && moves.length === 0) throw new AnalysisValidationError(MSG_INCOMPLETE);

  return { type: 'strategy', ...envelope, quadrants, moves };
}

/** Normaliza un objeto ya deserializado contra el contrato de datos. */
export function normalizeAnalysisResult(
  raw: unknown,
  analysisType: AnalysisType,
  { allowLegacyGaps = false } = {},
): AnalysisResult {
  if (!isRecord(raw)) throw new AnalysisValidationError(MSG_INVALID_JSON);

  const envelope = normalizeEnvelope(raw, allowLegacyGaps);
  switch (analysisType) {
    case 'balance':
      return normalizeBalanceResult(raw, envelope);
    case 'head-to-head':
      return normalizeHeadToHeadResult(raw, envelope);
    case 'strategy':
      return normalizeStrategyResult(raw, envelope, allowLegacyGaps);
    default:
      throw new AnalysisValidationError(MSG_INCOMPLETE);
  }
}
