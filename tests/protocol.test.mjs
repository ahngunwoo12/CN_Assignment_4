import test from 'node:test';
import assert from 'node:assert/strict';
import { FRAME_BYTES, encodeFrame, decodeFrame, FrameParser, seededRandom } from '../protocol.mjs';

const sample = seq => ({ seq, at: 1720000000000 + seq, x: .25, y: .75, runId: '실험-α' });

test('a padded frame preserves its sample, including Unicode', () => {
  const original = sample(1);
  const frame = encodeFrame(original);
  assert.equal(frame.length, FRAME_BYTES);
  assert.deepEqual(decodeFrame(frame), original);
});

test('TCP parser handles arbitrary splits and several frames in one chunk', () => {
  const expected = Array.from({ length: 4 }, (_, index) => sample(index + 1));
  const stream = Buffer.concat(expected.map(encodeFrame));
  const boundaries = [1, 3, 19, FRAME_BYTES - 1, FRAME_BYTES + 7, FRAME_BYTES * 3 + 2, stream.length];
  const parser = new FrameParser();
  const actual = [];
  let offset = 0;
  for (const end of boundaries) {
    actual.push(...parser.push(stream.subarray(offset, end)));
    offset = end;
  }
  assert.deepEqual(actual, expected);
  assert.equal(parser.pending.length, 0);
  assert.deepEqual(parser.push(Buffer.alloc(0)), []);
});

test('invalid frame lengths, JSON lengths and sample fields are rejected', () => {
  assert.throws(() => decodeFrame(Buffer.alloc(FRAME_BYTES - 1)), RangeError);
  const invalidSize = encodeFrame(sample(1));
  invalidSize.writeUInt32BE(FRAME_BYTES, 0);
  assert.throws(() => decodeFrame(invalidSize), RangeError);
  assert.throws(() => decodeFrame(encodeFrame({ ...sample(1), seq: 0 })), TypeError);
  assert.throws(() => decodeFrame(encodeFrame({ ...sample(1), x: '0.5' })), TypeError);
  assert.throws(() => encodeFrame({ ...sample(1), extra: 'x'.repeat(FRAME_BYTES) }), RangeError);
});

test('seeded randomness is reproducible and stays in the probability interval', () => {
  const first = seededRandom(42);
  const second = seededRandom(42);
  const other = seededRandom(43);
  const values = Array.from({ length: 100 }, () => first());
  assert.deepEqual(values, Array.from({ length: 100 }, () => second()));
  assert.notDeepEqual(values, Array.from({ length: 100 }, () => other()));
  assert.ok(values.every(value => value >= 0 && value < 1));
});
