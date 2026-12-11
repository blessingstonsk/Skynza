import type { Person } from '../lib/types';
import { initials, personColor } from '../lib/people';
import { cx } from './ui';

/** A person's photo, or their initials on a colour picked from their name. */
export function Avatar({ person, name, size = 40, className }: { person?: Pick<Person, 'name' | 'photo'> | null; name?: string; size?: number; className?: string }) {
  const n = person?.name ?? name ?? '?';
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) } as React.CSSProperties;
  if (person?.photo) return <img className={cx('avatar', className)} src={person.photo} alt="" style={style} />;
  return <span className={cx('avatar', className)} style={{ ...style, background: `linear-gradient(135deg, ${personColor(n)}, color-mix(in srgb, ${personColor(n)} 60%, #000))` }} aria-hidden>{initials(n)}</span>;
}

/**
 * Turns a picked image into a small square JPEG (centre-cropped) so it fits in one Google Sheet cell.
 * Throws with a friendly message if the file isn't an image.
 */
export async function photoToDataUrl(file: File, size = 160): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Pick an image file (JPG, PNG…).');
  if (file.size > 25 * 1024 * 1024) throw new Error('That image is too large (over 25 MB).');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('Could not read that image.'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    for (const q of [0.82, 0.7, 0.55, 0.4]) {
      const out = canvas.toDataURL('image/jpeg', q);
      if (out.length < 40000) return out; // a Sheet cell holds 50,000 characters
    }
    throw new Error('Could not make that image small enough.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
