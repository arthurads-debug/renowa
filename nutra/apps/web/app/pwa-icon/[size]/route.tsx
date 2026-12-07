import { ImageResponse } from 'next/og';

// Ícone do app (tela de início e notificações) em PNG, gerado a partir do mesmo desenho do favicon.
const SIZES = new Set([96, 180, 192, 512]);

export async function GET(_: Request, { params }: { params: Promise<{ size: string }> }) {
  const n = Number((await params).size);
  const size = SIZES.has(n) ? n : 192;
  const mark = Math.round(size * 0.56);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #1E4034, #0E211B)' }}>
        <svg width={mark} height={Math.round(mark * 723 / 1059)} viewBox="0 0 1059 723">
          <path fill="#CFF5A8" d="M412 0H837L717.6 210H547L255 723H1Z M717.6 210H970L1059 367L978 509H765L887 723H667L467 369H807Z" />
        </svg>
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': 'public, max-age=604800, immutable' } },
  );
}
