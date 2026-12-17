/**
 * audio-manager.js — Motor de áudio do Eco Sonora
 * ------------------------------------------------------------
 * Os 170 sons do catálogo (10 sons base + 16 pacotes de 10 sons) são
 * GRAVAÇÕES REAIS de uso livre: BigSoundBank.com (Joseph Sardin, CC0 1.0)
 * e amostras de instrumentos da University of Iowa (sem restrições). Os arquivos ficam em sounds/ e a
 * lista com a origem de cada um está em js/sound-files.js (gerado por
 * tools/process-sounds.mjs). Ver também CREDITOS.md.
 *
 * Os arquivos são carregados sob demanda (fetch + decodeAudioData) e
 * guardados em memória; o service worker os deixa disponíveis offline.
 *
 * Os sons de aviso do jogo (vitória, erro e tique-taque do cronômetro)
 * também são gravações reais, tocadas pelas mesmas funções.
 *
 * Também expõe o feedback háptico (Vibration API).
 */

const EcoAudio = (() => {
  let ctx = null;
  let vibrationEnabled = true;
  // Quantos sons do jogo estão tocando agora (um som avulso ou uma sequência inteira,
  // contando os intervalos entre os sons). A música de fundo (music-manager.js) fica
  // em silêncio enquanto isso for maior que zero, para não atrapalhar a escuta.
  let busyCount = 0;

  function isBusy() {
    return busyCount > 0;
  }

  function getContext() {
    return ensureContext();
  }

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
    preloadSounds(UI_SOUNDS); // deixa os sons de aviso prontos para tocar na hora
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
  // Catálogo de sons (nome falado e pacote). O áudio de cada um é o
  // arquivo indicado em js/sound-files.js.
  // ----------------------------------------------------------------

  const SOUND_LIBRARY = {
    chuva: { label: "Chuva", pack: "base" },
    sino: { label: "Sino", pack: "base" },
    mar: { label: "Mar", pack: "base" },
    passaro: { label: "Pássaro", pack: "base" },
    trovao: { label: "Trovão", pack: "base" },
    passos: { label: "Passos", pack: "base" },
    cachorro: { label: "Cachorro", pack: "animais_domesticos" },
    gato: { label: "Gato", pack: "animais_domesticos" },
    galo: { label: "Galo", pack: "animais_domesticos" },
    piano: { label: "Piano", pack: "instrumentos" },
    flauta: { label: "Flauta", pack: "instrumentos" },
    violao: { label: "Violão", pack: "instrumentos" },
    buzina: { label: "Buzina", pack: "ambiente_urbano" },
    sirene: { label: "Sirene", pack: "ambiente_urbano" },
    moto: { label: "Moto", pack: "veiculos_terrestres" },
    fogueira: { label: "Fogueira", pack: "base" },
    torneira: { label: "Torneira", pack: "base" },
    telefone: { label: "Telefone", pack: "base" },
    campainha: { label: "Campainha", pack: "base" },
    bicicleta: { label: "Bicicleta", pack: "veiculos_terrestres" },
    caminhonete: { label: "Caminhonete", pack: "veiculos_terrestres" },
    caminhao: { label: "Caminhão", pack: "veiculos_terrestres" },
    trator: { label: "Trator", pack: "veiculos_terrestres" },
    onibus: { label: "Ônibus", pack: "veiculos_terrestres" },
    trem: { label: "Trem", pack: "veiculos_terrestres" },
    ambulancia: { label: "Ambulância", pack: "veiculos_terrestres" },
    patinete: { label: "Patinete", pack: "veiculos_terrestres" },
    carroca: { label: "Carroça", pack: "veiculos_terrestres" },
    helicoptero: { label: "Helicóptero", pack: "veiculos_aereos_aquaticos" },
    aviao: { label: "Avião", pack: "veiculos_aereos_aquaticos" },
    ovni: { label: "Óvni", pack: "veiculos_aereos_aquaticos" },
    barco: { label: "Barco", pack: "veiculos_aereos_aquaticos" },
    navio: { label: "Navio", pack: "veiculos_aereos_aquaticos" },
    submarino: { label: "Submarino", pack: "veiculos_aereos_aquaticos" },
    espaconave: { label: "Espaçonave", pack: "veiculos_aereos_aquaticos" },
    veleiro: { label: "Veleiro", pack: "veiculos_aereos_aquaticos" },
    drone: { label: "Drone", pack: "veiculos_aereos_aquaticos" },
    canoa: { label: "Canoa", pack: "veiculos_aereos_aquaticos" },
    motosserra: { label: "Motosserra", pack: "maquinas_ferramentas" },
    retroescavadeira: { label: "Retroescavadeira", pack: "maquinas_ferramentas" },
    furadeira: { label: "Furadeira", pack: "maquinas_ferramentas" },
    britadeira: { label: "Britadeira", pack: "maquinas_ferramentas" },
    serra: { label: "Serra elétrica", pack: "maquinas_ferramentas" },
    guindaste: { label: "Guindaste", pack: "maquinas_ferramentas" },
    compressor: { label: "Compressor", pack: "maquinas_ferramentas" },
    marreta: { label: "Marreta", pack: "maquinas_ferramentas" },
    parafusadeira: { label: "Parafusadeira", pack: "maquinas_ferramentas" },
    esmeril: { label: "Esmeril", pack: "maquinas_ferramentas" },
    arcondicionado: { label: "Ar-condicionado", pack: "eletrodomesticos" },
    ventilador: { label: "Ventilador", pack: "eletrodomesticos" },
    aspirador: { label: "Aspirador de pó", pack: "eletrodomesticos" },
    geladeira: { label: "Geladeira", pack: "eletrodomesticos" },
    microondas: { label: "Micro-ondas", pack: "eletrodomesticos" },
    secador: { label: "Secador de cabelo", pack: "eletrodomesticos" },
    lavadora: { label: "Máquina de lavar", pack: "eletrodomesticos" },
    batedeira: { label: "Batedeira", pack: "eletrodomesticos" },
    exaustor: { label: "Exaustor", pack: "eletrodomesticos" },
    lavaloucas: { label: "Lava-louças", pack: "eletrodomesticos" },
    violoncelo: { label: "Violoncelo", pack: "instrumentos" },
    bateria: { label: "Bateria", pack: "instrumentos" },
    trompete: { label: "Trompete", pack: "instrumentos" },
    saxofone: { label: "Saxofone", pack: "instrumentos" },
    violino: { label: "Violino", pack: "instrumentos" },
    clarinete: { label: "Clarinete", pack: "instrumentos" },
    xilofone: { label: "Xilofone", pack: "instrumentos" },
    vaca: { label: "Vaca", pack: "animais_domesticos" },
    cavalo: { label: "Cavalo", pack: "animais_domesticos" },
    burro: { label: "Burro", pack: "animais_domesticos" },
    marreco: { label: "Pato (marreco)", pack: "animais_domesticos" },
    ovelha: { label: "Ovelha", pack: "animais_domesticos" },
    coelho: { label: "Coelho", pack: "animais_domesticos" },
    papagaio: { label: "Papagaio", pack: "animais_domesticos" },
    jaguatirica: { label: "Jaguatirica", pack: "animais_selvagens" },
    cervo: { label: "Cervo", pack: "animais_selvagens" },
    sapo: { label: "Sapo", pack: "animais_selvagens" },
    morcego: { label: "Morcego", pack: "animais_selvagens" },
    ourico: { label: "Ouriço", pack: "animais_selvagens" },
    coruja: { label: "Coruja", pack: "animais_selvagens" },
    naja: { label: "Cobra (naja)", pack: "animais_selvagens" },
    faisao: { label: "Faisão", pack: "animais_selvagens" },
    corvo: { label: "Corvo", pack: "animais_selvagens" },
    gralha: { label: "Gralha", pack: "animais_selvagens" },
    cigarra: { label: "Cigarra", pack: "aves_insetos" },
    grilo: { label: "Grilo", pack: "aves_insetos" },
    abelha: { label: "Abelha", pack: "aves_insetos" },
    rouxinol: { label: "Rouxinol", pack: "aves_insetos" },
    colibri: { label: "Colibri", pack: "aves_insetos" },
    pomba: { label: "Pomba", pack: "aves_insetos" },
    andorinha: { label: "Andorinha", pack: "aves_insetos" },
    mosca: { label: "Mosca", pack: "aves_insetos" },
    vespa: { label: "Vespa", pack: "aves_insetos" },
    gaivota: { label: "Gaivota", pack: "aves_insetos" },
    canteiro: { label: "Obra em construção", pack: "ambiente_urbano" },
    multidao: { label: "Multidão", pack: "ambiente_urbano" },
    megafone: { label: "Megafone", pack: "ambiente_urbano" },
    transito: { label: "Trânsito", pack: "ambiente_urbano" },
    metro: { label: "Metrô", pack: "ambiente_urbano" },
    catraca: { label: "Catraca", pack: "ambiente_urbano" },
    fogos: { label: "Fogos de artifício", pack: "ambiente_urbano" },
    alarme: { label: "Alarme", pack: "ambiente_urbano" },
    tempestade: { label: "Tempestade", pack: "fenomenos_natureza" },
    avalanche: { label: "Avalanche", pack: "fenomenos_natureza" },
    furacao: { label: "Furacão", pack: "fenomenos_natureza" },
    riacho: { label: "Riacho", pack: "fenomenos_natureza" },
    goteira: { label: "Goteira", pack: "fenomenos_natureza" },
    nevasca: { label: "Nevasca", pack: "fenomenos_natureza" },
    cachoeira: { label: "Cachoeira", pack: "fenomenos_natureza" },
    gelo: { label: "Gelo", pack: "fenomenos_natureza" },
    geiser: { label: "Gêiser", pack: "fenomenos_natureza" },
    vendaval: { label: "Vendaval", pack: "fenomenos_natureza" },
    bola: { label: "Bola quicando", pack: "esportes" },
    apito: { label: "Apito", pack: "esportes" },
    torcida: { label: "Torcida", pack: "esportes" },
    pinguepongue: { label: "Pingue-pongue", pack: "esportes" },
    boxe: { label: "Boxe", pack: "esportes" },
    skate: { label: "Skate", pack: "esportes" },
    raquete: { label: "Raquete", pack: "esportes" },
    arquibancada: { label: "Arquibancada", pack: "esportes" },
    mergulho: { label: "Mergulho", pack: "esportes" },
    corrida: { label: "Corrida", pack: "esportes" },
    panela: { label: "Panela fervendo", pack: "cozinha" },
    fritura: { label: "Fritura", pack: "cozinha" },
    pipoca: { label: "Pipoca", pack: "cozinha" },
    cafeteira: { label: "Cafeteira", pack: "cozinha" },
    chaleira: { label: "Chaleira", pack: "cozinha" },
    canivete: { label: "Canivete cortando", pack: "cozinha" },
    forno: { label: "Forno", pack: "cozinha" },
    torradeira: { label: "Torradeira", pack: "cozinha" },
    garrafa: { label: "Garrafa", pack: "cozinha" },
    colher: { label: "Colher batendo", pack: "cozinha" },
    confete: { label: "Confete", pack: "festa" },
    serpentina: { label: "Serpentina", pack: "festa" },
    aplausos: { label: "Aplausos", pack: "festa" },
    gargalhada: { label: "Gargalhada", pack: "festa" },
    assobio: { label: "Assobio", pack: "festa" },
    rolha: { label: "Rolha estourando", pack: "festa" },
    maracas: { label: "Maracás", pack: "festa" },
    pandeiro: { label: "Pandeiro", pack: "festa" },
    brinde: { label: "Brinde", pack: "festa" },
    chocalho: { label: "Chocalho", pack: "festa" },
    teclado: { label: "Teclado", pack: "escritorio_tecnologia" },
    impressora: { label: "Impressora", pack: "escritorio_tecnologia" },
    celular: { label: "Celular", pack: "escritorio_tecnologia" },
    notificacao: { label: "Notificação", pack: "escritorio_tecnologia" },
    camera: { label: "Câmera", pack: "escritorio_tecnologia" },
    grampeador: { label: "Grampeador", pack: "escritorio_tecnologia" },
    apontador: { label: "Apontador", pack: "escritorio_tecnologia" },
    calculadora: { label: "Calculadora", pack: "escritorio_tecnologia" },
    mouse: { label: "Mouse", pack: "escritorio_tecnologia" },
    controle: { label: "Controle remoto", pack: "escritorio_tecnologia" },
    espirro: { label: "Espirro", pack: "corpo_humano" },
    tosse: { label: "Tosse", pack: "corpo_humano" },
    beijo: { label: "Beijo", pack: "corpo_humano" },
    bocejo: { label: "Bocejo", pack: "corpo_humano" },
    palmas: { label: "Palmas", pack: "corpo_humano" },
    respiracao: { label: "Respiração", pack: "corpo_humano" },
    ronco: { label: "Ronco", pack: "corpo_humano" },
    risada: { label: "Risada", pack: "corpo_humano" },
    coracao: { label: "Coração batendo", pack: "corpo_humano" },
    mastigacao: { label: "Mastigação", pack: "corpo_humano" },
    dragao: { label: "Dragão", pack: "fantasia" },
    fantasma: { label: "Fantasma", pack: "fantasia" },
    androide: { label: "Robô (andróide)", pack: "fantasia" },
    laser: { label: "Laser", pack: "fantasia" },
    bruxa: { label: "Bruxa", pack: "fantasia" },
    explosao: { label: "Explosão", pack: "fantasia" },
    teletransporte: { label: "Teletransporte", pack: "fantasia" },
    feitico: { label: "Feitiço", pack: "fantasia" },
    monstro: { label: "Monstro", pack: "fantasia" },
    zumbi: { label: "Zumbi", pack: "fantasia" }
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

  const SOUND_FILES = (typeof self !== "undefined" && self.ECO_SOUND_FILES) || {};
  const bufferCache = new Map(); // chave -> Promise<AudioBuffer|null>

  /** Carrega (uma vez) e decodifica o arquivo de um som. Resolve null se falhar. */
  function loadBuffer(key) {
    if (bufferCache.has(key)) return bufferCache.get(key);
    const c = ensureContext();
    const entry = SOUND_FILES[key];
    if (!c || !entry) return Promise.resolve(null);
    const promise = fetch(entry.file)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then(
        (data) =>
          new Promise((resolve, reject) => {
            // forma com callbacks: funciona também no Safari antigo
            c.decodeAudioData(data, resolve, reject);
          })
      )
      .catch((err) => {
        console.warn(`[EcoAudio] não foi possível carregar o som "${key}":`, err);
        bufferCache.delete(key); // permite tentar de novo depois
        return null;
      });
    bufferCache.set(key, promise);
    return promise;
  }

  /** Pré-carrega uma lista de sons (ex.: os sons de uma rodada antes de tocá-la). */
  function preloadSounds(keys) {
    return Promise.all((keys || []).map((k) => loadBuffer(k)));
  }

  /** Toca um único som pelo identificador e resolve a Promise quando termina. */
  async function playSound(key) {
    const c = ensureContext();
    if (!c || !SOUND_LIBRARY[key]) return;
    const buffer = await loadBuffer(key);
    if (!buffer) {
      // Arquivo indisponível: pausa curta para não quebrar o ritmo da sequência.
      await new Promise((resolve) => setTimeout(resolve, 600));
      return;
    }
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.connect(c.destination);
    busyCount++;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        busyCount--;
        resolve();
      };
      src.onended = finish;
      // garantia caso "onended" não dispare (aba em segundo plano, etc.)
      setTimeout(finish, buffer.duration * 1000 + 250);
      src.start(c.currentTime + 0.02);
    });
  }

  /**
   * Toca uma sequência de sons com intervalo entre eles.
   * @param {string[]} keys
   * @param {number} intervalMs intervalo de silêncio entre um som e outro
   * @param {(index:number, key:string)=>void} onEach chamado ao iniciar cada som (para destacar na UI)
   */
  async function playSequence(keys, intervalMs, onEach) {
    // Carrega tudo antes de começar, para o ritmo entre os sons ficar regular.
    await preloadSounds(keys);
    busyCount++;
    try {
      for (let i = 0; i < keys.length; i++) {
        if (typeof onEach === "function") onEach(i, keys[i]);
        await playSound(keys[i]);
        if (i < keys.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, intervalMs));
        }
      }
    } finally {
      busyCount--;
    }
  }

  // ----------------------------------------------------------------
  // Sons dos personagens (vinheta e marca, pasta characters/)
  // ----------------------------------------------------------------

  const fileBufferCache = new Map(); // caminho -> Promise<AudioBuffer|null>
  let currentFileSource = null;
  let currentFileFinish = null;

  function loadFileBuffer(file) {
    if (fileBufferCache.has(file)) return fileBufferCache.get(file);
    const c = ensureContext();
    if (!c) return Promise.resolve(null);
    const promise = fetch(file)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => new Promise((resolve, reject) => c.decodeAudioData(data, resolve, reject)))
      .catch((err) => {
        console.warn(`[EcoAudio] não foi possível carregar "${file}":`, err);
        fileBufferCache.delete(file);
        return null;
      });
    fileBufferCache.set(file, promise);
    return promise;
  }

  /** Interrompe o som de personagem que estiver tocando (ex.: ao passar rápido pela lista). */
  function stopFile() {
    if (currentFileSource) {
      try {
        currentFileSource.stop();
      } catch (err) {
        /* já tinha parado */
      }
    }
    if (currentFileFinish) currentFileFinish();
  }

  /**
   * Toca um arquivo de som avulso (vinheta ou marca de personagem) e resolve quando
   * termina ou é interrompido por stopFile(). Só um toca por vez. Conta como "som do
   * jogo" para a música de fundo se calar e a voz não falar por cima.
   */
  async function playFile(file, { gain = 1 } = {}) {
    stopFile();
    const c = ensureContext();
    if (!c) return;
    const buffer = await loadFileBuffer(file);
    if (!buffer) return;
    stopFile(); // outro playFile pode ter começado enquanto este carregava
    const src = c.createBufferSource();
    src.buffer = buffer;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g);
    g.connect(c.destination);
    busyCount++;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        busyCount--;
        if (currentFileSource === src) {
          currentFileSource = null;
          currentFileFinish = null;
        }
        resolve();
      };
      currentFileSource = src;
      currentFileFinish = finish;
      src.onended = finish;
      setTimeout(finish, buffer.duration * 1000 + 250);
      src.start(c.currentTime + 0.02);
    });
  }

  /**
   * Prova de Iniciação: toca um barulho de fundo (repetido até completar `durationS`)
   * com um som do catálogo "escondido" no meio, mais baixo. Resolve ao terminar.
   */
  async function playHidden(bgKey, targetKey, { bgGain = 0.9, targetGain = 0.45, targetAt = 1.3, durationS = 4.5 } = {}) {
    const c = ensureContext();
    if (!c) return;
    const [bg, target] = await Promise.all([loadBuffer(bgKey), loadBuffer(targetKey)]);
    if (!bg || !target) return;
    const t0 = c.currentTime + 0.05;
    const bgGainNode = c.createGain();
    bgGainNode.gain.setValueAtTime(bgGain, t0);
    bgGainNode.gain.setValueAtTime(bgGain, t0 + durationS - 0.6);
    bgGainNode.gain.linearRampToValueAtTime(0.0001, t0 + durationS);
    bgGainNode.connect(c.destination);
    const bgSrc = c.createBufferSource();
    bgSrc.buffer = bg;
    bgSrc.loop = true;
    bgSrc.connect(bgGainNode);
    const tGain = c.createGain();
    tGain.gain.value = targetGain;
    tGain.connect(c.destination);
    const tSrc = c.createBufferSource();
    tSrc.buffer = target;
    tSrc.connect(tGain);
    busyCount++;
    bgSrc.start(t0);
    bgSrc.stop(t0 + durationS);
    tSrc.start(t0 + targetAt);
    await new Promise((resolve) => setTimeout(resolve, (durationS + 0.15) * 1000));
    busyCount--;
  }

  // ----------------------------------------------------------------
  // Sons de aviso do jogo (vitória, erro e tique-taque do cronômetro)
  // ----------------------------------------------------------------
  //
  // Também são gravações reais (ver CREDITOS.md):
  //  - ui_vitoria: glissando num glockenspiel (fase vencida);
  //  - ui_erro: batida forte num gongo (fase perdida);
  //  - ui_tique: tique de um relógio de parede (cronômetro);
  //  - ui_batida: tom grave de bateria (reforço quando o tempo está acabando).

  const UI_SOUNDS = ["ui_vitoria", "ui_erro", "ui_tique", "ui_batida"];

  /** Toca um som de aviso, com volume e velocidade ajustáveis, `delay` segundos depois. */
  function playUiSound(key, { gain = 1, rate = 1, delay = 0 } = {}) {
    const c = ensureContext();
    if (!c) return;
    loadBuffer(key).then((buffer) => {
      if (!buffer) return;
      const src = c.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      const g = c.createGain();
      g.gain.value = gain;
      src.connect(g);
      g.connect(c.destination);
      src.start(c.currentTime + 0.005 + delay);
    });
  }

  function playVictoryChord() {
    playUiSound("ui_vitoria", { gain: 0.8 });
    vibrate([40]);
  }

  function playErrorSting() {
    playUiSound("ui_erro", { gain: 0.8 });
    vibrate([60, 60, 120]);
  }

  // Tique-taque do relógio (fase de digitação). Fica mais tenso conforme o
  // tempo acaba, nos mesmos limiares (15/10/5 s) dos avisos falados:
  //  - "calm"     (> 15 s): um tique suave;
  //  - "warning"  (10-15 s): tique mais forte;
  //  - "tense"    (5-10 s): tique + "taque" (o mesmo tique, mais grave);
  //  - "critical" (<= 5 s): tique-taque + uma batida grave de tambor, que
  //    também ajuda quem ouve menos as frequências agudas.
  const CLOCK_TICK_TIERS = {
    calm: { gain: 0.35, double: false, thump: false },
    warning: { gain: 0.55, double: false, thump: false },
    tense: { gain: 0.75, double: true, thump: false },
    critical: { gain: 0.95, double: true, thump: true }
  };

  function clockTickTierFor(remainingSeconds) {
    if (remainingSeconds <= 5) return "critical";
    if (remainingSeconds <= 10) return "tense";
    if (remainingSeconds <= 15) return "warning";
    return "calm";
  }

  function playClockTick(remainingSeconds) {
    const seconds = Number.isFinite(remainingSeconds) ? remainingSeconds : 999;
    const p = CLOCK_TICK_TIERS[clockTickTierFor(seconds)];
    playUiSound("ui_tique", { gain: p.gain });
    if (p.double) playUiSound("ui_tique", { gain: p.gain * 0.7, rate: 0.8, delay: 0.14 });
    if (p.thump) playUiSound("ui_batida", { gain: 0.6 });
  }

  return {
    unlock,
    getContext,
    isBusy,
    setVibrationEnabled,
    vibrate,
    playSound,
    preloadSounds,
    playSequence,
    playFile,
    playHidden,
    stopFile,
    preloadFile: loadFileBuffer,
    playVictoryChord,
    playErrorSting,
    playClockTick,
    getSoundInfo,
    getCatalogKeys,
    BASE_CATALOG_KEYS,
    PACKS
  };
})();
