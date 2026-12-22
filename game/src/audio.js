'use strict';
/* Lantern Kart Racer — tiny WebAudio synth. No assets, no network.
   Engine hum follows player speed; pickup / boost / lap / finish chimes. */
window.KartAudio = (() => {
  let ctx = null, engine = null, engineGain = null, muted = false;
  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    engine = ctx.createOscillator();
    engine.type = 'sawtooth';
    engine.frequency.value = 55;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 420;
    engineGain = ctx.createGain(); engineGain.gain.value = 0;
    engine.connect(filter).connect(engineGain).connect(ctx.destination);
    engine.start();
    return ctx;
  }
  function tone(freq, dur, type, vol, when = 0, slide = 0) {
    if (muted || !ensure()) return;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  return {
    unlock() { ensure(); },
    setMuted(m) { muted = m; if (engineGain) engineGain.gain.value = 0; return muted; },
    isMuted() { return muted; },
    engine(speedRatio, racing) {
      if (!ctx || !engine) return;
      const target = (muted || !racing) ? 0 : 0.018 + Math.abs(speedRatio) * 0.05;
      engineGain.gain.setTargetAtTime(target, ctx.currentTime, 0.08);
      engine.frequency.setTargetAtTime(55 + Math.abs(speedRatio) * 165, ctx.currentTime, 0.08);
    },
    count(final) { tone(final ? 880 : 440, final ? 0.45 : 0.18, 'square', 0.09); },
    pickup() { tone(660, 0.12, 'triangle', 0.14); tone(990, 0.16, 'triangle', 0.12, 0.07); },
    boost() { tone(220, 0.5, 'sawtooth', 0.1, 0, 660); },
    shield() { tone(520, 0.3, 'sine', 0.13, 0, 260); },
    bump() { tone(110, 0.16, 'square', 0.1, 0, -50); },
    drift() { tone(740, 0.14, 'sawtooth', 0.035, 0, -320); },
    lap() { [523, 659, 784].forEach((f, i) => tone(f, 0.2, 'triangle', 0.13, i * 0.09)); },
    finish() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.34, 'triangle', 0.14, i * 0.13)); },
  };
})();
