// Imagens responsivas: usa WebP (480/900 px) quando a foto é local e cai no JPG original se preciso.
import { esc } from "./utils.js";

// Fotos locais (imagens/) ou enviadas pelo painel (bucket público "produtos"); ambas têm versões -480/-900.webp.
const LOCAL_JPG = /^(?:imagens\/|https:\/\/[\w.-]+\/storage\/v1\/object\/public\/produtos\/(?:p\/)?)[\w.-]+\.jpg$/;

export const hasImg = (p) => /^(imagens\/|https:\/\/)/.test(p.img || "");

/**
 * @param p        produto
 * @param sizes    atributo `sizes` (largura que a foto ocupa na tela)
 * @param priority true só para a imagem principal da página (melhora o LCP)
 * @param eager    true para fotos já visíveis ao abrir (sem lazy-load)
 */
export function pictureHtml(p, { sizes, priority = false, eager = false, w = 480, h = 600 } = {}) {
  const load = priority ? 'fetchpriority="high"' : eager ? "" : 'loading="lazy"';
  const src = p.img.replace(/^imagens\//, "/imagens/"); // a partir da raiz: a foto abre em qualquer página
  const img = `<img ${load} decoding="async" width="${w}" height="${h}" alt="${esc(p.name)}" src="${esc(src)}">`;
  if (!LOCAL_JPG.test(p.img)) return img;
  const base = src.slice(0, -4);
  return `<picture><source type="image/webp" srcset="${base}-480.webp 480w, ${base}-900.webp 900w" sizes="${esc(sizes)}">${img}</picture>`;
}

/** Miniatura leve para listas (usa o WebP de 480 px quando existe). */
export const thumbUrl = (p) => (LOCAL_JPG.test(p.img || "") ? `${p.img.slice(0, -4)}-480.webp` : p.img || "");
