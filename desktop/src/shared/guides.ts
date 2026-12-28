// Asking a service for your data, a step at a time: what its page says, and what to press. A small panel shows these beside
// your browser once its export page is opened (renderer export_guide.tsx, main export_guide.ts). They say what catalog.ts's
// steps do, in smaller pieces: one thing to do in each, in a few words, with a picture of it. Google's are its own page.

import type { Source, Step } from './catalog.ts';
import { bytes, list } from './format.ts';

export type GuidePicture = 'account' | 'meta-create' | 'meta-device' | 'meta-options' | 'meta-start';
// A piece of the page itself (renderer/guide_pictures), as it is, then as it should be; and what to click on it, ringed:
// left, top, width and height, in hundredths of the picture.
export interface PageShot { file: string; then?: string; ring: [number, number, number, number] }
export interface GuideStep {
  title: string;
  text: string;
  picture: GuidePicture | PageShot;
  ticks?: string[]; // what to tick there, to tick off here
}
export interface Guide { site: string; steps: GuideStep[] }

// Google's export is all of it, less what this Mac may have no room for: Photos can run to hundreds of GB, and Drive to
// tens, and an export takes twice its size here (the download, and what's read from it).
const PHOTOS_ROOM = 200e9;
const DRIVE_ROOM = 50e9;
export const leaveOut = (free?: number): string[] => (free === undefined ? [] : [...(free < PHOTOS_ROOM ? ['Google Photos'] : []), ...(free < DRIVE_ROOM ? ['Drive'] : [])]);

// A source's steps, on a Mac with this much free.
export function stepsFor(src: Source, free?: number): Step[] | undefined {
  const out = leaveOut(free);
  return src.steps?.map((s) => (!s.everything || free === undefined ? s : !out.length ? { ...s, detail: undefined }
    : { ...s, text: `Untick ${list(out)}, and leave everything else ticked. Then click Next step at the bottom.`,
      detail: `${out.length > 1 ? 'They' : 'Your photos'} can be very large, and this Mac has ${bytes(free)} free. Get them another time with Google Photos and Drive, in Add More.` }));
}

const META_OPTIONS = ['Date range: All time', 'Format: JSON', 'Media quality: Higher quality'];
const meta = (name: string): Guide => ({
  site: name,
  steps: [
    { title: 'Sign in', text: `Sign in to ${name}, if it asks you to.`, picture: 'account' },
    { title: 'Click Create export', text: 'It’s in Export your information.', picture: 'meta-create' },
    { title: 'Click Export to device', text: `If it asks which account first, pick your ${name}.`, picture: 'meta-device' },
    { title: 'Change these three', text: 'Leave everything else as it is.', picture: 'meta-options', ticks: META_OPTIONS },
    { title: 'Click Start export', text: 'First check that Notify is an email you read.', picture: 'meta-start' },
  ],
});

const TICK: PageShot['ring'] = [80.5, 37, 10, 24];
const google = (free?: number): Guide => {
  const out = leaveOut(free);
  // In the order they're in on the page.
  const untick = [
    { name: 'Drive', picture: { file: 'google-drive-on', then: 'google-drive-off', ring: [80.5, 25.5, 10, 24] } },
    { name: 'Google Photos', picture: { file: 'google-photos-on', then: 'google-photos-off', ring: TICK } },
  ] satisfies { name: string; picture: PageShot }[];
  return {
    site: 'Google Takeout',
    steps: [
      { title: 'Check it’s your own account', text: 'Not one from work or school. Your picture is at the top right.', picture: 'account' },
      ...untick.filter((u) => out.includes(u.name)).map((u): GuideStep => ({ title: `Untick ${u.name}`, text: `Scroll down to find it. It can be very large, and this Mac has ${bytes(free!)} free.`, picture: u.picture })),
      { title: 'Click Next step', text: `It’s at the very bottom. Leave ${out.length ? 'the rest' : 'everything'} ticked.`, picture: { file: 'google-next', ring: [56, 47, 37, 40] } },
      { title: 'Pick every month', text: 'Google makes you a fresh copy each month, and Homecoming tells you when.', picture: { file: 'google-once', then: 'google-monthly', ring: [9, 62, 80, 19] } },
      { title: 'Set the file size to 50 GB', text: 'So it comes as one download, not many.', picture: { file: 'google-size', ring: [6.5, 80.5, 66, 13] } },
      { title: 'Click Create export', text: 'That’s it. Google emails you when it’s ready.', picture: { file: 'google-create', ring: [47, 46, 46, 42] } },
    ],
  };
};

// free: what this Mac has, in bytes.
export const guideFor = (id: string, free?: number): Guide | undefined =>
  (id === 'google_takeout' ? google(free) : id === 'instagram' ? meta('Instagram') : id === 'facebook' ? meta('Facebook') : undefined);
export const hasGuide = (id: string): boolean => !!guideFor(id);
