// The renderer sends 20 ms mono PCM16 blocks at the provider’s native rate.
function wave(data, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(data.length + 36, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return "data:audio/wav;base64," + Buffer.concat([h, data]).toString("base64");
}
function rmsOf(data) {
  let power = 0;
  for (let i = 0; i < data.length; i += 2) power += data.readInt16LE(i) ** 2;
  return Math.sqrt(power / Math.max(1, data.length / 2));
}
const isLoud = (data) => rmsOf(data) > 380;
class Speech {
  constructor(start, submit, prepare, rate = 24000) {
    this.rate = rate;
    this.pauseBlocks = 65;
    this.prepare = prepare;
    this.start = start;
    this.submit = submit;
    this.noiseFloor = 260;
    this.reset();
  }
  useLocalTranscription(recognize) {
    this.pauseBlocks = 65;
    this.recognize = recognize;
  }
  discardTranscript() {
    this.pending?.controller.abort();
    this.pending = null;
  }
  async transcript(audio, signal, pending) {
    if (pending) {
      const text = await pending.result;
      signal.throwIfAborted();
      if (text) return text;
    }
    return this.recognize(audio, signal);
  }
  reset() {
    this.discardTranscript();
    this.attempts = 0;
    this.parts = [];
    this.loud = 0;
    this.quiet = 0;
    this.active = false;
    this.noiseFloor = 260;
  }
  push(bytes) {
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    const loud = isLoud(data);
    this.parts.push(data);
    if (!this.active) {
      if (this.parts.length > 14) this.parts.shift();
      this.loud = loud ? this.loud + 1 : 0;
      if (this.loud >= 4) {
        const prefix = this.parts;
        this.start();
        this.parts = prefix;
        this.active = true;
      }
    } else {
      if (loud && this.pending) this.discardTranscript();
      this.quiet = loud ? 0 : this.quiet + 1;
      // Hide the bar while waiting for the end of speech. The screenshot itself
      // is still acquired at submission so a resumed sentence gets a fresh view.
      if (this.quiet === this.pauseBlocks - 7) {
        this.prepare?.();
      }
      if (this.quiet >= this.pauseBlocks || this.parts.length >= 1500) {
        const audio = wave(Buffer.concat(this.parts), this.rate);
        this.reset();
        this.submit(audio, null);
      }
    }
  }
}
module.exports = { Speech, wave, isLoud };
