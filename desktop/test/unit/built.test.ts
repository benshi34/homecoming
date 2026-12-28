import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FORGETTING, unbuilt } from '../../src/main/built.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'built-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

// A library with these files, each last written at that second.
function library(files: Record<string, number>): string {
  const dir = fs.mkdtempSync(path.join(root, 'c-'));
  for (const [f, at] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x');
    fs.utimesSync(path.join(dir, f), at, at);
  }
  return dir;
}

const whole = { 'normalized/calls.jsonl': 100, 'normalized/imessage.jsonl': 110, 'manifest.json': 111, 'corpus.db': 120, 'stream/months.json': 125 };

test('a library that was read whole, or never, has nothing to build', () => {
  assert.equal(unbuilt(library(whole)), null);
  assert.equal(unbuilt(library({})), null);
  assert.equal(unbuilt(path.join(root, 'none')), null);
  assert.equal(unbuilt(library({ 'manifest.json': 111, 'corpus.db': 120 })), null, 'read, with nothing in it');
});

test('a read stopped anywhere before it was built is noticed', () => {
  assert.equal(unbuilt(library({ ...whole, 'manifest.json': 130 })), 130_000, 'before the index');
  assert.equal(unbuilt(library({ ...whole, 'normalized/imessage.jsonl': 130 })), 130_000, 'between a source\'s records and the manifest');
  assert.equal(unbuilt(library({ 'normalized/calls.jsonl': 100 })), 100_000, 'the first read of all');
  assert.equal(unbuilt(library({ ...whole, 'corpus.db': 126 })), 111_000, 'before the events by month were written');
  assert.equal(unbuilt(library({ ...whole, 'normalized/imessage.jsonl.tmp': 130 })), null, 'half a file isn\'t read');
});

test('a phone being taken out is finished', () => {
  assert.equal(unbuilt(library({ ...whole, [FORGETTING]: 90 })), 111_000);
  assert.equal(unbuilt(library({ [FORGETTING]: 90 })), 90_000);
});
