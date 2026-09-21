/**
 * audio-manager.js — Motor de áudio 100% sintético (Web Audio API)
 * ------------------------------------------------------------
 * O projeto não usa nenhum arquivo de áudio externo (para não
 * depender de licenciamento, download ou servidor). TODOS os 180
 * sons do catálogo (20 sons base + 16 pacotes de 10 sons cada) são
 * GERADOS em tempo real por osciladores, ruído filtrado e envelopes
 * de volume, à moda de um pequeno sintetizador. São, portanto,
 * representações estilizadas dos sons (uma aproximação
 * reconhecível), não gravações realistas — essa é uma escolha
 * deliberada do projeto (ver README/registro de implementação) para
 * manter o jogo 100% offline e livre de qualquer questão de
 * licenciamento de áudio.
 *
 * v8 (expansão de catálogo): os 19 sons originais (base v6 + pacotes
 * antigos de Animais/Instrumentos/Trânsito) continuam com sua síntese
 * exclusiva, escrita à mão, sem nenhuma mudança. Os 161 sons NOVOS
 * (para completar 20 base + 16 pacotes x 10) são gerados por um
 * conjunto de "famílias" de síntese paramétricas — um motor, um
 * gerador de vento/ruído, um impacto percussivo, um grito de animal
 * mamífero, etc. — reaproveitadas por várias palavras da mesma
 * natureza, cada uma variando por parâmetros (tom, duração, textura).
 * Essa é uma decisão consciente (e escolhida explicitamente pelo
 * usuário ao aprovar o escopo desta expansão): sons da mesma família
 * soam "parentes" entre si, não 100% exclusivos — o compromisso
 * necessário para viabilizar 161 sons novos num único lote mantendo
 * tudo gerado por código, sem nenhum arquivo de áudio.
 *
 * Dois instrumentos de corda legados (piano, violão) e agora também
 * violoncelo/harpa/berimbau (família "corda") usam síntese física
 * simplificada por linha de atraso realimentada (técnica de
 * Karplus-Strong) — tudo ainda só com osciladores/ruído/filtros
 * nativos da Web Audio API, sem nenhum arquivo de áudio.
 *
 * Também expõe o feedback háptico (Vibration API) e os efeitos de
 * vitória/erro usados no game.js.
 */

