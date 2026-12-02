import { useEffect, useRef } from 'react';

export function Modal({ title, close, children, wide }: { title: string; close: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = ref.current; el?.showModal(); return () => el?.close(); }, []);
  return <dialog ref={ref} onCancel={close} aria-labelledby="modal-title" className={wide ? 'wide-dialog' : undefined}><div className="modal-shell"><button className="icon-button" type="button" onClick={close} aria-label="Close dialog">×</button><p className="planet-presents">planet.X presents</p><h2 id="modal-title">{title}</h2>{children}</div></dialog>;
}
