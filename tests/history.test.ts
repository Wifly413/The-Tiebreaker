/**
 * Lectura del archivo local: esquema 2 y migración del formato anterior.
 * Es lo que protege los datos que el usuario ya tiene guardados.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { MAX_ENTRIES, historyPayload, parseStoredHistory } from '../src/domain/history';
import type { BalanceResult, HistoryItem } from '../src/types/analysis';

const balance: BalanceResult = {
  type: 'balance',
  verdict: 'Hazlo en septiembre.',
  tilt: 40,
  confidence: 70,
  decisiveFactor: 'El colchón cubre once meses.',
  assumptions: ['El local sigue libre.'],
  openQuestion: '¿Cuánto factura tu hermana?',
  nextStep: 'Escribe al dueño del local.',
  factors: [
    { text: 'Ahorros', side: 'for', weight: 3, certainty: 'alta', horizon: 'corto' },
    { text: 'Hipoteca', side: 'against', weight: 2, certainty: 'alta', horizon: 'largo' },
  ],
};

function item(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    id: 'caso-1',
    timestamp: 1_700_000_000_000,
    decision: '¿Dejo la consultoría?',
    customInstructions: '',
    result: balance,
    ...overrides,
  };
}

describe('esquema 2', () => {
  test('lee { schema: 2, items } sin perder datos', () => {
    const payload = historyPayload([item()]);
    assert.equal(payload.schema, 2);
    assert.equal(payload.items[0].analysisType, 'balance');
    const [restored] = parseStoredHistory(JSON.stringify(payload));
    assert.deepEqual(restored, item());
  });

  test('vuelve a normalizar: un tilt manipulado se recorta', () => {
    const tampered = item({ result: { ...balance, tilt: 900 } });
    const [restored] = parseStoredHistory(JSON.stringify({ schema: 2, items: [tampered] }));
    assert.equal(restored.result.tilt, 100);
  });

  test('descarta entradas rotas y conserva las buenas', () => {
    const items = [item(), { decision: '' }, null, item({ id: 'caso-2', result: { type: 'balance' } as never })];
    const restored = parseStoredHistory(JSON.stringify({ schema: 2, items }));
    assert.deepEqual(
      restored.map((entry) => entry.id),
      ['caso-1'],
    );
  });

  test(`no carga más de ${MAX_ENTRIES} entradas`, () => {
    const items = Array.from({ length: MAX_ENTRIES + 5 }, (_, index) => item({ id: `caso-${index}` }));
    assert.equal(parseStoredHistory(JSON.stringify({ schema: 2, items })).length, MAX_ENTRIES);
  });

  test('texto que no es JSON devuelve un archivo vacío', () => {
    assert.deepEqual(parseStoredHistory('{roto'), []);
    assert.deepEqual(parseStoredHistory('"cadena"'), []);
  });

  test('las fechas corruptas no rompen el archivo ni llegan a la vista', () => {
    const items = [
      { ...item({ id: 'sin-fecha' }), timestamp: { toString: null, valueOf: null } },
      item({ id: 'fuera-de-rango', timestamp: 9e15 }),
      item(),
    ];
    const restored = parseStoredHistory(JSON.stringify({ schema: 2, items }));
    assert.deepEqual(restored.map((entry) => entry.id), ['sin-fecha', 'fuera-de-rango', 'caso-1']);
    assert.ok(restored.every((entry) => Number.isFinite(new Date(entry.timestamp).getTime())));
  });
});

describe('formato anterior (array pelado)', () => {
  test('pros-cons se migra a balanza intercalando factores', () => {
    const legacy = [
      {
        id: 'viejo-1',
        timestamp: 1_600_000_000_000,
        decision: '¿Me mudo?',
        result: { type: 'pros-cons', pros: ['P1', 'P2'], cons: ['C1'], conclusion: 'Múdate.' },
      },
    ];
    const [restored] = parseStoredHistory(JSON.stringify(legacy));
    assert.equal(restored.id, 'viejo-1');
    assert.equal(restored.result.verdict, 'Múdate.');
    assert.equal(restored.result.confidence, 0);
    if (restored.result.type !== 'balance') throw new Error('tipo inesperado');
    assert.deepEqual(
      restored.result.factors.map((factor) => [factor.text, factor.side]),
      [
        ['P1', 'for'],
        ['C1', 'against'],
        ['P2', 'for'],
      ],
    );
    // 2 a favor y 1 en contra con el mismo peso → (4 - 2) / 6 = 33.
    assert.equal(restored.result.tilt, 33);
    assert.deepEqual(parseStoredHistory(JSON.stringify(historyPayload([restored]))), [restored]);
  });

  test('swot se migra a estrategia sin inventar jugadas', () => {
    const legacy = [
      {
        id: 'viejo-2',
        timestamp: 1_600_000_000_000,
        decision: '¿Abro tienda?',
        result: {
          type: 'swot',
          strengths: ['F'],
          weaknesses: [],
          opportunities: ['O'],
          threats: [],
          conclusion: 'Ábrela.',
        },
      },
    ];
    const [restored] = parseStoredHistory(JSON.stringify(legacy));
    if (restored.result.type !== 'strategy') throw new Error('tipo inesperado');
    assert.deepEqual(restored.result.quadrants.strengths, ['F']);
    assert.deepEqual(restored.result.moves, []);
    assert.deepEqual(parseStoredHistory(JSON.stringify(historyPayload([restored]))), [restored]);
  });

  test('comparative y entradas sin conclusión se descartan', () => {
    const legacy = [
      { id: 'a', decision: 'x', result: { type: 'comparative', conclusion: 'c' } },
      { id: 'b', decision: 'y', result: { type: 'pros-cons', pros: ['P'], cons: [] } },
    ];
    assert.deepEqual(parseStoredHistory(JSON.stringify(legacy)), []);
  });
});
