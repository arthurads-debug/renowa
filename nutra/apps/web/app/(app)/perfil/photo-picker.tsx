'use client';
import { useRef, useState, useTransition } from 'react';
import { Icon } from '@/components/ui/icons';
import { removePhotoAction, savePhotoAction } from './actions';

const SIDE = 384;

/** Corta em quadrado e reduz no próprio aparelho. Redesenhar também descarta a localização e os outros dados do arquivo. */
async function toSquareJpeg(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth; const h = img.naturalHeight; const s = Math.min(w, h);
    if (!s) throw new Error('imagem vazia');
    const c = document.createElement('canvas'); c.width = SIDE; c.height = SIDE;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, SIDE, SIDE); // PNG transparente
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (w - s) / 2, (h - s) / 3, s, s, 0, 0, SIDE, SIDE); // foto em pé: corta mais embaixo, para não perder a cabeça
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('sem imagem'))), 'image/jpeg', 0.86));
  } finally { URL.revokeObjectURL(url); }
}

export function PhotoPicker({ hasPhoto, avatar, children }: { hasPhoto: boolean; avatar: React.ReactNode; children: React.ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, start] = useTransition();

  const pick = (file: File | undefined) => {
    if (input.current) input.current.value = ''; // permite escolher o mesmo arquivo de novo
    if (!file) return;
    setMsg(null);
    start(async () => {
      let photo: Blob;
      try { photo = await toSquareJpeg(file); } catch { setMsg({ ok: false, message: 'Não consegui abrir esta imagem. Escolha uma foto em JPG ou PNG.' }); return; }
      const f = new FormData(); f.set('photo', photo, 'foto.jpg');
      setMsg(await savePhotoAction(f).catch(() => ({ ok: false, message: 'Não foi possível enviar a foto. Confira a internet e tente de novo.' })));
    });
  };
  const remove = () => {
    if (!window.confirm('Remover a sua foto?')) return;
    setMsg(null);
    start(async () => { setMsg(await removePhotoAction().catch(() => ({ ok: false, message: 'Não foi possível remover a foto. Tente de novo.' }))); });
  };

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-5">
      <input ref={input} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-label="Foto do perfil" onChange={(e) => pick(e.target.files?.[0])} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} aria-label={hasPhoto ? 'Trocar foto' : 'Escolher foto'} className="relative shrink-0 rounded-[30px]">
        {avatar}
        <span className="m-lime absolute -bottom-1.5 -right-1.5 grid h-10 w-10 place-items-center rounded-full ring-[3px] ring-[#17352B]">
          {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon name="camera" className="h-[18px] w-[18px]" />}</span>
      </button>
      <div className="min-w-0 flex-[1_1_220px]">
        {children}
        <div className="mt-3.5 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="m-pill !px-3.5 !py-2 disabled:opacity-60">{busy ? 'Enviando…' : hasPhoto ? 'Trocar foto' : 'Escolher foto'}</button>
          {hasPhoto && <button type="button" disabled={busy} onClick={remove} className="rounded-full border border-white/25 px-3.5 py-2 text-xs font-bold leading-4 text-white transition hover:bg-white/10 disabled:opacity-60">Remover</button>}
        </div>
        {msg && <p role="status" className={`mt-3 text-sm ${msg.ok ? 'text-lime-200' : 'text-red-200'}`}>{msg.message}</p>}
      </div>
    </div>
  );
}
