// What an achievement says when it's unlocked: a name and a line. One for every tier of every medal and every one-off
// (shared/collection.ts works out which are yours), and which of them you haven't been shown.
//
// The voice is a game's announcer who takes this very seriously. What it's for is right above the line ("Gold · 5,000
// photos"), so the line doesn't say it again: it's one joke, and it has to land the first time it's read. If you have to
// work out what it means, it's the wrong joke. It's about the data, the thing counted, or the announcer: never your body,
// your love life, your money, or how few people write to you, and never as if anyone here has read your things. It has to
// fit anyone who has it, so it goes by what the tier takes, not what you have.

import { type Achievements, type OneOff, STEPS, type Track } from './collection.ts';

export interface Quip { name: string; line: string }

// By what the tier takes, so a line stays with the number it's for.
const TRACKS: Record<keyof typeof STEPS, Record<number, Quip>> = {
  sources: {
    1: { name: 'Gateway Source', line: 'This is how it starts.' },
    10: { name: 'Hand It Over', line: 'Ten places were holding on to bits of your life. You went and got them back.' },
    25: { name: 'A Librarian Smiles', line: 'Somewhere, a librarian is very proud and doesn’t know why.' },
    50: { name: 'They See You Coming', line: 'Apps see you coming and just hand it over.' },
    100: { name: 'Okay, Wow', line: 'Honestly, we weren’t sure there were a hundred.' },
    200: { name: 'This One Was a Joke', line: 'We made this medal as a joke. Nobody was supposed to get it.' },
  },
  records: {
    [1e3]: { name: 'Dear Biographer', line: 'Whoever writes your biography says thank you.' },
    [1e4]: { name: 'The Filing Cabinet', line: 'On paper, they’d fill a filing cabinet, and you’d have to explain it to guests.' },
    [1e5]: { name: 'We Can Check That', line: 'From now on, “I hardly ever do that” can be fact-checked.' },
    [5e5]: { name: 'Some Light Reading', line: 'Reading one a second would take six days without sleep. Please don’t.' },
    [1e6]: { name: 'The Wrong Kind of Millionaire', line: 'Sadly, you can’t buy anything with them.' },
    [5e6]: { name: 'Better Documented Than Rome', line: 'Historians know less about most Roman emperors.' },
  },
  years: {
    1: { name: 'One Lap', line: 'That’s one full lap around the sun, and you didn’t even get dizzy.' },
    3: { name: 'Previously, on You', line: 'That’s enough story to need a recap before every episode.' },
    5: { name: 'Strongly Held Opinions', line: 'Somewhere in here, you’re very sure about something you no longer believe.' },
    10: { name: 'The Previous Management', line: 'The you from ten years ago made a lot of big decisions without asking you.' },
    15: { name: 'Museum Piece', line: 'The oldest things in here were made on a device that now belongs in a museum.' },
    20: { name: 'Old Enough to Vote', line: 'Some of your data is old enough to vote, and it has seen how you make decisions.' },
  },
  messages: {
    [1e3]: { name: 'On My Way', line: 'At least one says “on my way” and was sent from the couch.' },
    [1e4]: { name: 'Debut Novel', line: 'That’s as long as a novel, with a lot more “lol.”' },
    [5e4]: { name: 'Overworked Thumbs', line: 'Your thumbs would like to speak to a manager.' },
    [1e5]: { name: 'Where Should We Eat?', line: 'Peace treaties have taken fewer, and you still haven’t picked a restaurant.' },
    [2.5e5]: { name: 'Just Checking on This', line: 'One of them is a yes or no question that nobody ever answered.' },
    [5e5]: { name: 'In Memory of Your Old Phones', line: 'Several phones gave their lives for this.' },
  },
  photos: {
    100: { name: 'Hold Still, Please', line: 'In 1860, this took a wagon full of gear. You took some of these by accident.' },
    [1e3]: { name: 'One More, Just in Case', line: 'Several hundred of them are the same sunset.' },
    [5e3]: { name: 'Where Did I Park?', line: 'You took at least one just to remember where you parked. You can delete it now.' },
    [1e4]: { name: 'I’ll Look at These Later', line: 'You’ve looked at maybe two hundred of them since.' },
    [5e4]: { name: 'Bigger Than the Louvre', line: 'The Louvre only has about 35,000 works on show, and none of them are of your lunch.' },
    [1e5]: { name: 'Your Own Paparazzi', line: 'There are celebrities who get photographed less than this.' },
  },
  emails: {
    100: { name: 'Hope This Finds You Well', line: 'Every single one of them hopes you’re well.' },
    [1e3]: { name: 'Circling Back', line: 'About nine hundred of them didn’t need to be sent.' },
    [1e4]: { name: 'Unsubscribe (Did Not Work)', line: 'Buy one lamp, once, and the lamp store writes to you forever.' },
    [5e4]: { name: 'Reply All', line: 'You’ve lived through at least one reply-all disaster, and you don’t like to talk about it.' },
    [1e5]: { name: 'The Lost City of Inbox Zero', line: 'Inbox Zero is a legend now, like Atlantis. Some people say they’ve seen it.' },
    [2.5e5]: { name: 'Thank Goodness It’s Not Paper', line: 'If these came by post, your mail carrier would have quit years ago.' },
  },
  streak: {
    7: { name: 'No Days Off', line: 'You messaged someone every day for a week. Even the post office takes Sundays off.' },
    30: { name: 'It’s a Personality Now', line: 'You messaged someone every day for a month. That’s not a streak, that’s a personality.' },
    100: { name: 'No Owl Required', line: 'You messaged someone every single day, and no cartoon owl had to threaten you.' },
    365: { name: 'Off the Grid (Not Really)', line: 'You messaged someone every day for a year. Yes, even the weekend you said you’d be offline.' },
    730: { name: 'Outlasted the Gym Membership', line: 'You messaged someone every day for two years. Most gym memberships don’t make it to March.' },
    1000: { name: 'Take Tomorrow Off', line: 'You messaged someone every single day. We don’t have a bigger medal than this. You can rest now.' },
  },
};

