import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { errorsGoTo, logError } from '../../src/main/errors.ts';

test('what went wrong is kept in a file only this user can read, and started over once it is long', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ump-errors-'));
  const file = path.join(dir, 'errors.log');
  logError('before a folder is set', 'nothing to write to'); // no throw
  errorsGoTo(dir);
  logError('explore people', 'KeyError: "when"\n');
  logError('explore people', '');
  logError('import', new Error('no such file'));
  const said = fs.readFileSync(file, 'utf8');
  assert.match(said, /^\d{4}-\S+Z explore people: KeyError: "when"\n/);
  assert.match(said, /import: Error: no such file/);
  assert.equal(said.match(/explore people/g)?.length, 1, 'nothing said, nothing written');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.appendFileSync(file, 'x'.repeat(1_000_001));
  logError('later', 'one more');
  assert.ok(fs.existsSync(`${file}.old`));
  assert.ok(fs.statSync(file).size < 1000);
  errorsGoTo(path.join(dir, 'gone')); // a folder that isn't there: said nowhere, and nothing breaks
  logError('x', 'y');
  fs.rmSync(dir, { recursive: true, force: true });
});
