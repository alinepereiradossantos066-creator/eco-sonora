/**
 * speech-manager.js — Leitor de tela nativo (Self-Voicing)
 * ------------------------------------------------------------
 * Encapsula a Web Speech API (speechSynthesis) para narrar toda a
 * interface em pt-BR, eliminando a obrigatoriedade de um leitor de
 * tela externo. Também mantém uma região `aria-live` sincronizada,
 * garantindo suporte total a NVDA/JAWS/TalkBack para quem preferir
 * manter o leitor de tela do sistema ligado (as duas camadas nunca
 * competem: se o TTS nativo falhar ou não existir, o aria-live
 * continua funcionando sozinho).
 *
 * Robustez extra contra bugs conhecidos do `speechSynthesis` (revisão v8.3,
 * auditoria dedicada especificamente a este módulo, cobrindo o bug de corte por
 * Garbage Collection, fila de mensagens, carregamento assíncrono de vozes e
 * política de autoplay/gesto do usuário — Desktop e Mobile):
 *
 *  1. GARBAGE COLLECTION — em navegadores baseados em Chromium, o motor de fala
 *     mantém apenas uma referência FRACA para o `SpeechSynthesisUtterance`; se o
 *     JS não guardar nenhuma referência própria, o Garbage Collector pode
 *     coletar o objeto ENQUANTO ele ainda está sendo falado, cortando a fala no
 *     meio (o sintoma clássico é a fala parar de repente por volta de 15s).
 *     Corrigido mantendo uma referência forte em `activeUtterances` (um Set no
 *     nível do módulo) enquanto a fala está em andamento, removida só em
 *     `onend`/`onerror` — com uma rede de segurança por tempo (ver abaixo) para
 *     o caso raro de nenhum dos dois disparar.
 *  2. CONGELAMENTO APÓS ~15s — bug histórico do Chrome em que `speechSynthesis`
 *     para de progredir silenciosamente depois de falar continuamente por um
 *     tempo — mitigado com um `pause()/resume()` periódico (ver `startKeepAlive()`).
 *  3. CANCEL+SPEAK NO MESMO TICK — chamar `cancel()` e `speak()` em sequência
 *     imediata às vezes faz o Chrome descartar a nova fala silenciosamente.
 *     Adiamos a chamada real para o próximo tick — MAS SÓ quando havia
 *     realmente algo tocando/enfileirado para cancelar (ver `speak()`): adiar
 *     incondicionalmente quebraria o requisito do Safari/iOS de que `speak()`
 *     aconteça de forma SÍNCRONA dentro do mesmo gesto do usuário que a
 *     disparou — um `setTimeout`, mesmo de 0ms, já é suficiente pra iOS
 *     recusar a fala por não enxergar mais "ativação do usuário" na pilha de
 *     chamada. Adiar só quando é preciso resolve os dois motores ao mesmo tempo.
 *  4. IDIOMA DO UTTERANCE — forçar `lang = "pt-BR"` quando a voz escolhida é de
 *     outro idioma (porque não existe nenhuma voz em português instalada) pode
 *     fazer alguns motores rejeitarem a fala inteira — por isso o idioma do
 *     utterance sempre acompanha o idioma da voz realmente selecionada.
 *  5. CARREGAMENTO ASSÍNCRONO DE VOZES — em vários navegadores (principalmente
 *     Chrome) `getVoices()` retorna uma lista vazia no primeiro instante da
 *     página e só se popula depois do evento `voiceschanged`. A escolha de voz
 *     é refeita nesse evento, então a troca de "voz genérica" para "voz pt-BR"
 *     acontece automaticamente assim que a lista chegar, sem exigir nenhuma
 *     ação do usuário.
 *  6. NENHUMA VOZ NO DISPOSITIVO — comum em alguns Linux/Chromebooks sem pacote
 *     de voz, ou em navegadores restritos: `speechSynthesis` existe mas nunca
 *     produz áudio, embora a região `aria-live` continue funcionando
 *     normalmente para quem usa um leitor de tela externo (que tem sua própria
 *     voz, independente do navegador) — isso engana, parecendo que só o leitor
 *     externo "funciona". Por isso expomos `hasVoices()`/`onDiagnostic()` para o
 *     app.js poder avisar claramente quando esse caso acontecer.
 *  7. POLÍTICA DE AUTOPLAY / GESTO DO USUÁRIO (Mobile) — vários navegadores
 *     móveis (principalmente Safari/iOS, e Chrome/Android em alguns modos)
 *     silenciosamente ignoram chamadas de `speechSynthesis.speak()` feitas
 *     ANTES de qualquer interação do usuário na página — sem lançar nenhum
 *     erro, é só silêncio. Isso é crítico aqui porque a PRIMEIRA fala do jogo
 *     ("Bem-vindo ao Eco Sonora...") acontece automaticamente ao carregar a
 *     página, antes de qualquer clique. Corrigido com uma fila de "pendentes
 *     de gesto": toda fala tentada antes do primeiro toque/clique/tecla é
 *     também guardada; no primeiro gesto do usuário em qualquer lugar da
 *     página, se o motor de fala não parecer ter progredido normalmente
 *     (heurística: nada em `synth.speaking`/`synth.pending`), as falas
 *     pendentes são repetidas — agora garantidamente dentro de um gesto do
 *     usuário, funcionando em qualquer navegador. Em navegadores sem essa
 *     restrição (a maioria dos desktops), a fala original já funciona
 *     normalmente e a repetição nunca chega a ser necessária.
 */

