export const FRAME_BYTES = 16 * 1024;
export const SAMPLE_HZ = 30;
export const UDP_BUFFER_BYTES = 16 * 1024;

// TCP is a byte stream. Both transports use the same fixed-length frame;
// the first four bytes contain the JSON length and the rest is padding.
export function encodeFrame(sample) {
  const json = Buffer.from(JSON.stringify(sample), 'utf8');
  if (json.length > FRAME_BYTES - 4) throw new RangeError('Sample is too large');
  const frame = Buffer.alloc(FRAME_BYTES);
  frame.writeUInt32BE(json.length, 0);
  json.copy(frame, 4);
  return frame;
}

export function decodeFrame(frame) {
  if (frame.length !== FRAME_BYTES) throw new RangeError('Invalid frame length');
  const size = frame.readUInt32BE(0);
  if (size < 2 || size > FRAME_BYTES - 4) throw new RangeError('Invalid JSON length');
  const sample = JSON.parse(frame.subarray(4, size + 4).toString('utf8'));
  if (!Number.isSafeInteger(sample.seq) || sample.seq < 1 ||
      !Number.isFinite(sample.at) || !Number.isFinite(sample.x) ||
      !Number.isFinite(sample.y) || typeof sample.runId !== 'string') {
    throw new TypeError('Invalid sample');
  }
  return sample;
}

export class FrameParser {
  constructor() { this.pending = Buffer.alloc(0); }
  push(chunk) {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    const samples = [];
    while (this.pending.length >= FRAME_BYTES) {
      samples.push(decodeFrame(this.pending.subarray(0, FRAME_BYTES)));
      this.pending = this.pending.subarray(FRAME_BYTES);
    }
    return samples;
  }
}

export function seededRandom(seed = 20261124) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let mixed = value;
    mixed = Math.imul(mixed ^ mixed >>> 15, mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61);
    return ((mixed ^ mixed >>> 14) >>> 0) / 4294967296;
  };
}
