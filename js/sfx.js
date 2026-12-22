// 搞怪運動會 Magical Athlete — Web Audio API Synthesizer SFX

(function () {
  let ctx = null;
  let muted = false;

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freq, dur, type = 'triangle', vol = 0.14, delay = 0) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  window.MA_SFX = {
    isMuted: () => muted,
    toggleMute: () => { muted = !muted; return muted; },
    click: () => tone(520, 0.055, 'sine', 0.1),
    yourTurn: () => {
      tone(587, 0.09, 'sine', 0.14, 0);
      tone(880, 0.14, 'triangle', 0.15, 0.08);
    },
    emote: () => {
      tone(700, 0.06, 'sine', 0.08, 0);
      tone(950, 0.08, 'sine', 0.08, 0.05);
    },
    dice: () => {
      [260, 340, 420, 560, 680].forEach((f, i) => tone(f, 0.05, 'square', 0.07, i * 0.045));
    },
    power: () => {
      tone(440, 0.12, 'triangle', 0.14, 0);
      tone(660, 0.15, 'triangle', 0.14, 0.08);
      tone(880, 0.2, 'sine', 0.14, 0.16);
    },
    trip: () => {
      tone(300, 0.12, 'sawtooth', 0.1, 0);
      tone(160, 0.22, 'sawtooth', 0.12, 0.1);
    },
    win: () => {
      [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.15, i * 0.11));
    }
  };
})();
