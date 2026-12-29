import { initials } from '@nutra/shared';

/**
 * Foto da pessoa sobre as iniciais: sem foto, ou se ela não carregar, as iniciais continuam aparecendo.
 * Tamanho, cantos e letra vêm em `className`.
 */
export function Avatar({ userId, name, email, photo, className = 'h-9 w-9 rounded-xl text-xs' }: { userId: string; name: string | null; email?: string; photo: string | null; className?: string }) {
  return (
    <span aria-hidden className={`relative grid shrink-0 place-items-center overflow-hidden bg-gradient-to-br from-lime-200 to-leaf-400 font-bold text-[#132B24] ${className}`}>
      {initials(name, email)}
      {/* fundo em vez de <img>: se a foto não carregar, o navegador não desenha o ícone de imagem quebrada sobre as iniciais */}
      {photo && <span data-photo className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("/nutra/api/perfil/foto/${userId}?v=${photo}")` }} />}
    </span>
  );
}
