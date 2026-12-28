'use client';
import { useEffect, useRef, useState } from 'react';

/** Aviso de "Venda nova!" quando a contagem de pedidos do mesmo período sobe com a tela aberta. */
export function NewSale({ count }: { count: number }) {
  const last = useRef(count);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const added = count - last.current;
    last.current = count;
    if (added <= 0) return;
    setShown(added);
    const t = setTimeout(() => setShown(0), 4000);
    return () => clearTimeout(t);
  }, [count]);
  return (
    <span role="status" className="pointer-events-none absolute right-4 top-4">
      {shown > 0 && <span className="new-sale">{shown === 1 ? 'Venda nova!' : `${shown} vendas novas!`}
        {Array.from({ length: 10 }, (_, i) => <i key={i} aria-hidden style={{ '--a': `${i * 36}deg`, '--d': `${i * 25}ms` } as React.CSSProperties} />)}</span>}
    </span>
  );
}
