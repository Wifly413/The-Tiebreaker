/**
 * Ayudantes minúsculos que comparten el lector de respuestas, el archivo y la
 * lectura. Sin dependencias: solo lo que de verdad se repite.
 */

import type { HeadToHeadResult } from '../types/analysis';

export type UnknownRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function readStringArray(value: unknown, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const entry of value) {
    const item = readText(entry);
    if (!item) continue;
    items.push(item);
    if (items.length >= maxLength) break;
  }
  return items;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readNumber(value: unknown): number {
  return typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
}

export function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = readNumber(value);
  if (!Number.isFinite(parsed)) return fallback;
  return clamp(Math.round(parsed), min, max);
}

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Fecha de la lectura, compartida por la portada y el archivo. */
export const longDate = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** Fecha corta (08 dic 2026): el archivo y la franja del caso comparten formato. */
export const shortDate = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

/** La misma palabra en la lectura, en la copia y en el archivo. */
export function tiltReading(tilt: number): string {
  if (tilt > 0) return 'a favor';
  if (tilt < 0) return 'en contra';
  return 'empate';
}

/** Total ponderado por opción de un cara a cara: puntuación × peso, sumado por criterio. */
export function headToHeadTotals(result: Pick<HeadToHeadResult, 'options' | 'criteria' | 'scores'>): number[] {
  return result.options.map((_, optionIndex) =>
    result.criteria.reduce(
      (sum, criterion, criterionIndex) =>
        sum + result.scores[optionIndex][criterionIndex] * criterion.weight,
      0,
    ),
  );
}
