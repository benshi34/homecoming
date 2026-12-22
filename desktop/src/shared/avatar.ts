// A contact-style monogram's parts: its color, fixed by the name, and its initials. Explore's avatars and the pictures
// you share draw them the same way.

export const AVATAR_TONES = ['blue', 'green', 'orange', 'pink', 'purple', 'teal', 'indigo', 'red', 'brown'];

export function toneOf(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

// Up to two letters, first and last word's; none for a phone number (the avatar shows a person instead).
export function initials(name: string) {
  if (/^[+\d\s().-]+$/.test(name)) return ''; // a phone number
  const w = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  return ([...w[0]][0] + (w.length > 1 ? [...w[w.length - 1]][0] : '')).toUpperCase();
}
