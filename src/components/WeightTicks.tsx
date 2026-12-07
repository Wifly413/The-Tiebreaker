/** Peso 1-3 como tres marcas: el mismo dato en la balanza y en la matriz. */
export function WeightTicks({ value }: { value: number }) {
  return (
    <span className="flex items-center gap-[3px]">
      <span className="sr-only">Peso {value} de 3.</span>
      {[1, 2, 3].map((tick) => (
        <span
          key={tick}
          aria-hidden="true"
          className={`h-[7px] w-[7px] ${tick <= value ? 'bg-ink' : 'bg-rule'}`}
        />
      ))}
    </span>
  );
}
