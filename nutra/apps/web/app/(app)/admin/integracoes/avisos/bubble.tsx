/** *trecho* vira negrito, como no WhatsApp. */
export const rich = (text: string) => text.split(/(\*[^*\n]+\*)/).map((p, i) => (/^\*[^*\n]+\*$/.test(p) ? <b key={i}>{p.slice(1, -1)}</b> : p));
/** Como a mensagem chega no celular. */
export function Bubble({ text }: { text: string }) {
  return (
    <div className="rounded-[22px] bg-[#0E211B] p-4" aria-label="Como a mensagem chega">
      <p className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-white"><span className="grid h-7 w-7 place-items-center rounded-full bg-[#B8EC84] text-xs font-bold text-[#132B24]">R</span>Renowa Nutra</p>
      <p className="max-w-[340px] whitespace-pre-wrap break-words rounded-2xl rounded-tl-md bg-[#FFFFFF] px-3.5 py-2.5 text-sm leading-relaxed text-[#132B24]">{rich(text)}</p>
    </div>
  );
}
