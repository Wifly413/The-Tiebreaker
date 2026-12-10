import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Trash2, Undo2, X } from './Icons';
import type { HistoryItem } from '../types/analysis';
import { methodName } from '../constants/methods';
import { longDate, shortDate } from '../utils/shared';
import { AnalysisView } from './AnalysisView';
import { CopyButton } from './CopyButton';

interface ArchiveListProps {
  history: HistoryItem[];
  onDelete: (id: string) => void;
  onRestore: (item: HistoryItem, index: number) => void;
  onStartNew: () => void;
}

export function ArchiveList({ history, onDelete, onRestore, onStartNew }: ArchiveListProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [lastDeleted, setLastDeleted] = useState<{ item: HistoryItem; index: number } | null>(null);
  const undoRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (openId && !history.some((item) => item.id === openId)) setOpenId(null);
  }, [history, openId]);

  // El botón de borrar acaba de desaparecer: el foco pasa a «Deshacer».
  useEffect(() => {
    if (lastDeleted) undoRef.current?.focus({ preventScroll: true });
  }, [lastDeleted]);

  const handleDelete = (item: HistoryItem, index: number) => {
    onDelete(item.id);
    setLastDeleted({ item, index });
  };

  const handleUndo = () => {
    if (!lastDeleted) return;
    onRestore(lastDeleted.item, lastDeleted.index);
    setLastDeleted(null);
  };

  if (history.length === 0) {
    return (
      <div className="py-14 sm:py-20">
        <p className="mono text-[0.75rem] text-ink-2">Archivo vacío</p>
        <h2 className="mt-3 max-w-[24ch] text-[1.25rem] font-semibold leading-snug">
          Aquí se acumulan las lecturas que vayas guardando.
        </h2>
        <p className="mt-3 max-w-[46ch] text-[0.9375rem] leading-[1.6] text-ink-2">
          Cada análisis se guarda en este navegador con su veredicto, su inclinación y su primer
          paso. Nada se envía a ningún servidor.
        </p>
        <button type="button" onClick={onStartNew} className="btn btn-quiet mt-6">
          <span>Empezar un caso</span>
        </button>
      </div>
    );
  }

  return (
    <div>
      <p className="label mb-2 pt-3">
        La cifra de la derecha es la inclinación de la aguja. Abre una fila para leerla entera.
      </p>
      {history.map((item, index) => {
        const open = openId === item.id;
        const panelId = `lectura-${item.id}`;
        const tilt = Math.round(item.result.tilt);
        const date = new Date(item.timestamp);
        return (
          <article key={item.id} className="border-b border-rule">
            <div className="flex items-start gap-3 py-4 sm:gap-5 sm:py-5">
              <span className="mono hidden w-5 shrink-0 pt-1 text-[0.75rem] text-ink-2 sm:block">
                {String(index + 1).padStart(2, '0')}
              </span>

              <button
                type="button"
                onClick={() => setOpenId(open ? null : item.id)}
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                className="flex min-w-0 flex-1 items-start gap-3 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="label text-ink">{methodName(item.result.type)}</span>
                    <time className="label" dateTime={date.toISOString()}>
                      {shortDate.format(date)}
                    </time>
                  </span>
                  <span
                    className={`mt-1.5 block max-w-[78ch] text-[1rem] leading-snug text-ink ${
                      open ? '' : 'line-clamp-2'
                    }`}
                  >
                    {item.decision}
                  </span>
                </span>
                <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center text-ink-2">
                  {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </span>
              </button>

              <div className="flex shrink-0 items-center gap-3 pt-0.5">
                <span
                  className="num w-9 text-right text-[0.75rem] text-ink-2"
                  title={`Inclinación ${tilt} de 100`}
                >
                  {tilt > 0 ? `+${tilt}` : tilt}
                </span>
                <button
                  type="button"
                  onClick={() => handleDelete(item, index)}
                  className="flex h-8 w-8 items-center justify-center rounded-[2px] text-ink-2 transition-colors duration-150 hover:bg-paper-3 hover:text-signal"
                  aria-label={`Eliminar la lectura «${item.decision}»`}
                  title="Eliminar"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {open && (
              <div id={panelId} className="pb-10 sm:pl-10">
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
                  <p className="label">{longDate.format(date)}</p>
                  <CopyButton
                    getText={async () => {
                      const { formatResultForClipboard } = await import('../utils/formatClipboard');
                      return formatResultForClipboard(item.decision, item.result);
                    }}
                  />
                </div>
                <AnalysisView result={item.result} dense />
              </div>
            )}
          </article>
        );
      })}

      {/* Región viva estable: existe desde el primer render; solo cambia su texto. */}
      <p role="status" className="sr-only">
        {lastDeleted ? 'Lectura eliminada.' : ''}
      </p>

      {lastDeleted && (
        <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="flex items-center gap-4 border border-ink bg-paper-2 px-4 py-2.5">
            <p className="text-[0.8125rem] text-ink">Lectura eliminada.</p>
            <button
              ref={undoRef}
              type="button"
              onClick={handleUndo}
              className="tap-area flex shrink-0 items-center gap-1.5 border-b border-ink-3 pb-0.5 text-[0.8125rem] text-ink transition-colors duration-150 hover:border-signal hover:text-signal"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              Deshacer
            </button>
            <button
              type="button"
              onClick={() => setLastDeleted(null)}
              aria-label="Cerrar el aviso"
              className="flex h-8 w-8 shrink-0 items-center justify-center text-ink-2 transition-colors duration-150 hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
