import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from './Icons';

type CopyStatus = 'idle' | 'copied' | 'failed';

const LABEL: Record<CopyStatus, string> = {
  idle: 'Copiar lectura',
  copied: 'Copiado',
  failed: 'No se pudo copiar',
};

interface CopyButtonProps {
  textToCopy?: string;
  getText?: () => string | Promise<string>;
}

/**
 * El texto visible es el nombre accesible: no se sobrescribe con aria-label.
 * El resultado se anuncia en una región viva que existe desde el primer render.
 */
export function CopyButton({ textToCopy, getText }: CopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>('idle');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const handleCopy = async () => {
    window.clearTimeout(timer.current);
    try {
      const content = getText ? await getText() : (textToCopy ?? '');
      await navigator.clipboard.writeText(content);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
    timer.current = window.setTimeout(() => setStatus('idle'), 1800);
  };

  return (
    <>
      <button type="button" onClick={handleCopy} className="btn btn-quiet">
        {status === 'copied' ? (
          <Check className="h-3.5 w-3.5 text-for" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{LABEL[status]}</span>
      </button>
      <span role="status" className="sr-only">
        {status === 'copied' ? 'Lectura copiada al portapapeles.' : ''}
      </span>
    </>
  );
}
