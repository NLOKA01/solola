// Sonneries Solola générées avec l'API Web Audio : aucun fichier audio à héberger.
// - "incoming"  : sonnerie d'un appel reçu (mélodie à deux notes, répétée)
// - "outgoing"  : tonalité d'attente quand on appelle
// - playMessageSound() : petit "pop" à la réception d'un message
let ctx = null;
let timer = null;

function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function tone(freq, start, duration, volume = 0.18, type = "sine") {
  const c = audio();
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, c.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(volume, c.currentTime + start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + duration);
  osc.connect(gain).connect(c.destination);
  osc.start(c.currentTime + start);
  osc.stop(c.currentTime + start + duration + 0.05);
}

const patterns = {
  incoming: { every: 2200, play: () => { tone(660, 0, 0.22); tone(880, 0.25, 0.22); tone(660, 0.6, 0.22); tone(880, 0.85, 0.3); } },
  outgoing: { every: 3000, play: () => { tone(425, 0, 1.0, 0.1); } }
};

export function startRingtone(kind = "incoming") {
  stopRingtone();
  try {
    const pattern = patterns[kind];
    pattern.play();
    timer = setInterval(pattern.play, pattern.every);
  } catch (err) {
    console.warn("Sonnerie indisponible :", err);
  }
}

export function stopRingtone() {
  clearInterval(timer);
  timer = null;
}

export function playMessageSound() {
  try { tone(920, 0, 0.12, 0.12); tone(1240, 0.1, 0.16, 0.1); } catch { /* son non essentiel */ }
}
