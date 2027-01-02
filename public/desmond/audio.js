// Keep latency bounded during fast-forward. The producer can send several
// DS frames in one batch, while the output device pulls at a fixed rate.
class DesmondOutput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(8192);
    this.read = 0;
    this.write = 0;
    this.port.onmessage = ({ data }) => {
      for (const sample of data) this.samples[this.write++ & 8191] = sample;
      this.read = Math.max(this.read, this.write - this.samples.length);
    };
  }

  process(inputs, outputs) {
    const [left, right] = outputs[0];
    for (let i = 0; i < left.length && this.read < this.write; i++) {
      left[i] = this.samples[this.read++ & 8191] / 32768;
      right[i] = this.samples[this.read++ & 8191] / 32768;
    }
    return true;
  }
}
registerProcessor("desmond-output", DesmondOutput);
