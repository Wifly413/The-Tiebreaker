/** Markdown que se copia al portapapeles y ayudantes compartidos de la lectura. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { formatResultForClipboard } from '../src/utils/formatClipboard';
import { headToHeadTotals, tiltReading } from '../src/utils/shared';
import type { HeadToHeadResult, StrategyResult } from '../src/types/analysis';

const envelope = {
  verdict: 'Elige B.',
  tilt: -12,
  confidence: 64,
  decisiveFactor: 'El sueldo.',
  assumptions: ['Se mantiene la oferta.'],
  openQuestion: '¿Y el traslado?',
  nextStep: 'Pide la oferta por escrito.',
};

const headToHead: HeadToHeadResult = {
  type: 'head-to-head',
  ...envelope,
  options: [
    { name: 'Oferta A', summary: 'Cerca de casa' },
    { name: 'Oferta B | remoto', summary: 'Mejor sueldo' },
  ],
  criteria: [
    { name: 'Sueldo', weight: 3 },
    { name: 'Trayecto', weight: 1 },
  ],
  scores: [
    [5, 9],
    [8, 4],
  ],
  winner: 1,
  runnerUp: 0,
  tradeoff: 'Más horas de pantalla.',
};

describe('ayudantes de la lectura', () => {
  test('tiltReading nombra el lado', () => {
    assert.equal(tiltReading(5), 'a favor');
    assert.equal(tiltReading(-5), 'en contra');
    assert.equal(tiltReading(0), 'empate');
  });

  test('headToHeadTotals suma puntuación × peso por opción', () => {
    assert.deepEqual(headToHeadTotals(headToHead), [5 * 3 + 9, 8 * 3 + 4]);
  });
});

describe('formatResultForClipboard', () => {
  const text = formatResultForClipboard('  ¿Qué   oferta\nacepto?  ', headToHead);

  test('título en una línea, método y lectura', () => {
    assert.ok(text.startsWith('# ¿Qué oferta acepto?\n'));
    assert.match(text, /\*\*Método:\*\* /);
    assert.match(text, /\*\*Inclinación:\*\* -12 \/ 100 \(en contra\)/);
    assert.match(text, /\*\*Confianza:\*\* 64 \/ 100/);
  });

  test('la tabla escapa el pipe y lleva los totales ponderados', () => {
    assert.match(text, /\| Criterio \| Peso \| Oferta A \| Oferta B \\\| remoto \|/);
    assert.match(text, /\| Sueldo \| 3 \| 5 \| 8 \|/);
    assert.match(text, /\| \*\*Total ponderado\*\* \|  \| 24 \| 28 \|/);
    assert.match(text, /\*\*Opción elegida:\*\* Oferta B \| remoto \(28 puntos ponderados\)/);
  });

  test('incluye supuestos, pregunta y primer paso; sin líneas en blanco dobles', () => {
    assert.match(text, /## Supuestos a comprobar\n\n- Se mantiene la oferta\./);
    assert.match(text, /## La pregunta que falta\n\n¿Y el traslado\?/);
    assert.match(text, /## Primer paso\n\nPide la oferta por escrito\.\n$/);
    assert.doesNotMatch(text, /\n{3,}/);
  });

  test('estrategia migrada sin jugadas lo dice en vez de dejar el hueco', () => {
    const strategy: StrategyResult = {
      type: 'strategy',
      ...envelope,
      assumptions: [],
      quadrants: { strengths: ['F'], weaknesses: [], opportunities: [], threats: [] },
      moves: [],
    };
    const output = formatResultForClipboard('Caso', strategy);
    assert.match(output, /### Debilidades\n\nSin ítems anotados\./);
    assert.match(output, /el formato anterior no registró jugadas/);
    assert.doesNotMatch(output, /Supuestos a comprobar/);
  });
});
