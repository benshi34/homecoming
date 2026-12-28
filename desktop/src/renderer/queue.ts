// Add: a source goes into your queue (In Progress) and you stay where you are. Its icon flies up and drops into a
// little box over the In Progress tab (from Home, by Sources in the sidebar); the flaps close, and the box goes into the
// tab. Not with Reduce Motion, nor in a window out of sight (nothing's watching, and animations there don't run).

import { api } from './api.ts';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.visibilityState !== 'visible';

// Several at once say so once: the last one's note counts them all. added: just added from the directory (Undo takes
// it out again). Whether they all went in.
export async function addToQueue(ids: string[], from?: Element | null, added = false): Promise<boolean> {
  if (!ids.length) return false;
  dropInBox(from);
  let ok = true;
  for (const [i, id] of ids.entries()) {
    const last = i === ids.length - 1;
    ok = (await api.action(id, 'queue', { added, ...(last ? { count: ids.length } : { quiet: true }) })).ok && ok;
  }
  return ok;
}

const W = 40; // the box
const H = 30;
let boxes = 0; // each box's own view-transition name: no two the same, or a transition while both are up is refused

export function dropInBox(from?: Element | null) {
  const onTab = document.querySelector('[data-testid=sources-tab-progress]');
  const tab = onTab ?? document.querySelector('[data-testid=nav-sources]');
  if (!from || !tab || calm()) return;
  const a = from.getBoundingClientRect();
  const t = tab.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = 'qbox-layer';
  layer.setAttribute('aria-hidden', 'true');
  layer.setAttribute('data-testid', 'qbox');
  layer.style.setProperty('view-transition-name', `qbox-${++boxes}`);
  // The box, just under the tab: its back and two flaps standing open, then the icon, then its front (so the icon goes
  // down behind it, into the box).
  const bx = t.left + t.width / 2 - W / 2;
  // Under the tab, and clear of the search bar under that (not sitting on its edge).
  const bar = document.querySelector('.sources-tab.shown [data-testid=hub-search]')?.closest('.search')?.getBoundingClientRect();
  const by = !onTab ? t.bottom + 12 : bar && bar.top < t.bottom + 26 + H + 4 ? Math.max(t.bottom + 4, bar.top - H - 5) : t.bottom + 26;
  const part = (html: string) => {
    const el = document.createElement('div');
    el.className = 'qbox';
    Object.assign(el.style, { left: `${bx}px`, top: `${by}px`, width: `${W}px`, height: `${H}px` });
    el.innerHTML = html;
    return el;
  };
  const back = part('<div class="qbox-back"></div><div class="qbox-flap l"></div><div class="qbox-flap r"></div><div class="qbox-slot"></div>');
  const front = part('<div class="qbox-body"></div>');
  const both = (k: Keyframe[], o: KeyframeAnimationOptions) => Promise.all([back.animate(k, o).finished, front.animate(k, o).finished]);
  // The icon, a copy of the row's, where it is now.
  const fly = document.createElement('div');
  fly.className = 'qbox-fly';
  Object.assign(fly.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  fly.appendChild(from.cloneNode(true));
  layer.append(back, fly, front);
  document.body.appendChild(layer);

  void both([{ transform: 'translateY(-6px) scale(.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.3,1.4,.5,1)', fill: 'both' });
  // Up over the box, then down into it, getting smaller.
  const cx = bx + W / 2 - (a.left + a.width / 2);
  const over = by - 20 - (a.top + a.height / 2);
  const inside = by + 12 - (a.top + a.height / 2);
  const flight = fly.animate([
    { transform: 'translate(0, 0) scale(1)', opacity: 1, offset: 0 },
    { transform: `translate(${cx * 0.15}px, ${(a.top > by ? -10 : 10)}px) scale(1.2)`, opacity: 1, offset: 0.14 },
    { transform: `translate(${cx}px, ${over}px) scale(.9)`, opacity: 1, offset: 0.66, easing: 'cubic-bezier(.5,0,.9,.5)' },
    { transform: `translate(${cx}px, ${inside}px) scale(.6)`, opacity: 1, offset: 0.92 },
    { transform: `translate(${cx}px, ${inside + 8}px) scale(.55)`, opacity: 0, offset: 1 },
  ], { duration: 880, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'forwards' });
  void flight.finished.then(() => {
    // The flaps close, the box hops, then goes into the tab.
    const flaps = back.querySelectorAll<HTMLElement>('.qbox-flap');
    flaps[0].animate([{ transform: 'rotate(-118deg)' }, { transform: 'rotate(0deg)' }], { duration: 170, easing: 'cubic-bezier(.5,0,.2,1.3)', fill: 'forwards' });
    return flaps[1].animate([{ transform: 'rotate(118deg)' }, { transform: 'rotate(0deg)' }], { duration: 170, delay: 40, easing: 'cubic-bezier(.5,0,.2,1.3)', fill: 'forwards' }).finished;
  }).then(() => both([{ transform: 'none' }, { transform: 'translateY(-4px)' }, { transform: 'none' }], { duration: 200, easing: 'ease-out' }))
    .then(() => {
      const dy = t.top + t.height / 2 - (by + H / 2);
      tab.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }, { transform: 'scale(1)' }], { duration: 260, delay: 170, easing: 'ease-out' });
      return both([{ transform: 'none', opacity: 1 }, { transform: `translateY(${dy}px) scale(.25)`, opacity: 0 }], { duration: 260, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' });
    })
    .catch(() => undefined)
    .finally(() => layer.remove());
}
