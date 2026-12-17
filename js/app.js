/**
 * app.js — Wiring de interface do Eco Sonora
 * ------------------------------------------------------------
 * Liga as telas do index.html à lógica de jogo (game.js), ao áudio
 * sintético (audio-manager.js), à narração (speech-manager.js) e à
 * persistência local (storage.js). É o único arquivo que manipula
 * o DOM diretamente.
 */

(function () {
  "use strict";

  let currentUser = null;
  let game = null;
  let currentScreenId = "login";

  let manualPauseActive = false;
  let replayInProgress = false;
  let galleryPlayToken = 0;

  const el = {};

  function cacheElements() {
    el.header = document.getElementById("header-player-info");
    el.voiceWarning = document.getElementById("voice-warning");

    el.loginForm = document.getElementById("login-form");
    el.inputNickname = document.getElementById("input-nickname");

    el.menuSummary = document.getElementById("menu-player-summary");

    el.characterList = document.getElementById("character-list");
    el.btnCharacterBack = document.getElementById("btn-character-back");

    el.galleryList = document.getElementById("gallery-list");
    el.campaignList = document.getElementById("campaign-list");

    el.gameHeading = document.getElementById("game-heading");
    el.gamePhaseStatus = document.getElementById("game-phase-status");
    el.gameCaption = document.getElementById("game-caption");
    el.timerDisplay = document.getElementById("timer-display");
    el.answerForm = document.getElementById("answer-form");
    el.answerInput = document.getElementById("answer-input");
    el.btnSubmitAnswer = document.getElementById("btn-submit-answer");
    el.btnReplay = document.getElementById("btn-replay");
    el.btnPause = document.getElementById("btn-pause");
    el.btnTime = document.getElementById("btn-time");

    el.resultHeading = document.getElementById("result-heading");
    el.resultBody = document.getElementById("result-body");
    el.resultActions = document.getElementById("result-actions");

    el.rankingBody = document.getElementById("ranking-body");

    el.shopBalance = document.getElementById("shop-balance");
    el.shopList = document.getElementById("shop-list");

    el.settingRate = document.getElementById("setting-rate");
    el.rateValue = document.getElementById("rate-value");
    el.settingPitch = document.getElementById("setting-pitch");
    el.pitchValue = document.getElementById("pitch-value");
    el.btnTestVoice = document.getElementById("btn-test-voice");
    el.settingVibration = document.getElementById("setting-vibration");
    el.settingMusic = document.getElementById("setting-music");
    el.btnMusic = document.getElementById("btn-music");
    el.resetConfirmRow = document.getElementById("reset-confirm-row");
  }

  /** Clima musical de cada tela (arquivos em music/, ver music-manager.js). */
  const MUSIC_BY_SCREEN = {
    login: "boas-vindas",
    initiation: "solene",
    bag: "acolhedora",
    character: "boas-vindas",
    menu: "acolhedora",
    ranking: "acolhedora",
    settings: "acolhedora",
    tutorial: "acolhedora",
    gallery: "solene",
    shop: "loja",
    campaign: "campanha",
    game: "campanha",
    result: "campanha"
  };

  /** Mostra a escolha de música atual no botão do topo e na tela de Configurações. */
  function renderMusicToggle() {
    const on = EcoMusic.isEnabled();
    el.btnMusic.textContent = on ? "🎵 Música: ligada" : "🔇 Música: desligada";
    el.btnMusic.setAttribute("aria-pressed", on ? "true" : "false");
    el.settingMusic.checked = on;
  }

  function setMusicEnabled(on) {
    EcoMusic.setEnabled(on);
    renderMusicToggle();
    EcoSpeech.speak(on ? "Música de fundo ligada." : "Música de fundo desligada.", {
      interrupt: true,
      assertive: true
    });
  }

  function showScreen(id, { announce } = {}) {
    EcoMusic.setMood(MUSIC_BY_SCREEN[id] || null);
    document.querySelectorAll(".screen").forEach((section) => {
      section.hidden = section.dataset.screen !== id;
    });
    currentScreenId = id;

    const target = document.querySelector(`[data-screen="${id}"]`);
    const heading = target ? target.querySelector("h1") : null;
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus();
    }
    if (announce) {
      EcoSpeech.speak(announce, { toLiveRegion: true, assertive: true });
    }
  }

  function goLogin(announce) {
    el.loginForm.reset();
    showScreen("login", { announce: announce || "Digite seu apelido para entrar." });
  }

  function goMenu(announce, { sound } = {}) {
    renderMenu();
    const text = announce || `Menu principal. ${menuSummaryText()}`;
    if (!sound) {
      showScreen("menu", { announce: text });
      return;
    }
    // Toca o som do personagem primeiro e só depois fala, para a voz não ficar por cima.
    showScreen("menu");
    EcoAudio.playFile(sound).then(() => {
      if (currentScreenId === "menu") EcoSpeech.speak(text, { toLiveRegion: true, assertive: true });
    });
  }

  // ----------------------------------------------------------------
  // Personagens (characters.js)
  // ----------------------------------------------------------------

  let characterFocusToken = 0;
  let choosingCharacter = false; // enquanto a vinheta da escolha toca, a lista não toca outras marcas

  function currentCharacter() {
    return currentUser ? EcoCharacters.get(currentUser.character) : null;
  }

  /** Passa as habilidades do personagem atual para as regras da fase (game.js). */
  function applyCharacterToGame() {
    if (!game) return;
    game.setModifiers(currentUser ? EcoCharacters.modifiersFor(currentUser.character) : null);
  }

  /** Depois de entrar: quem ainda não tem personagem vai escolher um; os outros vão ao menu. */
  function goAfterLogin(welcomeText) {
    const c = currentCharacter();
    if (!c) {
      goCharacter({ firstTime: true, welcomeText });
      return;
    }
    const gift = ensureBag() ? ` ${bagGiftText()}` : "";
    syncMapData();
    goMenu(`${welcomeText} Você está jogando com ${c.name}.${gift}`, { sound: EcoCharacters.marcaFile(c.id) });
  }

  function goCharacter({ firstTime = false, welcomeText = "" } = {}) {
    renderCharacters();
    el.btnCharacterBack.hidden = firstTime;
    const intro = firstTime
      ? `${welcomeText} Antes de começar, escolha quem você quer ser. São 10 personagens, cada um com seus próprios sons e uma habilidade.`
      : "Meu personagem. Escolha quem você quer ser.";
    showScreen("character", {
      announce: `${intro} Use Tab ou as setas para cima e para baixo para ouvir cada um, e Enter para escolher.`
    });
  }

  function characterLabel(c) {
    const chosen = currentUser && currentUser.character === c.id;
    return `${c.name}${chosen ? ", escolhido atualmente" : ""}. ${c.ability}`;
  }

  function renderCharacters() {
    el.characterList.innerHTML = "";
    EcoCharacters.LIST.forEach((c) => {
      const chosen = currentUser && currentUser.character === c.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "grid-item-btn" + (chosen ? " pack-owned" : "");
      btn.setAttribute("role", "listitem");
      btn.setAttribute("data-list-item", "");
      btn.dataset.characterId = c.id;
      btn.setAttribute("aria-label", characterLabel(c));
      btn.innerHTML = `
        <span class="grid-item-icon" aria-hidden="true">${c.emoji}</span>
        <span>${c.name}</span>
        <span class="grid-item-sub">${c.intro}</span>
        <span class="grid-item-sub"><strong>Habilidade:</strong> ${c.ability}</span>
        ${chosen ? '<span class="badge-pill">Escolhido</span>' : ""}
      `;
      btn.addEventListener("click", () => chooseCharacter(c.id));
      el.characterList.appendChild(btn);
    });
    // Deixa as marcas prontas para tocar sem atraso ao passar pela lista.
    EcoCharacters.LIST.forEach((c) => EcoAudio.preloadFile(EcoCharacters.marcaFile(c.id)));
  }

  /** Ao passar por um personagem: toca a marca dele e depois fala o nome e a habilidade. */
  function announceCharacterFocus(target) {
    const c = EcoCharacters.get(target.dataset.characterId);
    if (!c || choosingCharacter) return;
    const myToken = ++characterFocusToken;
    EcoSpeech.stop();
    EcoAudio.playFile(EcoCharacters.marcaFile(c.id)).then(() => {
      if (myToken !== characterFocusToken || document.activeElement !== target) return;
      EcoSpeech.speak(`${characterLabel(c)}, botão.`, { interrupt: true, toLiveRegion: true });
    });
  }

  async function chooseCharacter(id) {
    const c = EcoCharacters.get(id);
    if (!c || !currentUser || choosingCharacter) return;
    EcoAudio.unlock();
    const myToken = ++characterFocusToken;
    EcoSpeech.stop();
    EcoStorage.setCharacter(id);
    refreshCurrentUser();
    applyCharacterToGame();
    renderCharacters();
    const chosenBtn = el.characterList.querySelector(`[data-character-id="${id}"]`);
    if (chosenBtn) {
      suppressNextFocusAnnounce = chosenBtn;
      chosenBtn.focus();
    }
    choosingCharacter = true;
    el.characterList.querySelectorAll("button").forEach((b) => b.setAttribute("aria-disabled", "true"));
    try {
      await EcoAudio.playFile(EcoCharacters.vinhetaFile(id));
    } finally {
      choosingCharacter = false;
    }
    if (myToken !== characterFocusToken || currentScreenId !== "character") return;
    const chosenText = `Você agora é ${c.name}! ${c.intro} Sua habilidade: ${c.ability}`;
    if (!initiationPassed()) goInitiation({ lead: chosenText });
    else goMenu(ensureBag() ? `${chosenText} ${bagGiftText()}` : chosenText);
  }

  // ----------------------------------------------------------------
  // Prova de Iniciação (Etapa B)
  // ----------------------------------------------------------------
  // Três provas guardam o portão da Campanha, só para quem está começando:
  //  1) Prova do Ouvido: ouvir um som e escolher o nome entre 3 opções (3 seguidas);
  //  2) Prova da Memória: ouvir 3 sons e digitá-los na ordem;
  //  3) Prova do Desafio: achar o som escondido no meio de um barulho (2 seguidas).
  // Errar não tira nada: a prova da vez recomeça. Depois de 2 erros na mesma prova,
  // ela passa a ter uma dica (menos opções, som escondido mais alto, primeiras letras).

  const INITIATION_REWARD_COINS = 10;
  const INITIATION_NOISES = ["multidao", "transito", "vendaval", "torcida"];
  const INITIATION_STEPS = [
    {
      title: "Prova do Ouvido",
      questions: 3,
      intro: "Primeira prova: a Prova do Ouvido. Você vai ouvir um som de cada vez e escolher o nome dele entre as opções. Acerte três seguidos."
    },
    {
      title: "Prova da Memória",
      questions: 1,
      intro: "Segunda prova: a Prova da Memória. Você vai ouvir três sons. Depois, digite o nome deles na ordem, separados por espaço."
    },
    {
      title: "Prova do Desafio",
      questions: 2,
      intro: "Última prova: a Prova do Desafio. No meio de um barulho, um som está escondido, mais baixinho. Descubra qual é. Acerte dois seguidos."
    }
  ];

  const ini = { token: 0, step: 0, q: 0, failures: [0, 0, 0], current: null, replayUsed: false };

  function initiationPassed() {
    return !!(currentUser && currentUser.progress && currentUser.progress.initiationPassed);
  }

  function iniAlive(token) {
    return token === ini.token && currentScreenId === "initiation";
  }

  function shuffled(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function soundLabel(key) {
    const info = EcoAudio.getSoundInfo(key);
    return (info && info.label) || key;
  }

  function iniEls() {
    return {
      step: document.getElementById("initiation-step"),
      status: document.getElementById("initiation-status"),
      options: document.getElementById("initiation-options"),
      form: document.getElementById("initiation-form"),
      input: document.getElementById("initiation-input"),
      start: document.getElementById("btn-initiation-start"),
      campaign: document.getElementById("btn-initiation-campaign"),
      replay: document.getElementById("btn-initiation-replay")
    };
  }

  function iniHideAnswerAreas() {
    const e = iniEls();
    e.options.hidden = true;
    e.options.innerHTML = "";
    e.form.hidden = true;
    e.replay.hidden = true;
  }

  function goInitiation({ lead = "" } = {}) {
    ini.token++;
    ini.step = 0;
    ini.q = 0;
    ini.failures = [0, 0, 0];
    ini.current = null;
    const e = iniEls();
    iniHideAnswerAreas();
    e.start.hidden = false;
    e.campaign.hidden = true;
    e.step.textContent =
      "Antes da Campanha, todo personagem precisa passar por um portão guardado por três provas: " +
      "a Prova do Ouvido, a Prova da Memória e a Prova do Desafio.";
    e.status.textContent =
      "Errar não tira nada: a prova recomeça, e depois de dois erros você ganha uma dica. " +
      `Quem vence as três abre o portão e ganha ${INITIATION_REWARD_COINS} moedas.`;
    showScreen("initiation", {
      announce:
        `${lead ? `${lead} ` : ""}Prova de Iniciação. ${e.step.textContent} ${e.status.textContent} ` +
        "Pressione Enter em Começar a prova quando estiver pronto."
    });
    // O foco vai para o botão de começar sem repetir o rótulo por cima do anúncio.
    suppressNextFocusAnnounce = e.start;
    e.start.focus();
  }

  async function iniStartStep(stepIdx, { announceIntro = true } = {}) {
    const token = ini.token;
    ini.step = stepIdx;
    ini.q = 0;
    const e = iniEls();
    e.start.hidden = true;
    iniHideAnswerAreas();
    const step = INITIATION_STEPS[stepIdx];
    e.step.textContent = `Prova ${stepIdx + 1} de 3: ${step.title}.`;
    e.status.textContent = step.intro;
    if (announceIntro) {
      await speakBeforeSounds(`${step.intro}${ini.failures[stepIdx] >= 2 ? " Agora com uma dica." : ""}`);
      if (!iniAlive(token)) return;
    }
    iniNextQuestion();
  }

  function iniHintMode() {
    return ini.failures[ini.step] >= 2;
  }

  /** Monta a pergunta da vez da prova atual e toca o som. */
  function iniNextQuestion() {
    const base = EcoAudio.BASE_CATALOG_KEYS.slice();
    const hint = iniHintMode();
    const prev = ini.current && ini.current.target;
    if (ini.step === 0) {
      const target = shuffled(base.filter((k) => k !== prev))[0];
      const distractors = shuffled(base.filter((k) => k !== target)).slice(0, hint ? 1 : 2);
      ini.current = { kind: "choice", target, options: shuffled([target, ...distractors]) };
    } else if (ini.step === 1) {
      ini.current = { kind: "sequence", sequence: shuffled(base).slice(0, 3) };
    } else {
      const target = shuffled(base.filter((k) => k !== prev))[0];
      const noise = shuffled(INITIATION_NOISES)[0];
      const distractors = shuffled(base.filter((k) => k !== target)).slice(0, hint ? 2 : 3);
      ini.current = { kind: "hidden", target, noise, options: shuffled([target, ...distractors]) };
    }
    ini.replayUsed = false;
    iniPlayCurrent({ first: true });
  }

  /** Toca o som (ou sons) da pergunta atual e depois libera a resposta. */
  async function iniPlayCurrent({ first }) {
    const token = ini.token;
    const e = iniEls();
    const cur = ini.current;
    const step = INITIATION_STEPS[ini.step];
    e.replay.hidden = true;
    e.options.querySelectorAll("button").forEach((b) => (b.disabled = true));
    if (e.input) e.input.disabled = true;

    const questionText =
      step.questions > 1 ? `${first ? "" : "De novo. "}Pergunta ${ini.q + 1} de ${step.questions}. ` : first ? "" : "De novo. ";
    e.status.textContent = `${questionText}Ouça com atenção...`;
    await speakBeforeSounds(`${questionText}Ouça.`);
    if (!iniAlive(token)) return;

    if (cur.kind === "choice") {
      await EcoAudio.playSound(cur.target);
    } else if (cur.kind === "sequence") {
      await EcoAudio.playSequence(cur.sequence, 1100);
    } else {
      await EcoAudio.playHidden(cur.noise, cur.target, { targetGain: iniHintMode() ? 0.85 : 0.45 });
    }
    if (!iniAlive(token)) return;

    if (cur.kind === "sequence") iniShowTyping(first);
    else iniShowOptions(first);
  }

  function iniShowOptions(first) {
    const e = iniEls();
    const cur = ini.current;
    if (first || e.options.hidden) {
      e.options.innerHTML = "";
      cur.options.forEach((key) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "grid-item-btn";
        btn.setAttribute("role", "listitem");
        btn.setAttribute("data-list-item", "");
        btn.innerHTML = `<span class="grid-item-icon" aria-hidden="true">🔈</span><span>${soundLabel(key)}</span>`;
        btn.addEventListener("click", () => iniAnswerChoice(key));
        e.options.appendChild(btn);
      });
    }
    e.options.hidden = false;
    e.options.querySelectorAll("button").forEach((b) => (b.disabled = false));
    e.replay.hidden = ini.replayUsed;
    const names = cur.options.map(soundLabel);
    const question = cur.kind === "hidden" ? "Qual som estava escondido no barulho?" : "Qual foi o som?";
    e.status.textContent = `${question} Escolha uma opção.`;
    const firstBtn = e.options.querySelector("button");
    suppressNextFocusAnnounce = firstBtn;
    firstBtn.focus();
    EcoSpeech.speak(
      `${question} As opções são: ${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}. ` +
        `Use as setas para escolher e Enter para responder.${ini.replayUsed ? "" : " Se quiser, pode ouvir de novo uma vez."}`,
      { interrupt: true, assertive: true }
    );
  }

  function iniShowTyping(first) {
    const e = iniEls();
    e.form.hidden = false;
    e.input.disabled = false;
    if (first) e.input.value = "";
    e.replay.hidden = ini.replayUsed;
    const hintText = iniHintMode()
      ? ` Dica: as palavras começam com as letras ${ini.current.sequence.map((k) => soundLabel(k).charAt(0).toUpperCase()).join(", ")}.`
      : "";
    e.status.textContent = `Digite os três sons na ordem e pressione Enter.${hintText}`;
    suppressNextFocusAnnounce = e.input;
    e.input.focus();
    EcoSpeech.speak(`Sua vez. Digite os três sons na ordem ouvida, separados por espaço, e pressione Enter.${hintText}`, {
      interrupt: true,
      assertive: true
    });
  }

  function iniReplay() {
    if (ini.replayUsed || !ini.current) return;
    ini.replayUsed = true;
    iniPlayCurrent({ first: false });
  }

  function iniAnswerChoice(key) {
    if (!ini.current || ini.current.kind === "sequence") return;
    iniEls().options.querySelectorAll("button").forEach((b) => (b.disabled = true));
    if (key === ini.current.target) iniQuestionRight();
    else iniStepFailed();
  }

  function iniAnswerTyping(value) {
    const cur = ini.current;
    if (!cur || cur.kind !== "sequence") return;
    const words = EcoGame.tokenizeInput(value);
    if (words.length === 0) {
      EcoSpeech.speak("Campo vazio. Digite os três sons antes de responder.", { interrupt: true, assertive: true });
      return;
    }
    iniEls().input.disabled = true;
    const ok = words.length === cur.sequence.length && cur.sequence.every((k, i) => EcoGame.wordMatches(words[i], k));
    if (ok) iniQuestionRight();
    else iniStepFailed();
  }

  function iniQuestionRight() {
    const token = ini.token;
    ini.q += 1;
    const step = INITIATION_STEPS[ini.step];
    if (ini.q < step.questions) {
      // speakBeforeSounds tem uma rede de segurança: a prova segue mesmo se o
      // navegador nunca avisar que a fala terminou.
      speakBeforeSounds("Certo!", { assertive: true }).then(() => {
        if (iniAlive(token)) iniNextQuestion();
      });
      return;
    }
    // Prova concluída.
    EcoAudio.playVictoryChord();
    if (ini.step < INITIATION_STEPS.length - 1) {
      const next = ini.step + 1;
      setTimeout(() => {
        if (!iniAlive(token)) return;
        speakBeforeSounds(`Muito bem! Você venceu a ${step.title}.`).then(() => {
          if (iniAlive(token)) iniStartStep(next);
        });
      }, 700);
    } else {
      setTimeout(() => {
        if (iniAlive(token)) iniFinish();
      }, 700);
    }
  }

  function iniStepFailed() {
    const token = ini.token;
    const cur = ini.current;
    ini.failures[ini.step] += 1;
    EcoAudio.playErrorSting();
    const answer =
      cur.kind === "sequence" ? `A ordem certa era: ${cur.sequence.map(soundLabel).join(", ")}.` : `O som era ${soundLabel(cur.target)}.`;
    const hintNow = ini.failures[ini.step] === 2 ? " Agora você ganha uma dica." : "";
    const text = `Não foi dessa vez. ${answer} Vamos repetir esta prova desde o começo.${hintNow}`;
    iniEls().status.textContent = text;
    setTimeout(() => {
      if (!iniAlive(token)) return;
      speakBeforeSounds(text).then(() => {
        if (iniAlive(token)) iniStartStep(ini.step, { announceIntro: false });
      });
    }, 900);
  }

  async function iniFinish() {
    const token = ini.token;
    const e = iniEls();
    iniHideAnswerAreas();
    EcoStorage.passInitiation(INITIATION_REWARD_COINS);
    refreshCurrentUser();
    const gotBag = ensureBag();
    syncMapData();
    e.step.textContent = "O portão se abriu!";
    e.status.textContent =
      `Você venceu as três provas e ganhou ${INITIATION_REWARD_COINS} moedas e uma mochila. A Campanha está liberada.`;
    await EcoAudio.playFile(EcoCharacters.GATE_FILE);
    if (!iniAlive(token)) return;
    const c = currentCharacter();
    if (c) {
      await EcoAudio.playFile(EcoCharacters.marcaFile(c.id));
      if (!iniAlive(token)) return;
    }
    e.campaign.hidden = false;
    suppressNextFocusAnnounce = e.campaign;
    e.campaign.focus();
    EcoSpeech.speak(
      `O portão se abriu! ${c ? `${c.name} passou` : "Você passou"} na Prova de Iniciação e ganhou ${INITIATION_REWARD_COINS} moedas. ` +
        `A Campanha está liberada.${gotBag ? ` ${bagGiftText()}` : ""} Pressione Enter para ir para a Campanha.`,
      { interrupt: true, assertive: true }
    );
  }

  // ----------------------------------------------------------------
  // Mochila, energia e Mercador (Etapa C) — regras em items.js
  // ----------------------------------------------------------------

  let bagReturnScreen = "menu";
  let bagBusy = false; // enquanto toca o som de uma ação, outra não começa

  /** Toca os sons de uma ação em sequência (ex.: rolha e depois bolhas). */
  async function playActionSounds(action) {
    for (const file of EcoItems.SOUNDS[action] || []) {
      await EcoAudio.playFile(file);
    }
  }

  /** Quem já passou na Prova (ou foi dispensado dela) recebe a mochila uma vez. */
  function ensureBag() {
    if (!currentUser || !initiationPassed() || !currentUser.character || EcoItems.hasBag(currentUser)) {
      return false;
    }
    let granted = false;
    EcoStorage.mutateCurrentUser((u) => {
      granted = EcoItems.grantBag(u);
    });
    refreshCurrentUser();
    return granted;
  }

  function bagGiftText() {
    return "Você ganhou uma mochila, com um lanche e um presente do seu personagem, e a Chave do Portão, que abre a Floresta no Mapa da Campanha. Abra a mochila com a tecla F6.";
  }

  function energyText() {
    if (!EcoItems.hasBag(currentUser)) return "";
    return `Energia: ${EcoItems.energyOf(currentUser)} de ${EcoItems.MAX_ENERGY}.`;
  }

  const SCREEN_OPENERS = {
    menu: () => goMenu(),
    gallery: () => goGallery(),
    campaign: () => goCampaign(),
    ranking: () => goRanking(),
    shop: () => goShop(),
    settings: () => goSettings(),
    tutorial: () => goTutorial(),
    character: () => goCharacter()
  };

  function goBag() {
    if (!currentUser) return;
    if (["login", "game", "initiation", "bag"].includes(currentScreenId)) {
      if (currentScreenId === "game") {
        EcoSpeech.speak("A mochila não abre durante a fase. Coma, beba ou tome poções antes de começar.", {
          interrupt: true,
          assertive: true
        });
      }
      if (currentScreenId !== "bag") return;
    }
    if (currentScreenId !== "bag") bagReturnScreen = SCREEN_OPENERS[currentScreenId] ? currentScreenId : "menu";
    if (!EcoItems.hasBag(currentUser)) {
      EcoSpeech.speak(
        "Você ainda não tem mochila. Ela é o prêmio da Prova de Iniciação: escolha Campanha no menu para fazer a prova.",
        { interrupt: true, assertive: true }
      );
      return;
    }
    syncMapData();
    renderBag();
    showScreen("bag");
    playActionSounds("abrir").then(() => {
      if (currentScreenId !== "bag") return;
      EcoSpeech.speak(
        `Mochila. ${bagSummaryText()} Use Tab ou as setas para ouvir cada item, e Enter para escolher o que fazer.`,
        { toLiveRegion: true, assertive: true }
      );
    });
  }

  function bagSummaryText() {
    const used = EcoItems.slotsUsed(currentUser);
    const effects = (currentUser.effects || [])
      .map((e) => EcoItems.get(e.id))
      .filter(Boolean)
      .map((i) => i.name);
    const keys = (currentUser.keys || []).map((k) => EcoItems.get(k)).filter(Boolean).map((k) => k.name);
    return (
      `${energyText()} ${used} de ${EcoItems.BAG_SLOTS} espaços ocupados.` +
      (keys.length ? ` No chaveiro: ${keys.join(", ")}.` : "") +
      (effects.length ? ` Poções ativas para a próxima fase: ${effects.join(", ")}.` : "")
    );
  }

  function renderBag() {
    const list = document.getElementById("bag-list");
    const worn = document.getElementById("bag-worn-list");
    document.getElementById("bag-summary").textContent = bagSummaryText();
    document.getElementById("bag-item-actions").hidden = true;
    list.innerHTML = "";
    (currentUser.bag || []).forEach((slot, index) => {
      const item = EcoItems.get(slot.id);
      if (!item) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "grid-item-btn";
      btn.setAttribute("role", "listitem");
      btn.setAttribute("data-list-item", "");
      btn.dataset.bagIndex = String(index);
      btn.setAttribute("aria-label", EcoItems.describeSlot(slot));
      btn.innerHTML = `
        <span class="grid-item-icon" aria-hidden="true">${item.emoji}</span>
        <span>${item.name}${slot.qty > 1 ? ` (${slot.qty})` : ""}</span>
        <span class="grid-item-sub">${item.desc}</span>`;
      btn.addEventListener("click", () => openBagItem(index));
      list.appendChild(btn);
    });
    if (!list.children.length) {
      list.innerHTML = `<p class="screen-intro">A mochila está vazia. Compre comida, bebida e poções no Mercador.</p>`;
    }

    const ring = document.getElementById("bag-keys");
    const keys = (currentUser.keys || []).map((k) => EcoItems.get(k)).filter(Boolean);
    ring.textContent = keys.length
      ? keys.map((k) => `${k.emoji} ${k.name}: ${k.desc}`).join(" ")
      : "Nenhuma chave no momento. Vença o último nível de uma região para ganhar a chave da próxima.";

    worn.innerHTML = "";
    ["roupa", "calcado"].forEach((kind) => {
      const item = EcoItems.get(currentUser.equipped && currentUser.equipped[kind]);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-secondary";
      if (item) {
        b.textContent = `${kind === "roupa" ? "Tirar" : "Descalçar"} ${item.name}`;
        b.setAttribute("aria-label", `${item.name}, vestido. ${item.desc} Ative para ${kind === "roupa" ? "tirar" : "descalçar"}.`);
        b.addEventListener("click", () => bagUnequip(kind));
      } else {
        b.textContent = kind === "roupa" ? "Sem roupa especial" : "Sem calçado especial";
        b.disabled = true;
      }
      worn.appendChild(b);
    });
  }

  function openBagItem(index) {
    if (bagBusy) return;
    const slot = currentUser.bag[index];
    const item = slot && EcoItems.get(slot.id);
    if (!item) return;
    const box = document.getElementById("bag-item-actions");
    const buttons = document.getElementById("bag-item-buttons");
    document.getElementById("bag-item-selected").textContent = `${item.emoji} ${item.name}${slot.qty > 1 ? ` (${slot.qty})` : ""}: o que fazer?`;
    buttons.innerHTML = "";
    const add = (label, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-primary";
      b.textContent = label;
      b.addEventListener("click", fn);
      buttons.appendChild(b);
      return b;
    };
    const main = add(EcoItems.actionLabel(item), () => bagUse(index));
    if (item.kind !== "chave") add(slot.qty > 1 ? "Largar um" : "Largar", () => bagDrop(index));
    add("Cancelar", () => {
      box.hidden = true;
      focusBagItem(index);
    }).className = "btn btn-secondary";
    box.hidden = false;
    suppressNextFocusAnnounce = main;
    main.focus();
    const labels = Array.from(buttons.children).map((b) => b.textContent);
    EcoSpeech.speak(`${item.name}. Escolha: ${labels.join(", ")}.`, { interrupt: true, assertive: true });
  }

  function focusBagItem(index) {
    const items = Array.from(document.querySelectorAll("#bag-list [data-list-item]"));
    const target = items[Math.min(index, items.length - 1)] || document.getElementById("btn-bag-back");
    suppressNextFocusAnnounce = target;
    target.focus();
  }

  /** Executa uma mudança na mochila, toca o som da ação e depois fala o resultado. */
  async function runBagAction(change, focusIndex) {
    if (bagBusy) return;
    let outcome = null;
    EcoStorage.mutateCurrentUser((u) => {
      outcome = change(u);
    });
    refreshCurrentUser();
    renderBag();
    focusBagItem(focusIndex);
    if (!outcome) return;
    EcoSpeech.stop();
    if (outcome.ok && outcome.action) {
      bagBusy = true;
      try {
        await playActionSounds(outcome.action);
      } finally {
        bagBusy = false;
      }
    }
    if (currentScreenId !== "bag") return;
    document.getElementById("bag-summary").textContent = bagSummaryText();
    EcoSpeech.speak(outcome.text, { interrupt: true, assertive: true, toLiveRegion: true });
  }

  function bagUse(index) {
    runBagAction((u) => EcoItems.useAt(u, index), index);
  }

  function bagDrop(index) {
    runBagAction((u) => {
      const slot = u.bag[index];
      const item = slot && EcoItems.get(slot.id);
      if (!item) return null;
      EcoItems.removeAt(u, index, 1);
      return { ok: true, action: "largar", item, text: `Você largou ${item.name}.` };
    }, index);
  }

  function bagUnequip(kind) {
    runBagAction((u) => EcoItems.unequip(u, kind), 0);
  }

  function leaveBag() {
    const open = SCREEN_OPENERS[bagReturnScreen] || SCREEN_OPENERS.menu;
    open();
  }

  // ----- Mercador: itens -----

  function renderShopItems() {
    const list = document.getElementById("shop-items");
    list.innerHTML = "";
    const hasBag = EcoItems.hasBag(currentUser);
    EcoItems.LIST.filter((i) => i.price != null).forEach((item) => {
      const canAfford = currentUser.stats.coins >= item.price;
      const room = EcoItems.roomFor(currentUser, item.id) > 0;
      const status = !hasBag
        ? "precisa da mochila, ganha na Prova de Iniciação"
        : !room
        ? "a mochila está cheia"
        : canAfford
        ? `custa ${item.price} moedas`
        : `custa ${item.price} moedas, moedas insuficientes`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "grid-item-btn";
      btn.setAttribute("role", "listitem");
      btn.setAttribute("data-list-item", "");
      btn.dataset.itemId = item.id;
      btn.disabled = !hasBag || !room || !canAfford;
      btn.setAttribute("aria-label", `${item.name}. ${EcoItems.KIND_LABEL[item.kind]}. ${item.desc} ${status}.`);
      btn.innerHTML = `
        <span class="grid-item-icon" aria-hidden="true">${item.emoji}</span>
        <span>${item.name}</span>
        <span class="grid-item-sub">${item.desc}</span>
        <span class="grid-item-sub">${item.price} moedas</span>`;
      if (!btn.disabled) btn.addEventListener("click", () => buyItem(item.id));
      list.appendChild(btn);
    });
  }

  async function buyItem(id) {
    const item = EcoItems.get(id);
    if (!item || bagBusy) return;
    let ok = false;
    EcoStorage.mutateCurrentUser((u) => {
      if (u.stats.coins < item.price || EcoItems.roomFor(u, id) < 1) return;
      u.stats.coins -= item.price;
      ok = EcoItems.addItem(u, id, 1) === 1;
    });
    refreshCurrentUser();
    renderShop();
    const again = document.querySelector(`#shop-items [data-item-id="${id}"]`);
    const target = again && !again.disabled ? again : document.getElementById("shop-heading");
    suppressNextFocusAnnounce = target;
    target.focus();
    EcoSpeech.stop();
    if (!ok) {
      EcoSpeech.speak(`Não foi possível comprar. ${shopBalanceText()}`, { interrupt: true, assertive: true });
      return;
    }
    bagBusy = true;
    try {
      await playActionSounds("comprar");
      await playActionSounds("guardar");
    } finally {
      bagBusy = false;
    }
    if (currentScreenId !== "shop") return;
    EcoSpeech.speak(`${item.name} guardado na mochila. ${shopBalanceText()}`, { interrupt: true, assertive: true });
  }

  /** Junta as habilidades do personagem com roupas, poções e energia para a fase que vai começar. */
  let phaseNotes = [];
  function preparePhaseModifiers() {
    const base = currentUser ? EcoCharacters.modifiersFor(currentUser.character) : EcoCharacters.modifiersFor(null);
    let extra = { mods: { extraSeconds: 0, bonusCoins: 0, secondChances: 0, replayCost: null }, notes: [] };
    if (currentUser && EcoItems.hasBag(currentUser)) {
      EcoStorage.mutateCurrentUser((u) => {
        extra = EcoItems.preparePhase(u);
      });
      refreshCurrentUser();
    }
    const costs = [base.replayCost, extra.mods.replayCost].filter((c) => Number.isFinite(c));
    game.setModifiers({
      extraSeconds: base.extraSeconds + extra.mods.extraSeconds,
      bonusCoins: base.bonusCoins + extra.mods.bonusCoins,
      secondChances: base.secondChances + extra.mods.secondChances,
      replayCost: costs.length ? Math.min(...costs) : null,
      intervalMultiplier: base.intervalMultiplier
    });
    phaseNotes = extra.notes;
  }

  function wireInitiation() {
    document.getElementById("btn-bag-back").addEventListener("click", leaveBag);
    const e = iniEls();
    e.start.addEventListener("click", () => {
      EcoAudio.unlock();
      iniStartStep(0);
    });
    e.replay.addEventListener("click", iniReplay);
    e.campaign.addEventListener("click", () => goCampaign());
    e.form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      iniAnswerTyping(e.input.value);
    });
  }


  function goGallery() {
    renderGallery();
    showScreen("gallery", {
      announce: "Galeria de sons. Ative um item da lista para ouvir o som, sua pronúncia e a grafia."
    });
  }

  function goCampaign() {
    if (currentUser && !initiationPassed()) {
      goInitiation({ lead: "A Campanha ainda está fechada." });
      return;
    }
    syncMapData();
    renderCampaign();
    const openCount = EcoRegions.LIST.filter((r) => EcoRegions.isOpen(currentUser, r.id)).length;
    const toOpen = EcoRegions.LIST.filter((r) => !EcoRegions.isOpen(currentUser, r.id) && EcoRegions.hasKey(currentUser, r.key));
    showScreen("campaign", {
      announce:
        `Mapa da Campanha. ${openCount} de ${EcoRegions.LIST.length} regiões abertas.` +
        (toOpen.length ? ` Você tem a ${EcoItems.get(toOpen[0].key).name}: vá até a região ${toOpen[0].name} e pressione Enter para abrir.` : "") +
        " Use Tab ou as setas para ouvir cada região e cada nível."
    });
  }

  function goRanking() {
    renderRanking();
    showScreen("ranking", { announce: rankingAnnounceText() });
  }

  function goShop() {
    renderShop();
    showScreen("shop", {
      announce: `Mercador. Bem-vindo, viajante! ${shopBalanceText()} ${energyText()} Primeiro vêm comida, bebida, poções e roupas; depois, os pacotes de sons. Use Tab ou as setas para navegar.`
    });
  }

  function goSettings() {
    renderSettings();
    showScreen("settings", { announce: "Configurações de voz, vibração e progresso." });
  }

  function goTutorial() {
    showScreen("tutorial", {
      announce:
        "Como jogar e regras. Use Tab ou as setas para cima e para baixo para navegar pelos tópicos."
    });
  }

  function refreshCurrentUser() {
    currentUser = EcoStorage.getCurrentUser();
    updateHeaderInfo();
    return currentUser;
  }

  function updateHeaderInfo() {
    if (!currentUser) {
      el.header.textContent = "";
      return;
    }
    const { nickname, stats } = currentUser;
    const c = currentCharacter();
    const energy = EcoItems.hasBag(currentUser) ? ` · ⚡ ${EcoItems.energyOf(currentUser)}` : "";
    el.header.textContent = `${c ? `${c.emoji} ` : ""}${nickname} · Nível ${stats.playerLevel} · ${stats.coins} moedas · ${stats.xp} XP${energy}`;
  }

  function menuSummaryText() {
    if (!currentUser) return "";
    const { stats } = currentUser;
    const c = currentCharacter();
    const who = c ? ` Seu personagem: ${c.name}.` : "";
    const energy = EcoItems.hasBag(currentUser) ? ` ${energyText()}` : "";
    return `Olá, ${currentUser.nickname}.${who}${energy} Você tem ${stats.coins} moedas, ${stats.xp} pontos de experiência e já alcançou o nível ${stats.maxLevelReached || 0} da campanha.`;
  }

  function shopBalanceText() {
    if (!currentUser) return "";
    return `Você tem ${currentUser.stats.coins} moedas disponíveis.`;
  }

  function rankingAnnounceText() {
    const count = EcoStorage.getRanking().length;
    if (count === 0) {
      return "Ranking local deste dispositivo. Ainda não há partidas registradas.";
    }
    return `Ranking local deste dispositivo. ${count} jogador${count > 1 ? "es" : ""} registrado${count > 1 ? "s" : ""}. Use Tab ou as setas para cima e para baixo para ouvir cada posição.`;
  }

  function formatTime(ms) {
    if (!isFinite(ms)) return "—";
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function spellOut(word) {
    return Array.from(word.toLowerCase()).join(", ");
  }

  function applyUserSettingsToManagers(user) {
    EcoSpeech.setRate(user.settings.rate);
    EcoSpeech.setPitch(user.settings.pitch);
    EcoAudio.setVibrationEnabled(user.settings.vibration);
    applyCharacterToGame();
  }

  const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/gu;

  let suppressNextFocusAnnounce = null;

  function getAccessibleLabel(target) {
    const ariaLabel = target.getAttribute && target.getAttribute("aria-label");
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

    const labelledBy = target.getAttribute && target.getAttribute("aria-labelledby");
    if (labelledBy) {
      const labelEl = document.getElementById(labelledBy);
      if (labelEl && labelEl.textContent.trim()) return labelEl.textContent.trim();
    }

    if (target.id) {
      const label = document.querySelector(`label[for="${target.id}"]`);
      if (label && label.textContent.trim()) return label.textContent.trim();
    }

    const parentLabel = target.closest && target.closest("label");
    if (parentLabel && parentLabel.textContent.trim()) {
      return parentLabel.textContent.replace(target.value || "", "").trim();
    }

    const clone = target.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    let text = clone.textContent.replace(EMOJI_REGEX, "").replace(/\s+/g, " ").trim();
    if (text) return text;

    if (target.placeholder) return target.placeholder;
    if (target.value) return String(target.value);
    return "";
  }

  function getRoleDescription(target) {
    const tag = target.tagName ? target.tagName.toLowerCase() : "";
    const type = (target.getAttribute && target.getAttribute("type") ? target.getAttribute("type") : "").toLowerCase();

    if (tag === "button" || (tag === "input" && type === "submit")) return "botão";
    if (tag === "a") return "link";
    if (tag === "select") return "lista de seleção";
    if (tag === "textarea") return "campo de texto";
    if (tag === "input") {
      if (type === "text" || type === "") return "campo de texto";
      if (type === "range") return "controle deslizante";
      if (type === "checkbox") return "caixa de seleção";
    }
    return "";
  }

  function getStateDescription(target) {
    const parts = [];
    if (target.disabled) parts.push("desabilitado");
    const type = (target.getAttribute && target.getAttribute("type") ? target.getAttribute("type") : "").toLowerCase();
    if (type === "checkbox") parts.push(target.checked ? "marcado" : "não marcado");
    if (type === "range") parts.push(`valor ${target.value}`);
    return parts.join(", ");
  }

  function announceFocusedElement(target) {
    if (!target || target === document.body) return;
    if (target.tagName === "H1") return;

    if (suppressNextFocusAnnounce === target) {
      suppressNextFocusAnnounce = null;
      return;
    }

    if (target.dataset && target.dataset.characterId) {
      announceCharacterFocus(target);
      return;
    }

    if (target.dataset && target.dataset.regionId) {
      announceRegionFocus(target);
      return;
    }

    const label = getAccessibleLabel(target);
    const role = getRoleDescription(target);
    if (!label && !role) return;
    const state = getStateDescription(target);
    const text = [label, role, state].filter(Boolean).join(", ");
    EcoSpeech.speak(text, { interrupt: true, toLiveRegion: true, assertive: false });
  }

  function spokenCharName(ch) {
    const map = {
      " ": "espaço",
      ",": "vírgula",
      ".": "ponto",
      "@": "arroba",
      "-": "hífen",
      "_": "sublinhado",
      "!": "exclamação",
      "?": "interrogação"
    };
    return map[ch] || ch;
  }

  function wireTypingEcho() {
    document.addEventListener("input", (e) => {
      const target = e.target;
      const isTextField =
        target.tagName === "TEXTAREA" ||
        (target.tagName === "INPUT" && ["text"].includes((target.type || "").toLowerCase()));
      if (!isTextField) return;

      if (e.inputType && e.inputType.startsWith("delete")) {
        EcoSpeech.speak("apagado", { interrupt: true, toLiveRegion: false });
      } else if (e.data) {
        const spoken = Array.from(e.data).map(spokenCharName).join(", ");
        EcoSpeech.speak(spoken, { interrupt: true, toLiveRegion: false });
      }
    });
  }

  function wireFocusAnnouncements() {
    document.addEventListener("focusin", (e) => announceFocusedElement(e.target));
  }

  function wireListArrowNavigation() {
    document.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;

      const active = document.activeElement;
      if (!active) return;
      const tag = active.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      const item = active.closest("[data-list-item]");
      if (!item) return;
      const container = item.closest("[data-arrow-list]");
      if (!container) return;

      const items = Array.from(container.querySelectorAll("[data-list-item]"));
      const currentIndex = items.indexOf(item);
      if (currentIndex === -1) return;

      e.preventDefault();
      const nextIndex = e.key === "ArrowDown"
        ? Math.min(items.length - 1, currentIndex + 1)
        : Math.max(0, currentIndex - 1);

      if (items[nextIndex] && items[nextIndex] !== item) {
        items[nextIndex].focus();
      }
    });
  }

  function getAvailableSoundKeys(level) {
    if (level >= 9) return EcoAudio.BASE_CATALOG_KEYS.slice();
    const owned = (currentUser && currentUser.progress.ownedPacks) || ["base"];
    let keys = [];
    owned.forEach((packId) => {
      keys = keys.concat(EcoAudio.getCatalogKeys(packId));
    });
    return keys.length > 0 ? keys : EcoAudio.BASE_CATALOG_KEYS.slice();
  }

  function renderMenu() {
    el.menuSummary.textContent = menuSummaryText();
  }

  function renderGallery() {
    el.galleryList.innerHTML = "";
    const owned = (currentUser && currentUser.progress.ownedPacks) || ["base"];
    owned.forEach((packId) => {
      EcoAudio.getCatalogKeys(packId).forEach((key) => {
        const info = EcoAudio.getSoundInfo(key);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "grid-item-btn";
        btn.setAttribute("role", "listitem");
        btn.setAttribute("data-list-item", "");
        btn.innerHTML = `<span class="grid-item-icon" aria-hidden="true">🔈</span><span>${info.label}</span>` +
          (packId !== "base" ? `<span class="grid-item-sub">${EcoAudio.PACKS[packId].label}</span>` : "");
        btn.addEventListener("click", () => playGallerySound(key, info.label));
        el.galleryList.appendChild(btn);
      });
    });
  }

  async function playGallerySound(key, label) {
    EcoAudio.unlock();
    // Cliques rápidos seguidos: só o mais recente toca (a fala anterior é
    // interrompida e o som dela não deve sair por cima da nova fala).
    const myToken = ++galleryPlayToken;
    EcoAudio.preloadSounds([key]); // carrega o arquivo enquanto a fala acontece
    await speakBeforeSounds(`Tocando ${label}.`);
    if (myToken !== galleryPlayToken) return;
    await EcoAudio.playSound(key);
    if (myToken !== galleryPlayToken) return;
    EcoSpeech.speak(label, {
      interrupt: true,
      onEnd: () => {
        EcoSpeech.speak(`Grafia: ${spellOut(label)}`, { interrupt: true });
      }
    });
  }

  // ----------------------------------------------------------------
  // Mapa da Campanha (Etapa D) — regras em regions.js
  // ----------------------------------------------------------------

  let regionFocusToken = 0;
  let openingRegion = false;

  /** Acerta mochila e mapa do jogador atual (dados antigos, chaves, regiões já alcançadas). */
  function syncMapData() {
    if (!currentUser) return;
    EcoStorage.mutateCurrentUser((u) => EcoRegions.migrate(u));
    refreshCurrentUser();
  }

  function regionStatus(r) {
    if (EcoRegions.isOpen(currentUser, r.id)) return "aberta";
    if (EcoRegions.hasKey(currentUser, r.key)) return `fechada, você tem a ${EcoItems.get(r.key).name}: pressione Enter para abrir`;
    const prev = EcoRegions.LIST[EcoRegions.LIST.indexOf(r) - 1];
    return prev
      ? `fechada. Vença o Nível ${prev.levels[prev.levels.length - 1]}, na região ${prev.name}, para ganhar a ${EcoItems.get(r.key).name}`
      : "fechada. A Chave do Portão é o prêmio da Prova de Iniciação";
  }

  function regionLabel(r) {
    return `Região ${r.name}, níveis ${r.levels.join(" e ")}. ${regionStatus(r)}. ${r.intro}`;
  }

  function renderCampaign() {
    el.campaignList.innerHTML = "";
    const unlockedLevel = currentUser ? currentUser.progress.unlockedLevel : 1;
    EcoRegions.LIST.forEach((r) => {
      const open = EcoRegions.isOpen(currentUser, r.id);
      const canOpen = !open && EcoRegions.hasKey(currentUser, r.key);
      const card = document.createElement("button");
      card.type = "button";
      card.className = "grid-item-btn region-card" + (open ? " pack-owned" : "");
      card.setAttribute("role", "listitem");
      card.setAttribute("data-list-item", "");
      card.dataset.regionId = r.id;
      card.setAttribute("aria-label", regionLabel(r));
      card.innerHTML =
        `<span class="grid-item-icon" aria-hidden="true">${r.emoji}</span>` +
        `<span>${r.name}</span>` +
        `<span class="grid-item-sub">${r.intro}</span>` +
        (open
          ? `<span class="badge-pill">Aberta</span>`
          : canOpen
          ? `<span class="badge-pill">🔑 Abrir com a ${EcoItems.get(r.key).name}</span>`
          : `<span class="lock-pill">Fechada</span>`);
      card.addEventListener("click", () => (canOpen ? openRegion(r.id) : announceRegionFocus(card, { force: true })));
      el.campaignList.appendChild(card);

      r.levels.forEach((level) => {
        const def = EcoGame.LevelDefs.find((d) => d.level === level);
        const locked = !open || level > unlockedLevel;
        const best = currentUser ? currentUser.progress.bestByLevel[level] : null;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "grid-item-btn";
        btn.setAttribute("role", "listitem");
        btn.setAttribute("data-list-item", "");
        btn.disabled = locked;
        const masterTag = level === 10 ? " (Mestre)" : "";
        btn.innerHTML =
          `<span class="grid-item-icon" aria-hidden="true">${locked ? "🔒" : "🎯"}</span>` +
          `<span>Nível ${level}${masterTag}</span>` +
          `<span class="grid-item-sub">${def.length} sons</span>` +
          (locked
            ? `<span class="lock-pill">Bloqueado</span>`
            : best
            ? `<span class="badge-pill">Recorde: ${best.score} pts</span>`
            : "");
        btn.setAttribute(
          "aria-label",
          `Nível ${level}${masterTag}, ${r.name}, ${def.length} sons${locked ? ", bloqueado" : best ? `, recorde ${best.score} pontos` : ""}`
        );
        if (!locked) btn.addEventListener("click", () => startGameLevel(level));
        el.campaignList.appendChild(btn);
      });
    });
    EcoRegions.LIST.forEach((r) => EcoAudio.preloadFile(EcoRegions.soundFile(r.id)));
  }

  /** Ao passar por uma região: toca o som dela e depois fala o nome e a situação. */
  function announceRegionFocus(target, { force = false } = {}) {
    const r = EcoRegions.get(target.dataset.regionId);
    if (!r || openingRegion) return;
    const myToken = ++regionFocusToken;
    EcoSpeech.stop();
    EcoAudio.playFile(EcoRegions.soundFile(r.id), { gain: 0.8 }).then(() => {
      if (myToken !== regionFocusToken || (!force && document.activeElement !== target)) return;
      EcoSpeech.speak(`${regionLabel(r)}${force ? "" : ", botão"}.`, { interrupt: true, toLiveRegion: true });
    });
  }

  /** Ritual de abrir uma região: chave na fechadura, portão, passos e o som da região. */
  async function openRegion(id) {
    const r = EcoRegions.get(id);
    if (!r || openingRegion) return;
    let opened = false;
    EcoStorage.mutateCurrentUser((u) => {
      opened = EcoRegions.open(u, id);
    });
    refreshCurrentUser();
    if (!opened) return;
    regionFocusToken++;
    openingRegion = true;
    EcoSpeech.stop();
    try {
      await EcoAudio.playFile("sounds/acao_chave.mp3");
      await EcoAudio.playFile(EcoCharacters.GATE_FILE);
      await EcoAudio.playFile(EcoRegions.soundFile(id));
    } finally {
      openingRegion = false;
    }
    if (currentScreenId !== "campaign") return;
    renderCampaign();
    const firstLevel = el.campaignList.querySelector(`[data-region-id="${id}"] + button`);
    const target = firstLevel && !firstLevel.disabled ? firstLevel : el.campaignList.querySelector(`[data-region-id="${id}"]`);
    suppressNextFocusAnnounce = target;
    target.focus();
    const c = currentCharacter();
    EcoSpeech.speak(
      `A ${EcoItems.get(r.key).name} abriu o caminho! ${c ? `${c.name} chegou` : "Você chegou"} à região ${r.name}. ${r.intro} ` +
        `O Nível ${r.levels[0]} está esperando por você.`,
      { interrupt: true, assertive: true }
    );
  }

  function startGameLevel(level) {
    EcoAudio.unlock();
    el.gameHeading.textContent = `Nível ${level}`;
    el.gamePhaseStatus.textContent = "";
    el.gameCaption.textContent = "";
    preparePhaseModifiers();
    el.timerDisplay.textContent = `${game.roundSeconds}s`;
    el.timerDisplay.classList.remove("is-low");
    el.answerInput.value = "";
    el.answerInput.disabled = true;
    el.btnSubmitAnswer.disabled = true;
    el.btnReplay.disabled = true;
    el.btnPause.disabled = true;
    el.btnTime.disabled = true;
    announcedTimeWarnings = new Set();
    manualPauseActive = false;
    setPauseButtonPaused(false);

    showScreen("game");

    game.startLevel(level, {
      announceFn: (lvl, def) => announcePhase(lvl, def),
      playSequenceFn: (sequence, intervalMs) => playSequenceWithCaptions(sequence, intervalMs)
    });
  }

  // Pausa de silêncio entre o fim de uma fala e o início dos sons do jogo.
  const SPEECH_TO_SOUND_GAP_MS = 400;

  /**
   * Fala um aviso que antecede sons do jogo e só resolve depois que a fala
   * terminou (mais uma pequena pausa), para que a voz nunca fique por cima
   * dos sons. O aviso não vai para a região aria-live quando há voz no
   * navegador: um leitor de tela externo o leria no seu próprio ritmo,
   * possivelmente já com os sons tocando.
   */
  function speakBeforeSounds(text, opts = {}) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(fallbackHandle);
        setTimeout(resolve, SPEECH_TO_SOUND_GAP_MS);
      };
      // Rede de segurança caso o navegador nunca dispare onend/onerror: estimativa
      // folgada, proporcional ao texto e à velocidade de voz configurada. (O limite
      // antigo, bem mais curto, liberava os sons com a voz ainda falando.)
      const rate = Math.max(0.5, EcoSpeech.getRate() || 1);
      const estimatedMs = Math.max(3000, (text.length * 110) / rate) + 1500;
      const fallbackHandle = setTimeout(finish, estimatedMs);
      EcoSpeech.speak(text, { interrupt: true, toLiveRegion: !EcoSpeech.hasVoices(), ...opts }).then(finish);
    });
  }

  /** Liga/desliga o anúncio automático (aria-live) da linha de status da partida. */
  function setPhaseStatusLive(live) {
    el.gamePhaseStatus.setAttribute("aria-live", live ? "polite" : "off");
    if (live) el.gamePhaseStatus.setAttribute("role", "status");
    else el.gamePhaseStatus.removeAttribute("role");
  }

  async function announcePhase(level, def) {
    const masterText = level === 10 ? " Nível Mestre! Cadência acelerada." : "";
    const c = currentCharacter();
    const maestroText = c && c.id === "maestro" ? ` O Maestro avisa: serão ${def.length} sons.` : "";
    const notesText = phaseNotes.length ? ` ${phaseNotes.join(" ")}` : "";
    const regionName = EcoRegions.ofLevel(level).name;
    const text = `${regionName}, Nível ${level}.${notesText}${maestroText} Ouça com atenção.${masterText}`;
    setPhaseStatusLive(false);
    el.gamePhaseStatus.textContent = text;
    // A marca do personagem abre cada fase (antes da voz, nunca por cima dela).
    if (c) {
      const runToken = game.runToken;
      await EcoAudio.playFile(EcoCharacters.marcaFile(c.id), { gain: 0.8 });
      if (game.runToken !== runToken) return;
    }
    return speakBeforeSounds(text);
  }

  const ORDINALS = ["primeiro", "segundo", "terceiro", "quarto", "quinto", "sexto", "sétimo", "oitavo", "nono", "décimo"];
  const ANIMAL_PACKS = ["animais_domesticos", "animais_selvagens", "aves_insetos"];

  /** Dica falada do personagem antes da digitação (Guardiã e Detetive). */
  function characterHintText(sequence) {
    const c = currentCharacter();
    if (!c || !sequence || sequence.length === 0) return "";
    if (c.id === "guardia") {
      const animals = sequence.filter((k) => {
        const info = EcoAudio.getSoundInfo(k);
        return k === "passaro" || (info && ANIMAL_PACKS.includes(info.pack));
      }).length;
      if (animals === 0) return "Dica da Guardiã: nenhum som de animal nesta sequência.";
      return `Dica da Guardiã: ${animals === 1 ? "um som" : `${animals} sons`} de animal nesta sequência.`;
    }
    if (c.id === "detetive") {
      const i = Math.floor(Math.random() * sequence.length);
      const info = EcoAudio.getSoundInfo(sequence[i]);
      const letter = ((info && info.label) || sequence[i]).charAt(0).toUpperCase();
      return `Pista do Detetive: o ${ORDINALS[i] || `som ${i + 1}`} som começa com a letra ${letter}.`;
    }
    return "";
  }

  async function playSequenceWithCaptions(sequence, intervalMs) {
    window.__ecoSonoraLastSequence = sequence.map((k) => (EcoAudio.getSoundInfo(k) || {}).label || k);
    // Status só visual durante os sons — o leitor de tela não deve anunciá-lo por cima deles.
    setPhaseStatusLive(false);
    el.gamePhaseStatus.textContent = "Reproduzindo sequência sonora...";
    await EcoAudio.playSequence(sequence, intervalMs, (index, key) => {
      const info = EcoAudio.getSoundInfo(key);
      el.gameCaption.textContent = `🔊 ${info ? info.label : key}`;
    });
    el.gameCaption.textContent = "";
    setPhaseStatusLive(true);
  }

  function handleGameStateChange(state, payload) {
    const States = EcoGame.States;
    if (state === States.AWAITING_INPUT && payload && payload.secondChance) {
      el.gamePhaseStatus.textContent = "Resposta errada, mas o Astronauta te deu uma segunda chance! Corrija e pressione Enter.";
      EcoSpeech.speak(
        "Resposta errada, mas o Astronauta te deu uma segunda chance! O que você digitou continua no campo. Corrija e pressione Enter.",
        { interrupt: true, assertive: true }
      );
      el.answerInput.disabled = false;
      el.btnSubmitAnswer.disabled = false;
      el.btnReplay.disabled = game.replayUsedThisRound;
      el.btnPause.disabled = false;
      el.btnTime.disabled = false;
      el.timerDisplay.textContent = `${payload.remainingSeconds}s`;
      suppressNextFocusAnnounce = el.answerInput;
      el.answerInput.focus();
    } else if (state === States.AWAITING_INPUT) {
      const hint = characterHintText(game.sequence);
      el.gamePhaseStatus.textContent =
        (hint ? `${hint} ` : "") +
        "Digite os sons na ordem ouvida e pressione Enter. Vírgula separa cada som; espaço, os derivados-bônus.";
      EcoSpeech.speak(
        (hint ? `${hint} ` : "") +
        "Sua vez. Campo de texto. Digite a palavra de cada som, na ordem ouvida, separadas por espaço. " +
          "Para ganhar bônus de moedas e experiência, separe cada som por vírgula e inclua também uma ou mais " +
          "palavras relacionadas depois da palavra principal. Veja Como Jogar, no menu, para mais detalhes. " +
          "Pressione Enter para responder.",
        { interrupt: true, assertive: true }
      );
      el.answerInput.disabled = false;
      el.btnSubmitAnswer.disabled = false;
      el.btnReplay.disabled = false;
      el.btnPause.disabled = false;
      el.btnTime.disabled = false;
      el.timerDisplay.textContent = `${payload.remainingSeconds}s`;
      el.timerDisplay.classList.remove("is-low");
      suppressNextFocusAnnounce = el.answerInput;
      el.answerInput.focus();
    } else if (state === States.VALIDATING) {
      el.answerInput.disabled = true;
      el.btnSubmitAnswer.disabled = true;
      el.btnReplay.disabled = true;
      el.btnPause.disabled = true;
      el.btnTime.disabled = true;
      setPauseButtonPaused(false);
      el.gamePhaseStatus.textContent = "Verificando resposta...";
    } else if (state === States.RESULT) {
      showResult(payload);
    }
  }

  const TIME_WARNING_THRESHOLDS = [15, 10, 5];
  let announcedTimeWarnings = new Set();

  function handleGameTick(remaining) {
    el.timerDisplay.textContent = `${remaining}s`;
    el.timerDisplay.classList.toggle("is-low", remaining <= 10);

    EcoAudio.playClockTick(remaining);

    const crossedNow = TIME_WARNING_THRESHOLDS.filter(
      (threshold) => remaining <= threshold && !announcedTimeWarnings.has(threshold)
    );
    if (crossedNow.length > 0) {
      crossedNow.forEach((threshold) => announcedTimeWarnings.add(threshold));
      EcoSpeech.speak(`${remaining} segundos restantes.`, { interrupt: true, toLiveRegion: true, assertive: true });
    }
  }

  function handleReplay() {
    if (!game || game.state !== EcoGame.States.AWAITING_INPUT) return;
    const outcome = game.requestReplay({ coinsAvailable: currentUser ? currentUser.stats.coins : 0 });
    if (!outcome.allowed) return;

    el.btnReplay.disabled = true;

    let replayText;
    if (outcome.method === "coins") {
      EcoStorage.spendCoins(outcome.cost);
      refreshCurrentUser();
      replayText = outcome.cost === 0
        ? "Repetindo a sequência de graça."
        : `Repetindo a sequência. ${outcome.cost} moedas usadas.`;
    } else {
      el.timerDisplay.textContent = `${game.remainingSeconds}s`;
      replayText = `Repetindo a sequência. Penalidade de ${outcome.penaltySeconds} segundos aplicada.`;
    }

    game.pauseTimer();
    el.answerInput.disabled = true;
    el.btnSubmitAnswer.disabled = true;
    const replayRunToken = game.runToken;
    replayInProgress = true;

    // Só começa a tocar depois que o aviso falado terminar, para não sobrepor voz e sons.
    speakBeforeSounds(replayText, { assertive: true })
      .then(() => {
        if (game.runToken !== replayRunToken) return;
        return playSequenceWithCaptions(game.sequence, game.getIntervalMs(game.currentLevel));
      })
      .then(() => {
        replayInProgress = false;
        if (game.runToken !== replayRunToken) return;
        el.answerInput.disabled = false;
        el.btnSubmitAnswer.disabled = false;
        el.answerInput.focus();
        game.resumeTimer();
      });
  }

  function quitGame() {
    if (game) game.reset();
    manualPauseActive = false;
    setPauseButtonPaused(false);
    replayInProgress = false;
    goCampaign();
    EcoSpeech.speak("Partida encerrada.", { interrupt: true });
  }

  /** Atualiza o botão de toque "Pausar"/"Continuar" (mesma ação do F4/Escape). */
  function setPauseButtonPaused(paused) {
    if (!el.btnPause) return;
    el.btnPause.textContent = paused ? "▶️ Continuar (F4)" : "⏸️ Pausar (F4)";
    el.btnPause.setAttribute("aria-pressed", paused ? "true" : "false");
  }

  function toggleManualPause() {
    EcoSpeech.stop();
    if (!game || game.state !== EcoGame.States.AWAITING_INPUT) {
      return;
    }
    if (replayInProgress) {
      EcoSpeech.speak("Aguarde a repetição da sequência terminar antes de pausar.", {
        interrupt: true,
        assertive: true
      });
      return;
    }
    if (manualPauseActive) {
      manualPauseActive = false;
      setPauseButtonPaused(false);
      game.resumeTimer();
      el.answerInput.disabled = false;
      el.btnSubmitAnswer.disabled = false;
      el.btnReplay.disabled = false;
      // Revisão técnica v8.6: sem suprimir o próximo anúncio de foco genérico, o
      // `.focus()' logo abaixo dispara um `focusin` síncrono que chama
      // `EcoSpeech.speak(..., {interrupt:true})` para ler o rótulo do campo de
      // resposta — e esse `interrupt:true` cancela IMEDIATAMENTE a fala "Retomando
      // a rodada." que acabou de ser iniciada na linha anterior, antes que desse
      // tempo de ser ouvida. O mesmo padrão já é usado em handleGameStateChange()
      // para o foco automático no início da fase; faltava aqui.
      suppressNextFocusAnnounce = el.answerInput;
      EcoSpeech.speak("Retomando a rodada.", { interrupt: true, assertive: true });
      el.answerInput.focus();
    } else {
      manualPauseActive = true;
      setPauseButtonPaused(true);
      game.pauseTimer();
      el.answerInput.disabled = true;
      el.btnSubmitAnswer.disabled = true;
      el.btnReplay.disabled = true;
      EcoSpeech.speak("Rodada pausada e fala cancelada. Toque em Continuar, ou pressione F4 ou Escape, para retomar.", {
        interrupt: true,
        assertive: true
      });
    }
  }

  const GLOBAL_SHORTCUTS_HELP =
    "Atalhos disponíveis em qualquer tela: F1 repete esta ajuda; F2 anuncia o tempo " +
    "restante da rodada, quando houver uma em andamento, sem tirar o foco nem apagar o " +
    "que você já digitou; F3 anuncia seu nível, pontuação, moedas e experiência; F4, ou " +
    "Escape durante a digitação de uma resposta, pausa o cronômetro e cancela a fala " +
    "atual — pressione de novo para retomar. F6 abre e fecha a mochila, fora das fases.";

  function gameScreenHelpText() {
    const States = EcoGame.States;
    if (!game || game.state === States.IDLE) {
      return "Tela de jogo, aguardando o início da fase.";
    }
    if (game.state === States.ANNOUNCING) {
      return `Fase ${game.currentLevel}. Aguarde o anúncio falado do nível.`;
    }
    if (game.state === States.PLAYING_SEQUENCE) {
      return `Fase ${game.currentLevel}. Ouça a sequência de sons com atenção — o campo de resposta ainda está bloqueado.`;
    }
    if (game.state === States.AWAITING_INPUT) {
      return (
        `Fase ${game.currentLevel}. Digite a palavra de cada som ouvido, na ordem certa, ` +
        "separadas por espaço. Para ganhar bônus, separe cada som por vírgula e inclua " +
        "também palavras relacionadas. Pressione Enter para responder. Control esquerda, " +
        "ou a barra de espaço fora do campo de resposta, repete a sequência uma vez por " +
        "fase (com custo de moedas ou penalidade de tempo)."
      );
    }
    if (game.state === States.VALIDATING) {
      return "Sua resposta está sendo verificada, aguarde um instante.";
    }
    return "Resultado da rodada na tela. Use Tab para navegar pelos botões disponíveis, como próximo nível, tentar novamente, ver ranking ou voltar ao menu.";
  }

  function getContextualHelpText(screenId) {
    switch (screenId) {
      case "login":
        return "Tela de entrada. Digite seu apelido para entrar ou criar seu perfil, e pressione o botão Entrar.";
      case "bag":
        return `Mochila. ${currentUser ? bagSummaryText() : ""} Use Tab ou as setas para ouvir cada item e Enter para comer, beber, tomar, vestir ou largar. F6 ou Voltar fecha a mochila.`;
      case "initiation":
        return "Prova de Iniciação. São três provas: Ouvido, Memória e Desafio. Errar não tira nada, a prova recomeça. Use Tab ou as setas para escolher uma opção, e Enter para responder. O botão Ouvir de novo repete o som uma vez por pergunta.";
      case "character":
        return "Escolha de personagem. Use Tab ou as setas para cima e para baixo para ouvir o som e a habilidade de cada personagem, e Enter para escolher.";
      case "menu":
        return `Menu principal. ${menuSummaryText()} Use Tab para navegar até Galeria de Sons, Campanha, Ranking, Loja, Configurações ou Como Jogar.`;
      case "gallery":
        return "Galeria de sons. Ative um item da lista para ouvir o som, sua pronúncia e a grafia. Use Tab ou as setas para cima e para baixo para navegar.";
      case "campaign":
        return "Mapa da Campanha. São 5 regiões, com 2 níveis cada. Ao passar por uma região você ouve o som dela. Uma região fechada abre com a chave dela: pressione Enter sobre a região quando tiver a chave. Use Tab ou as setas para navegar.";
      case "game":
        return gameScreenHelpText();
      case "result":
        return "Resultado da rodada. Use Tab para navegar pelos botões disponíveis.";
      case "ranking":
        return `${rankingAnnounceText()}`;
      case "shop":
        return `Mercador: comida, bebida, poções, roupas e pacotes de sons. ${shopBalanceText()} Use Tab ou as setas para cima e para baixo para navegar pelos pacotes.`;
      case "settings":
        return "Configurações. Ajuste velocidade e tom da voz, vibração, ou reinicie seu progresso.";
      case "tutorial":
        return "Como Jogar e Regras. Use Tab ou as setas para cima e para baixo para navegar pelos tópicos explicados.";
      default:
        return "Ajuda não disponível para esta tela.";
    }
  }

  function speakContextualHelp() {
    const helpText = `${getContextualHelpText(currentScreenId)} ${GLOBAL_SHORTCUTS_HELP}`;
    EcoSpeech.speak(helpText, { interrupt: true, toLiveRegion: true, assertive: true });
  }

  function announceRemainingTime() {
    const focusedBefore = document.activeElement;
    const restoreFocusIfNeeded = () => {
      if (focusedBefore && document.activeElement !== focusedBefore && typeof focusedBefore.focus === "function") {
        focusedBefore.focus();
      }
    };

    if (!game || game.state !== EcoGame.States.AWAITING_INPUT) {
      EcoSpeech.speak("Nenhuma rodada com cronômetro em andamento no momento.", {
        interrupt: true,
        toLiveRegion: true,
        assertive: true,
        onEnd: restoreFocusIfNeeded
      });
      return;
    }

    const remaining = game.remainingSecondsNow;
    EcoSpeech.speak(`Restam ${remaining} segundo${remaining === 1 ? "" : "s"}.`, {
      interrupt: true,
      toLiveRegion: true,
      assertive: true,
      onEnd: restoreFocusIfNeeded
    });
  }

  function announcePlayerStatusPanel() {
    if (!currentUser) {
      EcoSpeech.speak("Nenhum jogador conectado no momento.", { interrupt: true, assertive: true });
      return;
    }
    const { stats, progress } = currentUser;
    const currentLevel = game && game.state !== EcoGame.States.IDLE ? game.currentLevel : progress.unlockedLevel || 1;
    const text =
      `Nível ${currentLevel}. Pontuação acumulada de ${stats.totalScore} pontos. ` +
      `${stats.coins} moeda${stats.coins === 1 ? "" : "s"}. ${stats.xp} pontos de experiência. ` +
      `Nível de perfil ${stats.playerLevel}.${EcoItems.hasBag(currentUser) ? ` ${energyText()}` : ""}`;
    EcoSpeech.speak(text, { interrupt: true, toLiveRegion: true, assertive: true });
  }

  function wireAccessibilityShortcuts() {
    window.addEventListener("keydown", (event) => {
      switch (event.key) {
        case "F1":
          event.preventDefault();
          speakContextualHelp();
          break;
        case "F2":
          event.preventDefault();
          announceRemainingTime();
          break;
        case "F3":
          event.preventDefault();
          announcePlayerStatusPanel();
          break;
        case "F4":
          event.preventDefault();
          toggleManualPause();
          break;
        case "F6":
          event.preventDefault();
          if (currentScreenId === "bag") leaveBag();
          else goBag();
          break;
        default:
          break;
      }
    });
  }

  function showResult(result) {
    // Conquistas que a pessoa já tinha antes desta partida: não são anunciadas de novo
    // como "desbloqueadas" na tela de resultado (só as realmente novas aparecem).
    const badgesBefore = (currentUser.stats.badges || []).slice();
    const willHaveGamesPlayed = (currentUser.stats.gamesPlayed || 0) + 1;
    if (willHaveGamesPlayed >= 5 && !currentUser.stats.badges.includes("PERSISTENTE")) {
      result.badgesUnlocked = (result.badgesUnlocked || []).concat(["PERSISTENTE"]);
    }

    const derivativesSoFar =
      (Number(currentUser.stats.totalValidDerivatives) || 0) +
      ((result.derivativeInfo && result.derivativeInfo.totalValidDerivatives) || 0);
    if (derivativesSoFar >= 50 && !currentUser.stats.badges.includes("VOCABULARIO_AMPLO")) {
      result.badgesUnlocked = (result.badgesUnlocked || []).concat(["VOCABULARIO_AMPLO"]);
    }

    const comboAchieved = !!(result.derivativeInfo && result.derivativeInfo.wholeRoundPerfectCombo);
    let comboRewardPacks = [];
    let comboRewardGranted = false;
    if (comboAchieved && currentUser.progress && !currentUser.progress.wholeRoundComboRewardClaimed) {
      comboRewardGranted = true;
      const unownedPackIds = Object.keys(EcoAudio.PACKS).filter(
        (id) => id !== "base" && !currentUser.progress.ownedPacks.includes(id)
      );
      comboRewardPacks = unownedPackIds.slice(0, 3);
      result.score += 200;
      result.coinsEarned += 50;
      result.xpEarned += 100;
    }

    EcoStorage.recordRoundResult(result);
    if (comboRewardGranted) {
      EcoStorage.grantFreePacks(comboRewardPacks);
    }
    // Mapa (Etapa D): vencer o último nível de uma região dá a chave da próxima.
    let keyRegion = null;
    if (result.success) {
      EcoStorage.mutateCurrentUser((u) => {
        EcoRegions.migrate(u);
        keyRegion = EcoRegions.grantKeyForWin(u, result.level);
      });
    }
    refreshCurrentUser();
    const keyText = keyRegion
      ? `Você ganhou a ${EcoItems.get(keyRegion.key).name}! Ela abre a região ${keyRegion.name}, no Mapa da Campanha.`
      : "";

    const rankingAfterRound = EcoStorage.getRanking();
    const myRankIndex = currentUser ? rankingAfterRound.findIndex((entry) => entry.id === currentUser.id) : -1;
    const topRankPosition = result.success && myRankIndex >= 0 && myRankIndex < 3 ? myRankIndex + 1 : null;

    const sequenceLabels = result.sequence.map((k) => (EcoAudio.getSoundInfo(k) || {}).label || k).join(", ");

    el.resultHeading.textContent = result.success ? "Você venceu!" : "Não foi dessa vez";
    el.resultHeading.className = result.success ? "result-title-success" : "result-title-fail";

    const reasonText =
      result.reason === "timeout" ? "O tempo acabou." : result.reason === "wrong" ? "A resposta não bateu com a sequência." : "";

    const badgeNames = result.badgesUnlocked
      .filter((id, i, all) => !badgesBefore.includes(id) && all.indexOf(id) === i)
      .map((id) => EcoGame.Badges[id] && EcoGame.Badges[id].label)
      .filter(Boolean);

    const derivativesRow =
      result.derivativeInfo && result.derivativeInfo.totalValidDerivatives > 0
        ? `<dt>Derivados válidos</dt><dd>${result.derivativeInfo.totalValidDerivatives} ` +
          `(bônus: +${result.derivativeBonus.score} pontos, +${result.derivativeBonus.coins} moedas, +${result.derivativeBonus.xp} XP)</dd>`
        : "";

    const comboRewardText = !comboAchieved
      ? ""
      : comboRewardGranted
      ? comboRewardPacks.length > 0
        ? `<p>🎉 Combo perfeito em todos os sons da fase! Você ganhou 3 medalhas, um bônus extra ` +
          `de pontuação e os pacotes ${comboRewardPacks.map((id) => EcoAudio.PACKS[id].label).join(", ")} de graça!</p>`
        : `<p>🎉 Combo perfeito em todos os sons da fase! Você ganhou 3 medalhas e um bônus extra ` +
          `de pontuação — como você já possui todos os pacotes da loja, não sobrou nenhum pacote ` +
          `grátis pra dar, mas o bônus de pontos foi aplicado do mesmo jeito!</p>`
      : `<p>🎉 Combo perfeito em todos os sons da fase!</p>`;

    const topRankText = topRankPosition
      ? `<p>🏆 Você está em ${topRankPosition}º lugar no ranking local!</p>`
      : "";

    el.resultBody.innerHTML = `
      ${reasonText ? `<p>${reasonText}</p>` : ""}
      <dl>
        <dt>Nível</dt><dd>${result.level}</dd>
        <dt>Pontuação</dt><dd>${result.score}</dd>
        <dt>Moedas ganhas</dt><dd>${result.coinsEarned}</dd>
        <dt>XP ganho</dt><dd>${result.xpEarned}</dd>
        <dt>Tempo restante</dt><dd>${result.remainingSeconds}s</dd>
        ${derivativesRow}
        <dt>Sequência correta</dt><dd>${sequenceLabels}</dd>
      </dl>
      ${comboRewardText}
      ${keyText ? `<p>🔑 ${keyText}</p>` : ""}
      ${topRankText}
      ${badgeNames.length ? `<p>🏅 Conquista${badgeNames.length > 1 ? "s" : ""} desbloqueada${badgeNames.length > 1 ? "s" : ""}: ${badgeNames.join(", ")}</p>` : ""}
    `;

    el.resultActions.innerHTML = "";
    const addBtn = (label, primary, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = primary ? "btn btn-primary" : "btn btn-secondary";
      b.textContent = label;
      b.addEventListener("click", onClick);
      el.resultActions.appendChild(b);
    };

    if (result.success && !result.isFinalLevel) {
      const nextRegion = EcoRegions.ofLevel(result.level + 1);
      if (EcoRegions.isOpen(currentUser, nextRegion.id)) {
        addBtn("Próximo nível", true, () => startGameLevel(result.level + 1));
      } else {
        addBtn(`Abrir a região ${nextRegion.name} no mapa`, true, goCampaign);
      }
    }
    addBtn("Tentar novamente", !result.success, () => startGameLevel(result.level));
    addBtn("Ver ranking", false, goRanking);
    addBtn("Voltar ao menu", false, () => goMenu());

    showScreen("result");

    if (result.success) {
      EcoAudio.playVictoryChord();
      setTimeout(() => {
        const finalText = result.isFinalLevel
          ? `Parabéns! Você completou a Campanha inteira no nível Mestre! Pontuação ${result.score}.`
          : `Nível ${result.level} concluído! Pontuação ${result.score}. ${result.remainingSeconds} segundos restantes.`;
        EcoSpeech.speak(finalText, {
          interrupt: true,
          assertive: true,
          onEnd: () => {
            const extraAnnouncements = [];
            if (result.derivativeInfo && result.derivativeInfo.totalValidDerivatives > 0) {
              extraAnnouncements.push(
                `Você digitou ${result.derivativeInfo.totalValidDerivatives} derivado` +
                  `${result.derivativeInfo.totalValidDerivatives > 1 ? "s" : ""} válido` +
                  `${result.derivativeInfo.totalValidDerivatives > 1 ? "s" : ""}, ganhando ${result.derivativeBonus.score} pontos, ` +
                  `${result.derivativeBonus.coins} moedas e ${result.derivativeBonus.xp} XP extras de bônus.`
              );
            }
            if (comboAchieved) {
              if (comboRewardGranted && comboRewardPacks.length > 0) {
                const packNames = comboRewardPacks.map((id) => EcoAudio.PACKS[id].label).join(", ");
                extraAnnouncements.push(
                  `Combo perfeito em todos os sons da fase! Você ganhou três medalhas, um bônus extra de pontuação, e os pacotes de sons ${packNames}, de graça!`
                );
              } else if (comboRewardGranted) {
                extraAnnouncements.push(
                  "Combo perfeito em todos os sons da fase! Você ganhou três medalhas e um bônus extra de pontuação. " +
                    "Como você já possui todos os pacotes da loja, não sobrou nenhum pacote grátis pra dar."
                );
              } else {
                extraAnnouncements.push("Combo perfeito em todos os sons da fase!");
              }
            }
            if (keyText) {
              extraAnnouncements.push(keyText);
            }
            if (topRankPosition) {
              extraAnnouncements.push(`Você está em ${topRankPosition}º lugar no ranking local!`);
            }

            const speakNext = (index) => {
              if (index >= extraAnnouncements.length) return;
              EcoSpeech.speak(extraAnnouncements[index], {
                interrupt: index === 0,
                assertive: true,
                onEnd: () => speakNext(index + 1)
              });
            };
            speakNext(0);
          }
        });
      }, 500);
    } else {
      EcoAudio.playErrorSting();
      setTimeout(() => {
        EcoSpeech.speak("Errou!", {
          interrupt: true,
          assertive: true,
          onEnd: () => {
            EcoSpeech.speak(`${reasonText} A sequência correta era: ${sequenceLabels}.`, { interrupt: true });
          }
        });
      }, 900);
    }
  }

  function renderRanking() {
    const entries = EcoStorage.getRanking();
    el.rankingBody.innerHTML = "";
    entries.forEach((entry, index) => {
      const tr = document.createElement("tr");
      const isMe = currentUser && entry.id === currentUser.id;
      if (isMe) tr.className = "ranking-row-me";
      tr.tabIndex = 0;
      tr.setAttribute("data-list-item", "");
      tr.setAttribute(
        "aria-label",
        `${index + 1}º lugar${isMe ? ", você" : ""}. ${entry.nickname}. Nível máximo ${entry.maxLevelReached}. ` +
          `Pontuação total ${entry.totalScore}. Tempo médio ${formatTime(entry.avgTimeMs)}.`
      );
      tr.innerHTML = `
        <td>${index + 1}º</td>
        <td>${entry.nickname}${isMe ? " (você)" : ""}</td>
        <td>${entry.maxLevelReached}</td>
        <td>${entry.totalScore}</td>
        <td>${formatTime(entry.avgTimeMs)}</td>
      `;
      el.rankingBody.appendChild(tr);
    });
    if (entries.length === 0) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td colspan="5">Ainda não há partidas registradas.</td>`;
      el.rankingBody.appendChild(tr);
    }
  }

  function renderShop() {
    el.shopBalance.textContent = shopBalanceText();
    renderShopItems();
    el.shopList.innerHTML = "";
    Object.keys(EcoAudio.PACKS)
      .filter((id) => id !== "base")
      .forEach((packId) => {
        const pack = EcoAudio.PACKS[packId];
        const owned = currentUser.progress.ownedPacks.includes(packId);
        const canAfford = currentUser.stats.coins >= pack.cost;

        const soundNames = EcoAudio.getCatalogKeys(packId)
          .map((k) => EcoAudio.getSoundInfo(k).label)
          .join(", ");

        const statusText = owned
          ? "adquirido"
          : canAfford
          ? `custa ${pack.cost} moedas`
          : `custa ${pack.cost} moedas, moedas insuficientes`;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "grid-item-btn" + (owned ? " pack-owned" : "");
        btn.setAttribute("role", "listitem");
        btn.setAttribute("data-list-item", "");
        btn.dataset.packId = packId;
        btn.disabled = owned || !canAfford;
        btn.setAttribute("aria-label", `${pack.label}. Sons inclusos: ${soundNames}. ${statusText}.`);
        btn.innerHTML = `
          <span class="grid-item-icon" aria-hidden="true">${owned ? "✅" : "🛍️"}</span>
          <span>${pack.label}</span>
          <span class="grid-item-sub">${soundNames}</span>
          <span class="grid-item-sub">${owned ? "Adquirido" : `${pack.cost} moedas`}</span>
        `;
        if (!owned && canAfford) {
          btn.addEventListener("click", () => buyPack(packId, pack.cost, pack.label));
        }

        el.shopList.appendChild(btn);
      });
  }

  /**
   * Compra um pacote e anuncia o resultado.
   *
   * Antes, o anúncio era feito e LOGO DEPOIS `renderShop()` apagava e recriava a
   * lista inteira — inclusive o botão que estava com o foco (o novo já vem
   * desativado, porque o pacote agora é "adquirido"). O foco caía no <body>, o
   * leitor de tela se perdia e descartava o aviso da região aria-live, e a voz
   * do jogo podia ser cortada pelas interrupções que vêm junto da troca de foco.
   * Resultado: ninguém falava nada após a compra.
   *
   * Agora a ordem é: redesenha a lista, devolve o foco a um elemento estável
   * (sem deixar o anúncio genérico de foco interromper) e SÓ ENTÃO anuncia.
   */
  function buyPack(packId, cost, label) {
    const oldItems = Array.from(el.shopList.querySelectorAll("[data-list-item]"));
    const oldIndex = oldItems.findIndex((b) => b.dataset.packId === packId);

    const ok = EcoStorage.buyPack(packId, cost);
    refreshCurrentUser();
    renderShop();
    restoreShopFocus(oldIndex);

    const message = ok
      ? `Pacote ${label} adquirido! ${shopBalanceText()}`
      : `Moedas insuficientes para essa compra. ${shopBalanceText()}`;
    EcoSpeech.speak(message, { interrupt: true, assertive: true });
  }

  /**
   * Põe o foco no próximo pacote que ainda pode ser comprado (a partir da posição
   * de onde o foco saiu); se não houver, no anterior; se nenhum puder ser
   * comprado, no título da Loja. O anúncio automático desse foco é suprimido para
   * não cortar a mensagem da compra.
   */
  function restoreShopFocus(fromIndex) {
    const items = Array.from(el.shopList.querySelectorAll("[data-list-item]"));
    const start = Math.max(fromIndex, 0);
    const enabled = (b) => !b.disabled;
    const target =
      items.slice(start).find(enabled) ||
      items.slice(0, start).reverse().find(enabled) ||
      document.getElementById("shop-heading");
    if (!target) return;
    suppressNextFocusAnnounce = target;
    target.focus();
    // Se o foco não disparou focusin (ex.: já estava ali), não deixa a supressão
    // "vazar" para o próximo foco legítimo.
    if (suppressNextFocusAnnounce === target) suppressNextFocusAnnounce = null;
  }

  function renderSettings() {
    const s = currentUser.settings;
    el.settingRate.value = s.rate;
    el.rateValue.textContent = Number(s.rate).toFixed(1);
    el.settingPitch.value = s.pitch;
    el.pitchValue.textContent = Number(s.pitch).toFixed(1);
    el.settingVibration.checked = !!s.vibration;
    el.resetConfirmRow.hidden = true;
  }

  function wireSettingsEvents() {
    el.settingRate.addEventListener("input", () => {
      el.rateValue.textContent = Number(el.settingRate.value).toFixed(1);
      EcoSpeech.setRate(el.settingRate.value);
    });
    el.settingRate.addEventListener("change", () => {
      EcoStorage.saveSettings({ rate: Number(el.settingRate.value) });
      refreshCurrentUser();
      EcoSpeech.speak(`Velocidade da voz: ${Number(el.settingRate.value).toFixed(1)}`, { interrupt: true, assertive: false });
    });

    el.settingPitch.addEventListener("input", () => {
      el.pitchValue.textContent = Number(el.settingPitch.value).toFixed(1);
      EcoSpeech.setPitch(el.settingPitch.value);
    });
    el.settingPitch.addEventListener("change", () => {
      EcoStorage.saveSettings({ pitch: Number(el.settingPitch.value) });
      refreshCurrentUser();
      EcoSpeech.speak(`Tom da voz: ${Number(el.settingPitch.value).toFixed(1)}`, { interrupt: true, assertive: false });
    });

    el.btnTestVoice.addEventListener("click", () => {
      EcoSpeech.speak("Esta é a velocidade e o tom atuais da voz do Eco Sonora.", { interrupt: true });
    });

    el.settingMusic.addEventListener("change", () => setMusicEnabled(el.settingMusic.checked));

    el.settingVibration.addEventListener("change", () => {
      EcoAudio.setVibrationEnabled(el.settingVibration.checked);
      EcoStorage.saveSettings({ vibration: el.settingVibration.checked });
      refreshCurrentUser();
      EcoSpeech.speak(`Vibração ${el.settingVibration.checked ? "ativada" : "desativada"}`, {
        interrupt: true,
        assertive: false
      });
      if (el.settingVibration.checked) EcoAudio.vibrate([30]);
    });
  }

  function wireGlobalEvents() {
    el.loginForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!el.loginForm.reportValidity()) return;
      EcoAudio.unlock();
      const nickname = el.inputNickname.value.trim();
      currentUser = EcoStorage.loginOrCreateUser(nickname);
      applyUserSettingsToManagers(currentUser);
      updateHeaderInfo();
      goAfterLogin(`Bem-vindo, ${currentUser.nickname}!`);
    });

    el.answerForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!game || game.state !== EcoGame.States.AWAITING_INPUT) return;
      const value = el.answerInput.value;
      if (!value || !value.trim()) {
        EcoSpeech.speak("Campo vazio. Digite os sons ouvidos antes de enviar.", {
          interrupt: true,
          assertive: true
        });
        el.answerInput.focus();
        return;
      }
      game.submitAnswer(value);
    });

    document.addEventListener("click", (e) => {
      const actionEl = e.target.closest("[data-action]");
      if (!actionEl) return;
      const action = actionEl.dataset.action;

      switch (action) {
        case "go-gallery":
          goGallery();
          break;
        case "go-campaign":
          goCampaign();
          break;
        case "go-character":
          goCharacter();
          break;
        case "go-bag":
          goBag();
          break;
        case "go-ranking":
          goRanking();
          break;
        case "go-shop":
          goShop();
          break;
        case "go-settings":
          goSettings();
          break;
        case "go-tutorial":
          goTutorial();
          break;
        case "back-menu":
          goMenu();
          break;
        case "logout":
          EcoStorage.logout();
          currentUser = null;
          updateHeaderInfo();
          goLogin("Você saiu. Entre novamente com seu apelido.");
          break;
        case "replay":
          handleReplay();
          break;
        case "toggle-music":
          setMusicEnabled(!EcoMusic.isEnabled());
          break;
        case "toggle-pause":
          toggleManualPause();
          break;
        case "announce-time":
          announceRemainingTime();
          break;
        case "quit-game":
          quitGame();
          break;
        case "reset-progress-ask":
          el.resetConfirmRow.hidden = false;
          el.resetConfirmRow.querySelector("button").focus();
          EcoSpeech.speak("Tem certeza que deseja reiniciar seu progresso?", { interrupt: true, assertive: true });
          break;
        case "reset-progress-confirm":
          EcoStorage.resetCurrentUserProgress();
          refreshCurrentUser();
          el.resetConfirmRow.hidden = true;
          EcoSpeech.speak("Progresso reiniciado.", { interrupt: true, assertive: true });
          break;
        case "reset-progress-cancel":
          el.resetConfirmRow.hidden = true;
          document.querySelector('[data-action="reset-progress-ask"]').focus();
          break;
        default:
          break;
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (currentScreenId === "game" && game && game.state === EcoGame.States.AWAITING_INPUT) {
          toggleManualPause();
          return;
        }
        if (currentScreenId === "game") {
          quitGame();
        } else if (currentScreenId === "bag") {
          leaveBag();
        } else if (currentScreenId === "character" && !currentCharacter()) {
          // Primeira escolha: ainda não dá para sair sem escolher um personagem.
          EcoSpeech.speak("Escolha um personagem para continuar.", { interrupt: true, assertive: true });
        } else if (!["login", "menu"].includes(currentScreenId)) {
          goMenu();
        }
        return;
      }

      if (!game || game.state !== EcoGame.States.AWAITING_INPUT) return;
      const focusIsAnswerInput = document.activeElement === el.answerInput;
      const key = e.key.toLowerCase();

      if (e.key === "Control" && e.location === 1) {
        if (!e.repeat) {
          e.preventDefault();
          handleReplay();
        }
      } else if (key === " " && !focusIsAnswerInput) {
        e.preventDefault();
        handleReplay();
      }
    });

    wireSettingsEvents();
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch((err) => {
          console.warn("[EcoSonora] Service worker não registrado:", err.message);
        });
      });
    }
  }

  function wireVoiceDiagnostic() {
    EcoSpeech.onDiagnostic((result) => {
      if (result.hasVoices) return;

      const message = result.supported
        ? "Aviso: não foi encontrada nenhuma voz de leitura instalada neste navegador ou " +
          "dispositivo. A narração embutida do jogo pode ficar em silêncio mesmo com tudo " +
          "funcionando corretamente. Enquanto isso, use um leitor de tela externo, como NVDA, " +
          "JAWS, TalkBack ou VoiceOver, ou tente abrir o jogo em outro navegador ou dispositivo " +
          "que tenha uma voz em português instalada."
        : "Aviso: este navegador não tem suporte à leitura de tela embutida. Use um leitor de " +
          "tela externo, como NVDA, JAWS, TalkBack ou VoiceOver, para jogar.";

      console.warn("[EcoSonora]", message);

      if (el.voiceWarning) {
        el.voiceWarning.textContent = message;
        el.voiceWarning.hidden = false;
      }

      EcoSpeech.speak(message, { interrupt: true, toLiveRegion: true, assertive: true });
    });
  }

  let hasWarnedSaveError = false;
  function wireStorageDiagnostic() {
    EcoStorage.onSaveError(() => {
      if (hasWarnedSaveError) return;
      hasWarnedSaveError = true;

      const message =
        "Aviso: não foi possível salvar seu progresso neste navegador. O armazenamento " +
        "pode estar cheio ou bloqueado, por exemplo em uma janela de navegação privada. " +
        "Suas moedas, XP e conquistas desta sessão podem não ser salvos.";

      console.warn("[EcoSonora]", message);
      if (el.voiceWarning) {
        el.voiceWarning.textContent = message;
        el.voiceWarning.hidden = false;
      }
      EcoSpeech.speak(message, { interrupt: true, toLiveRegion: true, assertive: true });
    });
  }

  function wireGameFocusFallback() {
    const gameScreen = document.querySelector('[data-screen="game"]');
    if (!gameScreen) return;
    gameScreen.addEventListener("click", (e) => {
      if (!game || game.state !== EcoGame.States.AWAITING_INPUT) return;
      if (document.activeElement === el.answerInput) return;
      if (e.target.closest("button")) return;
      el.answerInput.focus();
    });
  }

  function init() {
    cacheElements();

    EcoSpeech.init({
      liveRegionEl: document.getElementById("live-region"),
      statusRegionEl: document.getElementById("status-region")
    });
    wireVoiceDiagnostic();
    wireStorageDiagnostic();

    game = new EcoGame({
      getSoundKeys: getAvailableSoundKeys,
      onStateChange: handleGameStateChange,
      onTick: handleGameTick
    });

    wireGlobalEvents();
    wireInitiation();
    wireAccessibilityShortcuts();
    wireFocusAnnouncements();
    wireTypingEcho();
    wireListArrowNavigation();
    wireGameFocusFallback();
    registerServiceWorker();
    renderMusicToggle();

    currentUser = EcoStorage.getCurrentUser();
    if (currentUser) {
      applyUserSettingsToManagers(currentUser);
      updateHeaderInfo();
      goAfterLogin(`Bem-vindo de volta, ${currentUser.nickname}!`);
    } else {
      showScreen("login", { announce: "Bem-vindo ao Eco Sonora. Digite seu apelido para entrar." });
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