const EcoAudio = (() => {
  let ctx = null;
  let vibrationEnabled = true;

  function ensureContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  /** Deve ser chamado a partir de um gesto do usuário (clique/tecla) para liberar áudio no mobile. */
  function unlock() {
    ensureContext();
  }

  function setVibrationEnabled(value) {
    vibrationEnabled = !!value;
  }

  function vibrate(pattern) {
    if (!vibrationEnabled) return;
    if (navigator.vibrate) {
      try {
        navigator.vibrate(pattern);
      } catch (err) {
        /* dispositivo sem suporte real; ignore silenciosamente */
      }
    }
  }

  // ----------------------------------------------------------------
  // Blocos de construção (helpers de baixo nível)
  // ----------------------------------------------------------------

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function makeNoiseBuffer(duration) {
    const c = ensureContext();
    const bufferSize = Math.max(1, Math.floor(c.sampleRate * duration));
    const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  function envelopeGain(gainNode, { at, attack = 0.01, sustain = 0.6, decay = 0.2, peak = 1 }) {
    const g = gainNode.gain;
    g.cancelScheduledValues(at);
    g.setValueAtTime(0.0001, at);
    g.exponentialRampToValueAtTime(peak, at + attack);
    g.exponentialRampToValueAtTime(Math.max(0.0001, peak * 0.001), at + attack + sustain + decay);
  }

  function playTone(c, { freq, type = "sine", start, duration, gain = 0.25, freqEnd, detune = 0 }) {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (freqEnd) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), start + duration);
    }
    if (detune) osc.detune.setValueAtTime(detune, start);
    osc.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: start, attack: 0.015, sustain: duration * 0.5, decay: duration * 0.5, peak: gain });
    osc.start(start);
    osc.stop(start + duration + 0.05);
    return start + duration;
  }

  function playFilteredNoise(c, {
    start,
    duration,
    filterType = "lowpass",
    freq = 800,
    Q = 0.7,
    gain = 0.3,
    freqEnd,
    attack = 0.05,
    sustainRatio = 0.4,
    decayRatio = 0.6
  }) {
    const src = c.createBufferSource();
    src.buffer = makeNoiseBuffer(duration + 0.05);
    const filter = c.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, start);
    if (freqEnd) filter.frequency.linearRampToValueAtTime(freqEnd, start + duration);
    filter.Q.value = Q;
    const g = c.createGain();
    src.connect(filter);
    filter.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: start, attack, sustain: duration * sustainRatio, decay: duration * decayRatio, peak: gain });
    src.start(start);
    src.stop(start + duration + 0.05);
    return start + duration;
  }

  /**
   * Síntese física simplificada de corda dedilhada (algoritmo de Karplus-Strong): um
   * estouro curto de ruído excita uma linha de atraso do tamanho do período da nota,
   * com um filtro passa-baixa dentro do laço de realimentação simulando a perda de
   * energia da corda a cada volta. O resultado é uma decaída natural e um timbre bem
   * mais parecido com um instrumento de corda de verdade do que um oscilador simples
   * com envelope — usado no piano e no violão.
   */
  function pluckedString(c, { freq, start, duration = 1.2, brightness = 0.5, gain = 0.28 }) {
    const period = 1 / freq;
    const burstDuration = Math.min(period * 2, 0.02);

    const burst = c.createBufferSource();
    burst.buffer = makeNoiseBuffer(burstDuration);

    const burstFilter = c.createBiquadFilter();
    burstFilter.type = "lowpass";
    burstFilter.frequency.value = freq * 6;

    const delay = c.createDelay(1);
    delay.delayTime.value = period;

    const loopFilter = c.createBiquadFilter();
    loopFilter.type = "lowpass";
    loopFilter.frequency.value = 800 + brightness * 4000;

    const feedback = c.createGain();
    feedback.gain.value = 0.985;

    const output = c.createGain();
    output.gain.setValueAtTime(gain, start);
    output.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    burst.connect(burstFilter);
    burstFilter.connect(delay);
    delay.connect(loopFilter);
    loopFilter.connect(feedback);
    feedback.connect(delay); // laço de realimentação
    delay.connect(output);
    output.connect(c.destination);

    burst.start(start);

    // Limpeza: o laço de realimentação continuaria circulando indefinidamente (embora
    // cada vez mais fraco) se não for desconectado depois que o som já decaiu — sem
    // isso, cada nota tocada deixaria um laço de áudio ativo acumulado na memória.
    const cleanupDelayMs = Math.max(0, (start - c.currentTime) * 1000) + duration * 1000 + 300;
    setTimeout(() => {
      try {
        burst.disconnect();
        burstFilter.disconnect();
        delay.disconnect();
        loopFilter.disconnect();
        feedback.disconnect();
        output.disconnect();
      } catch (err) {
        /* nós já podem ter sido desconectados; seguro ignorar */
      }
    }, cleanupDelayMs);

    return duration;
  }

  /** Curva de distorção clássica (usada na buzina, para um timbre mais áspero/metálico). */
  function makeDistortionCurve(amount = 20) {
    const n = 256;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  // ----------------------------------------------------------------
  // Famílias de síntese paramétricas (v8) — cada família é um "gerador"
  // reaproveitado por várias palavras da mesma natureza (motores, animais,
  // impactos, água, etc.), variando por parâmetros (tom, duração, textura)
  // em vez de cada uma das 161 palavras novas ter uma função 100% exclusiva.
  // Essa é a mesma lógica de "famílias reaproveitáveis" já usada nos sons
  // legados (osciladores + ruído filtrado + envelope), só que agora com um
  // parâmetro de entrada por palavra. Compromisso assumido conscientemente
  // (e escolhido pelo usuário) para viabilizar 161 sons novos num único
  // lote: palavras da mesma família soam "parentes" entre si, não 100%
  // exclusivas — mas continuam sendo geradas 100% por código, sem nenhum
  // arquivo de áudio externo.

  function synthMotor(c, t, p) {
    const duration = p.duration || 1.0;
    const g = c.createGain();
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: p.attack || 0.08, sustain: duration * 0.7, decay: duration * 0.3, peak: p.gain || 0.24 });
    (p.cylinders || [0]).forEach((detune) => {
      const osc = c.createOscillator();
      osc.type = p.waveform || "sawtooth";
      osc.detune.value = detune;
      osc.frequency.setValueAtTime(p.freqStart || 90, t);
      osc.frequency.linearRampToValueAtTime(p.freqEnd || (p.freqStart || 90) * 1.5, t + duration * 0.85);
      if (p.rpmMod) {
        const lfo = c.createOscillator();
        const lfoGain = c.createGain();
        lfo.frequency.value = p.rpmMod;
        lfoGain.gain.value = p.rpmModDepth || 6;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        lfo.start(t);
        lfo.stop(t + duration);
      }
      osc.connect(g);
      osc.start(t);
      osc.stop(t + duration);
    });
    if (p.exhaust !== false) {
      playFilteredNoise(c, { start: t, duration: duration * 0.85, filterType: "highpass", freq: p.exhaustFreq || 3000, gain: p.exhaustGain || 0.06 });
    }
    return duration;
  }

  function synthVentoFam(c, t, p) {
    const duration = p.duration || 1.4;
    (p.bands || [{ baseFreq: 500, lfoRate: 1.3, lfoDepth: 350, gain: 0.18 }]).forEach(({ baseFreq, lfoRate, lfoDepth, gain }) => {
      const src = c.createBufferSource();
      src.buffer = makeNoiseBuffer(duration);
      const filter = c.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = p.q || 0.8;
      filter.frequency.setValueAtTime(baseFreq, t);
      const lfo = c.createOscillator();
      const lfoGain = c.createGain();
      lfo.frequency.value = lfoRate;
      lfoGain.gain.value = lfoDepth;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      const g = c.createGain();
      src.connect(filter);
      filter.connect(g);
      g.connect(c.destination);
      envelopeGain(g, { at: t, attack: p.attack || 0.2, sustain: duration * 0.55, decay: duration * 0.3, peak: gain });
      lfo.start(t);
      src.start(t);
      lfo.stop(t + duration);
      src.stop(t + duration);
    });
    return duration;
  }

  function synthAgua(c, t, p) {
    const duration = p.duration || 1.5;
    const src = c.createBufferSource();
    src.buffer = makeNoiseBuffer(duration);
    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = p.freq || 900;
    filter.Q.value = p.q || 0.6;
    const g = c.createGain();
    src.connect(filter);
    filter.connect(g);
    g.connect(c.destination);
    const gg = g.gain;
    const peak = p.gain || 0.26;
    gg.setValueAtTime(0.0001, t);
    gg.exponentialRampToValueAtTime(peak, t + duration * 0.3);
    gg.exponentialRampToValueAtTime(Math.max(0.0001, peak * 0.4), t + duration * 0.55);
    gg.exponentialRampToValueAtTime(peak * 0.85, t + duration * 0.8);
    gg.exponentialRampToValueAtTime(0.0001, t + duration);
    src.start(t);
    src.stop(t + duration);
    const bubbles = p.bubbles || 0;
    for (let i = 0; i < bubbles; i++) {
      playFilteredNoise(c, {
        start: t + Math.random() * duration * 0.9,
        duration: randRange(0.03, 0.08),
        filterType: "bandpass",
        freq: randRange(1500, 4000),
        Q: randRange(1, 3),
        gain: randRange(0.04, 0.1)
      });
    }
    return duration;
  }

  function synthImpacto(c, t, p) {
    const hits = p.hits || 1;
    const spacing = p.spacing || 0.12;
    let maxEnd = 0;
    for (let i = 0; i < hits; i++) {
      const start = t + i * spacing + (p.jitter ? randRange(-p.jitter, p.jitter) : 0);
      const dur = p.hitDuration || 0.12;
      playFilteredNoise(c, {
        start,
        duration: dur,
        filterType: p.filterType || "lowpass",
        freq: p.freq || 500,
        Q: p.q || 1,
        gain: (p.gain || 0.3) * (p.decayHits ? Math.pow(p.decayHits, i) : 1),
        attack: p.attack || 0.002,
        sustainRatio: p.sustainRatio || 0.2,
        decayRatio: p.decayRatio || 0.6
      });
      if (p.metallic) {
        playTone(c, { freq: p.tone || 900, freqEnd: p.toneEnd, type: "sine", start, duration: dur * 1.5, gain: p.toneGain || 0.15 });
      }
      maxEnd = Math.max(maxEnd, i * spacing + dur);
    }
    return p.duration || maxEnd + 0.1;
  }

  function synthAnimalMamifero(c, t, p) {
    const duration = p.duration || 0.7;
    const osc = c.createOscillator();
    const g = c.createGain();
    const filter = c.createBiquadFilter();
    filter.type = p.filterType || "lowpass";
    filter.frequency.value = p.filterFreq || 1200;
    filter.Q.value = p.q || 1.2;
    osc.type = p.waveform || "sawtooth";
    osc.frequency.setValueAtTime(p.freqStart || 300, t);
    (p.contour || []).forEach(([time, freq]) => {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, freq), t + time);
    });
    if (p.vibrato) {
      const vibrato = c.createOscillator();
      const vibratoGain = c.createGain();
      vibrato.frequency.value = p.vibrato;
      vibratoGain.gain.value = p.vibratoDepth || 20;
      vibrato.connect(vibratoGain);
      vibratoGain.connect(osc.frequency);
      vibrato.start(t);
      vibrato.stop(t + duration);
    }
    osc.connect(filter);
    filter.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: p.attack || 0.02, sustain: duration * 0.4, decay: duration * 0.5, peak: p.gain || 0.24 });
    osc.start(t);
    osc.stop(t + duration);
    if (p.growl) {
      playFilteredNoise(c, { start: t, duration: duration * 0.8, filterType: "bandpass", freq: p.growlFreq || 700, Q: p.growlQ || 1.5, gain: p.growlGain || 0.1 });
    }
    return duration;
  }

  function synthAnimalAve(c, t, p) {
    const chirps = p.chirps || [0];
    const chirpDur = p.chirpDur || 0.08;
    let maxEnd = 0;
    chirps.forEach((offset) => {
      const start = t + offset;
      const baseFreq = (p.baseFreq || 2000) + randRange(-60, 60);
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = p.waveform || "sine";
      osc.frequency.setValueAtTime(baseFreq, start);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * (p.upRatio || 1.4), start + chirpDur * 0.5);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * (p.downRatio || 0.9), start + chirpDur);
      osc.connect(g);
      g.connect(c.destination);
      envelopeGain(g, { at: start, attack: 0.01, sustain: chirpDur, decay: chirpDur, peak: p.gain || 0.18 });
      osc.start(start);
      osc.stop(start + chirpDur * 2.5);
      maxEnd = Math.max(maxEnd, offset + chirpDur * 2.5);
    });
    return p.duration || maxEnd + 0.1;
  }

  function synthInseto(c, t, p) {
    const duration = p.duration || 0.9;
    const src = c.createBufferSource();
    src.buffer = makeNoiseBuffer(duration);
    const filter = c.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = p.q || 6;
    filter.frequency.setValueAtTime(p.freq || 300, t);
    if (p.freqEnd) filter.frequency.linearRampToValueAtTime(p.freqEnd, t + duration);
    const lfo = c.createOscillator();
    const lfoGain = c.createGain();
    lfo.frequency.value = p.wingRate || 180;
    lfoGain.gain.value = p.wingDepth || 40;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    const g = c.createGain();
    src.connect(filter);
    filter.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: p.attack || 0.05, sustain: duration * 0.6, decay: duration * 0.35, peak: p.gain || 0.14 });
    lfo.start(t);
    src.start(t);
    lfo.stop(t + duration);
    src.stop(t + duration);
    return duration;
  }

  function synthSinoFam(c, t, p) {
    const duration = p.duration || 0.6;
    const partials = p.partials || [1, 2.4, 4.0];
    partials.forEach((mult, i) => {
      playTone(c, { freq: (p.freq || 880) * mult, type: "sine", start: t, duration: Math.max(0.1, duration - i * 0.05), gain: (p.gain || 0.2) / (i + 1) });
    });
    return duration;
  }

  function synthFerramenta(c, t, p) {
    const duration = p.duration || 0.9;
    const g = c.createGain();
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: 0.02, sustain: duration * 0.7, decay: duration * 0.25, peak: p.gain || 0.2 });
    const osc = c.createOscillator();
    osc.type = p.waveform || "square";
    osc.frequency.setValueAtTime(p.freq || 220, t);
    const lfo = c.createOscillator();
    const lfoGain = c.createGain();
    lfo.frequency.value = p.vibRate || 40;
    lfoGain.gain.value = p.vibDepth || 30;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    osc.connect(g);
    lfo.start(t);
    osc.start(t);
    lfo.stop(t + duration);
    osc.stop(t + duration);
    playFilteredNoise(c, { start: t, duration: duration * 0.9, filterType: "highpass", freq: p.noiseFreq || 2500, gain: p.noiseGain || 0.1 });
    return duration;
  }

  function synthSireneFam(c, t, p) {
    const duration = p.duration || 1.2;
    const g = c.createGain();
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: 0.05, sustain: duration * 0.85, decay: duration * 0.15, peak: p.gain || 0.16 });
    [0, 5].forEach((detune) => {
      const osc = c.createOscillator();
      osc.type = "sine";
      osc.detune.value = detune;
      const lo = p.freqLow || 500;
      const hi = p.freqHigh || 900;
      const sweeps = p.sweeps || 4;
      const step = duration / sweeps;
      osc.frequency.setValueAtTime(lo, t);
      for (let i = 0; i < sweeps; i++) {
        osc.frequency.linearRampToValueAtTime(i % 2 === 0 ? hi : lo, t + step * (i + 1));
      }
      osc.connect(g);
      osc.start(t);
      osc.stop(t + duration);
    });
    return duration;
  }

  function synthVocal(c, t, p) {
    const duration = p.duration || 0.6;
    const noiseRatio = p.noiseRatio != null ? p.noiseRatio : 0.5;
    if (noiseRatio > 0) {
      playFilteredNoise(c, {
        start: t,
        duration,
        filterType: "bandpass",
        freq: p.formantFreq || 1500,
        Q: 1,
        gain: (p.gain || 0.18) * noiseRatio,
        attack: p.attack || 0.02,
        sustainRatio: 0.4,
        decayRatio: 0.5
      });
    }
    if (noiseRatio < 1) {
      const osc = c.createOscillator();
      const g = c.createGain();
      const filter = c.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = p.formantQ || 3;
      filter.frequency.value = p.formantFreq || 900;
      osc.type = p.waveform || "sawtooth";
      osc.frequency.setValueAtTime(p.freqStart || 180, t);
      if (p.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, p.freqEnd), t + duration * 0.8);
      osc.connect(filter);
      filter.connect(g);
      g.connect(c.destination);
      envelopeGain(g, { at: t, attack: p.attack || 0.02, sustain: duration * 0.5, decay: duration * 0.4, peak: (p.gain || 0.18) * (1 - noiseRatio) });
      osc.start(t);
      osc.stop(t + duration);
    }
    return duration;
  }

  function synthEletronico(c, t, p) {
    const duration = p.duration || 0.9;
    const g = c.createGain();
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: p.attack || 0.05, sustain: duration * 0.7, decay: duration * 0.25, peak: p.gain || 0.18 });
    const osc = c.createOscillator();
    osc.type = p.waveform || "square";
    osc.frequency.setValueAtTime(p.freq || 220, t);
    if (p.freqEnd) osc.frequency.linearRampToValueAtTime(p.freqEnd, t + duration);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + duration);
    if (p.beepFreq) {
      playTone(c, { freq: p.beepFreq, type: "sine", start: t, duration: p.beepDuration || 0.15, gain: p.beepGain || 0.2 });
    }
    if (p.noise) {
      playFilteredNoise(c, { start: t, duration: duration * 0.85, filterType: p.noiseFilter || "highpass", freq: p.noiseFreq || 3000, gain: p.noiseGain || 0.06 });
    }
    return duration;
  }

  function synthVapor(c, t, p) {
    const duration = p.duration || 1.0;
    playFilteredNoise(c, { start: t, duration, filterType: "highpass", freq: p.freq || 4000, Q: p.q || 0.5, gain: p.gain || 0.14, attack: p.attack || 0.08, sustainRatio: 0.5, decayRatio: 0.4 });
    if (p.whistleFreq) {
      playTone(c, { freq: p.whistleFreq, type: "sine", start: t + (p.whistleDelay || 0.2), duration: duration * 0.6, gain: p.whistleGain || 0.1 });
    }
    return duration;
  }

  function synthCorda(c, t, p) {
    const notes = p.notes || [220];
    const duration = p.duration || 1.0;
    let maxDur = 0;
    notes.forEach((f, i) => {
      pluckedString(c, { freq: f, start: t + i * (p.strum || 0), duration, brightness: p.brightness || 0.5, gain: p.gain || 0.2 });
      maxDur = Math.max(maxDur, i * (p.strum || 0) + duration);
    });
    return maxDur;
  }

  function synthSopro(c, t, p) {
    const duration = p.duration || 0.8;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = p.waveform || "sawtooth";
    osc.frequency.setValueAtTime(p.freq || 440, t);
    osc.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: p.attack || 0.05, sustain: duration * 0.6, decay: duration * 0.3, peak: p.gain || 0.2 });
    osc.start(t);
    osc.stop(t + duration);
    playFilteredNoise(c, { start: t, duration: duration * 0.9, filterType: "bandpass", freq: p.breathFreq || 2000, Q: 0.6, gain: p.breathGain || 0.04 });
    return duration;
  }

  function synthAtrito(c, t, p) {
    const duration = p.duration || 0.8;
    const src = c.createBufferSource();
    src.buffer = makeNoiseBuffer(duration);
    const filter = c.createBiquadFilter();
    filter.type = p.filterType || "highpass";
    filter.frequency.setValueAtTime(p.freq || 2000, t);
    if (p.freqEnd) filter.frequency.linearRampToValueAtTime(p.freqEnd, t + duration);
    filter.Q.value = p.q || 1;
    const g = c.createGain();
    src.connect(filter);
    filter.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: p.attack || 0.05, sustain: duration * 0.5, decay: duration * 0.4, peak: p.gain || 0.16 });
    src.start(t);
    src.stop(t + duration);
    return duration;
  }

  function synthFogo(c, t, p) {
    const duration = p.duration || 1.2;
    playFilteredNoise(c, { start: t, duration, filterType: "highpass", freq: p.freq || 2500, gain: p.gain || 0.08, attack: 0.1, sustainRatio: 0.6, decayRatio: 0.3 });
    const crackles = p.crackles || 10;
    for (let i = 0; i < crackles; i++) {
      playFilteredNoise(c, {
        start: t + Math.random() * duration * 0.9,
        duration: randRange(0.02, 0.05),
        filterType: "bandpass",
        freq: randRange(1000, 4000),
        Q: randRange(2, 5),
        gain: randRange(0.05, 0.12)
      });
    }
    return duration;
  }

  function synthExplosao(c, t, p) {
    const duration = p.duration || 1.0;
    playFilteredNoise(c, { start: t, duration: duration * 0.9, filterType: "lowpass", freq: p.freq || 500, freqEnd: p.freqEnd || 150, gain: p.gain || 0.35, attack: 0.001, sustainRatio: 0.3, decayRatio: 0.6 });
    playTone(c, { freq: p.boomFreq || 60, freqEnd: (p.boomFreq || 60) * 0.5, type: "sine", start: t, duration: duration * 0.8, gain: p.boomGain || 0.4 });
    return duration;
  }

  function synthLaser(c, t, p) {
    const duration = p.duration || 0.5;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = p.waveform || "sawtooth";
    osc.frequency.setValueAtTime(p.freqStart || 1800, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, p.freqEnd || 220), t + duration);
    osc.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: t, attack: 0.005, sustain: duration * 0.4, decay: duration * 0.5, peak: p.gain || 0.18 });
    osc.start(t);
    osc.stop(t + duration);
    return duration;
  }

  // ----------------------------------------------------------------
  // Catálogo de sons — cada função recebe (c, startTime) e retorna a
  // duração total em segundos. 19 entradas legadas (síntese exclusiva,
  // sem mudança desde a v6/v7) + 161 entradas novas (v8, geradas pelas
  // famílias de síntese paramétricas acima).
  // ----------------------------------------------------------------

  const SOUND_LIBRARY = {
    chuva: {
      label: "Chuva",
      pack: "base",
      duration: 1.4,
      play(c, t) {
        // Fundo constante (chuva ao fundo).
        playFilteredNoise(c, { start: t, duration: 1.3, filterType: "highpass", freq: 3000, Q: 0.4, gain: 0.1 });
        playFilteredNoise(c, { start: t, duration: 1.3, filterType: "bandpass", freq: 6000, Q: 0.3, gain: 0.06 });
        // Gotas individuais: pequenos estalos filtrados espalhados aleatoriamente pela
        // duração, cada um com frequência/tempo levemente diferente — é isso que dá a
        // sensação de "pingos" em vez de um chiado constante e artificial.
        for (let i = 0; i < 22; i++) {
          playFilteredNoise(c, {
            start: t + Math.random() * 1.2,
            duration: randRange(0.02, 0.05),
            filterType: "highpass",
            freq: randRange(2500, 7000),
            Q: randRange(1, 2.5),
            gain: randRange(0.05, 0.14),
            attack: 0.002,
            sustainRatio: 0.2,
            decayRatio: 0.6
          });
        }
        return 1.4;
      }
    },
    vento: {
      label: "Vento",
      pack: "base",
      duration: 1.6,
      play(c, t) {
        // Duas bandas de ruído com filtros e LFOs independentes (frequências e
        // velocidades diferentes) soam bem menos mecânicas que uma única banda —
        // mais parecido com rajadas de vento reais, que nunca são uniformes.
        [
          { baseFreq: 500, lfoRate: 1.3, lfoDepth: 350, gain: 0.2 },
          { baseFreq: 900, lfoRate: 0.7, lfoDepth: 220, gain: 0.1 }
        ].forEach(({ baseFreq, lfoRate, lfoDepth, gain }) => {
          const src = c.createBufferSource();
          src.buffer = makeNoiseBuffer(1.6);
          const filter = c.createBiquadFilter();
          filter.type = "bandpass";
          filter.Q.value = 0.8;
          filter.frequency.setValueAtTime(baseFreq, t);
          const lfo = c.createOscillator();
          const lfoGain = c.createGain();
          lfo.frequency.value = lfoRate;
          lfoGain.gain.value = lfoDepth;
          lfo.connect(lfoGain);
          lfoGain.connect(filter.frequency);
          const g = c.createGain();
          src.connect(filter);
          filter.connect(g);
          g.connect(c.destination);
          envelopeGain(g, { at: t, attack: 0.2, sustain: 0.9, decay: 0.5, peak: gain });
          lfo.start(t);
          src.start(t);
          lfo.stop(t + 1.6);
          src.stop(t + 1.6);
        });
        return 1.6;
      }
    },
    tambor: {
      label: "Tambor",
      pack: "base",
      duration: 0.5,
      play(c, t) {
        playTone(c, { freq: 140, freqEnd: 55, type: "sine", start: t, duration: 0.3, gain: 0.6 });
        playTone(c, { freq: 210, freqEnd: 80, type: "triangle", start: t, duration: 0.22, gain: 0.15 });
        // Estalo do bastão + ressonância do corpo/casco do tambor.
        playFilteredNoise(c, {
          start: t,
          duration: 0.07,
          filterType: "lowpass",
          freq: 1400,
          gain: 0.32,
          attack: 0.001,
          sustainRatio: 0.15,
          decayRatio: 0.6
        });
        playFilteredNoise(c, { start: t, duration: 0.18, filterType: "bandpass", freq: 250, Q: 3, gain: 0.12 });
        return 0.5;
      }
    },
    sino: {
      label: "Sino",
      pack: "base",
      duration: 1.8,
      play(c, t) {
        // Estalo do batente no instante do toque (o "tim" inicial do metal).
        playFilteredNoise(c, {
          start: t,
          duration: 0.05,
          filterType: "highpass",
          freq: 4000,
          gain: 0.15,
          attack: 0.001,
          sustainRatio: 0.2,
          decayRatio: 0.6
        });
        // Parciais inarmônicas: sinos reais não vibram em múltiplos inteiros exatos da
        // fundamental, e um leve detune entre elas cria o "batimento"/zumbido metálico
        // característico, em vez de um acorde limpo demais.
        const partials = [1, 2.0, 2.4, 3.0, 4.2, 5.4];
        partials.forEach((mult, i) => {
          playTone(c, {
            freq: 660 * mult,
            type: "sine",
            start: t,
            duration: 1.7 - i * 0.12,
            gain: 0.2 / (i + 1),
            detune: (i % 2 === 0 ? 1 : -1) * i * 1.5
          });
        });
        return 1.8;
      }
    },
    mar: {
      label: "Mar",
      pack: "base",
      duration: 1.8,
      play(c, t) {
        const src = c.createBufferSource();
        src.buffer = makeNoiseBuffer(1.8);
        const filter = c.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 900;
        filter.Q.value = 0.6;
        const g = c.createGain();
        src.connect(filter);
        filter.connect(g);
        g.connect(c.destination);
        // "ondas" -> volume sobe e desce lentamente
        const gg = g.gain;
        gg.setValueAtTime(0.0001, t);
        gg.exponentialRampToValueAtTime(0.3, t + 0.6);
        gg.exponentialRampToValueAtTime(0.08, t + 1.1);
        gg.exponentialRampToValueAtTime(0.25, t + 1.6);
        gg.exponentialRampToValueAtTime(0.0001, t + 1.8);
        src.start(t);
        src.stop(t + 1.8);

        // "Espuma": ruído mais agudo, que só aparece nos picos das ondas.
        playFilteredNoise(c, { start: t + 0.45, duration: 0.35, filterType: "highpass", freq: 3500, Q: 0.4, gain: 0.08 });
        playFilteredNoise(c, { start: t + 1.45, duration: 0.35, filterType: "highpass", freq: 3500, Q: 0.4, gain: 0.07 });
        return 1.8;
      }
    },
    passaro: {
      label: "Pássaro",
      pack: "base",
      duration: 1.0,
      play(c, t) {
        const chirps = [0, 0.22, 0.42];
        chirps.forEach((offset, i) => {
          const start = t + offset + randRange(-0.01, 0.01);
          const baseFreq = 2200 + i * 150 + randRange(-60, 60);
          const osc = c.createOscillator();
          const g = c.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(baseFreq, start);
          osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.5, start + 0.08);
          osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.9, start + 0.16);
          // Pequeno vibrato no final do chilrear, como um pássaro de verdade (em vez
          // de um tom puro e perfeitamente estável, que soa sintético demais).
          const vibrato = c.createOscillator();
          const vibratoGain = c.createGain();
          vibrato.frequency.value = 28;
          vibratoGain.gain.value = 25;
          vibrato.connect(vibratoGain);
          vibratoGain.connect(osc.frequency);
          osc.connect(g);
          g.connect(c.destination);
          envelopeGain(g, { at: start, attack: 0.01, sustain: 0.08, decay: 0.1, peak: 0.18 });
          vibrato.start(start);
          osc.start(start);
          vibrato.stop(start + 0.2);
          osc.stop(start + 0.2);
        });
        return 1.0;
      }
    },
    trovao: {
      label: "Trovão",
      pack: "base",
      duration: 2.0,
      play(c, t) {
        // Estalo seco no instante do raio.
        playFilteredNoise(c, {
          start: t,
          duration: 0.06,
          filterType: "highpass",
          freq: 3500,
          gain: 0.2,
          attack: 0.001,
          sustainRatio: 0.2,
          decayRatio: 0.5
        });
        // Corpo grave do trovão.
        playTone(c, { freq: 70, freqEnd: 35, type: "sine", start: t, duration: 1.6, gain: 0.5 });
        playFilteredNoise(c, { start: t, duration: 1.8, filterType: "lowpass", freq: 400, freqEnd: 120, gain: 0.35 });
        // Ronco residual (o som se afastando), como um eco natural do trovão.
        playFilteredNoise(c, { start: t + 0.5, duration: 1.2, filterType: "lowpass", freq: 250, gain: 0.16 });
        playFilteredNoise(c, { start: t + 1.0, duration: 0.9, filterType: "lowpass", freq: 180, gain: 0.09 });
        return 2.0;
      }
    },
    porta: {
      label: "Porta",
      pack: "base",
      duration: 1.1,
      play(c, t) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(180, t);
        osc.frequency.linearRampToValueAtTime(230 + randRange(-8, 8), t + 0.22);
        osc.frequency.linearRampToValueAtTime(200 + randRange(-8, 8), t + 0.4);
        osc.frequency.linearRampToValueAtTime(245 + randRange(-8, 8), t + 0.58);
        osc.frequency.linearRampToValueAtTime(170, t + 0.75);
        // Filtro ressonante (bandpass com Q alto) em vez de um passa-baixa simples:
        // é isso que dá o timbre de "rangido de dobradiça", não só um zumbido grave.
        const filter = c.createBiquadFilter();
        filter.type = "bandpass";
        filter.Q.value = 4;
        filter.frequency.value = 900;
        osc.connect(filter);
        filter.connect(g);
        g.connect(c.destination);
        envelopeGain(g, { at: t, attack: 0.05, sustain: 0.5, decay: 0.3, peak: 0.16 });
        osc.start(t);
        osc.stop(t + 0.8);
        playFilteredNoise(c, { start: t, duration: 0.75, filterType: "highpass", freq: 1800, gain: 0.03 });
        // batida final (fechar a porta)
        playTone(c, { freq: 90, freqEnd: 50, type: "triangle", start: t + 0.85, duration: 0.2, gain: 0.4 });
        playFilteredNoise(c, {
          start: t + 0.85,
          duration: 0.12,
          filterType: "lowpass",
          freq: 500,
          gain: 0.25,
          attack: 0.001,
          sustainRatio: 0.2,
          decayRatio: 0.6
        });
        return 1.1;
      }
    },
    passos: {
      label: "Passos",
      pack: "base",
      duration: 1.0,
      play(c, t) {
        [0, 0.34, 0.66].forEach((offset) => {
          const start = t + offset + randRange(-0.015, 0.015);
          // Baque grave do pé tocando o chão, com pequena variação a cada passo.
          playFilteredNoise(c, {
            start,
            duration: randRange(0.1, 0.14),
            filterType: "lowpass",
            freq: randRange(400, 600),
            gain: randRange(0.26, 0.34)
          });
          // Estalo agudo do salto/sola, por cima do baque grave.
          playFilteredNoise(c, {
            start,
            duration: 0.02,
            filterType: "highpass",
            freq: 2500,
            gain: 0.08,
            attack: 0.001,
            sustainRatio: 0.2,
            decayRatio: 0.6
          });
        });
        return 1.0;
      }
    },
    carro: {
      label: "Carro",
      pack: "base",
      duration: 1.5,
      play(c, t) {
        const g = c.createGain();
        g.connect(c.destination);
        envelopeGain(g, { at: t, attack: 0.1, sustain: 1.0, decay: 0.3, peak: 0.26 });

        // Duas ondas levemente dessintonizadas simulam múltiplos cilindros do motor,
        // em vez de um único oscilador fino demais para soar como um motor de verdade.
        [0, 6].forEach((detune) => {
          const osc = c.createOscillator();
          osc.type = "sawtooth";
          osc.detune.value = detune;
          osc.frequency.setValueAtTime(90, t);
          osc.frequency.linearRampToValueAtTime(140, t + 1.2);
          const lfo = c.createOscillator();
          const lfoGain = c.createGain();
          lfo.frequency.value = 7;
          lfoGain.gain.value = 6;
          lfo.connect(lfoGain);
          lfoGain.connect(osc.frequency);
          osc.connect(g);
          lfo.start(t);
          osc.start(t);
          lfo.stop(t + 1.4);
          osc.stop(t + 1.4);
        });

        playFilteredNoise(c, { start: t, duration: 1.3, filterType: "highpass", freq: 3000, gain: 0.06 });
        return 1.5;
      }
    },

    // ---- Pacote extra: Animais ----
    cachorro: {
      label: "Cachorro",
      pack: "animais_domesticos",
      duration: 0.7,
      play(c, t) {
        [0, 0.25].forEach((offset) => {
          const start = t + offset;
          const osc = c.createOscillator();
          const g = c.createGain();
          const filter = c.createBiquadFilter();
          filter.type = "lowpass";
          filter.frequency.value = 1400;
          filter.Q.value = 1.2;
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(260, start);
          osc.frequency.exponentialRampToValueAtTime(140, start + 0.15);
          osc.connect(filter);
          filter.connect(g);
          g.connect(c.destination);
          envelopeGain(g, { at: start, attack: 0.005, sustain: 0.06, decay: 0.09, peak: 0.32 });
          osc.start(start);
          osc.stop(start + 0.18);
          // Rosnado/aspereza por cima do latido, para não soar como um "bipe" puro.
          playFilteredNoise(c, {
            start,
            duration: 0.1,
            filterType: "bandpass",
            freq: 900,
            Q: 1.5,
            gain: 0.12,
            attack: 0.002,
            sustainRatio: 0.3,
            decayRatio: 0.5
          });
        });
        return 0.7;
      }
    },
    gato: {
      label: "Gato",
      pack: "animais_domesticos",
      duration: 0.8,
      play(c, t) {
        const osc = c.createOscillator();
        const g = c.createGain();
        const filter = c.createBiquadFilter();
        filter.type = "bandpass";
        filter.Q.value = 2;
        filter.frequency.setValueAtTime(1200, t);
        osc.type = "sawtooth";
        // Contorno de altura sobe-e-desce (miado real), em vez de um único glissando reto.
        osc.frequency.setValueAtTime(400, t);
        osc.frequency.exponentialRampToValueAtTime(850, t + 0.22);
        osc.frequency.exponentialRampToValueAtTime(600, t + 0.5);
        const vibrato = c.createOscillator();
        const vibratoGain = c.createGain();
        vibrato.frequency.value = 7;
        vibratoGain.gain.value = 25;
        vibrato.connect(vibratoGain);
        vibratoGain.connect(osc.frequency);
        osc.connect(filter);
        filter.connect(g);
        g.connect(c.destination);
        envelopeGain(g, { at: t, attack: 0.06, sustain: 0.3, decay: 0.25, peak: 0.2 });
        vibrato.start(t);
        osc.start(t);
        vibrato.stop(t + 0.55);
        osc.stop(t + 0.55);
        return 0.8;
      }
    },
    galo: {
      label: "Galo",
      pack: "animais_domesticos",
      duration: 1.0,
      play(c, t) {
        // Aproximação de "cocoricó": quatro sílabas com contornos de altura diferentes,
        // em vez de dois bipes simétricos.
        const syllables = [
          { start: 0, freq: 500, freqEnd: 950, duration: 0.16, gain: 0.14 },
          { start: 0.18, freq: 850, freqEnd: 650, duration: 0.1, gain: 0.11 },
          { start: 0.3, freq: 750, freqEnd: 1300, duration: 0.22, gain: 0.13 },
          { start: 0.56, freq: 1200, freqEnd: 350, duration: 0.42, gain: 0.13 }
        ];
        syllables.forEach((s) => {
          playTone(c, { freq: s.freq, freqEnd: s.freqEnd, type: "square", start: t + s.start, duration: s.duration, gain: s.gain });
          playFilteredNoise(c, {
            start: t + s.start,
            duration: s.duration,
            filterType: "bandpass",
            freq: (s.freq + s.freqEnd) / 2,
            Q: 1.5,
            gain: s.gain * 0.4
          });
        });
        return 1.0;
      }
    },

    // ---- Pacote extra: Instrumentos ----
    piano: {
      label: "Piano",
      pack: "instrumentos",
      duration: 1.2,
      play(c, t) {
        // Estalo do martelo tocando a corda, no instante do ataque.
        playFilteredNoise(c, {
          start: t,
          duration: 0.02,
          filterType: "highpass",
          freq: 4500,
          gain: 0.06,
          attack: 0.001,
          sustainRatio: 0.2,
          decayRatio: 0.5
        });
        // Corda dedilhada por síntese física (Karplus-Strong) — decaída natural, bem
        // mais parecida com um piano de verdade do que um oscilador com envelope.
        pluckedString(c, { freq: 523.25, start: t, duration: 1.15, brightness: 0.55, gain: 0.3 });
        pluckedString(c, { freq: 1046.5, start: t, duration: 0.7, brightness: 0.4, gain: 0.08 });
        return 1.2;
      }
    },
    flauta: {
      label: "Flauta",
      pack: "instrumentos",
      duration: 1.0,
      play(c, t) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(784, t);
        const vibrato = c.createOscillator();
        const vibratoGain = c.createGain();
        vibrato.frequency.value = 5;
        vibratoGain.gain.value = 6;
        vibrato.connect(vibratoGain);
        vibratoGain.connect(osc.frequency);
        osc.connect(g);
        g.connect(c.destination);
        envelopeGain(g, { at: t, attack: 0.08, sustain: 0.6, decay: 0.3, peak: 0.2 });
        vibrato.start(t);
        osc.start(t);
        vibrato.stop(t + 0.95);
        osc.stop(t + 0.95);
        // Ar soprado (característico da flauta): ruído filtrado suave, junto com a nota.
        playFilteredNoise(c, { start: t, duration: 0.9, filterType: "bandpass", freq: 2200, Q: 0.6, gain: 0.04 });
        return 1.0;
      }
    },
    violao: {
      label: "Violão",
      pack: "instrumentos",
      duration: 1.1,
      play(c, t) {
        // Três cordas dedilhadas por síntese física (Karplus-Strong), levemente
        // escalonadas no tempo, como um dedilhado/strum real.
        [392, 493.88, 587.33].forEach((f, i) => {
          pluckedString(c, { freq: f, start: t + i * 0.03, duration: 1.0, brightness: 0.5, gain: 0.16 });
        });
        return 1.1;
      }
    },

    // ---- Pacote extra: Trânsito ----
    buzina: {
      label: "Buzina",
      pack: "ambiente_urbano",
      duration: 0.6,
      play(c, t) {
        // Distorção clássica no sinal: dá o timbre áspero/metálico de buzina de
        // verdade, em vez de dois tons quadrados limpos demais.
        const shaper = c.createWaveShaper();
        shaper.curve = makeDistortionCurve(14);
        shaper.oversample = "2x";
        const g = c.createGain();
        shaper.connect(g);
        g.connect(c.destination);
        envelopeGain(g, { at: t, attack: 0.01, sustain: 0.4, decay: 0.15, peak: 0.14 });
        [400, 476].forEach((freq) => {
          const osc = c.createOscillator();
          osc.type = "square";
          osc.frequency.setValueAtTime(freq, t);
          osc.connect(shaper);
          osc.start(t);
          osc.stop(t + 0.5);
        });
        return 0.6;
      }
    },
    sirene: {
      label: "Sirene",
      pack: "ambiente_urbano",
      duration: 1.4,
      play(c, t) {
        const g = c.createGain();
        g.connect(c.destination);
        envelopeGain(g, { at: t, attack: 0.05, sustain: 1.2, decay: 0.15, peak: 0.18 });
        // Duas ondas quase unísonas (leve detune) dão corpo/espessura ao som,
        // em vez de um tom puro e fino demais.
        [0, 5].forEach((detune) => {
          const osc = c.createOscillator();
          osc.type = "sine";
          osc.detune.value = detune;
          osc.frequency.setValueAtTime(500, t);
          osc.frequency.linearRampToValueAtTime(900, t + 0.35);
          osc.frequency.linearRampToValueAtTime(500, t + 0.7);
          osc.frequency.linearRampToValueAtTime(900, t + 1.05);
          osc.frequency.linearRampToValueAtTime(500, t + 1.4);
          osc.connect(g);
          osc.start(t);
          osc.stop(t + 1.4);
        });
        return 1.4;
      }
    },
    moto: {
      label: "Moto",
      pack: "veiculos_terrestres",
      duration: 1.0,
      play(c, t) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(160, t);
        osc.frequency.linearRampToValueAtTime(260, t + 0.9);

        // "Tremolo" de amplitude simula as explosões do motor 2 tempos (put-put-put):
        // um nó de ganho dedicado oscila entre ~0,6 e 1,0 (nunca fica negativo) antes
        // do envelope principal, multiplicando o volume periodicamente.
        const tremolo = c.createGain();
        tremolo.gain.setValueAtTime(0.8, t);
        const putPut = c.createOscillator();
        const putPutGain = c.createGain();
        putPut.type = "square";
        putPut.frequency.setValueAtTime(35, t);
        putPut.frequency.linearRampToValueAtTime(55, t + 0.9);
        putPutGain.gain.value = 0.2;
        putPut.connect(putPutGain);
        putPutGain.connect(tremolo.gain);

        osc.connect(tremolo);
        tremolo.connect(g);
        g.connect(c.destination);
        envelopeGain(g, { at: t, attack: 0.05, sustain: 0.7, decay: 0.25, peak: 0.2 });
        putPut.start(t);
        osc.start(t);
        putPut.stop(t + 1.0);
        osc.stop(t + 1.0);
        playFilteredNoise(c, { start: t, duration: 0.9, filterType: "highpass", freq: 3500, gain: 0.05 });
        return 1.0;
      }
    },

  fogueira: {
    label: "Fogueira",
    pack: "base",
    duration: 1.365,
    play(c, t) {
      return synthFogo(c, t, { freq: 2913.76, gain: 0.104, crackles: 6, duration: 1.365 });
    }
  },
  torneira: {
    label: "Torneira",
    pack: "base",
    duration: 1.119,
    play(c, t) {
      return synthAgua(c, t, { freq: 1319.58, gain: 0.232, duration: 1.119, bubbles: 0 });
    }
  },
  relogio: {
    label: "Relógio",
    pack: "base",
    duration: 0.304,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1741.08, q: 2.657, gain: 0.212, hitDuration: 0.101, hits: 2, spacing: 0.103, jitter: 0.01, metallic: true, tone: 2955.2, toneGain: 0.12, filterType: "lowpass", duration: 0.304 });
    }
  },
  telefone: {
    label: "Telefone",
    pack: "base",
    duration: 1.006,
    play(c, t) {
      return synthEletronico(c, t, { freq: 263.02, freqEnd: 154.83, gain: 0.154, duration: 1.006, waveform: "square", beepFreq: 1416.73, beepGain: 0.18, noise: true, noiseFreq: 3000, noiseGain: 0.05 });
    }
  },
  campainha: {
    label: "Campainha",
    pack: "base",
    duration: 0.741,
    play(c, t) {
      return synthSinoFam(c, t, { freq: 955.61, gain: 0.226, duration: 0.741 });
    }
  },
  sussurro: {
    label: "Sussurro",
    pack: "base",
    duration: 0.535,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 257.86, freqEnd: 206.04, noiseRatio: 0.215, formantFreq: 1357.18, gain: 0.161, duration: 0.535, waveform: "sawtooth" });
    }
  },
  vidro: {
    label: "Vidro",
    pack: "base",
    duration: 0.367,
    play(c, t) {
      return synthImpacto(c, t, { freq: 606.72, q: 2.071, gain: 0.203, hitDuration: 0.077, hits: 2, spacing: 0.19, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.367 });
    }
  },
  tesoura: {
    label: "Tesoura",
    pack: "base",
    duration: 0.346,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1073.89, q: 2.352, gain: 0.35, hitDuration: 0.132, hits: 2, spacing: 0.114, jitter: 0.01, metallic: false, filterType: "lowpass", duration: 0.346 });
    }
  },
  moeda: {
    label: "Moeda",
    pack: "base",
    duration: 0.162,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1171.53, q: 2.567, gain: 0.266, hitDuration: 0.062, hits: 1, spacing: 0.111, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.162 });
    }
  },
  papel: {
    label: "Papel",
    pack: "base",
    duration: 0.719,
    play(c, t) {
      return synthAtrito(c, t, { freq: 1749.75, freqEnd: 1453.1, gain: 0.114, duration: 0.719, filterType: "bandpass" });
    }
  },
  bicicleta: {
    label: "Bicicleta",
    pack: "veiculos_terrestres",
    duration: 0.9,
    play(c, t) {
      return synthAtrito(c, t, { freq: 3200, freqEnd: 2600, filterType: "bandpass", q: 3, gain: 0.14, duration: 0.9, attack: 0.05 });
    }
  },
  caminhonete: {
    label: "Caminhonete",
    pack: "veiculos_terrestres",
    duration: 1.1,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 70, freqEnd: 110, cylinders: [0, 7], waveform: "sawtooth", rpmMod: 8, rpmModDepth: 6, exhaustFreq: 2800, exhaustGain: 0.07, gain: 0.26, duration: 1.1, attack: 0.08 });
    }
  },
  caminhao: {
    label: "Caminhão",
    pack: "veiculos_terrestres",
    duration: 0.908,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 55.43, freqEnd: 100.05, waveform: "sawtooth", rpmMod: 7.53, rpmModDepth: 6.43, exhaustFreq: 1828.76, exhaustGain: 0.074, gain: 0.211, duration: 0.908, cylinders: [0, 7] });
    }
  },
  trator: {
    label: "Trator",
    pack: "veiculos_terrestres",
    duration: 0.832,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 75.01, freqEnd: 118.44, waveform: "square", rpmMod: 5.72, rpmModDepth: 5.16, exhaustFreq: 1979.09, exhaustGain: 0.048, gain: 0.293, duration: 0.832, cylinders: [0, 5] });
    }
  },
  onibus: {
    label: "Ônibus",
    pack: "veiculos_terrestres",
    duration: 1.09,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 72.38, freqEnd: 103.36, waveform: "sawtooth", rpmMod: 5.32, rpmModDepth: 9.93, exhaustFreq: 1568.5, exhaustGain: 0.109, gain: 0.235, duration: 1.09, cylinders: [0, 7] });
    }
  },
  trem: {
    label: "Trem",
    pack: "veiculos_terrestres",
    duration: 1.198,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 113.91, freqEnd: 168.25, waveform: "sawtooth", rpmMod: 16.89, rpmModDepth: 9.82, exhaustFreq: 2916.9, exhaustGain: 0.099, gain: 0.216, duration: 1.198, cylinders: [0, 7] });
    }
  },
  ambulancia: {
    label: "Ambulância",
    pack: "veiculos_terrestres",
    duration: 1.151,
    play(c, t) {
      return synthSireneFam(c, t, { freqLow: 540.77, freqHigh: 821.48, sweeps: 4, gain: 0.175, duration: 1.151 });
    }
  },
  patinete: {
    label: "Patinete",
    pack: "veiculos_terrestres",
    duration: 1.053,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 83.01, freqEnd: 139.95, waveform: "square", rpmMod: 4.94, rpmModDepth: 6.24, exhaustFreq: 1877.08, exhaustGain: 0.053, gain: 0.249, duration: 1.053, cylinders: [0, 7] });
    }
  },
  carroca: {
    label: "Carroça",
    pack: "veiculos_terrestres",
    duration: 0.617,
    play(c, t) {
      return synthAtrito(c, t, { freq: 2146.17, freqEnd: 1913.2, gain: 0.168, duration: 0.617, filterType: "bandpass" });
    }
  },
  helicoptero: {
    label: "Helicóptero",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.3,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 40, freqEnd: 48, cylinders: [0], waveform: "square", rpmMod: 14, rpmModDepth: 10, exhaust: true, exhaustFreq: 2200, exhaustGain: 0.1, gain: 0.32, duration: 1.3, attack: 0.05 });
    }
  },
  aviao: {
    label: "Avião",
    pack: "veiculos_aereos_aquaticos",
    duration: 0.859,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 107.94, freqEnd: 147.55, waveform: "square", rpmMod: 9.68, rpmModDepth: 7.44, exhaustFreq: 2339.15, exhaustGain: 0.089, gain: 0.287, duration: 0.859, cylinders: [0, 7] });
    }
  },
  foguete: {
    label: "Foguete",
    pack: "veiculos_aereos_aquaticos",
    duration: 0.939,
    play(c, t) {
      return synthExplosao(c, t, { freq: 438.1, freqEnd: 131.4, boomFreq: 72.2, gain: 0.382, duration: 0.939 });
    }
  },
  barco: {
    label: "Barco",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.165,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 86.95, freqEnd: 150.86, waveform: "square", rpmMod: 8.8, rpmModDepth: 9.57, exhaustFreq: 1527.34, exhaustGain: 0.117, gain: 0.233, duration: 1.165, cylinders: [0, 6] });
    }
  },
  navio: {
    label: "Navio",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.438,
    play(c, t) {
      return synthSireneFam(c, t, { freqLow: 536.05, freqHigh: 998.6, sweeps: 4, gain: 0.183, duration: 1.438 });
    }
  },
  submarino: {
    label: "Submarino",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.201,
    play(c, t) {
      return synthSireneFam(c, t, { freqLow: 535.08, freqHigh: 817.05, sweeps: 3, gain: 0.156, duration: 1.201 });
    }
  },
  jetski: {
    label: "Jet ski",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.063,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 73.17, freqEnd: 144.8, waveform: "square", rpmMod: 16.18, rpmModDepth: 9.96, exhaustFreq: 2652.34, exhaustGain: 0.121, gain: 0.234, duration: 1.063, cylinders: [0, 5] });
    }
  },
  veleiro: {
    label: "Veleiro",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.342,
    play(c, t) {
      return synthVentoFam(c, t, { bands: [{ baseFreq: 734.37, lfoRate: 5.085, lfoDepth: 208.94, gain: 0.122 }, { baseFreq: 1248.4, lfoRate: 0.626, lfoDepth: 178.206, gain: 0.0775 }], q: 1.273, duration: 1.342 });
    }
  },
  drone: {
    label: "Drone",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.25,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 81.02, freqEnd: 150.45, waveform: "square", rpmMod: 3.93, rpmModDepth: 6.64, exhaustFreq: 1351.75, exhaustGain: 0.084, gain: 0.207, duration: 1.25, cylinders: [0, 6] });
    }
  },
  balao: {
    label: "Balão",
    pack: "veiculos_aereos_aquaticos",
    duration: 1.284,
    play(c, t) {
      return synthFogo(c, t, { freq: 3168.52, gain: 0.076, crackles: 15, duration: 1.284 });
    }
  },
  motosserra: {
    label: "Motosserra",
    pack: "maquinas_ferramentas",
    duration: 1.1,
    play(c, t) {
      return synthMotor(c, t, { freq: 180, waveform: "square", vibRate: 90, vibDepth: 60, noiseFreq: 2000, noiseGain: 0.16, gain: 0.26, duration: 1.1 });
    }
  },
  retroescavadeira: {
    label: "Retroescavadeira",
    pack: "maquinas_ferramentas",
    duration: 1.3,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 55, freqEnd: 75, cylinders: [0, 8], waveform: "sawtooth", rpmMod: 5, rpmModDepth: 8, exhaustFreq: 1500, exhaustGain: 0.12, gain: 0.3, duration: 1.3, attack: 0.1 });
    }
  },
  furadeira: {
    label: "Furadeira",
    pack: "maquinas_ferramentas",
    duration: 0.781,
    play(c, t) {
      return synthFerramenta(c, t, { freq: 334.37, vibRate: 74.85, vibDepth: 37.96, noiseFreq: 2894.68, noiseGain: 0.12, gain: 0.224, duration: 0.781, waveform: "sawtooth" });
    }
  },
  britadeira: {
    label: "Britadeira",
    pack: "maquinas_ferramentas",
    duration: 1.052,
    play(c, t) {
      return synthFerramenta(c, t, { freq: 363.71, vibRate: 63.55, vibDepth: 31.35, noiseFreq: 2943.89, noiseGain: 0.127, gain: 0.198, duration: 1.052, waveform: "square" });
    }
  },
  serra: {
    label: "Serra elétrica",
    pack: "maquinas_ferramentas",
    duration: 0.837,
    play(c, t) {
      return synthFerramenta(c, t, { freq: 188.64, vibRate: 61.28, vibDepth: 16.16, noiseFreq: 1938.72, noiseGain: 0.153, gain: 0.252, duration: 0.837, waveform: "sawtooth" });
    }
  },
  guindaste: {
    label: "Guindaste",
    pack: "maquinas_ferramentas",
    duration: 1.085,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 103.08, freqEnd: 204.51, waveform: "square", rpmMod: 16.78, rpmModDepth: 5.98, exhaustFreq: 1235.27, exhaustGain: 0.114, gain: 0.287, duration: 1.085, cylinders: [0, 6] });
    }
  },
  compressor: {
    label: "Compressor",
    pack: "maquinas_ferramentas",
    duration: 1.019,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 114.65, freqEnd: 160.62, waveform: "sawtooth", rpmMod: 10.62, rpmModDepth: 7.52, exhaustFreq: 3041.09, exhaustGain: 0.128, gain: 0.202, duration: 1.019, cylinders: [0, 5] });
    }
  },
  marreta: {
    label: "Marreta",
    pack: "maquinas_ferramentas",
    duration: 0.186,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1796.71, q: 0.953, gain: 0.266, hitDuration: 0.086, hits: 1, spacing: 0.097, jitter: 0.01, metallic: true, tone: 3021.9, toneGain: 0.12, filterType: "lowpass", duration: 0.186 });
    }
  },
  parafusadeira: {
    label: "Parafusadeira",
    pack: "maquinas_ferramentas",
    duration: 1.195,
    play(c, t) {
      return synthFerramenta(c, t, { freq: 367.04, vibRate: 55.79, vibDepth: 30.89, noiseFreq: 2932.33, noiseGain: 0.146, gain: 0.189, duration: 1.195, waveform: "sawtooth" });
    }
  },
  esmeril: {
    label: "Esmeril",
    pack: "maquinas_ferramentas",
    duration: 1.064,
    play(c, t) {
      return synthFerramenta(c, t, { freq: 144.89, vibRate: 63.3, vibDepth: 39.19, noiseFreq: 2454.74, noiseGain: 0.116, gain: 0.229, duration: 1.064, waveform: "square" });
    }
  },
  liquidificador: {
    label: "Liquidificador",
    pack: "eletrodomesticos",
    duration: 1.1,
    play(c, t) {
      return synthEletronico(c, t, { freq: 260, freqEnd: 520, waveform: "sawtooth", noise: true, noiseFreq: 3500, noiseGain: 0.08, gain: 0.22, duration: 1.1, attack: 0.03 });
    }
  },
  ventilador: {
    label: "Ventilador",
    pack: "eletrodomesticos",
    duration: 1.2,
    play(c, t) {
      return synthVentoFam(c, t, { bands: [{ baseFreq: 700, lfoRate: 6, lfoDepth: 60, gain: 0.16 }, { baseFreq: 1400, lfoRate: 6, lfoDepth: 40, gain: 0.06 }], q: 2.2, duration: 1.2, attack: 0.15 });
    }
  },
  aspirador: {
    label: "Aspirador de pó",
    pack: "eletrodomesticos",
    duration: 1.043,
    play(c, t) {
      return synthEletronico(c, t, { freq: 232.77, freqEnd: 335.32, gain: 0.155, duration: 1.043, waveform: "square", beepFreq: 1217.4, beepGain: 0.18, noise: true, noiseFreq: 3000, noiseGain: 0.05 });
    }
  },
  geladeira: {
    label: "Geladeira",
    pack: "eletrodomesticos",
    duration: 0.773,
    play(c, t) {
      return synthEletronico(c, t, { freq: 372.32, freqEnd: 694.78, gain: 0.193, duration: 0.773, waveform: "square", beepFreq: 733.99, beepGain: 0.18, noise: true, noiseFreq: 3000, noiseGain: 0.05 });
    }
  },
  microondas: {
    label: "Micro-ondas",
    pack: "eletrodomesticos",
    duration: 0.686,
    play(c, t) {
      return synthEletronico(c, t, { freq: 190.89, freqEnd: 154.9, gain: 0.192, duration: 0.686, waveform: "square", noise: false });
    }
  },
  secador: {
    label: "Secador de cabelo",
    pack: "eletrodomesticos",
    duration: 0.96,
    play(c, t) {
      return synthEletronico(c, t, { freq: 374.6, freqEnd: 401.98, gain: 0.189, duration: 0.96, waveform: "sawtooth", noise: false });
    }
  },
  lavadora: {
    label: "Máquina de lavar",
    pack: "eletrodomesticos",
    duration: 0.64,
    play(c, t) {
      return synthEletronico(c, t, { freq: 478.04, freqEnd: 419.73, gain: 0.148, duration: 0.64, waveform: "square", beepFreq: 1359.23, beepGain: 0.18, noise: false });
    }
  },
  batedeira: {
    label: "Batedeira",
    pack: "eletrodomesticos",
    duration: 0.713,
    play(c, t) {
      return synthEletronico(c, t, { freq: 328.66, freqEnd: 496.29, gain: 0.202, duration: 0.713, waveform: "sawtooth", beepFreq: 1211.03, beepGain: 0.18, noise: true, noiseFreq: 3000, noiseGain: 0.05 });
    }
  },
  exaustor: {
    label: "Exaustor",
    pack: "eletrodomesticos",
    duration: 1.323,
    play(c, t) {
      return synthVentoFam(c, t, { bands: [{ baseFreq: 478.58, lfoRate: 1.54, lfoDepth: 152.72, gain: 0.214 }, { baseFreq: 813.6, lfoRate: 1.147, lfoDepth: 41.382, gain: 0.0455 }], q: 1.984, duration: 1.323 });
    }
  },
  ferro: {
    label: "Ferro de passar",
    pack: "eletrodomesticos",
    duration: 1.077,
    play(c, t) {
      return synthVapor(c, t, { freq: 4303.65, gain: 0.169, duration: 1.077, whistleFreq: 1347.96, whistleGain: 0.1, whistleDelay: 0.27 });
    }
  },
  violoncelo: {
    label: "Violoncelo",
    pack: "instrumentos",
    duration: 1.6,
    play(c, t) {
      return synthCorda(c, t, { notes: [98.0, 130.8], duration: 1.6, brightness: 0.35, gain: 0.22, strum: 0.04 });
    }
  },
  bateria: {
    label: "Bateria",
    pack: "instrumentos",
    duration: 0.22,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2071.82, q: 1.156, gain: 0.279, hitDuration: 0.12, hits: 1, spacing: 0.094, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.22 });
    }
  },
  trompete: {
    label: "Trompete",
    pack: "instrumentos",
    duration: 0.63,
    play(c, t) {
      return synthSopro(c, t, { freq: 331.58, gain: 0.233, duration: 0.63, breathGain: 0.051, waveform: "sawtooth" });
    }
  },
  saxofone: {
    label: "Saxofone",
    pack: "instrumentos",
    duration: 0.864,
    play(c, t) {
      return synthSopro(c, t, { freq: 311.27, gain: 0.23, duration: 0.864, breathGain: 0.021, waveform: "sawtooth" });
    }
  },
  harpa: {
    label: "Harpa",
    pack: "instrumentos",
    duration: 1.394,
    play(c, t) {
      return synthCorda(c, t, { notes: [410.0, 512.5], gain: 0.232, duration: 1.394, strum: 0.04, brightness: 0.5 });
    }
  },
  acordeon: {
    label: "Acordeon",
    pack: "instrumentos",
    duration: 0.868,
    play(c, t) {
      return synthSopro(c, t, { freq: 896.52, gain: 0.238, duration: 0.868, breathGain: 0.034, waveform: "sawtooth" });
    }
  },
  gaita: {
    label: "Gaita",
    pack: "instrumentos",
    duration: 0.781,
    play(c, t) {
      return synthSopro(c, t, { freq: 577.28, gain: 0.205, duration: 0.781, breathGain: 0.052, waveform: "square" });
    }
  },
  vaca: {
    label: "Vaca",
    pack: "animais_domesticos",
    duration: 0.539,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 494.17, duration: 0.539, contour: [[0.22, 929.64], [0.49, 380.11]], filterFreq: 710.08, gain: 0.218, vibrato: 1.03, growl: true, growlGain: 0.136, growlFreq: 426.0, waveform: "square" });
    }
  },
  cavalo: {
    label: "Cavalo",
    pack: "animais_domesticos",
    duration: 0.55,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 104.92, duration: 0.55, contour: [[0.22, 484.76], [0.5, 458.6]], filterFreq: 849.46, gain: 0.202, vibrato: 7.22, growl: true, growlGain: 0.091, growlFreq: 509.7, waveform: "sawtooth" });
    }
  },
  porco: {
    label: "Porco",
    pack: "animais_domesticos",
    duration: 0.707,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 373.65, duration: 0.707, contour: [[0.28, 486.84], [0.64, 109.74]], filterFreq: 1228.28, gain: 0.199, vibrato: 9.64, growl: true, growlGain: 0.051, growlFreq: 737.0, waveform: "square" });
    }
  },
  marreco: {
    label: "Pato (marreco)",
    pack: "animais_domesticos",
    duration: 0.473,
    play(c, t) {
      return synthAnimalAve(c, t, { chirps: [0.0, 0.18], baseFreq: 2777.49, chirpDur: 0.077, gain: 0.164, duration: 0.473 });
    }
  },
  ovelha: {
    label: "Ovelha",
    pack: "animais_domesticos",
    duration: 0.725,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 206.18, duration: 0.725, contour: [[0.29, 488.07], [0.65, 154.91]], filterFreq: 1265.31, gain: 0.183, vibrato: 5.95, growl: true, growlGain: 0.126, growlFreq: 759.2, waveform: "sawtooth" });
    }
  },
  coelho: {
    label: "Coelho",
    pack: "animais_domesticos",
    duration: 0.869,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 476.51, duration: 0.869, contour: [[0.35, 482.42], [0.78, 418.53]], filterFreq: 835.17, gain: 0.24, vibrato: 4.1, growl: true, growlGain: 0.06, growlFreq: 501.1, waveform: "sawtooth" });
    }
  },
  papagaio: {
    label: "Papagaio",
    pack: "animais_domesticos",
    duration: 0.532,
    play(c, t) {
      return synthAnimalAve(c, t, { chirps: [0.0, 0.18], baseFreq: 2752.84, chirpDur: 0.101, gain: 0.142, duration: 0.532 });
    }
  },
  jaguatirica: {
    label: "Jaguatirica",
    pack: "animais_selvagens",
    duration: 0.6,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 500, contour: [[0.15, 900], [0.35, 400]], waveform: "sawtooth", filterFreq: 1400, vibrato: 6, vibratoDepth: 30, growl: true, growlFreq: 800, gain: 0.22, duration: 0.6 });
    }
  },
  elefante: {
    label: "Elefante",
    pack: "animais_selvagens",
    duration: 1.1,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 110, contour: [[0.3, 500], [0.9, 90]], waveform: "sawtooth", filterFreq: 900, growl: true, growlFreq: 200, growlGain: 0.18, gain: 0.3, duration: 1.1, attack: 0.02 });
    }
  },
  leao: {
    label: "Leão",
    pack: "animais_selvagens",
    duration: 0.762,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 461.98, duration: 0.762, contour: [[0.3, 972.72], [0.69, 408.26]], filterFreq: 1308.11, gain: 0.283, vibrato: 9.68, growl: true, growlGain: 0.149, growlFreq: 784.9, waveform: "square" });
    }
  },
  macaco: {
    label: "Macaco",
    pack: "animais_selvagens",
    duration: 0.581,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 284.49, duration: 0.581, contour: [[0.23, 591.69], [0.52, 184.31]], filterFreq: 675.28, gain: 0.265, vibrato: 0.16, growl: true, growlGain: 0.057, growlFreq: 405.2, waveform: "square" });
    }
  },
  lobo: {
    label: "Lobo",
    pack: "animais_selvagens",
    duration: 0.86,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 199.17, duration: 0.86, contour: [[0.34, 306.77], [0.77, 410.47]], filterFreq: 568.4, gain: 0.224, vibrato: 8.11, growl: true, growlGain: 0.114, growlFreq: 341.0, waveform: "square" });
    }
  },
  coruja: {
    label: "Coruja",
    pack: "animais_selvagens",
    duration: 0.677,
    play(c, t) {
      return synthAnimalAve(c, t, { chirps: [0.0, 0.18, 0.36], baseFreq: 2766.91, chirpDur: 0.087, gain: 0.169, duration: 0.677 });
    }
  },
  naja: {
    label: "Cobra (naja)",
    pack: "animais_selvagens",
    duration: 0.789,
    play(c, t) {
      return synthAtrito(c, t, { freq: 2050.41, freqEnd: 1607.0, gain: 0.182, duration: 0.789, filterType: "highpass" });
    }
  },
  urso: {
    label: "Urso",
    pack: "animais_selvagens",
    duration: 0.788,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 399.05, duration: 0.788, contour: [[0.32, 487.85], [0.71, 489.39]], filterFreq: 990.8, gain: 0.189, vibrato: 0.64, growl: true, growlGain: 0.156, growlFreq: 594.5, waveform: "sawtooth" });
    }
  },
  girafa: {
    label: "Girafa",
    pack: "animais_selvagens",
    duration: 0.668,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 309.59, duration: 0.668, contour: [[0.27, 820.07], [0.6, 378.8]], filterFreq: 1165.84, gain: 0.276, vibrato: 3.69, growl: true, growlGain: 0.159, growlFreq: 699.5, waveform: "square" });
    }
  },
  hiena: {
    label: "Hiena",
    pack: "animais_selvagens",
    duration: 0.618,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 454.24, duration: 0.618, contour: [[0.25, 1084.67], [0.56, 354.9]], filterFreq: 506.34, gain: 0.284, vibrato: 5.24, growl: true, growlGain: 0.134, growlFreq: 303.8, waveform: "sawtooth" });
    }
  },
  cigarra: {
    label: "Cigarra",
    pack: "aves_insetos",
    duration: 0.55,
    play(c, t) {
      return synthInseto(c, t, { freq: 186.36, freqEnd: 328.06, wingRate: 87.74, wingDepth: 22.72, gain: 0.173, duration: 0.55 });
    }
  },
  grilo: {
    label: "Grilo",
    pack: "aves_insetos",
    duration: 0.501,
    play(c, t) {
      return synthInseto(c, t, { freq: 339.07, freqEnd: 354.46, wingRate: 242.67, wingDepth: 23.66, gain: 0.145, duration: 0.501 });
    }
  },
  abelha: {
    label: "Abelha",
    pack: "aves_insetos",
    duration: 0.648,
    play(c, t) {
      return synthInseto(c, t, { freq: 267.13, freqEnd: 336.38, wingRate: 162.35, wingDepth: 48.0, gain: 0.17, duration: 0.648 });
    }
  },
  mosquito: {
    label: "Mosquito",
    pack: "aves_insetos",
    duration: 0.813,
    play(c, t) {
      return synthInseto(c, t, { freq: 249.97, freqEnd: 159.01, wingRate: 217.66, wingDepth: 45.48, gain: 0.158, duration: 0.813 });
    }
  },
  colibri: {
    label: "Colibri",
    pack: "aves_insetos",
    duration: 0.697,
    play(c, t) {
      return synthAnimalAve(c, t, { chirps: [0.0, 0.18, 0.36], baseFreq: 2568.5, chirpDur: 0.095, gain: 0.168, duration: 0.697 });
    }
  },
  pomba: {
    label: "Pomba",
    pack: "aves_insetos",
    duration: 0.608,
    play(c, t) {
      return synthAnimalAve(c, t, { chirps: [0.0, 0.18], baseFreq: 2248.34, chirpDur: 0.131, gain: 0.185, duration: 0.608 });
    }
  },
  andorinha: {
    label: "Andorinha",
    pack: "aves_insetos",
    duration: 0.78,
    play(c, t) {
      return synthAnimalAve(c, t, { chirps: [0.0, 0.18, 0.36], baseFreq: 1927.58, chirpDur: 0.128, gain: 0.156, duration: 0.78 });
    }
  },
  mosca: {
    label: "Mosca",
    pack: "aves_insetos",
    duration: 0.679,
    play(c, t) {
      return synthInseto(c, t, { freq: 263.81, freqEnd: 186.26, wingRate: 134.84, wingDepth: 54.4, gain: 0.113, duration: 0.679 });
    }
  },
  vespa: {
    label: "Vespa",
    pack: "aves_insetos",
    duration: 0.894,
    play(c, t) {
      return synthInseto(c, t, { freq: 198.66, freqEnd: 468.29, wingRate: 74.86, wingDepth: 46.22, gain: 0.162, duration: 0.894 });
    }
  },
  gaivota: {
    label: "Gaivota",
    pack: "aves_insetos",
    duration: 0.78,
    play(c, t) {
      return synthAnimalAve(c, t, { chirps: [0.0, 0.18, 0.36], baseFreq: 2683.74, chirpDur: 0.128, gain: 0.141, duration: 0.78 });
    }
  },
  canteiro: {
    label: "Obra em construção",
    pack: "ambiente_urbano",
    duration: 0.923,
    play(c, t) {
      return synthFerramenta(c, t, { freq: 264.74, vibRate: 32.15, vibDepth: 31.02, noiseFreq: 2942.22, noiseGain: 0.092, gain: 0.181, duration: 0.923, waveform: "sawtooth" });
    }
  },
  multidao: {
    label: "Multidão",
    pack: "ambiente_urbano",
    duration: 0.365,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 245.48, freqEnd: 275.87, noiseRatio: 0.699, formantFreq: 864.28, gain: 0.217, duration: 0.365, waveform: "sawtooth" });
    }
  },
  megafone: {
    label: "Megafone",
    pack: "ambiente_urbano",
    duration: 0.625,
    play(c, t) {
      return synthEletronico(c, t, { freq: 252.1, freqEnd: 597.05, gain: 0.158, duration: 0.625, waveform: "sawtooth", noise: true, noiseFreq: 3000, noiseGain: 0.05 });
    }
  },
  transito: {
    label: "Trânsito",
    pack: "ambiente_urbano",
    duration: 1.085,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 70.47, freqEnd: 120.15, waveform: "sawtooth", rpmMod: 5.97, rpmModDepth: 6.11, exhaustFreq: 3123.65, exhaustGain: 0.087, gain: 0.287, duration: 1.085, cylinders: [0, 7] });
    }
  },
  metro: {
    label: "Metrô",
    pack: "ambiente_urbano",
    duration: 1.076,
    play(c, t) {
      return synthMotor(c, t, { freqStart: 113.82, freqEnd: 176.65, waveform: "square", rpmMod: 9.17, rpmModDepth: 6.56, exhaustFreq: 1677.78, exhaustGain: 0.084, gain: 0.268, duration: 1.076, cylinders: [0, 5] });
    }
  },
  catraca: {
    label: "Catraca",
    pack: "ambiente_urbano",
    duration: 0.186,
    play(c, t) {
      return synthImpacto(c, t, { freq: 971.07, q: 1.758, gain: 0.213, hitDuration: 0.086, hits: 1, spacing: 0.161, jitter: 0.01, metallic: true, tone: 2441.3, toneGain: 0.12, filterType: "bandpass", duration: 0.186 });
    }
  },
  fogos: {
    label: "Fogos de artifício",
    pack: "ambiente_urbano",
    duration: 1.076,
    play(c, t) {
      return synthExplosao(c, t, { freq: 437.86, freqEnd: 131.4, boomFreq: 56.99, gain: 0.292, duration: 1.076 });
    }
  },
  alarme: {
    label: "Alarme de carro",
    pack: "ambiente_urbano",
    duration: 1.039,
    play(c, t) {
      return synthSireneFam(c, t, { freqLow: 538.08, freqHigh: 972.1, sweeps: 3, gain: 0.184, duration: 1.039 });
    }
  },
  vulcao: {
    label: "Vulcão",
    pack: "fenomenos_natureza",
    duration: 1.124,
    play(c, t) {
      return synthExplosao(c, t, { freq: 569.36, freqEnd: 170.8, boomFreq: 50.03, gain: 0.327, duration: 1.124 });
    }
  },
  avalanche: {
    label: "Avalanche",
    pack: "fenomenos_natureza",
    duration: 1.051,
    play(c, t) {
      return synthAgua(c, t, { freq: 1020.47, gain: 0.195, duration: 1.051, bubbles: 5 });
    }
  },
  furacao: {
    label: "Furacão",
    pack: "fenomenos_natureza",
    duration: 1.339,
    play(c, t) {
      return synthVentoFam(c, t, { bands: [{ baseFreq: 804.43, lfoRate: 0.941, lfoDepth: 109.87, gain: 0.145 }, { baseFreq: 1367.5, lfoRate: 0.593, lfoDepth: 196.04999999999998, gain: 0.096 }], q: 1.898, duration: 1.339 });
    }
  },
  terremoto: {
    label: "Terremoto",
    pack: "fenomenos_natureza",
    duration: 0.319,
    play(c, t) {
      return synthImpacto(c, t, { freq: 410.55, q: 1.122, gain: 0.345, hitDuration: 0.138, hits: 2, spacing: 0.081, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.319 });
    }
  },
  granizo: {
    label: "Granizo",
    pack: "fenomenos_natureza",
    duration: 0.377,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2306.72, q: 1.598, gain: 0.257, hitDuration: 0.171, hits: 2, spacing: 0.106, jitter: 0.01, metallic: true, tone: 4174.0, toneGain: 0.12, filterType: "bandpass", duration: 0.377 });
    }
  },
  nevasca: {
    label: "Nevasca",
    pack: "fenomenos_natureza",
    duration: 0.978,
    play(c, t) {
      return synthVentoFam(c, t, { bands: [{ baseFreq: 736.79, lfoRate: 2.842, lfoDepth: 54.5, gain: 0.109 }, { baseFreq: 1252.5, lfoRate: 1.844, lfoDepth: 196.326, gain: 0.0695 }], q: 1.618, duration: 0.978 });
    }
  },
  cachoeira: {
    label: "Cachoeira",
    pack: "fenomenos_natureza",
    duration: 1.075,
    play(c, t) {
      return synthAgua(c, t, { freq: 699.52, gain: 0.241, duration: 1.075, bubbles: 1 });
    }
  },
  tsunami: {
    label: "Tsunami",
    pack: "fenomenos_natureza",
    duration: 1.256,
    play(c, t) {
      return synthAgua(c, t, { freq: 1256.36, gain: 0.248, duration: 1.256, bubbles: 7 });
    }
  },
  geiser: {
    label: "Gêiser",
    pack: "fenomenos_natureza",
    duration: 0.81,
    play(c, t) {
      return synthVapor(c, t, { freq: 5232.3, gain: 0.106, duration: 0.81 });
    }
  },
  vendaval: {
    label: "Vendaval",
    pack: "fenomenos_natureza",
    duration: 1.161,
    play(c, t) {
      return synthVentoFam(c, t, { bands: [{ baseFreq: 1062.26, lfoRate: 5.938, lfoDepth: 347.58, gain: 0.126 }, { baseFreq: 1805.8, lfoRate: 2.311, lfoDepth: 99.80999999999999, gain: 0.058 }], q: 1.835, duration: 1.161 });
    }
  },
  bola: {
    label: "Bola quicando",
    pack: "esportes",
    duration: 0.184,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2471.99, q: 2.153, gain: 0.332, hitDuration: 0.084, hits: 1, spacing: 0.095, jitter: 0.01, metallic: false, filterType: "lowpass", duration: 0.184 });
    }
  },
  apito: {
    label: "Apito",
    pack: "esportes",
    duration: 0.938,
    play(c, t) {
      return synthSopro(c, t, { freq: 390.17, gain: 0.172, duration: 0.938, breathGain: 0.034, waveform: "sawtooth" });
    }
  },
  torcida: {
    label: "Torcida",
    pack: "esportes",
    duration: 0.389,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 168.94, freqEnd: 166.49, noiseRatio: 0.685, formantFreq: 1519.06, gain: 0.165, duration: 0.389, waveform: "triangle" });
    }
  },
  boliche: {
    label: "Boliche",
    pack: "esportes",
    duration: 0.425,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1034.64, q: 0.88, gain: 0.18, hitDuration: 0.157, hits: 2, spacing: 0.168, jitter: 0.01, metallic: true, tone: 2542.0, toneGain: 0.12, filterType: "lowpass", duration: 0.425 });
    }
  },
  patins: {
    label: "Patins",
    pack: "esportes",
    duration: 0.999,
    play(c, t) {
      return synthAtrito(c, t, { freq: 3481.18, freqEnd: 2232.5, gain: 0.195, duration: 0.999, filterType: "bandpass" });
    }
  },
  skate: {
    label: "Skate",
    pack: "esportes",
    duration: 0.72,
    play(c, t) {
      return synthAtrito(c, t, { freq: 2908.56, freqEnd: 2371.6, gain: 0.145, duration: 0.72, filterType: "highpass" });
    }
  },
  raquete: {
    label: "Raquete",
    pack: "esportes",
    duration: 0.286,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1831.14, q: 2.956, gain: 0.173, hitDuration: 0.074, hits: 2, spacing: 0.112, jitter: 0.01, metallic: false, filterType: "lowpass", duration: 0.286 });
    }
  },
  arquibancada: {
    label: "Arquibancada",
    pack: "esportes",
    duration: 0.834,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 254.94, freqEnd: 181.58, noiseRatio: 0.555, formantFreq: 614.5, gain: 0.152, duration: 0.834, waveform: "triangle" });
    }
  },
  mergulho: {
    label: "Mergulho",
    pack: "esportes",
    duration: 1.257,
    play(c, t) {
      return synthAgua(c, t, { freq: 1276.55, gain: 0.175, duration: 1.257, bubbles: 6 });
    }
  },
  corrida: {
    label: "Corrida",
    pack: "esportes",
    duration: 0.41,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2195.69, q: 2.897, gain: 0.346, hitDuration: 0.178, hits: 2, spacing: 0.132, jitter: 0.01, metallic: false, filterType: "lowpass", duration: 0.41 });
    }
  },
  panela: {
    label: "Panela fervendo",
    pack: "cozinha",
    duration: 1.629,
    play(c, t) {
      return synthAgua(c, t, { freq: 575.71, gain: 0.175, duration: 1.629, bubbles: 3 });
    }
  },
  fritura: {
    label: "Fritura",
    pack: "cozinha",
    duration: 1.337,
    play(c, t) {
      return synthAgua(c, t, { freq: 680.72, gain: 0.216, duration: 1.337, bubbles: 4 });
    }
  },
  pipoca: {
    label: "Pipoca",
    pack: "cozinha",
    duration: 0.224,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1409.45, q: 1.553, gain: 0.269, hitDuration: 0.124, hits: 1, spacing: 0.153, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.224 });
    }
  },
  cafeteira: {
    label: "Cafeteira",
    pack: "cozinha",
    duration: 1.132,
    play(c, t) {
      return synthVapor(c, t, { freq: 4872.04, gain: 0.136, duration: 1.132 });
    }
  },
  chaleira: {
    label: "Chaleira",
    pack: "cozinha",
    duration: 0.976,
    play(c, t) {
      return synthVapor(c, t, { freq: 3792.63, gain: 0.138, duration: 0.976, whistleFreq: 2180.39, whistleGain: 0.1, whistleDelay: 0.24 });
    }
  },
  canivete: {
    label: "Canivete cortando",
    pack: "cozinha",
    duration: 0.259,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1745.97, q: 2.387, gain: 0.314, hitDuration: 0.054, hits: 2, spacing: 0.105, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.259 });
    }
  },
  forno: {
    label: "Forno",
    pack: "cozinha",
    duration: 1.047,
    play(c, t) {
      return synthEletronico(c, t, { freq: 166.93, freqEnd: 268.94, gain: 0.143, duration: 1.047, waveform: "sawtooth", noise: false });
    }
  },
  torradeira: {
    label: "Torradeira",
    pack: "cozinha",
    duration: 0.261,
    play(c, t) {
      return synthImpacto(c, t, { freq: 721.82, q: 2.577, gain: 0.344, hitDuration: 0.161, hits: 1, spacing: 0.121, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.261 });
    }
  },
  ovo: {
    label: "Ovo quebrando",
    pack: "cozinha",
    duration: 0.404,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2025.76, q: 1.013, gain: 0.311, hitDuration: 0.166, hits: 2, spacing: 0.138, jitter: 0.01, metallic: true, tone: 4501.0, toneGain: 0.12, filterType: "lowpass", duration: 0.404 });
    }
  },
  colher: {
    label: "Colher batendo",
    pack: "cozinha",
    duration: 0.353,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1881.3, q: 0.757, gain: 0.284, hitDuration: 0.133, hits: 2, spacing: 0.12, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.353 });
    }
  },
  confete: {
    label: "Confete",
    pack: "festa",
    duration: 0.729,
    play(c, t) {
      return synthAtrito(c, t, { freq: 2487.8, freqEnd: 1394.5, gain: 0.12, duration: 0.729, filterType: "bandpass" });
    }
  },
  serpentina: {
    label: "Serpentina",
    pack: "festa",
    duration: 0.873,
    play(c, t) {
      return synthAtrito(c, t, { freq: 3154.65, freqEnd: 2287.3, gain: 0.178, duration: 0.873, filterType: "highpass" });
    }
  },
  aplausos: {
    label: "Aplausos",
    pack: "festa",
    duration: 0.391,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1640.75, q: 0.819, gain: 0.32, hitDuration: 0.161, hits: 2, spacing: 0.13, jitter: 0.01, metallic: true, tone: 3029.2, toneGain: 0.12, filterType: "bandpass", duration: 0.391 });
    }
  },
  gargalhada: {
    label: "Gargalhada",
    pack: "festa",
    duration: 0.805,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 149.58, freqEnd: 139.21, noiseRatio: 0.768, formantFreq: 1664.84, gain: 0.194, duration: 0.805, waveform: "sawtooth" });
    }
  },
  assobio: {
    label: "Assobio",
    pack: "festa",
    duration: 0.438,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 169.56, freqEnd: 122.47, noiseRatio: 0.726, formantFreq: 991.92, gain: 0.15, duration: 0.438, waveform: "triangle" });
    }
  },
  rolha: {
    label: "Rolha estourando",
    pack: "festa",
    duration: 0.954,
    play(c, t) {
      return synthExplosao(c, t, { freq: 594.3, freqEnd: 178.3, boomFreq: 57.25, gain: 0.387, duration: 0.954 });
    }
  },
  maracas: {
    label: "Maracás",
    pack: "festa",
    duration: 0.859,
    play(c, t) {
      return synthInseto(c, t, { freq: 440.45, freqEnd: 685.58, wingRate: 133.16, wingDepth: 59.11, gain: 0.127, duration: 0.859 });
    }
  },
  pandeiro: {
    label: "Pandeiro",
    pack: "festa",
    duration: 0.168,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2296.62, q: 1.514, gain: 0.338, hitDuration: 0.068, hits: 1, spacing: 0.098, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.168 });
    }
  },
  berimbau: {
    label: "Berimbau",
    pack: "festa",
    duration: 1.422,
    play(c, t) {
      return synthCorda(c, t, { notes: [330.6], gain: 0.2, duration: 1.422, strum: 0, brightness: 0.5 });
    }
  },
  chocalho: {
    label: "Chocalho",
    pack: "festa",
    duration: 0.956,
    play(c, t) {
      return synthInseto(c, t, { freq: 177.17, freqEnd: 656.57, wingRate: 119.41, wingDepth: 57.11, gain: 0.107, duration: 0.956 });
    }
  },
  teclado: {
    label: "Teclado",
    pack: "escritorio_tecnologia",
    duration: 0.234,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2165.5, q: 2.448, gain: 0.199, hitDuration: 0.134, hits: 1, spacing: 0.177, jitter: 0.01, metallic: false, filterType: "lowpass", duration: 0.234 });
    }
  },
  impressora: {
    label: "Impressora",
    pack: "escritorio_tecnologia",
    duration: 0.836,
    play(c, t) {
      return synthEletronico(c, t, { freq: 466.35, freqEnd: 339.53, gain: 0.169, duration: 0.836, waveform: "sawtooth", beepFreq: 1093.56, beepGain: 0.18, noise: true, noiseFreq: 3000, noiseGain: 0.05 });
    }
  },
  celular: {
    label: "Celular",
    pack: "escritorio_tecnologia",
    duration: 0.875,
    play(c, t) {
      return synthEletronico(c, t, { freq: 183.93, freqEnd: 627.36, gain: 0.136, duration: 0.875, waveform: "sawtooth", beepFreq: 1392.25, beepGain: 0.18, noise: true, noiseFreq: 3000, noiseGain: 0.05 });
    }
  },
  notificacao: {
    label: "Notificação",
    pack: "escritorio_tecnologia",
    duration: 0.569,
    play(c, t) {
      return synthSinoFam(c, t, { freq: 594.71, gain: 0.172, duration: 0.569 });
    }
  },
  camera: {
    label: "Câmera",
    pack: "escritorio_tecnologia",
    duration: 0.346,
    play(c, t) {
      return synthImpacto(c, t, { freq: 953.18, q: 2.329, gain: 0.222, hitDuration: 0.069, hits: 2, spacing: 0.177, jitter: 0.01, metallic: true, tone: 2713.9, toneGain: 0.12, filterType: "lowpass", duration: 0.346 });
    }
  },
  grampeador: {
    label: "Grampeador",
    pack: "escritorio_tecnologia",
    duration: 0.277,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1988.62, q: 0.745, gain: 0.278, hitDuration: 0.177, hits: 1, spacing: 0.097, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.277 });
    }
  },
  apontador: {
    label: "Apontador",
    pack: "escritorio_tecnologia",
    duration: 0.845,
    play(c, t) {
      return synthAtrito(c, t, { freq: 3467.39, freqEnd: 2013.2, gain: 0.194, duration: 0.845, filterType: "bandpass" });
    }
  },
  calculadora: {
    label: "Calculadora",
    pack: "escritorio_tecnologia",
    duration: 0.377,
    play(c, t) {
      return synthImpacto(c, t, { freq: 217.83, q: 2.522, gain: 0.238, hitDuration: 0.167, hits: 2, spacing: 0.11, jitter: 0.01, metallic: true, tone: 379.4, toneGain: 0.12, filterType: "lowpass", duration: 0.377 });
    }
  },
  mouse: {
    label: "Mouse",
    pack: "escritorio_tecnologia",
    duration: 0.444,
    play(c, t) {
      return synthImpacto(c, t, { freq: 2077.06, q: 2.889, gain: 0.346, hitDuration: 0.171, hits: 2, spacing: 0.173, jitter: 0.01, metallic: false, filterType: "bandpass", duration: 0.444 });
    }
  },
  controle: {
    label: "Controle remoto",
    pack: "escritorio_tecnologia",
    duration: 0.372,
    play(c, t) {
      return synthImpacto(c, t, { freq: 558.1, q: 1.917, gain: 0.213, hitDuration: 0.169, hits: 2, spacing: 0.103, jitter: 0.01, metallic: true, tone: 1581.2, toneGain: 0.12, filterType: "bandpass", duration: 0.372 });
    }
  },
  espirro: {
    label: "Espirro",
    pack: "corpo_humano",
    duration: 0.894,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 271.47, freqEnd: 142.21, noiseRatio: 0.428, formantFreq: 920.54, gain: 0.202, duration: 0.894, waveform: "triangle" });
    }
  },
  tosse: {
    label: "Tosse",
    pack: "corpo_humano",
    duration: 0.785,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 235.31, freqEnd: 385.76, noiseRatio: 0.715, formantFreq: 1575.68, gain: 0.185, duration: 0.785, waveform: "square" });
    }
  },
  soluco: {
    label: "Soluço",
    pack: "corpo_humano",
    duration: 0.37,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 131.09, freqEnd: 114.91, noiseRatio: 0.523, formantFreq: 942.58, gain: 0.171, duration: 0.37, waveform: "square" });
    }
  },
  bocejo: {
    label: "Bocejo",
    pack: "corpo_humano",
    duration: 0.429,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 203.91, freqEnd: 317.02, noiseRatio: 0.242, formantFreq: 674.54, gain: 0.184, duration: 0.429, waveform: "triangle" });
    }
  },
  palmas: {
    label: "Palmas",
    pack: "corpo_humano",
    duration: 0.339,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1178.95, q: 1.569, gain: 0.216, hitDuration: 0.102, hits: 2, spacing: 0.137, jitter: 0.01, metallic: false, filterType: "lowpass", duration: 0.339 });
    }
  },
  respiracao: {
    label: "Respiração",
    pack: "corpo_humano",
    duration: 1.143,
    play(c, t) {
      return synthVentoFam(c, t, { bands: [{ baseFreq: 1132.46, lfoRate: 1.032, lfoDepth: 226.78, gain: 0.152 }, { baseFreq: 1925.2, lfoRate: 0.971, lfoDepth: 95.82600000000001, gain: 0.053 }], q: 2.33, duration: 1.143 });
    }
  },
  ronco: {
    label: "Ronco",
    pack: "corpo_humano",
    duration: 0.415,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 233.87, freqEnd: 82.56, noiseRatio: 0.751, formantFreq: 1446.16, gain: 0.195, duration: 0.415, waveform: "sawtooth" });
    }
  },
  risada: {
    label: "Risada",
    pack: "corpo_humano",
    duration: 0.737,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 267.18, freqEnd: 359.96, noiseRatio: 0.553, formantFreq: 1427.4, gain: 0.217, duration: 0.737, waveform: "sawtooth" });
    }
  },
  coracao: {
    label: "Coração batendo",
    pack: "corpo_humano",
    duration: 0.2,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1850.15, q: 1.657, gain: 0.347, hitDuration: 0.1, hits: 1, spacing: 0.156, jitter: 0.01, metallic: false, filterType: "lowpass", duration: 0.2 });
    }
  },
  mastigacao: {
    label: "Mastigação",
    pack: "corpo_humano",
    duration: 0.411,
    play(c, t) {
      return synthImpacto(c, t, { freq: 1106.14, q: 0.877, gain: 0.258, hitDuration: 0.148, hits: 2, spacing: 0.163, jitter: 0.01, metallic: true, tone: 2575.6, toneGain: 0.12, filterType: "lowpass", duration: 0.411 });
    }
  },
  dragao: {
    label: "Dragão",
    pack: "fantasia",
    duration: 0.92,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 186.77, duration: 0.92, contour: [[0.37, 330.94], [0.83, 291.9]], filterFreq: 1200.7, gain: 0.267, vibrato: 0.01, growl: true, growlGain: 0.064, growlFreq: 720.4, waveform: "sawtooth" });
    }
  },
  fantasma: {
    label: "Fantasma",
    pack: "fantasia",
    duration: 0.6,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 224.32, freqEnd: 355.82, noiseRatio: 0.7, formantFreq: 1092.42, gain: 0.218, duration: 0.6, waveform: "square" });
    }
  },
  androide: {
    label: "Robô (andróide)",
    pack: "fantasia",
    duration: 0.705,
    play(c, t) {
      return synthEletronico(c, t, { freq: 402.95, freqEnd: 414.46, gain: 0.203, duration: 0.705, waveform: "square", noise: false });
    }
  },
  laser: {
    label: "Laser",
    pack: "fantasia",
    duration: 0.525,
    play(c, t) {
      return synthLaser(c, t, { freqStart: 2145.9, freqEnd: 283.46, gain: 0.155, duration: 0.525, waveform: "sawtooth" });
    }
  },
  vortice: {
    label: "Portal (vórtice)",
    pack: "fantasia",
    duration: 0.354,
    play(c, t) {
      return synthLaser(c, t, { freqStart: 1354.88, freqEnd: 241.88, gain: 0.182, duration: 0.354, waveform: "square" });
    }
  },
  explosao: {
    label: "Explosão",
    pack: "fantasia",
    duration: 1.011,
    play(c, t) {
      return synthExplosao(c, t, { freq: 585.11, freqEnd: 175.5, boomFreq: 65.93, gain: 0.369, duration: 1.011 });
    }
  },
  teletransporte: {
    label: "Teletransporte",
    pack: "fantasia",
    duration: 0.653,
    play(c, t) {
      return synthLaser(c, t, { freqStart: 1662.83, freqEnd: 171.22, gain: 0.205, duration: 0.653, waveform: "sawtooth" });
    }
  },
  feitico: {
    label: "Feitiço",
    pack: "fantasia",
    duration: 0.643,
    play(c, t) {
      return synthLaser(c, t, { freqStart: 1696.27, freqEnd: 322.96, gain: 0.196, duration: 0.643, waveform: "sawtooth" });
    }
  },
  monstro: {
    label: "Monstro",
    pack: "fantasia",
    duration: 0.936,
    play(c, t) {
      return synthAnimalMamifero(c, t, { freqStart: 107.71, duration: 0.936, contour: [[0.37, 599.02], [0.84, 370.1]], filterFreq: 576.3, gain: 0.285, vibrato: 5.1, growl: true, growlGain: 0.076, growlFreq: 345.8, waveform: "sawtooth" });
    }
  },
  zumbi: {
    label: "Zumbi",
    pack: "fantasia",
    duration: 0.422,
    play(c, t) {
      return synthVocal(c, t, { freqStart: 181.16, freqEnd: 236.68, noiseRatio: 0.386, formantFreq: 733.88, gain: 0.15, duration: 0.422, waveform: "square" });
    }
  }
  };

  const BASE_CATALOG_KEYS = Object.keys(SOUND_LIBRARY).filter((k) => SOUND_LIBRARY[k].pack === "base");

  const PACKS = {
    base: { label: "Sons do dia a dia", cost: 0 },
    veiculos_terrestres: { label: "Veículos Terrestres", cost: 70 },
    veiculos_aereos_aquaticos: { label: "Veículos Aéreos e Aquáticos", cost: 75 },
    maquinas_ferramentas: { label: "Máquinas e Ferramentas Pesadas", cost: 80 },
    eletrodomesticos: { label: "Eletrodomésticos", cost: 60 },
    instrumentos: { label: "Instrumentos Musicais", cost: 65 },
    animais_domesticos: { label: "Animais Domésticos", cost: 55 },
    animais_selvagens: { label: "Animais Selvagens", cost: 85 },
    aves_insetos: { label: "Aves e Insetos", cost: 50 },
    ambiente_urbano: { label: "Ambiente Urbano", cost: 65 },
    fenomenos_natureza: { label: "Fenômenos da Natureza", cost: 75 },
    esportes: { label: "Esportes", cost: 55 },
    cozinha: { label: "Cozinha", cost: 55 },
    festa: { label: "Festa e Comemoração", cost: 60 },
    escritorio_tecnologia: { label: "Escritório e Tecnologia", cost: 60 },
    corpo_humano: { label: "Corpo Humano", cost: 50 },
    fantasia: { label: "Fantasia e Efeitos Especiais", cost: 90 }
  };

  function getCatalogKeys(pack = "base") {
    return Object.keys(SOUND_LIBRARY).filter((k) => SOUND_LIBRARY[k].pack === pack);
  }

  function getSoundInfo(key) {
    const s = SOUND_LIBRARY[key];
    return s ? { key, label: s.label, pack: s.pack } : null;
  }

  /** Toca um único som pelo identificador e resolve a Promise quando termina. */
  function playSound(key) {
    const c = ensureContext();
    const sound = SOUND_LIBRARY[key];
    if (!c || !sound) return Promise.resolve();
    const duration = sound.play(c, c.currentTime + 0.02) || sound.duration;
    return new Promise((resolve) => setTimeout(resolve, duration * 1000 + 40));
  }

  /**
   * Toca uma sequência de sons com intervalo entre eles.
   * @param {string[]} keys
   * @param {number} intervalMs intervalo de silêncio entre um som e outro
   * @param {(index:number, key:string)=>void} onEach chamado ao iniciar cada som (para destacar na UI)
   */
  async function playSequence(keys, intervalMs, onEach) {
    for (let i = 0; i < keys.length; i++) {
      if (typeof onEach === "function") onEach(i, keys[i]);
      await playSound(keys[i]);
      if (i < keys.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    }
  }

  // ----------------------------------------------------------------
  // Efeitos de feedback (vitória / erro)
  // ----------------------------------------------------------------

  function playVictoryChord() {
    const c = ensureContext();
    if (!c) return;
    const t = c.currentTime + 0.01;
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C E G C (arpejo maior ascendente)
    notes.forEach((freq, i) => {
      playTone(c, { freq, type: "triangle", start: t + i * 0.09, duration: 0.35, gain: 0.22 });
    });
    vibrate([40]);
  }

  function playErrorSting() {
    const c = ensureContext();
    if (!c) return;
    const t = c.currentTime + 0.01;
    // Acorde dissonante e solene (grave)
    [110, 130.8, 155.6].forEach((freq) => {
      playTone(c, { freq, freqEnd: freq * 0.85, type: "sawtooth", start: t, duration: 0.7, gain: 0.16 });
    });
    // "Efeito assustador" cômico: um glissando descendente rápido logo em seguida
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(700, t + 0.55);
    osc.frequency.exponentialRampToValueAtTime(90, t + 1.1);
    osc.connect(g);
    g.connect(c.destination);
    envelopeGain(g, { at: t + 0.55, attack: 0.02, sustain: 0.3, decay: 0.25, peak: 0.18 });
    osc.start(t + 0.55);
    osc.stop(t + 1.15);

    vibrate([60, 60, 120]);
  }

  // ----------------------------------------------------------------
  // Tique-taque do relógio (fase de digitação) — v8.5
  // ----------------------------------------------------------------
  //
  // Toca um "tique" curto e sintetizado a cada segundo enquanto o
  // cronômetro da rodada está contando para a digitação da resposta.
  // A sonoridade fica progressivamente mais tensa conforme o tempo
  // se esgota, usando os mesmos limiares (15/10/5s) já adotados nos
  // avisos falados de tempo restante, para manter a experiência
  // auditiva consistente.
  //
  // Camadas (todas 100% sintetizadas, sem samples/arquivos externos):
  //  - "calm"    (> 15s): um único tique agudo e suave.
  //  - "warning" (10-15s): tique um pouco mais alto/agudo.
  //  - "tense"   (5-10s): tique duplo (dois cliques curtos em sequência).
  //  - "critical" (<= 5s): tique duplo + uma "batida" grave (thump),
  //    lembrando um coração acelerado, para reforçar a urgência também
  //    para quem tem baixa acuidade auditiva em frequências agudas.
  const CLOCK_TICK_TIERS = {
    calm: { freq: 1700, gain: 0.09, double: false, thump: false },
    warning: { freq: 1950, gain: 0.13, double: false, thump: false },
    tense: { freq: 2200, gain: 0.17, double: true, thump: false },
    critical: { freq: 2600, gain: 0.22, double: true, thump: true }
  };

  function clockTickTierFor(remainingSeconds) {
    if (remainingSeconds <= 5) return "critical";
    if (remainingSeconds <= 10) return "tense";
    if (remainingSeconds <= 15) return "warning";
    return "calm";
  }

  function playClockTick(remainingSeconds) {
    const c = ensureContext();
    if (!c) return;
    const seconds = Number.isFinite(remainingSeconds) ? remainingSeconds : 999;
    const tierName = clockTickTierFor(seconds);
    const p = CLOCK_TICK_TIERS[tierName];
    const t = c.currentTime + 0.005;

    // Tique principal: estalo curto e agudo (ruído filtrado passa-alta).
    playFilteredNoise(c, {
      start: t,
      duration: 0.045,
      filterType: "highpass",
      freq: p.freq,
      Q: 1.2,
      gain: p.gain,
      attack: 0.002,
      sustainRatio: 0.2,
      decayRatio: 0.5
    });

    // Tique duplo: um segundo clique, mais grave e discreto, logo em
    // seguida — sugere um relógio "batendo mais rápido" quando o
    // tempo está acabando.
    if (p.double) {
      playFilteredNoise(c, {
        start: t + 0.11,
        duration: 0.04,
        filterType: "highpass",
        freq: p.freq * 0.85,
        Q: 1.2,
        gain: p.gain * 0.7,
        attack: 0.002,
        sustainRatio: 0.2,
        decayRatio: 0.5
      });
    }

    // Batida grave (thump): reforço de urgência no nível crítico,
    // audível mesmo para quem percebe menos as frequências agudas do
    // tique em si.
    if (p.thump) {
      playTone(c, { freq: 95, freqEnd: 70, type: "sine", start: t, duration: 0.12, gain: 0.14 });
    }
  }

  return {
    unlock,
    setVibrationEnabled,
    vibrate,
    playSound,
    playSequence,
    playVictoryChord,
    playErrorSting,
    playClockTick,
    getSoundInfo,
    getCatalogKeys,
    BASE_CATALOG_KEYS,
    PACKS
  };
})();
