import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileResponse } from '../../src/main/file_response.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-response-'));
const file = path.join(dir, 'clip.mov');
fs.writeFileSync(file, Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256)));
const bytesOf = async (r: Response) => Buffer.from(await r.arrayBuffer());

test('a video is served whole, saying it can be asked for in pieces', async () => {
  const r = fileResponse(file, null);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'video/mp4');
  assert.equal(r.headers.get('accept-ranges'), 'bytes');
  assert.equal(r.headers.get('content-length'), '1000');
  assert.equal((await bytesOf(r)).length, 1000);
});

test('a piece of it, as a player seeking asks', async () => {
  const r = fileResponse(file, 'bytes=10-19');
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), 'bytes 10-19/1000');
  assert.deepEqual([...(await bytesOf(r))], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  const rest = fileResponse(file, 'bytes=990-');
  assert.equal(rest.headers.get('content-range'), 'bytes 990-999/1000');
  assert.equal((await bytesOf(rest)).length, 10);
  const last = fileResponse(file, 'bytes=-4');
  assert.equal(last.headers.get('content-range'), 'bytes 996-999/1000');
  const over = fileResponse(file, 'bytes=900-5000');
  assert.equal(over.headers.get('content-range'), 'bytes 900-999/1000', 'cut at its end');
});

test('past its end, or not there', () => {
  assert.equal(fileResponse(file, 'bytes=1000-').status, 416);
  assert.equal(fileResponse(path.join(dir, 'gone.mov'), null).status, 404);
});
