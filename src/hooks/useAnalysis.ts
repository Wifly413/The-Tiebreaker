/** Coordina la petición de análisis y el estado de la lectura. */
import { useCallback, useEffect, useRef, useState } from 'react';

import { AnalysisRequestError, requestAnalysis } from '../api';
import { AnalysisValidationError, normalizeAnalysisResult } from '../domain/analysisResult';
import type { AnalysisResult, AnalysisType } from '../types/analysis';

const MSG_EMPTY_DECISION = 'Escribe tu dilema antes de pedir la lectura.';
const MSG_UNKNOWN = 'No se pudo completar el análisis. Vuelve a intentarlo.';

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

function toFriendlyError(error: unknown): string {
  if (error instanceof AnalysisValidationError) return error.message;
  // El servidor ya devuelve mensajes pensados para mostrarse tal cual.
  if (error instanceof AnalysisRequestError) return error.message || MSG_UNKNOWN;
  return MSG_UNKNOWN;
}

/* -------------------------------------------------------------------------
   Hook
   ------------------------------------------------------------------------- */

export interface UseAnalysisReturn {
  analyze: (
    decision: string,
    analysisType: AnalysisType,
    customInstructions: string,
  ) => Promise<AnalysisResult | null>;
  loadDemo: (result: AnalysisResult) => void;
  reset: () => void;
  loading: boolean;
  error: string;
  result: AnalysisResult | null;
}

export function useAnalysis(): UseAnalysisReturn {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  // El aborto al desmontar evita que una respuesta tardía toque el estado.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const clear = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    inFlightRef.current = false;
    setLoading(false);
    setError('');
  }, []);

  const reset = useCallback(() => {
    clear();
    setResult(null);
  }, [clear]);

  const loadDemo = useCallback(
    (demo: AnalysisResult) => {
      clear();
      setResult(demo);
    },
    [clear],
  );

  const analyze = useCallback(
    async (
      decision: string,
      analysisType: AnalysisType,
      customInstructions: string,
    ): Promise<AnalysisResult | null> => {
      const trimmedDecision = decision.trim();
      if (!trimmedDecision) {
        setError(MSG_EMPTY_DECISION);
        return null;
      }
      // Doble envío: se ignora el segundo clic mientras hay una petición viva.
      if (inFlightRef.current) return null;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      inFlightRef.current = true;

      setLoading(true);
      setError('');
      setResult(null);

      const isCurrentRequest = () => abortRef.current === controller && mountedRef.current;

      try {
        const payload = await requestAnalysis(
          { decision: trimmedDecision, analysisType, lens: customInstructions },
          controller.signal,
        );
        if (!isCurrentRequest()) return null;

        const normalized = normalizeAnalysisResult(payload, analysisType);
        if (!isCurrentRequest()) return null;

        setResult(normalized);
        return normalized;
      } catch (caught: unknown) {
        // Un aborto (desmontaje, reset o carga de ejemplo) no es un error de cara al usuario.
        if (!isCurrentRequest() || controller.signal.aborted || isAbortError(caught)) {
          return null;
        }
        const friendly = toFriendlyError(caught);
        // Solo el mensaje: nunca el dilema ni la clave del usuario.
        console.error(`[useAnalysis] ${friendly}`);
        setError(friendly);
        setResult(null);
        return null;
      } finally {
        // Solo la petición vigente apaga `loading`: reset/loadDemo ya lo hicieron.
        if (abortRef.current === controller) {
          abortRef.current = null;
          inFlightRef.current = false;
          if (mountedRef.current) setLoading(false);
        }
      }
    },
    [],
  );

  return { analyze, loadDemo, reset, loading, error, result };
}