const ONES: Record<string, Quip> = {
  mac: { name: 'No Folder Left Behind', line: 'Everything on this Mac is in. Yes, even the file called “final_FINAL_v2.”' },
  iphone: { name: 'Pocket Historian', line: 'Your phone has been in your pocket all this time. It has some stories.' },
  account: { name: 'Returned to Owner', line: 'You asked a company for your own data and it actually handed it over. We’re as surprised as you are.' },
  night: { name: 'Night Shift', line: 'Everyone else was asleep. You had things to say.' },
  early: { name: 'Nobody Else Is Up', line: 'There are phones on silent because of you.' },
};

// Every achievement there is, by what it's kept as once you've been shown it: "photos:5000" (Gold), "mac".
export const QUIPS: Record<string, Quip> = { ...Object.fromEntries(Object.entries(TRACKS).flatMap(([id, all]) => Object.entries(all).map(([n, q]) => [`${id}:${n}`, q]))), ...ONES };

// One card's worth: a medal at the tier it's reached (the ones on the way are on its card too), or a one-off.
export interface Award {
  id: string;
  glyph: string;
  tier: number | null; // null: a one-off
  steps: number[]; // what each tier takes, and in words: "10 sources"
  takes: string[];
  detail: string;
  fresh: string[]; // the ones not shown yet
}

export const quipKey = (a: Award, tier = a.tier) => (tier === null ? a.id : `${a.id}:${a.steps[tier]}`);

export const trackAward = (t: Track): Award => ({ id: t.id, glyph: t.glyph, tier: t.tier, steps: t.steps, takes: t.takes, detail: t.detail, fresh: [] });
export const oneOffAward = (o: OneOff): Award => ({ id: o.id, glyph: o.glyph, tier: null, steps: [], takes: [], detail: o.detail, fresh: [] });

// What's yours and hasn't been shown: a card for each medal at its highest tier, and each one-off; the grandest last.
export function newAwards(won: Achievements, seen: Set<string>): Award[] {
  const medals = won.tracks.filter((t) => t.tier >= 0).map(trackAward);
  const ones = won.oneOffs.filter((o) => o.earned).map(oneOffAward);
  const all = [...ones, ...medals].map((a) => ({ ...a, fresh: (a.tier === null ? [a.id] : a.steps.slice(0, a.tier + 1).map((_, k) => quipKey(a, k))).filter((k) => QUIPS[k] && !seen.has(k)) }));
  return all.filter((a) => a.fresh.length).sort((a, b) => (a.tier ?? -1) - (b.tier ?? -1));
}
