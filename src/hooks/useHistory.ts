import { useCallback, useEffect, useRef, useState } from 'react';

import { HISTORY_KEY, MAX_ENTRIES, historyPayload, normalizeHistoryItem, parseStoredHistory } from '../domain/history';
import type { HistoryItem } from '../types/analysis';

function localDateStamp(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function loadHistoryFromStorage(): { items: HistoryItem[]; needsWrite: boolean } {
  if (typeof window === 'undefined') return { items: [], needsWrite: false };

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(HISTORY_KEY);
  } catch {
    return { items: [], needsWrite: false };
  }
  if (!raw) return { items: [], needsWrite: false };
  const items = parseStoredHistory(raw);
  // Solo reescribe en el primer montaje si había formato antiguo o entradas descartadas.
  const needsWrite = raw !== JSON.stringify(historyPayload(items));
  return { items, needsWrite };
}

export interface UseHistoryReturn {
  history: HistoryItem[];
  addItem: (item: HistoryItem) => void;
  deleteItem: (id: string) => void;
  /** Reinserta una lectura borrada en su posición original (deshacer). */
  restoreItem: (item: HistoryItem, index: number) => void;
  clearAll: () => void;
  exportHistory: () => void;
}

export function useHistory(): UseHistoryReturn {
  const initialRef = useRef<{ items: HistoryItem[]; needsWrite: boolean } | null>(null);
  if (initialRef.current === null) {
    initialRef.current = loadHistoryFromStorage();
  }
  const [history, setHistory] = useState<HistoryItem[]>(initialRef.current.items);
  const skipFirstWriteRef = useRef(!initialRef.current.needsWrite);

  // Persiste ya en esquema 2: la primera carga migra (o descarta) lo antiguo,
  // pero evita escribir de nuevo si localStorage ya estaba limpio o en esquema 2.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (skipFirstWriteRef.current) {
      skipFirstWriteRef.current = false;
      return;
    }
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(historyPayload(history)));
    } catch {
      // Sin espacio o almacenamiento bloqueado: se sigue en memoria.
    }
  }, [history]);

  const addItem = useCallback((item: HistoryItem) => {
    // Entrada que no cumple el contrato: no se guarda rota.
    const normalizedItem = normalizeHistoryItem(item);
    if (!normalizedItem) return;

    setHistory((previous) =>
      [normalizedItem, ...previous.filter((entry) => entry.id !== normalizedItem.id)].slice(
        0,
        MAX_ENTRIES,
      ),
    );
  }, []);

  const deleteItem = useCallback((id: string) => {
    setHistory((previous) => previous.filter((item) => item.id !== id));
  }, []);

  const restoreItem = useCallback((item: HistoryItem, index: number) => {
    setHistory((previous) => {
      if (previous.some((entry) => entry.id === item.id)) return previous;
      const next = [...previous];
      const target = Math.min(Math.max(index, 0), next.length);
      next.splice(target, 0, item);
      return next.slice(0, MAX_ENTRIES);
    });
  }, []);

  const clearAll = useCallback(() => {
    setHistory([]);
  }, []);

  const exportHistory = useCallback(() => {
    if (typeof window === 'undefined') return;

    const payload = {
      ...historyPayload(history),
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `tiebreaker-archivo-${localDateStamp(new Date())}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, [history]);

  return { history, addItem, deleteItem, restoreItem, clearAll, exportHistory };
}
