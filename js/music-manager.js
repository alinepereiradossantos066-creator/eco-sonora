/**
 * music-manager.js — Música de fundo do Eco Sonora
 * ------------------------------------------------------------
 * Cada tela tem um "clima" musical (boas-vindas, acolhedora, solene, loja,
 * campanha), definido em app.js. Este módulo:
 *
 *  - troca de música com um fade cruzado suave quando o clima muda;
 *  - ABAIXA a música enquanto a narração (Web Speech) está falando;
 *  - CALA a música por completo enquanto um som do jogo ou uma sequência da
 *    fase está tocando (EcoAudio.isBusy()), porque o jogo é de escuta: a
 *    música nunca pode competir com os sons que a pessoa precisa memorizar;
 *  - pausa quando o app vai para segundo plano (outra aba, tela bloqueada,
 *    outro app no celular) e volta quando a pessoa retorna;
 *  - respeita a preferência "Música de fundo" (ligada por padrão), guardada
 *    no próprio aparelho, fora do perfil, para valer já na tela de entrada.
 *
 * Os navegadores só deixam tocar áudio depois de um toque ou tecla da pessoa,
 * então a primeira música começa no primeiro gesto.
 *
 * Os arquivos e créditos vêm de js/music-files.js (gerado por
 * tools/process-music.mjs). Nenhum servidor externo é usado.
 */

