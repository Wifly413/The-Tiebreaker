import { memo } from 'react';
import type { AnalysisResult } from '../types/analysis';
import type { MethodSpec } from '../constants/methods';
import { Beam } from './Beam';

interface ReadoutRailProps {
  method: MethodSpec;
  latest: AnalysisResult | null;
  onJumpToResult: () => void;
}

export const ReadoutRail = memo(function ReadoutRail({ method, latest, onJumpToResult }: ReadoutRailProps) {
  return (
    <aside aria-label="Lectura" className="lg:sticky lg:top-24">
      <div className="flex items-baseline justify-between border-b border-rule pb-2">
        <h2 className="label">Lectura</h2>
        <span className="label">{latest ? 'última' : 'sin calcular'}</span>
      </div>

      <div className="pt-8">
        <Beam
          tilt={latest ? latest.tilt : 0}
          size="lg"
          showReadout={Boolean(latest)}
          idle={!latest}
        />
        <p className="mt-6 max-w-[40ch] text-[0.875rem] leading-[1.55] text-ink-2">
          La aguja se inclina cuando el método termina. Si queda nivelada, el caso está
          empatado y la decisión depende de un criterio que todavía no has escrito.
        </p>
        {latest && (
          <button
            type="button"
            onClick={onJumpToResult}
            className="tap-area mt-4 border-b border-ink-3 pb-0.5 text-[0.8125rem] text-ink transition-colors duration-150 hover:border-signal hover:text-signal"
          >
            Ir a la lectura completa
          </button>
        )}
      </div>

      <div className="mt-10 border-t border-rule pt-4">
        <h3 className="label">{method.name}</h3>
        <p className="mt-2 max-w-[40ch] text-[0.8125rem] leading-[1.5] text-ink-2">
          {method.useWhen}
        </p>
      </div>
    </aside>
  );
});
