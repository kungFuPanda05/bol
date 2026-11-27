class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new ArrayBuffer(3200);
    this.view = new DataView(this.frame);
    this.used = 0;
    this.running = true;
    this.port.onmessage = () => {
      this.running = false;
      if (this.used) this.send();
      this.port.postMessage({ flushed: true });
    };
  }

  send() {
    const bytes = this.used === this.frame.byteLength ? this.frame : this.frame.slice(0, this.used);
    this.port.postMessage({ bytes }, [bytes]);
    this.frame = new ArrayBuffer(3200);
    this.view = new DataView(this.frame);
    this.used = 0;
  }

  process(inputs) {
    if (!this.running) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;

    for (const sample of channel) {
      const value = Math.max(-1, Math.min(1, sample));
      this.view.setInt16(this.used, value * (value < 0 ? 32768 : 32767), true);
      this.used += 2;
      if (this.used === this.frame.byteLength) this.send();
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCapture);
