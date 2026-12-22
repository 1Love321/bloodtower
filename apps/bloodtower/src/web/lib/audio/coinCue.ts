import { PURSE_ROLL_MS } from "bloodtower-protocols";
import { reportAudioStartRefused } from "./audioError.ts";
import { readLevels } from "./levels.ts";
import { storyBoardAudio } from "./storyAudio.tsx";

/*
 * The starting purse's two sounds (CU/15, Q7.4, #1185): the die on the tray as it rolls, and the coin
 * as it lands. The TV plays both, once per roll, with the Tower linked or not (DEC-201, DEC-903); no
 * iPad plays sound. They are made in the browser, so no sound file is needed.
 */

/** Two notes a fifth apart: the second rings longer, as a coin does. */
export const COIN_NOTES: readonly { hz: number; at: number; seconds: number }[] = [
  { hz: 987.77, at: 0, seconds: 0.09 },
  { hz: 1318.51, at: 0.08, seconds: 0.45 },
];

/** The die's knocks, as shares of the roll: quick at first, then slower and softer to rest. */
export const DIE_KNOCKS: readonly { at: number; gain: number }[] = [
  { at: 0.13, gain: 0.5 },
  { at: 0.22, gain: 0.32 },
  { at: 0.31, gain: 0.42 },
  { at: 0.42, gain: 0.26 },
  { at: 0.52, gain: 0.3 },
  { at: 0.64, gain: 0.2 },
  { at: 0.76, gain: 0.16 },
  { at: 0.88, gain: 0.22 },
];

/** Schedules the coin on `context`, into `out`. Pure scheduling: nothing is read or stored. */
export const scheduleCoin = (context: AudioContext, out: AudioNode): void => {
  const start = context.currentTime;
  for (const note of COIN_NOTES) {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = "triangle";
    osc.frequency.value = note.hz;
    const from = start + note.at;
    gain.gain.setValueAtTime(0.0001, from);
    gain.gain.exponentialRampToValueAtTime(0.35, from + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + note.seconds);
    osc.connect(gain);
    gain.connect(out);
    osc.start(from);
    osc.stop(from + note.seconds + 0.02);
  }
};

/** Schedules the die's knocks: a short, low, dull burst for bone on wood. */
export const scheduleDie = (context: AudioContext, out: AudioNode): void => {
  const start = context.currentTime;
  const seconds = 0.07;
  const noise = context.createBuffer(
    1,
    Math.ceil(context.sampleRate * seconds),
    context.sampleRate,
  );
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 3;
  }
  for (const [index, knock] of DIE_KNOCKS.entries()) {
    const from = start + (knock.at * PURSE_ROLL_MS) / 1000;
    const source = context.createBufferSource();
    source.buffer = noise;
    const tone = context.createBiquadFilter();
    tone.type = "bandpass";
    tone.frequency.value = index % 2 === 0 ? 620 : 880;
    tone.Q.value = 1.4;
    const gain = context.createGain();
    gain.gain.value = knock.gain * 1.8;
    source.connect(tone);
    tone.connect(gain);
    gain.connect(out);
    source.start(from);
  }
};

declare global {
  interface Window {
    /** How many coin cues this board has played. A test reads it; nothing else does. */
    __btCoinCues?: number;
    /** How many times this board has played the die. A test reads it; nothing else does. */
    __btDieCues?: number;
  }
}

/** A browser with no audio logs and toasts, never stays silent. */
const play = (schedule: typeof scheduleCoin, name: string): void => {
  const audio = storyBoardAudio(readLevels(window.localStorage));
  if (audio.playCue(schedule)) return;
  reportAudioStartRefused(new Error(`The ${name} could not play: this browser has no audio.`));
};

/** The die rolls: played as the TV starts the roll. */
export const playDieCue = (): void => {
  play((context, out) => {
    scheduleDie(context, out);
    window.__btDieCues = (window.__btDieCues ?? 0) + 1;
  }, "die");
};

/** The die has landed: played as the total goes up. */
export const playCoinCue = (): void => {
  play((context, out) => {
    scheduleCoin(context, out);
    window.__btCoinCues = (window.__btCoinCues ?? 0) + 1;
  }, "coin cue");
};
