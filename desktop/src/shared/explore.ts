// What py/explore.py returns for each artifact. Every item that came from a record carries its rowid, so the
// page can open it (the same record sheet Ask's citations open).

import { wall } from './format.ts';

export type ExploreError = { error: string };
export const NOTHING_YET = 'Nothing is in your library yet.'; // as py/explore.py says it (NothingYet)

// Where an artifact is on its way: waiting its turn (its place in line), or being built and how far. Keyed "op:args"
// (main explore.ts).
export interface ExploreProgress {
  key: string;
  place?: number; // in line: 1 is next
  started?: boolean; // being built
  part?: number; // how far, 0 to 1, once it says
  changed?: boolean; // key "*": the library changed, so what was built before is out of date
}
export const isError = (x: unknown): x is ExploreError => !!x && typeof x === 'object' && 'error' in x;

// The sources that bring what each of Explore's pages shows (explore.tsx NEEDS says it in words): any one of them opens it.
export const EXPLORE_FROM = {
  people: ['imessage', 'iphone_backup', 'instagram', 'facebook', 'discord'],
  groups: ['imessage', 'iphone_backup', 'facebook'],
  places: ['photos', 'google_photos_drive'],
  journeys: ['photos', 'google_photos_drive'],
  rhythms: ['imessage', 'browser_history', 'photos'],
  made: ['git_commits', 'apple_notes', 'documents', 'ai_coding'],
  year: ['imessage', 'photos', 'browser_history', 'iphone_backup'],
  firsts: ['imessage', 'photos'],
  listening: ['spotify', 'google_takeout', 'app_usage'],
  movement: ['iphone_backup', 'apple_health'],
  curiosity: ['google_takeout', 'browser_history'],
  watching: ['google_takeout', 'browser_history', 'iphone_backup'],
  'they-know': ['instagram', 'facebook', 'x', 'linkedin'],
  core: ['photos', 'imessage', 'iphone_backup'],
} satisfies Record<string, string[]>;

// A photo or video beyond its picture (explore.py media): whether it's a video and how long; the video's file on this
// Mac, when it's here to play (with "Optimize Mac Storage", Photos keeps only its preview here); its id in Photos, to
// show it there.
// live: a Live Photo whose moving part is on this Mac (file is that part, to play over the still).
export interface ExploreMedia { video: boolean; live?: boolean; seconds: number | null; file: string | null; photos_id: string | null }

