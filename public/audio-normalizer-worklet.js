class LoudnessNormalizerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.smoothedPower = 0.01;
    this.currentGain = 1;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input.length || !output.length) return true;

    let power = 0;
    let peak = 0;
    let sampleCount = 0;
    for (const channel of input) {
      for (let index = 0; index < channel.length; index += 1) {
        const sample = channel[index];
        power += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
        sampleCount += 1;
      }
    }

    const blockPower = sampleCount ? power / sampleCount : 0;
    const blockSize = input[0]?.length || 128;
    const detectorAmount = 1 - Math.exp(-blockSize / (sampleRate * 0.8));
    this.smoothedPower += (blockPower - this.smoothedPower) * detectorAmount;

    // -20dBFS RMS 作为统一节目响度；最多补偿/衰减 18dB，避免底噪被无限抬高。
    const targetRms = 0.1;
    let desiredGain = this.currentGain;
    if (blockPower > 0.000001) {
      desiredGain = targetRms / Math.max(Math.sqrt(this.smoothedPower), 0.000001);
      desiredGain = Math.min(8, Math.max(0.125, desiredGain));
      if (peak > 0) desiredGain = Math.min(desiredGain, 0.95 / peak);
    }

    // 响声快速压下、轻声缓慢抬起，减少对白间隙出现明显“抽吸感”。
    const smoothing = desiredGain < this.currentGain ? 0.08 : 0.003;
    this.currentGain += (desiredGain - this.currentGain) * smoothing;

    for (let channelIndex = 0; channelIndex < output.length; channelIndex += 1) {
      const source = input[Math.min(channelIndex, input.length - 1)];
      const destination = output[channelIndex];
      for (let index = 0; index < destination.length; index += 1) {
        destination[index] = (source?.[index] || 0) * this.currentGain;
      }
    }
    return true;
  }
}

registerProcessor("loudness-normalizer", LoudnessNormalizerProcessor);