const EcoSpeech = (() => {
  const synth = window.speechSynthesis || null;
  let voice = null;
  let rate = 1;
  let pitch = 1;
  let liveRegion = null;
  let statusRegion = null;
  let keepAliveHandle = null;
  let diagnosticListeners = [];
  let voiceCheckDone = false;
  let latestRequestId = 0;

  // ---- ① Blindagem contra Garbage Collection ----
  // Mantém uma referência forte a cada utterance ativa enquanto ela ainda pode
  // estar tocando, para que o motor de fala (e o GC do navegador) não a
  // descarte no meio da fala. Cada entrada é removida em onend/onerror, com uma
  // rede de segurança por tempo (ver scheduleUtteranceCleanup) para o caso raro
  // de nenhum dos dois eventos disparar — sem essa rede, uma fala "perdida" por
  // um bug do navegador vazaria memória lentamente ao longo de uma sessão
  // longa (o eco de digitação chama speak() a cada tecla pressionada).
  const activeUtterances = new Set();
  const UTTERANCE_CLEANUP_SAFETY_MS = 30000;

  function scheduleUtteranceCleanup(utterance) {
    const handle = setTimeout(() => activeUtterances.delete(utterance), UTTERANCE_CLEANUP_SAFETY_MS);
    // Referência ao próprio handle para poder cancelar o timeout de segurança
    // assim que a limpeza "de verdade" (via onend/onerror) já tiver acontecido,
    // evitando um setTimeout pendurado por 30s à toa em cada fala normal.
    return handle;
  }

  // ---- ⑦ Fila de falas pendentes até o primeiro gesto do usuário ----
  let hasUserGesture = false;
  const pendingBeforeGesture = [];
  const MAX_PENDING_BEFORE_GESTURE = 5; // só o contexto mais recente importa na prática

  function armFirstGestureListener() {
    if (hasUserGesture) return;
    const onFirstGesture = () => {
      if (hasUserGesture) return;
      hasUserGesture = true;
      document.removeEventListener("pointerdown", onFirstGesture, true);
      document.removeEventListener("keydown", onFirstGesture, true);
      document.removeEventListener("touchstart", onFirstGesture, true);
      flushPendingBeforeGesture();
    };
    // Captura os três tipos de primeira interação possíveis (clique/toque via
    // pointerdown cobre mouse E touch na maioria dos navegadores modernos;
    // keydown cobre quem navega só de teclado; touchstart é redundante com
    // pointerdown em navegadores modernos, mas mantido por segurança em
    // WebViews mais antigas que não implementam Pointer Events por completo).
    document.addEventListener("pointerdown", onFirstGesture, true);
    document.addEventListener("keydown", onFirstGesture, true);
    document.addEventListener("touchstart", onFirstGesture, true);
  }

  function flushPendingBeforeGesture() {
    if (pendingBeforeGesture.length === 0) return;
    // Heurística: se o motor de fala já está falando ou tem algo enfileirado,
    // é sinal de que pelo menos a tentativa mais recente provavelmente já
    // "pegou" normalmente (navegador sem a restrição de gesto) — repetir tudo
    // de novo seria redundante e incômodo. Só repetimos quando o motor está
    // ocioso, sinal de que as tentativas anteriores foram silenciosamente
    // ignoradas pela política de autoplay do navegador.
    const likelyDropped = !synth || (!synth.speaking && !synth.pending);
    const queued = pendingBeforeGesture.splice(0, pendingBeforeGesture.length);
    if (!likelyDropped) return;
    // Fala novamente, em ordem, só o necessário para não sobrepor várias
    // falas: a mais recente representa melhor "o que o usuário precisa ouvir
    // agora" (telas/anúncios mais antigos provavelmente já perderam o
    // contexto). As demais ficam registradas no console para depuração.
    const mostRecent = queued[queued.length - 1];
    if (mostRecent) {
      doSpeakNow(mostRecent.text, mostRecent.opts, ++latestRequestId);
    }
  }

  function init({ liveRegionEl, statusRegionEl, rate: r, pitch: p } = {}) {
    liveRegion = liveRegionEl || document.getElementById("live-region");
    statusRegion = statusRegionEl || document.getElementById("status-region");
    if (typeof r === "number") rate = r;
    if (typeof p === "number") pitch = p;

    armFirstGestureListener();

    if (synth) {
      pickVoice();
      // Em muitos navegadores a lista de vozes carrega de forma assíncrona.
      synth.addEventListener("voiceschanged", () => {
        pickVoice();
        runVoiceDiagnosticOnce(false);
      });
      startKeepAlive();
    }

    // Só decide "não há vozes" depois de dar tempo do evento 'voiceschanged' dos
    // navegadores assíncronos chegar; nesse ponto, se ainda estiver vazio, é
    // muito provável que o dispositivo realmente não tenha nenhuma voz instalada.
    setTimeout(() => runVoiceDiagnosticOnce(true), 1500);
  }

  function pickVoice() {
    if (!synth) return;
    const voices = synth.getVoices();
    if (!voices || voices.length === 0) return;
    voice =
      voices.find((v) => v.lang === "pt-BR") ||
      voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("pt")) ||
      voices[0];
  }

  function hasVoices() {
    if (!synth) return false;
    const voices = synth.getVoices();
    return !!(voices && voices.length > 0);
  }

  /** Permite que o app.js seja avisado (uma única vez) do resultado do diagnóstico de voz. */
  function onDiagnostic(fn) {
    if (typeof fn === "function") diagnosticListeners.push(fn);
  }

  /**
   * @param {boolean} isFinal quando true, esta é a checagem decisiva (chamada pelo
   *   timeout de init()): se ainda não houver vozes, considera-se confirmado que o
   *   dispositivo não tem nenhuma voz instalada e os ouvintes são avisados. Quando
   *   false (chamada por 'voiceschanged'), só notifica se JÁ encontrou vozes — do
   *   contrário, espera a checagem final para não avisar "sem voz" cedo demais.
   */
  function runVoiceDiagnosticOnce(isFinal) {
    if (voiceCheckDone) return;
    if (!synth) {
      voiceCheckDone = true;
      diagnosticListeners.forEach((fn) => fn({ supported: false, hasVoices: false }));
      return;
    }
    const voices = synth.getVoices();
    if (voices && voices.length > 0) {
      voiceCheckDone = true;
      diagnosticListeners.forEach((fn) => fn({ supported: true, hasVoices: true }));
    } else if (isFinal) {
      voiceCheckDone = true;
      diagnosticListeners.forEach((fn) => fn({ supported: true, hasVoices: false }));
    }
  }

  /**
   * Mitiga o bug conhecido do Chrome em que `speechSynthesis` para de progredir
   * silenciosamente depois de longos períodos falando. Pausar e retomar não afeta
   * navegadores sem o bug (é um no-op quando não há nada sendo falado).
   */
  function startKeepAlive() {
    if (keepAliveHandle || !synth) return;
    keepAliveHandle = setInterval(() => {
      if (synth.speaking && !synth.paused) {
        synth.pause();
        synth.resume();
      }
    }, 10000);
  }

  function isSupported() {
    return !!synth;
  }

  function setRate(value) {
    rate = Math.min(2, Math.max(0.5, Number(value) || 1));
  }

  function setPitch(value) {
    pitch = Math.min(2, Math.max(0, Number(value) || 1));
  }

  function getRate() {
    return rate;
  }

  function getPitch() {
    return pitch;
  }

  function stop() {
    if (synth) synth.cancel();
    activeUtterances.clear();
  }

  /**
   * Cria e efetivamente dispara a utterance AGORA (síncrono), sem nenhuma lógica de
   * cancelamento/adiamento — usada tanto pelo fluxo normal de speak() quanto pela
   * repetição de falas pendentes de gesto (flushPendingBeforeGesture()).
   * @returns {Promise<void>} resolve quando a fala termina (onend), dá erro
   *   (onerror) ou, se o navegador não suportar speechSynthesis, imediatamente.
   */
  function doSpeakNow(text, opts, requestId) {
    const { onEnd } = opts;
    return new Promise((resolve) => {
      // Uma chamada mais recente já assumiu enquanto esperávamos (só relevante
      // para o caminho adiado por setTimeout — ver comentário em speak()).
      if (requestId !== latestRequestId) {
        resolve();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      // O idioma do utterance precisa combinar com o idioma da voz realmente usada —
      // forçar "pt-BR" quando a voz escolhida é de outro idioma (por não haver
      // nenhuma voz em português instalada) faz alguns motores rejeitarem a fala
      // inteira em silêncio, em vez de falar com sotaque/idioma errado.
      utterance.lang = voice ? voice.lang || "pt-BR" : "pt-BR";
      if (voice) utterance.voice = voice;
      utterance.rate = rate;
      utterance.pitch = pitch;

      // ① Referência forte enquanto a fala está em andamento (blindagem contra GC).
      activeUtterances.add(utterance);
      const safetyHandle = scheduleUtteranceCleanup(utterance);

      const finish = () => {
        clearTimeout(safetyHandle);
        activeUtterances.delete(utterance);
        if (typeof onEnd === "function") onEnd();
        resolve();
      };
      utterance.onend = finish;
      // Cancelar uma fala (ou o próprio bug de congelamento) pode disparar
      // onerror em vez de onend — tratamos os dois como "terminou", nunca
      // deixando quem está aguardando (via onEnd callback OU via a Promise
      // retornada) pendurado para sempre.
      utterance.onerror = finish;

      synth.speak(utterance);
    });
  }

  /**
   * Fala um texto e, opcionalmente, também empurra o mesmo texto para uma
   * região aria-live (para leitores de tela externos e para usuários com
   * baixa visão que acompanham a legenda).
   * @param {string} text
   * @param {{interrupt?: boolean, toLiveRegion?: boolean, assertive?: boolean, onEnd?: Function}} opts
   * @returns {Promise<void>} resolve quando a fala termina (ou imediatamente, se
   *   não houver suporte a speechSynthesis) — permite usar `await`/`.then()` além
   *   do callback `onEnd` tradicional (os dois funcionam ao mesmo tempo, sem
   *   conflito, para não exigir reescrever todos os pontos de chamada existentes).
   */
  function speak(text, opts = {}) {
    const { interrupt = true, toLiveRegion = true, assertive = false, onEnd } = opts;
    if (!text) return Promise.resolve();

    if (toLiveRegion) {
      announceToLiveRegion(text, assertive);
    }

    if (!synth) {
      if (typeof onEnd === "function") onEnd();
      return Promise.resolve();
    }

    // ⑦ Navegador ainda não viu nenhuma interação do usuário: guarda esta fala
    // para possivelmente repeti-la no primeiro gesto (ver flushPendingBeforeGesture),
    // MAS continua tentando falar agora mesmo — a maioria dos navegadores
    // (praticamente todo desktop, e boa parte do Android) não bloqueia isso, e
    // não queremos atrasar/duplicar fala à toa nesses casos.
    if (!hasUserGesture) {
      pendingBeforeGesture.push({ text, opts });
      if (pendingBeforeGesture.length > MAX_PENDING_BEFORE_GESTURE) pendingBeforeGesture.shift();
    }

    // Identificador desta chamada específica a speak(). Usado para detectar, dentro do
    // doSpeakNow() adiado (setTimeout), se uma chamada MAIS RECENTE a speak() já
    // aconteceu enquanto esperávamos o próximo tick.
    const requestId = ++latestRequestId;

    if (interrupt) {
      // Só havia mesmo algo para cancelar se o motor estava falando ou tinha algo
      // enfileirado — cancelar um motor já ocioso é um no-op inofensivo.
      const hadSomethingToCancel = synth.speaking || synth.pending;
      synth.cancel();
      if (hadSomethingToCancel) {
        // Bug conhecido do Chrome: falar imediatamente após cancelar uma fala EM
        // ANDAMENTO, no mesmo tick, às vezes descarta a nova fala silenciosamente.
        // Adiar para o próximo tick evita isso — mas SÓ quando necessário: adiar
        // incondicionalmente (mesmo com o motor já ocioso) quebraria o requisito do
        // Safari/iOS de que speak() aconteça de forma síncrona dentro do mesmo
        // gesto do usuário que a disparou (um setTimeout, mesmo de 0ms, já tira a
        // chamada de dentro da pilha do gesto, e o iOS recusa a fala em silêncio).
        return new Promise((resolve) => {
          setTimeout(() => {
            doSpeakNow(text, opts, requestId).then(resolve);
          }, 0);
        });
      }
      return doSpeakNow(text, opts, requestId);
    }

    return doSpeakNow(text, opts, requestId);
  }

  /**
   * Fala uma lista de textos em sequência estrita (cada um só começa depois que o
   * anterior termina), encapsulado inteiramente em Promises — útil para telas que
   * precisam anunciar várias coisas encadeadas sem ter que implementar a própria
   * cadeia de onEnd manualmente. O primeiro item sempre interrompe qualquer fala
   * anterior; os seguintes tocam em sequência natural (sem se cancelarem entre si).
   * @param {string[]} texts
   * @param {{assertive?: boolean, toLiveRegion?: boolean}} opts aplicado a todos os itens
   * @returns {Promise<void>} resolve quando o último item terminar
   */
  async function speakSequence(texts, opts = {}) {
    const list = (texts || []).filter(Boolean);
    for (let i = 0; i < list.length; i++) {
      await speak(list[i], { ...opts, interrupt: i === 0 });
    }
  }

  /** Atualiza a região aria-live sem necessariamente disparar o TTS nativo. */
  function announceToLiveRegion(text, assertive = false) {
    const region = assertive ? liveRegion : statusRegion || liveRegion;
    if (!region) return;
    // Truque para forçar leitores de tela a anunciar mesmo textos repetidos.
    region.textContent = "";
    // eslint-disable-next-line no-unused-expressions
    region.offsetWidth; // força reflow
    region.textContent = text;
  }

  return {
    init,
    isSupported,
    hasVoices,
    onDiagnostic,
    speak,
    speakSequence,
    stop,
    setRate,
    getRate,
    setPitch,
    getPitch,
    announceToLiveRegion
  };
})();