// A video's length as a clock: 0:07, 12:30, 1:02:03.
export function videoLength(s: number): string {
  const t = Math.max(0, Math.round(s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export interface ExploreSummary {
  on_this_day: { label: string; years: number; photos: number; videos?: number; cover: number | null }; // photos: videos included
  people: { count: number; messages: number; top: string[] };
  places: { trips: number; countries: number; places: number; photos: number };
  rhythms: { peak_hour: number | null; kinds: number };
  firsts: { count: number; first: FirstItem | null };
  made: { streak: { days: number; start: string | null; end: string | null }; days: number };
  sources: string[];
}

export interface OnThisDay {
  date: string; // MM-DD
  label: string; // "October 12"
  years: OnThisDayYear[];
  nearest?: { before: number | null; after: number | null }; // for a day with nothing: how many days away the nearest with something are
}
export interface OnThisDayYear {
  year: number;
  date: string;
  ago: number;
  photos: { count: number; videos?: number; sample: number[]; ids?: number[]; places: string[] }; // ids: every one; sample: a dozen through the day; count: videos included
  // One a person (whichever apps: `apps`, the busiest conversation's rowid) or a group chat (members: who wrote).
  messages: { count: number; conversations: number; threads: { name: string; app: string; apps?: string[]; messages: number; rowid: number; group?: boolean; members?: string[]; key?: string | null }[] };
  calls: { name: string; rowid: number; minutes: number }[];
  searches: { text: string; rowid: number }[];
  search_count: number;
  watched: { title: string; rowid: number }[];
  watch_count: number;
  made: { kind: MadeKind; title: string; rowid: number }[];
  made_count: number;
  events: { title: string; rowid: number }[];
  steps: number | null;
}

// What was made and planned that day, a kind at a time (in the order each comes, what's in Calendar last): the first few
// of each, no two with the same title (a project on this Mac twice has its commits twice), and the rest a click away.
// One more is just shown.
export interface MadeGroup { kind: MadeKind | 'event'; first: { title: string; rowid: number }[]; rest: { title: string; rowid: number }[] }
export function madeGroups(y: Pick<OnThisDayYear, 'made' | 'events'>, n = 3): MadeGroup[] {
  const by = new Map<MadeGroup['kind'], { title: string; rowid: number }[]>();
  for (const { kind, title, rowid } of [...y.made, ...y.events.map((e) => ({ ...e, kind: 'event' as const }))]) by.set(kind, [...(by.get(kind) ?? []), { title, rowid }]);
  return [...by].map(([kind, items]) => {
    if (items.length <= n + 1) return { kind, first: items, rest: [] };
    const first: typeof items = [];
    for (const x of items) if (first.length < n && !first.some((f) => f.title === x.title)) first.push(x);
    return { kind, first, rest: items.filter((x) => !first.includes(x)) };
  });
}

export interface Person {
  key: string;
  name: string;
  messages: number;
  sent: number;
  apps: Record<string, number>;
  years: Record<string, number>;
  first: { ts: string; rowid: number; app: string } | null;
  last: { ts: string; rowid: number; app: string } | null;
  calls: number;
  call_minutes: number;
  photos: number;
  starts_me: number;
  starts_them: number;
  aliases?: string[];
}
export interface People {
  people: Person[];
  circle: Record<string, { key: string; name: string; messages: number }[]>;
  total_messages: number;
}
export interface PersonDetail {
  key: string;
  name: string | null;
  months: Record<string, Record<string, number>>; // "2024-03" -> app -> messages
  hours: number[];
  calls: { ts: string; rowid: number; minutes: number; type?: string; direction?: string }[];
  call_count: number;
  photos: number[];
  photo_count: number;
  busiest_days: { date: string; messages: number; rowid: number }[];
  first: number | null;
  last: number | null;
  story: Record<string, [number, number, number]>; // "2024-03" -> [yours, theirs, the month's first message]
  photo_months: Record<string, number>;
  words: { word: string; mine: number; theirs: number; rowid: number }[]; // words you both use, with the first message either used it in
  emoji: { emoji: string; mine: number; theirs: number }[];
  longest_call: { ts: string; rowid: number; minutes: number } | null;
}

export interface Places {
  points: { lat: number; lon: number; photos: number; days: number; place: string | null; first: string; last: string; rowid: number;
    years?: Record<string, number>; sample?: number[] }[]; // years: photos there each year; sample: a few of its photos, first to last
  trips: Trip[];
  photos_with_place: number;
  countries: Record<string, number>;
  places: number;
  first: string | null;
  last: string | null;
  passport?: PassportStamp[]; // every country, in the order you were first there
  homes?: HomeBase[]; // where you lived, in order
}
// sample, on these and the Journeys places below: a few of the photos there, first to last (from VERSION 8 on).
export interface PassportStamp { country: string; first: string; last: string; photos: number; days: number; places: string[]; years: string[]; trips: number; rowid: number; sample?: number[] }
export interface HomeBase { place: string | null; country: string | null; lat: number; lon: number; from: string; to: string; photos: number; days: number; rowid: number; sample?: number[] }
// A trip's stop: where its photos were, one after another (a new stop on a new day or 15 km on).
export interface TripStop { date: string; lat: number; lon: number; place: string | null; photos: number; rowid: number }
export interface Trip {
  id: string;
  start: string;
  end: string;
  days: number;
  photos: number;
  places: string[];
  countries: string[];
  farthest_km: number;
  lat: number;
  lon: number;
  sample: number[];
  photo_ids?: number[]; // every photo of the trip, in order
  route?: TripStop[]; // its stops in order; each stop's photos are the next ones in photo_ids
  home?: { lat: number; lon: number; place: string | null };
  people: { key: string; name: string; messages: number }[];
  money: number;
}

export interface Rhythm {
  label: string;
  count: number;
  grid: number[][]; // [weekday, Monday first][hour]
  peak_hour: number;
  peak_day: number;
  after_midnight: number;
  weekend: number;
  years: Record<string, number[]>;
  grids?: Record<string, number[][]>; // each year's own [weekday][hour]
  bedtime: Record<string, number>; // hours after midnight of the day's last activity (25.5 = 1:30 am)
}
export interface Rhythms {
  kinds: Record<string, Rhythm>;
  steps: { weekday: number[]; months: Record<string, number>; days: number; goal?: number } | null;
  timezone: string | null; // null: more than one
}

export type FirstKind = 'person' | 'place' | 'country' | 'project' | 'app' | 'milestone';
export interface FirstItem { kind: FirstKind; what: string; ts: string; rowid: number; detail: string | null }
export interface Firsts { items: FirstItem[]; counts: Partial<Record<FirstKind, number>> }

export type MadeKind = 'code' | 'ai' | 'writing' | 'posts' | 'photos';
export interface Made {
  labels: Record<MadeKind, string>;
  days: Record<string, Partial<Record<MadeKind, number>>>;
  totals: Record<string, Partial<Record<MadeKind, number>>>;
  busiest: Partial<Record<MadeKind, { count: number; date: string; rowid: number }>>;
  streak: { days: number; start: string | null; end: string | null };
  // Each project committed to (copies of one repository are one), every note and document, AI conversations by app.
  projects?: MadeProject[];
  writing?: MadeWriting[];
  ai?: Record<string, Record<string, number>>;
}
export interface MadeProject { name: string; commits: number; first: string; last: string; rowid: number; months: Record<string, number> }
export interface MadeWriting { title: string; words: number; ts: string; rowid: number; from: string }

export interface World { rings: [number, number][][] }

// Listening (explore.py listening): every song played, from Spotify's history, the Mac's Now Playing (music apps) and
// YouTube's artist channels.
export interface ArtistPlays { name: string; plays: number; minutes: number; first: string; last: string; rowid: number; years: Record<string, number> }
export interface TrackPlays { title: string; artist: string; plays: number; rowid: number; first?: string }
export interface OnRepeat { title: string; artist: string; date: string; plays: number; rowid: number }
// Plays step by step, the step sized to how long they run ("2026-09-21" weeks by their Monday, "2026-09" months,
// "2026-Q3" quarters): each step's count and most-played song, and the top artists' plays in each.
export interface SongTimeline {
  unit: 'week' | 'month' | 'quarter'; keys: string[]; plays: number[];
  top: ({ title: string; artist: string; plays: number; rowid: number } | null)[];
  artists: { name: string; values: number[]; rowid: number }[];
}
export interface Listening {
  plays: number; minutes: number; artists: number; songs: number;
  first: { title: string; artist: string; ts: string; rowid: number } | null; last: string | null; from: Record<string, number>;
  top_artists: ArtistPlays[]; top_tracks: TrackPlays[];
  // A year's own: its top lists (each opening its latest play that year), when you listened, its songs on repeat.
  years: Record<string, { plays: number; minutes: number; artists: number; new_artists: number; top_artists: { name: string; plays: number; rowid: number }[]; top_tracks: TrackPlays[];
    by_hour?: number[]; on_repeat?: OnRepeat[]; weekday?: number[]; timeline?: SongTimeline | null }>;
  eras: { artist: string; start: string; end: string; plays: number; rowid: number }[]; // quarters, "2024-Q3"
  on_repeat: OnRepeat[];
  months: Record<string, number>; by_hour: number[]; weekday: number[];
  timeline?: SongTimeline | null;
}

// Moving and sleep (explore.py movement): Health's days and nights.
// A night: the day it began, bedtime (hours after midnight; 25 = 1 am), waking (hours), minutes asleep, its record, and
// whether those are only minutes in bed (an iPhone alone knows no more).
export type SleepNight = [began: string, bed: number, wake: number, minutes: number, rowid: number, inBed?: boolean];
// km: null when no distance was measured.
export interface StepDay { date: string; steps: number; km: number | null; rowid: number }
export interface Movement {
  days: number; first: string | null; last: string | null; steps: number; km: number | null; avg: number;
  best: StepDay | null; goal: number; goal_days: number; streak: { days: number; start: string | null; end: string | null };
  years: Record<string, { days: number; avg: number; steps: number; km: number | null; flights: number; best: StepDay; goal_days?: number;
    streak?: { days: number; start: string | null; end: string | null }; weekday?: number[]; top_days?: (StepDay & { place: string | null; trip: boolean })[] }>;
  months: Record<string, number>; weekday: number[];
  daily?: Record<string, [steps: number, km: number | null, rowid: number]>; // every day
  top_days: (StepDay & { place: string | null; trip: boolean })[];
  trips: { avg: number; days: number; home_avg: number } | null;
  sleep: {
    nights: number; avg_min: number; in_bed?: boolean; // the minutes are only in bed: no night says how many asleep
    years: Record<string, { nights: number; avg_min: number; in_bed?: boolean; bedtime: number; wake: number; weekday?: number[]; longest?: { date: string; minutes: number; rowid: number } }>; // hours after midnight; 25 = 1 am
    bedtime_months: Record<string, number>; weekday: number[];
    longest: { date: string; minutes: number; rowid: number }; shortest: { date: string; minutes: number; rowid: number };
    each?: SleepNight[]; // every night, in order
  } | null;
}

// Curiosity (explore.py curiosity): every search, once.
export interface SearchRef { q: string; ts: string; rowid: number }
// A year's own word: how often, month by month, and a few of its latest searches.
export interface SearchTopic { word: string; count: number; rowid: number; months?: number[]; examples?: { q: string; rowid: number }[] }
// A run of searches close together that share a word, in order.
export interface RabbitHole { word: string; start: string; end: string; count: number; searches: SearchRef[] }
export interface Curiosity {
  searches: number; queries: number; questions: number; first: SearchRef | null; last: string | null;
  top: { q: string; count: number; first: string; last: string; rowid: number }[];
  // A year's: its own words, every question first asked that year, what it searched again and again, by hour.
  years: Record<string, { count: number; topics: SearchTopic[]; questions: SearchRef[];
    top?: { q: string; count: number; first: string; last: string; rowid: number }[]; by_hour?: number[]; holes?: RabbitHole[] }>;
  months: Record<string, number>; by_hour: number[];
  before_trips: { trip: string; places: string[]; start: string; days: number; searches: SearchRef[]; count: number }[];
}

// Watching (explore.py watching): YouTube, Netflix, TikTok, and video apps the Mac said were playing.
export interface Rewatched { title: string; channel: string | null; count: number; rowid: number; service: string }
export interface Binge { date: string; count: number; rowid: number; channel: string | null; videos?: { ts: string; title: string; channel: string | null; rowid: number }[] }
export interface ChannelCount { name: string; count: number; rowid: number; service?: string; titles?: number }
export interface Watching {
  videos: number; channels: number; from: Record<string, number>;
  first: { title: string; channel: string | null; ts: string; rowid: number } | null; last: string | null;
  top_channels: (ChannelCount & { first: string; last: string; service: string; years: Record<string, number> })[];
  rewatched: Rewatched[];
  years: Record<string, { count: number; channels: number; top_channels: ChannelCount[]; rewatched?: Rewatched[]; binges?: Binge[];
    after_midnight?: number; by_hour?: number[] }>;
  binges: Binge[];
  after_midnight: number; months: Record<string, number>; by_hour: number[]; weekday: number[];
  nights?: Record<string, [number, number, string | null]>; // every evening: videos, the first one's rowid, what you watched most
  service_months?: Record<string, Record<string, number>>;
  youtube_history?: boolean; // Google's own YouTube history is in the library (else YouTube is only browser visits)
}

// Group chats (explore.py groups): every conversation with two or more others, from any app.
export interface GroupChat {
  key: string;
  source: string;
  app: string;
  name: string;
  named: boolean; // false: nobody named it, so the name is its members'
  messages: number;
  mine: number;
  member_count: number;
  members: { name: string; messages: number }[]; // "You" among them
  first: { ts: string; rowid: number };
  last: { ts: string; rowid: number };
  months: Record<string, number>;
  hours: number[];
  busiest: { date: string; messages: number; rowid: number };
  liveliest: { date: string; messages: number; rowid: number }[]; // its busiest days, the busiest first
  words: { word: string; count: number }[];
  emoji: { emoji: string; count: number }[];
  superlatives: { title: string; glyph: string; name: string; value: string }[];
}
export interface GroupChats { groups: GroupChat[]; messages: number; apps: string[] }

// Longitudes as one map has them: places either side of the date line (Fiji and Samoa) are beside each other, the
// western ones past 180, not a world apart.
export function overDateLine(lons: number[]): (lon: number) => number {
  const past = (lon: number) => (lon < 0 ? lon + 360 : lon);
  const across = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  return lons.length && across(lons.map(past)) < across(lons) / 2 ? past : (lon) => lon;
}

// Journeys (explore.py journeys): moves of more than 150 km between places you were, worked out from where things
// with a location (photos, mostly) were made.
export interface JourneyPlace { lat: number; lon: number; place: string | null; country: string | null }
export interface JourneyCountry { country: string; date: string; rowid: number; sample?: number[] }
export interface JourneyCity { place: string; country: string | null; days: number; rowid: number; sample?: number[] }
export interface Leg { from: JourneyPlace; to: JourneyPlace; left: string; arrived: string; km: number; flew: boolean; from_rowid: number; to_rowid: number }
export interface Journeys {
  legs: Leg[]; // newest first
  km: number;
  flights: number;
  km_flown: number;
  longest: Leg | null;
  // A year's: its countries in the order you went that year, and the places its days were.
  by_year: Record<string, { km: number; flights: number; legs: number; countries: string[]; order?: JourneyCountry[]; cities?: JourneyCity[] }>;
  countries: JourneyCountry[]; // in the order you first went
  cities: JourneyCity[];
  points: number;
  first: string | null;
}

// A year as a story (explore.py year): each part is empty when the data for it isn't there.
export interface YearStory {
  year: string;
  years: string[];
  so_far: boolean;
  through: string | null;
  counts: Record<string, number>; // "messages" -> 58,087
  // Each number's months, January first: a shape to draw (counted from the year's records, or made's days; the totals
  // above are counted where each is shown). And by day: what you made, your steps, messages.
  months?: Record<string, number[]>;
  days?: { made: Record<string, number>; steps: Record<string, number>; messages: Record<string, number> };
  messages: { sent: number; received: number; apps: { app: string; messages: number }[]; months?: [number, number][] }; // months: [yours, theirs]
  people: { count: number; top: { key: string; name: string; messages: number }[]; new: number; new_top: { key: string; name: string; messages: number }[];
    circle?: { key: string; name: string; messages: number; new: boolean }[]; new_months?: number[] };
  timeline?: { id: string; start: string; end: string; days: number; places: string[]; countries: string[] }[]; // every trip that year, in order
  listening?: { minutes: number; artists: number; artist: { name: string; plays: number; rowid: number } | null; track: { title: string; artist: string; plays: number; rowid: number } | null } | null;
  trips: { id: string; start: string; end: string; days: number; places: string[]; countries: string[]; sample: number[] }[];
  trip_count: number;
  travel: { km: number; flights: number; countries: string[]; new_countries: string[]; legs: Leg[] };
  photos: { count: number; months: { month: string; rowid: number; count: number }[]; best?: number[] }; // best: a few a month, in order, for its tile
  made: { days: number; totals: Record<string, number>; streak: { days: number; start: string | null; end: string | null } };
  rhythm: { peak_hour: number | null; bedtime: number | null; hours?: number[] | null }; // hours: messages in each hour of the day
  steps: { total: number; days: number; average: number; best: { date: string; steps: number } } | null;
  firsts: { count: number; highlights: FirstItem[] };
  busiest: { date: string; count: number; kinds: Record<string, number>; photo: number | null } | null;
}

// A conversation around a message (explore.py thread): both sides, oldest first. `at` is the stored time, for
// asking for more before or after it. Each message as a chat app shows it (_messages): image, a picture of it is on
// this Mac; attachments, what else came with it, by name; before, what it said before it was edited, where that's
// kept; reactions, the ones an app keeps on the message itself (Messages keeps each as a message of its own, kind
// "reaction").
export interface ThreadMessage {
  rowid: number; ts: string | null; at: string | null; me: boolean; author: string | null; kind: 'message' | 'reaction'; text: string; files: number; image: boolean;
  attachments?: string[]; edited?: boolean; before?: string[]; unsent?: boolean; reactions?: { who: string | null; reaction: string }[];
}
// The page Explore has for a conversation: the person's in Your People, or the group chat's.
export interface ExploreAt { page: 'person' | 'group'; key: string; name: string }
export interface Thread { rowid: number; app: string; name: string; group: boolean; one_sided: boolean; messages: ThreadMessage[]; more_before: boolean; more_after: boolean; explore?: ExploreAt | null }
// What an Ask answer shows rather than cites (py/explore.py embed): a stretch of a conversation, or a few photos.
export interface ChatEmbed { kind: 'chat'; rowid: number; app: string; name: string; group: boolean; one_sided: boolean; messages: (ThreadMessage & { thumb?: string })[]; anchors: number[] }
export interface PhotosEmbed { kind: 'photos'; photos: { rowid: number; ts: string | null; place: string | null; thumb: string }[] }
// The rest (embed_* there): where things were, a day, a count over time, a person, an email, songs, a trip, a
// calendar, and what a company decided about you.
export interface MapSpots { points: Places['points']; records: number; places: string[]; countries: string[]; from: string | null; to: string | null }
export interface MapEmbed extends MapSpots { kind: 'map' }
export interface DayEmbed { kind: 'day'; date: string; events: StreamEvent[]; more: number; records: number; photos: number; cover: { rowid: number; thumb: string }[] }
export interface TrendEmbed {
  kind: 'trend'; what: string; label: string; unit: [string, string]; average: boolean; months: Record<string, number>; total: number | null;
  peak: { month: string; value: number }; years: [string, string] | null;
}
export interface PersonEmbed extends Pick<Person, 'key' | 'name' | 'messages' | 'sent' | 'apps' | 'years' | 'first' | 'last' | 'calls' | 'call_minutes' | 'photos'> {
  kind: 'person'; app_names: Record<string, string>;
}
export interface EmailEmbed {
  kind: 'email'; rowid: number; app: string; subject: string; from: string; address: string | null; to: string[]; to_more: number; ts: string | null;
  body: string; more: boolean; attachments: string[]; folder: string | null; thread_count: number;
}
export interface SongPlay { rowid: number; title: string; artist: string | null; album: string | null; app: string; ts: string | null; plays: number; seconds: number | null; podcast: boolean }
export interface SongsEmbed { kind: 'songs'; songs: SongPlay[] }
export interface TripEmbed { kind: 'trip'; trip: Trip; map: MapSpots; thumbs: { rowid: number; thumb: string }[] }
export interface AgendaEvent { rowid: number; title: string; start: string; end: string | null; all_day: boolean; place: string | null; calendar: string | null; app: string }
export interface AgendaEmbed { kind: 'agenda'; events: AgendaEvent[]; more: number; from: string | null; to: string | null }
export interface TheyKnowEmbed { kind: 'they-know'; services: string[]; decided: Decided[]; advertisers: number; advertiser_names: string[]; told: number; ads: number }
export type EmbedData = ChatEmbed | PhotosEmbed | MapEmbed | DayEmbed | TrendEmbed | PersonEmbed | EmailEmbed | SongsEmbed | TripEmbed | AgendaEmbed | TheyKnowEmbed;

// A record's kind in plain words, for a record shown by itself ("health_day" -> "A day in Health"). A media record
// is a song from Spotify or the Mac's Now Playing, a video elsewhere.
const KIND_NAME: Record<string, string> = {
  message: 'Message', reaction: 'Reaction', call: 'Call', email: 'Email', photo: 'Photo', video: 'Video', search: 'Search', visit: 'Page you visited',
  song: 'Song you played', watch: 'Video you watched', event: 'Calendar event', reminder: 'Reminder', note: 'Note', document: 'Document',
  voice_memo: 'Voice memo', commit: 'Commit', ai_turn: 'Message to an AI', post: 'Post', comment: 'Comment', like: 'Like', transaction: 'Payment',
  payment: 'Payment', health_day: 'A day in Health', health_sample: 'A Health reading', sleep: 'A night\'s sleep', checkin: 'Check-in',
  location: 'Where you were', contact: 'Contact', app_usage: 'App you used', app_usage_day: 'A day of apps you used', advertiser: 'An advertiser that has you',
  inference: 'Something a service decided about you', off_platform: 'What a company told a service you did', ad: 'An ad you saw', follow: 'Follow',
  profile: 'Profile', trip: 'Trip', flight: 'Flight', invitation: 'Invitation', interaction: 'Something you did', record: 'Record',
  read: 'Book you read', game: 'Game you played', workout: 'Workout', measurement: 'A measurement',
};
export function kindName(kind: string, source?: string): string {
  if (kind === 'media') return source === 'spotify' || source === 'app_usage' ? 'Song you played' : 'Something you watched';
  if (kind === 'watch' && source === 'letterboxd') return 'Film you watched';
  if (kind === 'watch' && (source === 'trakt' || source === 'netflix')) return 'Film or show you watched';
  if (source === 'myanimelist' && (kind === 'watch' || kind === 'read')) return kind === 'watch' ? 'Anime you watched' : 'Manga you read';
  // The app's own mappings use event for what happened in a chat or on a board, not a calendar's events.
  if (kind === 'event' && source && ['telegram', 'hinge', 'trello'].includes(source)) return 'Something that happened';
  if (kind === 'reminder' && source === 'todoist') return 'Task';
  if (kind === 'note' && source === 'trello') return 'Card';
  return KIND_NAME[kind] ?? (kind ? kind[0].toUpperCase() + kind.slice(1).replace(/_/g, ' ') : 'Record');
}

// What a record is, in a word or two: a video in Photos is a video (its kind is photo, its meta says which).
export function recordKind(r: { kind: string; source: string; meta?: Record<string, unknown> }): string {
  return r.meta?.type === 'video' ? 'Video' : kindName(r.kind, r.source);
}

// A record's title in plain words: a photo by where it was taken ("Photo in the West Loop"), a day in Health by its
// date, else what its source called it. Null when there's nothing better than a file name, or nothing.
// Where a photo or video was taken, short: the spot and its city ("the Lakefront Trail, Chicago"), or the city alone.
// Photos lists a place from the spot out to the country ("the Lakefront Trail, Chicago, Illinois, United States"): the
// city is the part before the state, or the one named twice ("Tokyo, Tokyo, Japan").
export function placeOf(r: { text?: string | null }): { spot: string | null; city: string } | null {
  const parts = (/^Place: (.+)$/m.exec(r.text ?? '')?.[1] ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  const inner = parts.length > 1 ? parts.slice(0, -1) : parts;
  const twice = inner.find((p, i) => i > 0 && p.toLowerCase() === inner[i - 1].toLowerCase());
  const city = twice ?? (inner.length >= 3 ? inner[inner.length - 2] : inner[0]);
  return city ? { spot: inner[0] && inner[0] !== city ? inner[0] : null, city } : null;
}

export function recordTitle(r: { kind: string; source: string; title?: string | null; text?: string | null; meta?: Record<string, unknown> }): string | null {
  const what = recordKind(r);
  const place = r.kind === 'photo' || r.kind === 'video' ? placeOf(r) : null;
  if (place) return place.spot ? `${what} at ${place.spot}, ${place.city}` : `${what} in ${place.city}`;
  const t = (r.title ?? '').trim();
  const day = /^Health (\d{4}-\d\d-\d\d)$/.exec(t);
  if (day) return `${what}: ${new Date(`${day[1]}T12:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' })}`;
  if (!t || /^[\w\- .()]+\.(heic|heif|jpe?g|png|gif|webp|tiff?|dng|mov|mp4|m4v)$/i.test(t)) return null;
  return t;
}

// An event from a calendar (Calendar, Google Calendar, the iPhone's, an .ics file), not one a chat app writes itself.
export const isCalendarEvent = (r: { kind: string; source: string }) => r.kind === 'event' && /calendar/.test(r.source);

// When a calendar event is, as times for format.ts byClock: an all-day one by its date alone, ending on its last day (a
// calendar keeps the start of the day after). oneDay: it starts and ends on one day. Null when it has no time that can
// be right.
export function eventSpan(r: { ts?: string | null; ts_end?: string | null; meta?: Record<string, unknown> }): { start: string; end: string | null; allDay: boolean; oneDay: boolean } | null {
  const allDay = r.meta?.all_day === true;
  const at = (ts?: string | null) => (!ts || Number.isNaN(Date.parse(ts)) ? null : allDay ? ts.slice(0, 10) : ts);
  const date = (ts: string) => wall(ts)?.toISOString().slice(0, 10);
  const start = at(r.ts);
  if (!start) return null;
  let end = at(r.ts_end);
  if (end && allDay) end = new Date(Math.max(Date.parse(start), Date.parse(end) - 86_400_000)).toISOString().slice(0, 10);
  if (end && Date.parse(end) < Date.parse(start)) end = null;
  return { start, end, allDay, oneDay: !end || date(end) === date(start) };
}

// A calendar event's notes: its text without the lines that say what's laid out already (its title, place,
// organizer, invitees, your reply, how often it repeats), as connectors/calendar_events.py and an .ics file's reader
// write them.
export function eventNotes(r: { title?: string | null; text?: string | null; meta?: Record<string, unknown> }): string {
  const where = typeof r.meta?.location === 'string' ? r.meta.location : null;
  const said = new Set([r.title, where && `Location: ${where}`, where && r.title && `${r.title} at ${where}`].filter(Boolean));
  return (r.text ?? '').split('\n').map((l) => l.trim())
    .filter((l) => l && !said.has(l) && !/^(Organized by |Attendees: |You (accepted|declined)$|Your reply: |Repeats )/.test(l)).join('\n');
}

// "imessage" -> "Messages": the apps a person's messages came from, in plain words.
export const APP_LABEL: Record<string, string> = {
  imessage: 'Messages', instagram: 'Instagram', messenger: 'Messenger', discord: 'Discord', phone_whatsapp: 'WhatsApp',
};
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// 0 -> "12 am", 13 -> "1 pm"; 25.5 -> "1:30 am" (hours past midnight of the day before).
export function hourLabel(h: number): string {
  const hh = ((Math.floor(h) % 24) + 24) % 24;
  const m = Math.round((h - Math.floor(h)) * 60);
  const base = hh === 0 ? 12 : hh > 12 ? hh - 12 : hh;
  return `${base}${m ? `:${String(m).padStart(2, '0')}` : ''} ${hh < 12 ? 'am' : 'pm'}`;
}

// ---------------------------------------------------------------- the stream (connectors/stream.py)

export type StreamKind = 'conversation' | 'call' | 'email' | 'mail' | 'browsing' | 'search' | 'maps' | 'watch' | 'listen' | 'photos'
  | 'calendar' | 'reminder' | 'note' | 'document' | 'voice' | 'code' | 'ai' | 'app' | 'social' | 'health' | 'sleep' | 'money' | 'travel'
  | 'other';

// One event: a record, or a run of them (texts with one person, a stretch of browsing), with duplicates from other
// sources merged in. start and end are local wall-clock times with their offset.
export interface StreamEvent {
  start: string;
  end: string | null;
  kind: StreamKind;
  app: string;
  device: string | null;
  title: string;
  lines: string[];
  people: string[];
  count: number;
  mine: number;
  rowids: number[];
  all_day?: boolean;
  photos?: number[];
  seconds?: number;
}

export interface Stream {
  month: string; // YYYY-MM
  label: string; // "September 2026"
  months: { month: string; records: number }[]; // newest first
  anything: boolean; // the library has something in it, if only with no date or a later one (months is empty then)
  events: StreamEvent[];
}

export interface RecordBrief {
  rowid: number;
  ts: string | null;
  app: string;
  kind: string;
  who: string | null;
  title: string | null;
  text: string | null;
  url: string | null;
  message: boolean;
}

// The kinds in groups, for the page's filter: label, glyph, tone, and the kinds in each.
export const STREAM_GROUPS: { id: string; label: string; glyph: string; tone: string; kinds: StreamKind[] }[] = [
  { id: 'talk', label: 'Messages', glyph: 'bubble', tone: 'green', kinds: ['conversation'] },
  { id: 'calls', label: 'Calls', glyph: 'phone', tone: 'green', kinds: ['call'] },
  { id: 'mail', label: 'Email', glyph: 'envelope', tone: 'blue', kinds: ['email', 'mail'] },
  { id: 'web', label: 'Web', glyph: 'compass', tone: 'blue', kinds: ['browsing', 'search', 'maps'] },
  { id: 'media', label: 'Watching and listening', glyph: 'music', tone: 'pink', kinds: ['watch', 'listen'] },
  { id: 'photos', label: 'Photos', glyph: 'photo', tone: 'orange', kinds: ['photos'] },
  { id: 'plans', label: 'Calendar', glyph: 'calendar', tone: 'red', kinds: ['calendar', 'reminder'] },
  { id: 'made', label: 'Notes and files', glyph: 'note', tone: 'yellow', kinds: ['note', 'document', 'voice'] },
  { id: 'code', label: 'Code and AI', glyph: 'code', tone: 'purple', kinds: ['code', 'ai'] },
  { id: 'apps', label: 'Apps', glyph: 'laptop', tone: 'graphite', kinds: ['app'] },
  { id: 'social', label: 'Social', glyph: 'people', tone: 'indigo', kinds: ['social'] },
  { id: 'health', label: 'Health', glyph: 'heart', tone: 'red', kinds: ['health', 'sleep'] },
  { id: 'other', label: 'Other', glyph: 'layers', tone: 'gray', kinds: ['money', 'travel', 'other'] },
];
export const GROUP_OF = Object.fromEntries(STREAM_GROUPS.flatMap((g) => g.kinds.map((k) => [k, g]))) as Record<StreamKind, (typeof STREAM_GROUPS)[number]>;

// "14:05" from an event's own wall-clock time (not converted to this Mac's zone).
export function clockOf(iso: string): string {
  const m = /T(\d\d):(\d\d)/.exec(iso);
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

// When an event ends, beside when it starts: "11:20 PM", with its day when that's another one ("May 2, 11:20 PM"). In
// its row (short), a night until morning goes without. Null: no end, or the minute it started.
export function endOf(e: Pick<StreamEvent, 'start' | 'end' | 'all_day'>, short = false): string | null {
  if (!e.end || e.all_day || e.end.slice(0, 16) === e.start.slice(0, 16)) return null;
  const one = e.end.slice(0, 10) === e.start.slice(0, 10) || (short && Date.parse(e.end) - Date.parse(e.start) < 86_400_000);
  return one ? clockOf(e.end) : `${new Date(`${e.end.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}, ${clockOf(e.end)}`;
}

// The events of one day, all-day ones first, then as they come, which is the order they happened in (their clock times
// can go back: the hour that comes twice in the fall, a photo from another time zone); days in order.
export function streamDays(events: StreamEvent[]): { date: string; events: StreamEvent[] }[] {
  const days = new Map<string, StreamEvent[]>();
  for (const e of events) {
    const d = e.start.slice(0, 10);
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, es]) => ({ date, events: es.sort((a, b) => Number(!!b.all_day) - Number(!!a.all_day)) }));
}

// Whether an event mentions what's typed in the page's search box: in its title, preview, people or app, or in one of
// its records (said: each word's, explore.py stream-find).
export function streamMatches(e: StreamEvent, q: string, said: ReadonlyMap<string, Set<number>> = new Map()): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = [e.title, e.app, e.device ?? '', ...e.people, ...e.lines].join('\n').toLowerCase();
  return words.every((w) => hay.includes(w) || e.rowids.some((r) => said.get(w)?.has(r)));
}

// What They Know (explore.py they-know): what advertisers and the services keep about you, from your exports. How an
// advertiser got you: a list it uploaded (customers, subscribers, contacts) that matched you; your activity on its
// website, app or store; a store visit; people like those on its lists (X's lookalikes); its catalog; or it chose
// not to reach you.
export type AdHow = 'list' | 'activity' | 'store' | 'lookalike' | 'catalog' | 'excluded';
export interface Advertiser { name: string; services: Record<string, AdHow[]>; emailed: boolean; rowid: number }
// service: who decided it, "Facebook and Instagram" when both did (services, each).
export interface Decided { service: string; services: string[]; what: string; label: string; group: 'guess' | 'interest' | 'other'; items: { value: string; rowid: number; off?: boolean }[] }
export interface Told { name: string; service: string; events: number; types: Record<string, number>; first: string | null; last: string | null; rowid: number;
  timeline: { type: string | null; ts: string }[] }
export interface TheyKnow {
  advertisers: number; on_lists: number; from_activity: number; emailed: number; decided_count: number; told_count: number; ads_count: number;
  // since: the service's earliest record with a date; months: its records with a date, by month (both from what it exported)
  services: { service: string; advertisers: number; how: Partial<Record<AdHow, number>>; decided: number; told: number; ads: number; since?: string | null; months?: Record<string, number> }[];
  advertiser_list: Advertiser[]; decided: Decided[]; told: Told[]; told_months: Record<string, number>;
  ads: { by_service: Record<string, number>; top: { name: string; count: number; rowid: number }[]; months: Record<string, number>;
    brands?: { name: string; count: number; rowid: number; services: string[] }[] }; // brands: every one, most first
}

// Core Memories (explore.py core): the moments that stand out in your life (trips, big days, news, firsts, and
// conversations that ran deep), each with the one feeling it most likely held, by rules. glow: how much it stands out,
// 0 to 1. A person's key is null when they have no page in Your People. texts: up to 10 from those days, the ones that
// say most first (a conversation's are in talk instead), each with whether it's yours, the sender's key (null when
// they have none, or it's yours), its time there ("YYYY-MM-DDTHH:MM") and a short id of its conversation.
export interface CoreText { from: string; text: string; rowid: number; me: boolean; key: string | null; at: string | null; chat: string | null }
export const FEELINGS = ['joy', 'love', 'calm', 'nerves', 'sadness', 'anger'] as const;
export type Feeling = typeof FEELINGS[number];
export const isFeeling = (x: unknown): x is Feeling => typeof x === 'string' && (FEELINGS as readonly string[]).includes(x);
export type CoreKind = 'trip' | 'day' | 'news' | 'birthday' | 'first' | 'talk';
// A conversation, one on one, on one day: what made it stand out (sub), that day's talk from its first text to its last
// (from, to: times there, "YYYY-MM-DDTHH:MM"), how many texts, and up to 20 of them: one unbroken stretch of one
// chat, none left out, the one that says most. more: that day's texts not shown. rowid: the text to open the
// conversation at.
export type TalkSub = 'words' | 'serious' | 'night' | 'love';
export interface CoreTalk {
  sub: TalkSub; with: string; key: string | null; from: string; to: string; texts: number; more: number; rowid: number;
  lines: { from: string; me: boolean; text: string; rowid: number; at: string }[];
}
export interface CoreMoment {
  id: string; kind: CoreKind; start: string; end: string; days: number; title: string; line: string; feeling: Feeling;
  score: number; glow: number; cover: number | null; sample: number[]; photos: number; favorites: number; messages: number;
  place: string | null; country: string | null; people: { name: string; key: string | null; photos: number; messages: number }[];
  why: string[]; texts: CoreText[]; scenes: string[]; photos_title: string | null; trip: string | null; wished?: number;
  talk?: CoreTalk;
}
export interface CoreMemories {
  moments: CoreMoment[]; // newest first
  brightest: string[]; // the ids of the few that stand out most
  counts: Partial<Record<Feeling, number>>; years: string[];
  first: string | null; last: string | null;
}
// What the assistant read in each moment when asked (its feeling and a caption), and the ones you recolored yourself,
// kept on this Mac (main core_feelings.ts). by: the assistant that read them; reading: it's reading them now. hidden:
// the ones you hid (the assistant doesn't read those).
// What the assistant gave a moment, and what it read (coreRead), so a moment that now reads differently is read again.
export type CoreAi = { feeling: Feeling; line: string; read?: string };
export interface CoreFeelings {
  ai: Record<string, CoreAi>; by: string | null; at: string | null; mine: Record<string, Feeling>; hidden: string[]; reading?: boolean;
}

// What the assistant reads of a moment, in short: its kind and the texts it carries. A moment whose texts change is
// read again rather than keeping a color and caption from what it said before.
export function coreRead(m: CoreMoment): string {
  let h = 0x811c9dc5;
  for (const ch of `${m.kind}|${(m.talk?.lines ?? m.texts).map((x) => x.rowid).join(',')}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return (h >>> 0).toString(36);
}
// The assistant's color and caption for a moment, if they're still for what it says now. One from before reads were
// kept with what they read is kept for a day or a trip; a conversation's came from texts it no longer shows.
export function aiFor(m: CoreMoment, f: CoreFeelings | null): CoreAi | undefined {
  const ai = f?.ai[m.id];
  if (!ai) return undefined;
  return (ai.read ? ai.read === coreRead(m) : m.kind !== 'talk') ? ai : undefined;
}
