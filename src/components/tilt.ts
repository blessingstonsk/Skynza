import { useEffect } from 'react';

const SEL = '.stat, .wallet, .card.tilt, .goal-card, .hero';

/**
 * 3D tilt: cards lean toward the pointer (one listener for the whole app).
 * Sets --rx / --ry / --mx / --my on the hovered element; CSS does the rest.
 */
export function useTilt3D() {
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return; // phones: no hover tilt
    let cur: HTMLElement | null = null;
    let raf = 0;
    const reset = (el: HTMLElement) => { el.style.removeProperty('--rx'); el.style.removeProperty('--ry'); el.classList.remove('tilting'); };
    const move = (e: PointerEvent) => {
      const el = (e.target as HTMLElement)?.closest?.(SEL) as HTMLElement | null;
      if (cur && cur !== el) reset(cur);
      cur = el;
      if (!el) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
        const k = el.classList.contains('hero') ? 4 : 9; // big cards tilt less
        el.style.setProperty('--rx', `${(-py * k).toFixed(2)}deg`);
        el.style.setProperty('--ry', `${(px * k).toFixed(2)}deg`);
        el.style.setProperty('--mx', `${((px + 0.5) * 100).toFixed(1)}%`);
        el.style.setProperty('--my', `${((py + 0.5) * 100).toFixed(1)}%`);
        el.classList.add('tilting');
      });
    };
    const leave = () => { if (cur) reset(cur); cur = null; };
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerleave', leave);
    return () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerleave', leave); cancelAnimationFrame(raf); };
  }, []);
}
