"""Group related auxiliary snapshots for evaluation, keeping every differing version.

No timestamp is changed. Chat/mail splits are anchors. Auxiliary items connected to
incompatible anchors are held in a local review file instead of contaminating an eval.
Only full matches or substantial six-word containment creates an edge. An item's replies
are compared with everything the other shows: its replies and its user turns, where a
note's quoted model output and a later part's opening sit.
"""
import hashlib
import re
from collections import Counter, defaultdict

MIN_PASSAGES = 40
MIN_SHARED = 30
CONTAINMENT = .8
EXACT_MIN_CHARS = 80
PRIORITY = {'train': 0, 'val': 1, 'test': 2}


def normalized(text):
    return ' '.join(text.split())


def passages(text):
    words = re.findall(r'\w+', text.casefold())
    return {hashlib.blake2b(' '.join(words[i:i + 6]).encode(), digest_size=8).digest()
            for i in range(max(0, len(words) - 5))}


def auxiliary(row):
    return row.get('dataset_kind') in ('notes', 'documents') or row.get('_kind') in ('notes', 'documents')


def kind(row):
    return row.get('_kind') or row.get('dataset_kind')


def unit_key(row):
    return row.get('chat') or row['id'].rsplit(':', 1)[0]


def targets(row):
    return '\n'.join(m['content'] for m in row['messages'] if m['role'] == 'assistant')


def shown(row):
    """The passages of a row's user turns: what it shows without training or scoring on it."""
    return set().union(*(passages(m['content']) for m in row['messages'] if m['role'] == 'user'))


def part_order(row):
    tail = row['id'].rsplit(':', 1)[-1]
    return (int(tail) if tail.isdigit() else 0, row['id'])


class Index:
    """Items' replies and everything they show, by passage, for finding one item's replies mostly inside another."""

    def __init__(self):
        self.replies, self.everything, self.exact, self.size = defaultdict(list), defaultdict(list), defaultdict(list), {}

    def add(self, key, replies, everything, text):
        if len(replies) >= MIN_PASSAGES:
            self.size[key] = len(replies)
            for s in replies:
                self.replies[s].append(key)
        for s in everything:
            self.everything[s].append(key)
        if len(text) >= EXACT_MIN_CHARS:
            self.exact[hashlib.sha256(text.encode()).digest()].append(key)

    def related(self, replies, everything, text):
        """Items whose replies are mostly in `everything`, items that show most of `replies`, and items with the same text."""
        found = set()
        if len(replies) >= MIN_PASSAGES:
            found |= {j for j, n in Counter(j for s in replies for j in self.everything[s]).items()
                      if n >= max(MIN_SHARED, CONTAINMENT * len(replies))}
        found |= {j for j, n in Counter(j for s in everything for j in self.replies[s]).items()
                  if n >= max(MIN_SHARED, CONTAINMENT * self.size[j])}
        if len(text) >= EXACT_MIN_CHARS:
            found.update(self.exact[hashlib.sha256(text.encode()).digest()])
        return found


def reconcile(rows):
    """Return rows with reconciled splits, conflicting auxiliary rows, and a metadata-only audit.

    Relationships are computed from saved messages, not titles. A full item is reassembled
    before comparison so a duplicate crossing a part boundary is still detected. An anchor
    counts only its replies: its user turns are other people's messages and context lines.
    A family with no anchors takes its notes' split, so a document follows the note it
    repeats and a notes set splits the same with or without documents; a family of documents
    alone keeps its most conservative existing split (test > val > train).
    """
    grouped = defaultdict(list)
    for row in rows:
        if auxiliary(row):
            grouped[unit_key(row)].append(row)
    keys = sorted(grouped)
    units = {k: '\n'.join(targets(r) for r in sorted(grouped[k], key=part_order)) for k in keys}
    bags = {k: passages(t) for k, t in units.items()}
    everything = {k: bags[k].union(*(shown(r) for r in grouped[k])) for k in keys}
    index = Index()
    parent = {k: k for k in keys}

    def root(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k

    def join(a, b):
        a, b = root(a), root(b)
        parent[max(a, b)] = min(a, b)

    edges = []
    for k in keys:
        text = normalized(units[k])
        for j in sorted(index.related(bags[k], everything[k], text)):
            join(j, k)
            edges.append([j, k])
        index.add(k, bags[k], everything[k], text)

    # Query anchors against the auxiliary index; never compare/repartition unrelated chat/mail anchors.
    pins = defaultdict(set)
    anchor_matches = []
    for row in rows:
        if auxiliary(row):
            continue
        text = normalized(targets(row))
        bag = passages(text)
        for k in sorted(index.related(bag, bag, text)):
            pins[root(k)].add(row['_split'])
            anchor_matches.append({'item': k, 'anchor': row['id'], 'split': row['_split']})

    families = defaultdict(list)
    for k in keys:
        families[root(k)].append(k)
    assignments, quarantined, changes = {}, [], []
    for family, members in sorted(families.items()):
        fixed = pins[family]
        if len(fixed) > 1:
            quarantined.extend(r for k in members for r in grouped[k])
            continue
        lead = [k for k in members if kind(grouped[k][0]) == 'notes'] or members
        split = next(iter(fixed)) if fixed else max((r['_split'] for k in lead for r in grouped[k]), key=PRIORITY.__getitem__)
        for k in members:
            assignments[k] = (split, hashlib.sha256('\n'.join(members).encode()).hexdigest()[:16])
    keep = []
    for row in rows:
        if not auxiliary(row):
            keep.append(row)
            continue
        k = unit_key(row)
        if k not in assignments:
            continue
        split, family = assignments[k]
        if row['_split'] != split:
            changes.append({'id': row['id'], 'from': row['_split'], 'to': split})
        keep.append({**row, '_split': split, 'duplicate_family': family})
    audit = {'policy': 'six-word containment >=0.8 of one item\'s replies in the other\'s replies and user turns, '
                       '>=40 distinct passages and >=30 shared, or full equality >=80 chars; notes lead their family\'s split',
             'related_pairs': edges, 'anchor_matches': anchor_matches, 'split_changes': changes,
             'conflicting_families': sum(len(pins[f]) > 1 for f in families),
             'across_notes_and_documents': sum(len({kind(grouped[k][0]) for k in m}) > 1 for m in families.values()),
             'quarantined_examples': len(quarantined), 'families': len(families)}
    return keep, quarantined, audit
