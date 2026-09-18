type AudioContextConstructor = new () => AudioContext;

type NormalizedAudioGraph = {
  context: AudioContext;
  output: GainNode;
};

type DesiredAudioState = {
  muted: boolean;
  volume: number;
};

const graphByElement = new WeakMap<HTMLMediaElement, Promise<NormalizedAudioGraph | null>>();
const desiredStateByElement = new WeakMap<HTMLMediaElement, DesiredAudioState>();
let sharedContextPromise: Promise<AudioContext | null> | null = null;

function clampVolume(volume: number) {
  return Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0));
}

/**
 * 原生 media.volume 是线性振幅：5% 仍只有约 -26dB，遇到母带很响的片源依然刺耳。
 * 平方曲线把滑块映射到更接近听感的范围，同时保留 0 与 100% 两个端点。
 */
export function getPerceptualVolumeGain(volume: number) {
  const normalized = clampVolume(volume);
  return normalized * normalized;
}

function applyDesiredState(element: HTMLMediaElement, graph: NormalizedAudioGraph) {
  const desired = desiredStateByElement.get(element);
  if (!desired) return;
  const gain = desired.muted ? 0 : getPerceptualVolumeGain(desired.volume);
  graph.output.gain.setTargetAtTime(gain, graph.context.currentTime, 0.015);
  // 音量和静音已经由 Web Audio 的输出节点接管，避免 media 元素再衰减一次。
  element.volume = 1;
  element.muted = false;
}

function resumeOnNextInteraction(context: AudioContext, element: HTMLMediaElement) {
  const resume = () => {
    void context.resume().then(() => {
      if (context.state !== "running") return;
      window.removeEventListener("pointerdown", resume, true);
      window.removeEventListener("keydown", resume, true);
      element.removeEventListener("play", resume);
    }).catch(() => undefined);
  };
  window.addEventListener("pointerdown", resume, true);
  window.addEventListener("keydown", resume, true);
  element.addEventListener("play", resume);
  resume();
}

async function getSharedAudioContext(): Promise<AudioContext | null> {
  if (sharedContextPromise) return sharedContextPromise;
  const AudioContextClass = window.AudioContext
    ?? (window as typeof window & { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext;
  if (!AudioContextClass) return null;
  sharedContextPromise = (async () => {
    const context = new AudioContextClass();
    try {
      if (!context.audioWorklet) throw new Error("AudioWorklet is unavailable.");
      await context.audioWorklet.addModule("/audio-normalizer-worklet.js");
      return context;
    } catch {
      await context.close().catch(() => undefined);
      return null;
    }
  })();
  return sharedContextPromise;
}

async function createNormalizedAudioGraph(element: HTMLMediaElement): Promise<NormalizedAudioGraph | null> {
  const context = await getSharedAudioContext();
  if (!context) return null;
  try {
    const source = context.createMediaElementSource(element);
    const normalizer = new AudioWorkletNode(context, "loudness-normalizer");
    const limiter = context.createDynamicsCompressor();
    const output = context.createGain();
    limiter.threshold.value = -3;
    limiter.knee.value = 3;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    source.connect(normalizer).connect(limiter).connect(output).connect(context.destination);

    const graph = { context, output };
    applyDesiredState(element, graph);
    resumeOnNextInteraction(context, element);
    return graph;
  } catch {
    return null;
  }
}

/**
 * 为本机媒体元素应用统一响度。浏览器不支持 Web Audio 时自动退回原生音量，不影响播放。
 */
export function setNormalizedMediaVolume(element: HTMLMediaElement, volume: number, muted: boolean) {
  const desired = { volume: clampVolume(volume), muted };
  desiredStateByElement.set(element, desired);

  const existing = graphByElement.get(element);
  if (!existing) {
    // 初始化成功前先维持原生音量，避免加载 worklet 的短暂窗口突然满音量播放。
    element.volume = desired.volume;
    element.muted = desired.muted;
    const pending = createNormalizedAudioGraph(element);
    graphByElement.set(element, pending);
    void pending.then((graph) => {
      if (graph) applyDesiredState(element, graph);
    });
    return;
  }

  void existing.then((graph) => {
    if (graph) applyDesiredState(element, graph);
    else {
      element.volume = desired.volume;
      element.muted = desired.muted;
    }
  });
}