const EcoMusic = (() => {
  const PREF_KEY = "ecoSonora:music";
  const BASE_VOLUME = 0.55; // volume normal da música (os arquivos já vêm baixos)
  const SPEECH_FACTOR = 0.22; // fração do volume enquanto a narração fala
  const CROSSFADE_S = 1.2;
  const POLL_MS = 120;

  const files = (typeof self !== "undefined" && self.ECO_MUSIC_FILES) || {};

  let enabled = readPref();
  let currentMood = null; // clima pedido pela tela atual
  let playingMood = null; // clima cuja faixa está de fato tocando
  let unlocked = false;
  let hidden = typeof document !== "undefined" && document.hidden;
  let master = null; // GainNode da mistura (abaixa com fala/sons)
  let pollHandle = null;
  const tracks = {}; // mood -> { audio, gain }

  function readPref() {
    try {
      return window.localStorage.getItem(PREF_KEY) !== "off";
    } catch {
      return true;
    }
  }

  function writePref() {
    try {
      window.localStorage.setItem(PREF_KEY, enabled ? "on" : "off");
    } catch {
      /* sem armazenamento: a escolha vale só até fechar o app */
    }
  }

  function context() {
    return typeof EcoAudio !== "undefined" && EcoAudio.getContext ? EcoAudio.getContext() : null;
  }

  function ensureMaster() {
    if (master) return master;
    const c = context();
    if (!c) return null;
    master = c.createGain();
    master.gain.value = 0;
    master.connect(c.destination);
    return master;
  }

  /** Cria (uma vez) o elemento de áudio da faixa e o liga à mistura. */
  function trackFor(mood) {
    if (tracks[mood]) return tracks[mood];
    const info = files[mood];
    if (!info) return null;
    const audio = new Audio(info.file);
    audio.loop = true;
    audio.preload = "auto";
    const c = context();
    const m = ensureMaster();
    let gain = null;
    if (c && m) {
      try {
        gain = c.createGain();
        gain.gain.value = 0;
        c.createMediaElementSource(audio).connect(gain);
        gain.connect(m);
      } catch {
        gain = null; // sem Web Audio: cai para audio.volume (ver setTrackLevel)
      }
    }
    if (!gain) audio.volume = 0;
    tracks[mood] = { audio, gain };
    return tracks[mood];
  }

  function setTrackLevel(track, level, seconds) {
    const c = context();
    if (track.gain && c) {
      const g = track.gain.gain;
      g.cancelScheduledValues(c.currentTime);
      g.setValueAtTime(g.value, c.currentTime);
      g.linearRampToValueAtTime(level, c.currentTime + seconds);
    } else {
      track.audio.volume = level; // reserva: sem rampa
    }
  }

  function shouldPlay() {
    return enabled && unlocked && !hidden && !!currentMood && !!files[currentMood];
  }

  /** Coloca para tocar a faixa do clima atual (ou silencia tudo), com fade cruzado. */
  function sync() {
    const target = shouldPlay() ? currentMood : null;
    if (target === playingMood) {
      if (target) {
        const t = trackFor(target);
        if (t && t.audio.paused) t.audio.play().catch(() => {});
      }
      return;
    }
    // Some com a faixa anterior.
    if (playingMood && tracks[playingMood]) {
      const old = tracks[playingMood];
      setTrackLevel(old, 0, CROSSFADE_S);
      const oldMood = playingMood;
      setTimeout(() => {
        if (playingMood !== oldMood) old.audio.pause();
      }, CROSSFADE_S * 1000 + 100);
    }
    playingMood = target;
    if (!target) return;
    const t = trackFor(target);
    if (!t) return;
    // Cada clima recomeça do início quando volta, para a "cara" da tela ser sempre a mesma.
    if (t.audio.paused) {
      try {
        t.audio.currentTime = 0;
      } catch {
        /* metadados ainda não carregados */
      }
    }
    t.audio.play().catch(() => {});
    setTrackLevel(t, 1, CROSSFADE_S);
  }

  /** Abaixa/cala a mistura conforme a narração e os sons do jogo (verificado a cada POLL_MS). */
  function updateDucking() {
    const c = context();
    const m = master;
    let level = BASE_VOLUME;
    const soundsPlaying = typeof EcoAudio !== "undefined" && EcoAudio.isBusy && EcoAudio.isBusy();
    const speaking = typeof window !== "undefined" && window.speechSynthesis && window.speechSynthesis.speaking;
    if (soundsPlaying) level = 0;
    else if (speaking) level = BASE_VOLUME * SPEECH_FACTOR;
    if (!shouldPlay()) level = 0;

    if (m && c) {
      // Desce rápido (para não cobrir o começo da fala ou do som) e sobe devagar.
      const goingDown = level < m.gain.value;
      m.gain.setTargetAtTime(level, c.currentTime, goingDown ? 0.05 : 0.6);
    } else if (playingMood && tracks[playingMood] && !tracks[playingMood].gain) {
      tracks[playingMood].audio.volume = level;
    }
  }

  function startPolling() {
    if (!pollHandle) pollHandle = setInterval(updateDucking, POLL_MS);
  }

  function onFirstGesture() {
    if (unlocked) return;
    unlocked = true;
    window.removeEventListener("pointerdown", onFirstGesture, true);
    window.removeEventListener("keydown", onFirstGesture, true);
    ensureMaster();
    startPolling();
    sync();
  }

  function init() {
    window.addEventListener("pointerdown", onFirstGesture, true);
    window.addEventListener("keydown", onFirstGesture, true);
    document.addEventListener("visibilitychange", () => {
      hidden = document.hidden;
      if (hidden) {
        // Em segundo plano: para de verdade (não só abaixa), para não tocar com o app fechado.
        Object.values(tracks).forEach((t) => t.audio.pause());
        playingMood = null;
      } else {
        sync();
      }
    });
  }

  /** Define o clima musical da tela atual (ou null para silêncio). */
  function setMood(mood) {
    currentMood = mood || null;
    sync();
  }

  function setEnabled(value) {
    enabled = !!value;
    writePref();
    if (!enabled) {
      Object.values(tracks).forEach((t) => setTrackLevel(t, 0, 0.4));
      const stopping = playingMood && tracks[playingMood];
      playingMood = null;
      if (stopping) setTimeout(() => !enabled && stopping.audio.pause(), 500);
    }
    sync();
    updateDucking();
  }

  function isEnabled() {
    return enabled;
  }

  init();

  return { setMood, setEnabled, isEnabled };
})();
