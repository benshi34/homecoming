// Allowing Full Disk Access: Homecoming's icon, dragged into System Settings' list. The Setup Assistant's page shows how,
// with the icon to drag; the small panel under the list (main access_helper.ts) has it again, right where it goes.

import { useId } from 'react';
import { api } from './api.ts';
import { Glyph } from './icons.tsx';
import { Checkmark } from './ui.tsx';

// The app's own icon (build/icon.svg), without its margin.
export function AppIcon({ size }: { size: number }) {
  const id = useId();
  return (
    <svg className="app-icon" width={size} height={size} viewBox="100 100 824 824" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}t`} x1="0.15" y1="0" x2="0.85" y2="1"><stop offset="0" stopColor="#ffb340" /><stop offset="0.5" stopColor="#ff8a1f" /><stop offset="1" stopColor="#ff5e3a" /></linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.28" /><stop offset="0.5" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      <rect x="100" y="100" width="824" height="824" rx="186" fill={`url(#${id}t)`} />
      <rect x="100" y="100" width="824" height="824" rx="186" fill={`url(#${id}s)`} />
      <g transform="translate(512 532) scale(23) translate(-12 -12)" fill="none" stroke="#fff" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.8 11.4 12 4.4l8.2 7" /><path d="M6.2 9.6v9.9h11.6V9.6" /><path d="M10 19.5v-5.2h4v5.2" />
      </g>
    </svg>
  );
}

// Homecoming being dragged out: passing over its own window, it isn't an export to add (app.tsx).
let ours = false;
export const draggingUs = () => ours;
function drag(e: React.DragEvent) {
  e.preventDefault(); // the app's own file goes, not a picture of it (main dragApp)
  ours = true;
  const over = (m: PointerEvent) => {
    if (m.buttons) return;
    ours = false; // let go
    removeEventListener('pointermove', over);
  };
  addEventListener('pointermove', over);
  void api.dragApp();
}

// How it goes: the icon to drag, and System Settings' list with it dropped in and turned on, over and over.
export function DragToAllow() {
  return (
    <div className="fda-how">
      <div className="fda-app" draggable onDragStart={drag} data-testid="fda-drag" aria-label="Homecoming, to drag into the list">
        <AppIcon size={76} />
        <span>Homecoming</span>
      </div>
      <Glyph name="arrowRight" size={20} className="fda-arrow" />
      <div className="fda-list" aria-hidden>
        <b>Full Disk Access</b>
        <div className="fda-row"><i /><em style={{ width: 62 }} /><u className="on" /></div>
        <div className="fda-row"><i /><em style={{ width: 84 }} /><u /></div>
        <div className="fda-row fda-mine"><AppIcon size={18} /><span>Homecoming</span><u /></div>
        <span className="fda-flying"><AppIcon size={34} /></span>
      </div>
    </div>
  );
}

export function AccessOn() {
  return <div className="fda-on"><Checkmark size={44} /><b>Full Disk Access is on</b></div>;
}

// The panel's page: nothing but what to drag, and where.
export function AccessPanel() {
  return (
    <div className="fda-panel" draggable onDragStart={drag} data-testid="fda-panel">
      <AppIcon size={48} />
      <div>
        <b>Drag Homecoming into the list</b>
        <span>Already there? Just turn it on.</span>
      </div>
      <Glyph name="arrowUp" size={22} className="fda-up" />
      <button type="button" onClick={() => window.close()} aria-label="Close"><Glyph name="xmark" size={10} /></button>
    </div>
  );
}
