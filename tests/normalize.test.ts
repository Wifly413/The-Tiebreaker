/**
 * Normalización defensiva de la respuesta del modelo (sin red).
 * Prueba la misma normalización que usa el hook en producción.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { AnalysisValidationError, normalizeAnalysisResult } from '../src/domain/analysisResult';

const base = {
  verdict: 'V',
  confidence: 50,
  decisiveFactor: 'D',
  assumptions: ['A1', 'A2'],
  openQuestion: 'Q',
  nextStep: 'N',
};

describe('balanza', () => {
  const result = normalizeAnalysisResult(
    {
      ...base,
      tilt: 500,
      confidence: -20,
      factors: [
        { text: 'F1', side: 'for', weight: 9, certainty: 'quizá', horizon: 'nunca' },
        { text: 'F2', side: 'lado-invalido', weight: 2, certainty: 'alta', horizon: 'corto' },
        { text: 'F3', side: 'against', weight: 0, certainty: 'baja', horizon: 'largo' },
      ],
    },
    'balance',
  );

  test('recorta tilt a 100 y confidence a 0', () => {
    assert.equal(result.tilt, 100);
    assert.equal(result.confidence, 0);
  });

  test('descarta factores sin lado y recorta pesos a 1-3', () => {
    assert.equal(result.type, 'balance');
    if (result.type !== 'balance') return;
    assert.deepEqual(
      result.factors.map((factor) => [factor.text, factor.weight]),
      [
        ['F1', 3],
        ['F3', 1],
      ],
    );
  });

  test('usa valores de reserva para datos numéricos de tipo incorrecto', () => {
    const normalized = normalizeAnalysisResult(
      { ...result, confidence: '75', tilt: { toString: null, valueOf: null } },
      'balance',
    );
    assert.equal(normalized.confidence, 75);
    assert.equal(normalized.tilt, 0);
  });
});

describe('cara a cara', () => {
  const result = normalizeAnalysisResult(
    {
      ...base,
      tilt: -10,
      options: [
        { name: 'A', summary: 'a' },
        { name: 'B', summary: 'b' },
      ],
      criteria: [
        { name: 'c1', weight: 3 },
        { name: 'c2', weight: 1 },
      ],
      scores: [
        [2, 2],
        [10, 10],
        [9, 9],
      ],
      winner: 0,
      runnerUp: 1,
      tradeoff: 'T',
    },
    'head-to-head',
  );
  if (result.type !== 'head-to-head') throw new Error('tipo inesperado');

  test('recorta la matriz a opciones × criterios', () => {
    assert.equal(result.scores.length, 2);
    assert.ok(result.scores.every((row) => row.length === 2));
  });

  test('recalcula ganador y segundo desde los totales, no desde lo declarado', () => {
    assert.equal(result.winner, 1);
    assert.equal(result.runnerUp, 0);
  });

  test('deja las puntuaciones en 0-10', () => {
    assert.ok(result.scores.flat().every((score) => score >= 0 && score <= 10));
  });

  test('conserva la fila y la columna originales al descartar una opción y un criterio', () => {
    const options = [{ name: 'A' }, { name: 'B' }];
    const criteria = [{ name: 'Coste', weight: 3 }, { name: 'Tiempo', weight: 2 }];
    const expectedScores = [[1, 9], [6, 8]];

    for (let invalidOption = 0; invalidOption < 3; invalidOption += 1) {
      for (let invalidCriterion = 0; invalidCriterion < 3; invalidCriterion += 1) {
        const rawOptions = [...options];
        rawOptions.splice(invalidOption, 0, { name: '' });
        const rawCriteria = [...criteria];
        rawCriteria.splice(invalidCriterion, 0, { name: '', weight: 3 });
        const rawScores = expectedScores.map((row) => {
          const scores = [...row];
          scores.splice(invalidCriterion, 0, 10);
          return scores;
        });
        rawScores.splice(invalidOption, 0, [0, 0, 0]);

        const normalized = normalizeAnalysisResult(
          { ...base, options: rawOptions, criteria: rawCriteria, scores: rawScores, tradeoff: 'T' },
          'head-to-head',
        );

        assert.equal(normalized.type, 'head-to-head');
        assert.deepEqual(normalized.scores, expectedScores);
        assert.equal(normalized.winner, 1);
        assert.equal(normalized.runnerUp, 0);
      }
    }
  });
});

describe('estrategia', () => {
  const result = normalizeAnalysisResult(
    {
      ...base,
      tilt: 30,
      quadrants: { strengths: ['F'], weaknesses: ['D'], opportunities: ['O'], threats: ['A'] },
      moves: [
        { kind: 'atacar', title: 't', detail: 'd', priority: 9 },
        { kind: 'voltear', title: 'x', detail: 'y', priority: 1 },
      ],
    },
    'strategy',
  );
  if (result.type !== 'strategy') throw new Error('tipo inesperado');

  test('descarta jugadas de tipo inválido', () => {
    assert.equal(result.moves.length, 1);
  });

  test('recorta la prioridad a 3', () => {
    assert.equal(result.moves[0].priority, 3);
  });
});

describe('respuestas que no cumplen el contrato', () => {
  test('un JSON que no es un objeto lanza error', () => {
    assert.throws(() => normalizeAnalysisResult([], 'balance'), AnalysisValidationError);
  });

  test('sin veredicto lanza error', () => {
    assert.throws(() => normalizeAnalysisResult({}, 'balance'), AnalysisValidationError);
  });

  test('cara a cara con una sola opción lanza error', () => {
    const payload = {
      ...base,
      tilt: 0,
      options: [{ name: 'A', summary: '' }],
      criteria: [{ name: 'c', weight: 1 }],
      scores: [[1]],
      winner: 0,
      runnerUp: 0,
      tradeoff: 't',
    };
    assert.throws(() => normalizeAnalysisResult(payload, 'head-to-head'), AnalysisValidationError);
  });
});
