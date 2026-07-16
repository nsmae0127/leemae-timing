export type SoundEffectName =
  | "tap"
  | "navigate"
  | "start"
  | "roundStart"
  | "stop"
  | "gimmick"
  | "blind"
  | "resultPerfect"
  | "resultGood"
  | "resultMiss"
  | "ticket"
  | "titleUnlock"
  | "cardFlip"
  | "equip"
  | "error";

const soundEnabledKey = "timing_sound_enabled";
const masterVolume = 0.28;

let audioContext: AudioContext | undefined;
let masterGain: GainNode | undefined;
const lastPlayedAt = new Map<SoundEffectName, number>();

export function readSoundEnabled() {
  try {
    return localStorage.getItem(soundEnabledKey) !== "false";
  } catch {
    return true;
  }
}

export function writeSoundEnabled(enabled: boolean) {
  try {
    localStorage.setItem(soundEnabledKey, enabled ? "true" : "false");
  } catch {
    // Storage can be unavailable in embedded webviews or private contexts.
  }
}

export async function unlockAudio() {
  const context = ensureAudioContext();
  if (!context) return;

  if (context.state === "suspended") {
    await context.resume();
  }
}

export async function suspendAudioForBackground() {
  const context = audioContext;
  if (!context || context.state !== "running") return;

  await context.suspend();
}

export async function resumeAudioAfterForeground(enabled = readSoundEnabled()) {
  const context = audioContext;
  if (!enabled || !context || context.state !== "suspended") return;

  await context.resume();
}

export function playSoundEffect(effect: SoundEffectName, enabled = readSoundEnabled()) {
  if (!enabled) return;

  const context = ensureAudioContext();
  const output = masterGain;
  if (!context || !output) return;

  const nowMs = performance.now();
  const lastMs = lastPlayedAt.get(effect) ?? 0;
  if (nowMs - lastMs < 45) return;
  lastPlayedAt.set(effect, nowMs);

  if (context.state === "suspended") {
    void context.resume();
  }

  const now = context.currentTime;
  switch (effect) {
    case "tap":
      tone(context, output, { frequency: 720, startAt: now, duration: 0.035, volume: 0.18, type: "triangle" });
      tone(context, output, { frequency: 980, startAt: now + 0.018, duration: 0.04, volume: 0.1, type: "sine" });
      break;
    case "navigate":
      tone(context, output, { frequency: 460, startAt: now, duration: 0.055, volume: 0.12, type: "triangle" });
      tone(context, output, { frequency: 720, startAt: now + 0.045, duration: 0.08, volume: 0.13, type: "triangle" });
      break;
    case "start":
      sequence(context, output, now, [520, 680, 920], 0.055, 0.045, 0.14, "triangle");
      break;
    case "roundStart":
      tone(context, output, { frequency: 980, startAt: now, duration: 0.08, volume: 0.14, type: "square" });
      tone(context, output, { frequency: 1320, startAt: now + 0.055, duration: 0.085, volume: 0.1, type: "triangle" });
      break;
    case "stop":
      tone(context, output, { frequency: 190, startAt: now, duration: 0.11, volume: 0.2, type: "sawtooth" });
      tone(context, output, { frequency: 95, startAt: now + 0.015, duration: 0.1, volume: 0.16, type: "sine" });
      noise(context, output, now, 0.045, 0.06);
      break;
    case "gimmick":
      tone(context, output, { frequency: 330, startAt: now, duration: 0.07, volume: 0.12, type: "square" });
      tone(context, output, { frequency: 247, startAt: now + 0.085, duration: 0.075, volume: 0.12, type: "square" });
      break;
    case "blind":
      tone(context, output, { frequency: 220, startAt: now, duration: 0.13, volume: 0.16, type: "sawtooth" });
      tone(context, output, { frequency: 165, startAt: now + 0.06, duration: 0.13, volume: 0.12, type: "sine" });
      break;
    case "resultPerfect":
      sequence(context, output, now, [660, 880, 1320, 1760], 0.08, 0.055, 0.14, "triangle");
      tone(context, output, { frequency: 1320, startAt: now + 0.24, duration: 0.18, volume: 0.09, type: "sine" });
      break;
    case "resultGood":
      sequence(context, output, now, [520, 660, 880], 0.08, 0.055, 0.12, "triangle");
      break;
    case "resultMiss":
      tone(context, output, { frequency: 260, startAt: now, duration: 0.11, volume: 0.12, type: "triangle" });
      tone(context, output, { frequency: 196, startAt: now + 0.09, duration: 0.13, volume: 0.11, type: "triangle" });
      break;
    case "ticket":
      sequence(context, output, now, [740, 990, 1320], 0.065, 0.045, 0.14, "triangle");
      break;
    case "titleUnlock":
      sequence(context, output, now, [660, 990, 1320, 1980], 0.09, 0.065, 0.13, "sine");
      tone(context, output, { frequency: 990, startAt: now + 0.31, duration: 0.2, volume: 0.07, type: "triangle" });
      break;
    case "cardFlip":
      tone(context, output, { frequency: 360, startAt: now, duration: 0.05, volume: 0.08, type: "triangle" });
      tone(context, output, { frequency: 780, startAt: now + 0.045, duration: 0.08, volume: 0.11, type: "triangle" });
      break;
    case "equip":
      tone(context, output, { frequency: 540, startAt: now, duration: 0.06, volume: 0.12, type: "triangle" });
      tone(context, output, { frequency: 840, startAt: now + 0.055, duration: 0.12, volume: 0.11, type: "sine" });
      break;
    case "error":
      tone(context, output, { frequency: 180, startAt: now, duration: 0.09, volume: 0.11, type: "sawtooth" });
      tone(context, output, { frequency: 140, startAt: now + 0.08, duration: 0.12, volume: 0.09, type: "sine" });
      break;
  }
}

