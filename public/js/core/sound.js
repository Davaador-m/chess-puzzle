// Board sounds, synthesised so there are no audio files to load: a short knock
// of filtered noise over a damped low tone, like wood on wood.
import { settings } from './store.js';

let ctx;
let noise;

function audio() {
  if (!ctx) {
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function knock(at, { pitch = 190, bright = 1900, length = 0.09, volume = 0.5 }) {
  const t = ctx.currentTime + at;
  const out = ctx.createGain();
  out.gain.setValueAtTime(volume, t);
  out.connect(ctx.destination);

  const tap = ctx.createBufferSource();
  tap.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = bright;
  filter.Q.value = 1.1;
  const tapGain = ctx.createGain();
  tapGain.gain.setValueAtTime(0.9, t);
  tapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
  tap.connect(filter).connect(tapGain).connect(out);
  tap.start(t);
  tap.stop(t + 0.05);

  const body = ctx.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(pitch * 1.6, t);
  body.frequency.exponentialRampToValueAtTime(pitch, t + 0.025);
  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.7, t);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, t + length);
  body.connect(bodyGain).connect(out);
  body.start(t);
  body.stop(t + length + 0.02);
}

function tone(at, frequency, length = 0.22, volume = 0.12) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = frequency;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

const SOUNDS = {
  move: () => knock(0, {}),
  capture: () => { knock(0, { pitch: 150, bright: 2600, volume: 0.6 }); knock(0.045, { pitch: 210, volume: 0.35 }); },
  castle: () => { knock(0, {}); knock(0.09, { pitch: 170 }); },
  check: () => { knock(0, { pitch: 230, bright: 2400 }); tone(0.02, 740, 0.14, 0.07); },
  end: () => { knock(0, {}); tone(0.05, 392, 0.3); tone(0.17, 523, 0.45); },
  correct: () => { tone(0, 587, 0.16); tone(0.09, 784, 0.28); },
  wrong: () => { tone(0, 233, 0.2, 0.14); tone(0.1, 196, 0.28, 0.14); },
  low: () => tone(0, 880, 0.08, 0.08),
};

export function playSound(name) {
  // Browsers block sound until the page has been clicked once.
  if (!settings.peek().sound || navigator.userActivation?.hasBeenActive === false) return;
  try {
    audio();
    SOUNDS[name]?.();
  } catch {
    // Sound is a nicety; never let it break a move.
  }
}

/** The sound that fits a move, from its SAN. */
export function moveSound(san) {
  if (!san) return;
  if (san.includes('#')) playSound('end');
  else if (san.includes('+')) playSound('check');
  else if (san.startsWith('O-O')) playSound('castle');
  else playSound(san.includes('x') ? 'capture' : 'move');
}