function ensureAudioContext() {
  if (typeof window === "undefined") return undefined;

  if (!audioContext) {
    const AudioContextCtor = window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return undefined;

    audioContext = new AudioContextCtor();
    masterGain = audioContext.createGain();
    masterGain.gain.value = masterVolume;
    masterGain.connect(audioContext.destination);
  }

  return audioContext;
}

interface ToneOptions {
  frequency: number;
  startAt: number;
  duration: number;
  volume: number;
  type: OscillatorType;
}

function tone(context: AudioContext, output: GainNode, options: ToneOptions) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const attack = Math.min(0.008, options.duration * 0.3);
  const releaseStart = options.startAt + Math.max(attack, options.duration * 0.42);
  const endAt = options.startAt + options.duration;

  oscillator.type = options.type;
  oscillator.frequency.setValueAtTime(options.frequency, options.startAt);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, options.frequency * 0.985), endAt);
  gain.gain.setValueAtTime(0.0001, options.startAt);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, options.volume), options.startAt + attack);
  gain.gain.setValueAtTime(Math.max(0.0001, options.volume), releaseStart);
  gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

  oscillator.connect(gain);
  gain.connect(output);
  oscillator.start(options.startAt);
  oscillator.stop(endAt + 0.02);
}

function sequence(
  context: AudioContext,
  output: GainNode,
  startAt: number,
  frequencies: number[],
  duration: number,
  gap: number,
  volume: number,
  type: OscillatorType,
) {
  frequencies.forEach((frequency, index) => {
    tone(context, output, {
      frequency,
      startAt: startAt + index * gap,
      duration,
      volume,
      type,
    });
  });
}

function noise(context: AudioContext, output: GainNode, startAt: number, duration: number, volume: number) {
  const sampleCount = Math.max(1, Math.floor(context.sampleRate * duration));
  const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < sampleCount; index += 1) {
    data[index] = (Math.random() * 2 - 1) * (1 - index / sampleCount);
  }

  const source = context.createBufferSource();
  const gain = context.createGain();
  const filter = context.createBiquadFilter();
  source.buffer = buffer;
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(900, startAt);
  gain.gain.setValueAtTime(volume, startAt);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(output);
  source.start(startAt);
  source.stop(startAt + duration);
}
