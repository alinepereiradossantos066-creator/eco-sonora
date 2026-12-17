/**
 * game.js — Máquina de estados e regras do Eco Sonora
 * ------------------------------------------------------------
 * Implementa o ciclo de rodada descrito no briefing:
 *   1) Anúncio de fase (voz)
 *   2) Execução sonora (campo bloqueado)
 *   3) Digitação (2min30s, validação com tolerância léxica)
 *   4) Resultado (vitória ou erro) + pontuação/XP/moedas/badges
 *
 * Este módulo é independente de DOM: ele expõe uma classe
 * `EcoGame` orientada a eventos (callbacks) que o app.js usa para
 * atualizar a interface. Isso mantém a lógica de jogo testável e
 * desacoplada da apresentação.
 */

const EcoGameStates = Object.freeze({
  IDLE: "IDLE",
  ANNOUNCING: "ANNOUNCING",
  PLAYING_SEQUENCE: "PLAYING_SEQUENCE",
  AWAITING_INPUT: "AWAITING_INPUT",
  VALIDATING: "VALIDATING",
  RESULT: "RESULT"
});

/** Definição dos 10 níveis da Campanha (comprimento da sequência e cadência). */
const LEVEL_DEFS = [
  { level: 1, length: 2, intervalMs: 1200 },
  { level: 2, length: 3, intervalMs: 1200 },
  { level: 3, length: 4, intervalMs: 1200 },
  { level: 4, length: 5, intervalMs: 1200 },
  { level: 5, length: 6, intervalMs: 1100 },
  { level: 6, length: 7, intervalMs: 1100 },
  { level: 7, length: 8, intervalMs: 1000 },
  { level: 8, length: 9, intervalMs: 1000 },
  { level: 9, length: 10, intervalMs: 1000 },
  { level: 10, length: 10, intervalMs: 550 } // Nível Mestre: cadência acelerada
];

// v8.1: tempo de digitação aumentado de 60s para 2 minutos e meio (150s), a pedido do
// usuário — o catálogo de palavras cresceu bastante (10 -> 180 sons, com termos mais
// longos/compostos) e a mecânica de bônus por derivados incentiva digitar bem mais
// texto por rodada, então 60s tinha ficado curto demais para o jogo mais rico.
const ROUND_SECONDS = 150;

// A badge "Digitação Veloz" premia terminar usando só uma fração pequena do tempo do
// round (originalmente: sobrar mais de 45s de um total de 60s, ou seja, usar menos de
// 25% do tempo). Calculado como proporção de ROUND_SECONDS, em vez de um número fixo,
// para que o aumento do tempo de digitação (v8.1) não torne essa conquista trivial
// (com 150s de round, usar 25% do tempo ainda significa digitar rápido de verdade).
const FAST_TYPING_THRESHOLD_S = Math.round(ROUND_SECONDS * 0.75);
const REPLAY_COIN_COST = 5;
const REPLAY_TIME_PENALTY_S = 10;

const BADGES = {
  OUVIDO_ABSOLUTO: { id: "OUVIDO_ABSOLUTO", label: "Ouvido Absoluto", desc: "Completou o Nível 9 na primeira tentativa." },
  DIGITACAO_VELOZ: { id: "DIGITACAO_VELOZ", label: "Digitação Veloz", desc: "Venceu uma fase usando menos de 25% do tempo disponível." },
  MARATONISTA: { id: "MARATONISTA", label: "Maratonista", desc: "Completou os 10 níveis da Campanha." },
  PERSISTENTE: { id: "PERSISTENTE", label: "Persistente", desc: "Jogou 5 partidas." },
  MESTRE_ECO: { id: "MESTRE_ECO", label: "Mestre do Eco", desc: "Venceu o Nível Mestre (10)." },
  // Badges novas (v8): mecânica de palavras derivadas/relacionadas.
  ECO_PERFEITO: { id: "ECO_PERFEITO", label: "Eco Perfeito", desc: "Acertou o combo máximo (palavra + 5 derivados) em pelo menos um som." },
  MESTRE_DOS_DERIVADOS: { id: "MESTRE_DOS_DERIVADOS", label: "Mestre dos Derivados", desc: "Acertou o combo máximo em TODOS os sons de uma fase." },
  VOCABULARIO_AMPLO: { id: "VOCABULARIO_AMPLO", label: "Vocabulário Amplo", desc: "Digitou 50 ou mais derivados válidos ao longo das partidas." }
};

/** Máximo de derivados válidos que contam por som (além da palavra principal obrigatória). */
const MAX_DERIVATIVES_PER_WORD = 5;

// ----------------------------------------------------------------
// Utilidades de texto (normalização + Levenshtein)
// ----------------------------------------------------------------

function normalizeWord(str) {
  return String(str || "")
    .normalize("NFD")
    // Faixa de acentos combinantes do Unicode NFD, escrita com o escape ASCII
    // u+0300 a u+036f, em vez de caracteres combinantes literais dentro da classe de
    // caracteres: caracteres literais como esses são difíceis de auditar visualmente
    // (não dá para saber, só olhando, se são exatamente os bytes esperados) e
    // arriscam corromper silenciosamente se o arquivo for reescrito com uma
    // codificação diferente. O escape ASCII é inequívoco e cobre os mesmos acentos
    // combinantes produzidos por normalize("NFD").
    .replace(/[̀-ͯ]/g, "") // remove acentos
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, ""); // remove pontuação residual
}

function tokenizeInput(raw) {
  return String(raw || "")
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;

  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(
        dp[j] + 1, // remoção
        dp[j - 1] + 1, // inserção
        prev + cost // substituição
      );
      prev = temp;
    }
  }
  return dp[n];
}

/** Compara uma palavra digitada com a esperada, tolerando distância de Levenshtein <= 1. */
function wordMatches(typed, expected) {
  const a = normalizeWord(typed);
  const b = normalizeWord(expected);
  if (a === b) return true;
  if (a.length === 0) return false;
  return levenshtein(a, b) <= 1;
}

function shuffle(array) {
  const arr = array.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Divide a resposta digitada em grupos — um grupo por som da sequência (v8: mecânica
 * de derivados/bônus). Duas sintaxes são aceitas:
 *   1) Com vírgula: cada trecho separado por vírgula é UM grupo; dentro do grupo, o
 *      primeiro token (separado por espaço) é a palavra do som e os demais tokens são
 *      derivados/relacionados digitados como bônus opcional.
 *      Ex.: "chuva molhado raio, vento rajada, sino" -> 3 grupos.
 *   2) Sem vírgula (modo compatível/simples): cada token vira seu próprio grupo de um
 *      só elemento — exatamente como o jogo funcionava antes de existir a mecânica de
 *      derivados, sem nenhum bônus. Isso preserva o jeito antigo de jogar para quem não
 *      quiser lidar com a mecânica nova.
 */
function parseAnswerGroups(raw) {
  const rawTrimmed = String(raw || "").trim();
  if (!rawTrimmed) return [];

  if (rawTrimmed.includes(",")) {
    return rawTrimmed
      .split(",")
      .map((group) => tokenizeInput(group))
      .filter((group) => group.length > 0);
  }

  return tokenizeInput(rawTrimmed).map((token) => [token]);
}

/**
 * Conta quantos tokens digitados (excluindo a palavra principal) batem com alguma
 * palavra do banco de derivados daquele som (ECO_DERIVATIVES, de derivatives-data.js),
 * usando a mesma tolerância de digitação do resto do jogo (wordMatches). Cada derivado
 * só conta uma vez (evita repetir a mesma palavra várias vezes para inflar o bônus), e
 * o total é limitado a MAX_DERIVATIVES_PER_WORD.
 */
function countValidDerivatives(typedDerivatives, expectedKey) {
  const pool = (typeof ECO_DERIVATIVES !== "undefined" && ECO_DERIVATIVES[expectedKey]) || [];
  if (pool.length === 0 || typedDerivatives.length === 0) return 0;

  const seenNormalized = new Set();
  let count = 0;
  for (const typed of typedDerivatives) {
    const norm = normalizeWord(typed);
    if (!norm || seenNormalized.has(norm)) continue;
    if (pool.some((candidate) => wordMatches(typed, candidate))) {
      seenNormalized.add(norm);
      count += 1;
      if (count >= MAX_DERIVATIVES_PER_WORD) break;
    }
  }
  return count;
}

/** Bônus de pontuação/moedas/XP de um som, a partir de quantos derivados válidos ele teve. */
function derivativeBonusForCount(validCount) {
  if (validCount <= 0) return { score: 0, coins: 0, xp: 0 };
  return {
    score: 15 + (validCount - 1) * 10,
    coins: 3 + (validCount - 1) * 2,
    xp: 5 + (validCount - 1) * 4
  };
}

/** Gera a sequência de sons de um nível a partir do catálogo disponível. */
function generateSequence(levelDef, availableKeys) {
  const pool = availableKeys.length >= levelDef.length ? availableKeys : availableKeys;
  const shuffled = shuffle(pool);
  if (levelDef.length <= shuffled.length) {
    return shuffled.slice(0, levelDef.length);
  }
  // Fallback defensivo: se por algum motivo o catálogo for menor que o nível exige,
  // completa repetindo sons aleatórios (não deveria ocorrer com o catálogo padrão de 10).
  const seq = shuffled.slice();
  while (seq.length < levelDef.length) {
    seq.push(pool[Math.floor(Math.random() * pool.length)]);
  }
  return seq;
}

class EcoGame {
  /**
   * @param {{getSoundKeys: (level:number)=>string[], onStateChange?: Function, onTick?: Function}} options
   */
  constructor(options = {}) {
    this.getSoundKeysForLevel = options.getSoundKeys || (() => []);
    this.onStateChange = options.onStateChange || (() => {});
    this.onTick = options.onTick || (() => {});

    this.state = EcoGameStates.IDLE;
    this.currentLevel = 1;
    this.sequence = [];
    this.remainingSeconds = ROUND_SECONDS;
    this.timerHandle = null;
    this.replayUsedThisRound = false;
    this.roundStartedAt = 0;
    // Revisão técnica v8.6: substitui o campo `firstTryThisLevel` (nunca lido em
    // lugar nenhum — só era atribuído `true` aqui e nunca atualizado, um resquício
    // morto de código). A badge OUVIDO_ABSOLUTO é descrita como "Completou o Nível 9
    // na primeira tentativa", mas _finishRound() concedia essa badge incondicionalmente
    // a qualquer vitória no nível 9 — inclusive na 2ª, 3ª... tentativa após falhas
    // anteriores no mesmo nível, contradizendo a própria descrição da conquista. Este
    // Set rastreia quais níveis já foram tentados (com sucesso ou não) NESTA sessão do
    // jogo, permitindo checar de verdade se a vitória atual é a primeira tentativa.
    // Limite assumido: por viver só na instância em memória, não sobrevive a um reload
    // da página — um jogador que falhar o nível 9, recarregar a página e vencer de
    // primeira na sessão nova ainda recebe a badge. Corrigir isso por completo exigiria
    // persistir esse histórico em storage.js; fora do escopo desta correção pontual.
    this._attemptedLevels = new Set();
    // Timestamp absoluto (Date.now()) em que a fase de digitação estoura, e quanto
    // tempo (em ms) ficou congelado enquanto pausado (replay) — ver _currentRemainingMs().
    this._deadlineAt = 0;
    this._pausedRemainingMs = null;
    this._pausedRunToken = null;
    // Token de reentrância: incrementado a cada chamada de startLevel(). Uma chamada
    // antiga que ainda esteja aguardando suas Promises (announceFn/playSequenceFn)
    // detecta, ao retomar, que uma chamada mais nova já assumiu, e aborta em vez de
    // corromper o estado (ver comentário em startLevel()).
    this._runToken = 0;
    // Habilidades do personagem escolhido (ver characters.js / setModifiers()).
    this.modifiers = { extraSeconds: 0, replayCost: null, secondChances: 0, bonusCoins: 0, intervalMultiplier: 1 };
    this.secondChancesLeft = 0;
  }

  /** Define as habilidades do personagem que valem a partir da próxima fase. */
  setModifiers(mods) {
    this.modifiers = Object.assign(
      { extraSeconds: 0, replayCost: null, secondChances: 0, bonusCoins: 0, intervalMultiplier: 1 },
      mods || {}
    );
  }

  /** Tempo total de digitação da fase, já com o bônus do personagem. */
  get roundSeconds() {
    // Nunca menos de 30 segundos, mesmo com o cansaço tirando tempo (ver items.js).
    return Math.max(30, ROUND_SECONDS + (Number(this.modifiers.extraSeconds) || 0));
  }

  /** Pausa entre os sons de um nível, já com o ritmo do personagem. */
  getIntervalMs(level) {
    const mult = Number(this.modifiers.intervalMultiplier) || 1;
    return Math.round(this.getLevelDef(level).intervalMs * mult);
  }

  /** Quanto custa ouvir a sequência de novo, já com o desconto do personagem. */
  get replayCoinCost() {
    const c = this.modifiers.replayCost;
    return Number.isFinite(c) ? c : REPLAY_COIN_COST;
  }

  static get States() {
    return EcoGameStates;
  }

  static get LevelDefs() {
    return LEVEL_DEFS;
  }

  static get Badges() {
    return BADGES;
  }

  /** Token da "geração" atual da fase (incrementado a cada startLevel()). Exposto para
   *  que chamadores externos (app.js) possam detectar quando uma continuação assíncrona
   *  pendente (ex.: a Promise do replay) ficou obsoleta porque uma fase mais nova já
   *  começou nesse meio-tempo — ver handleReplay() em app.js e o comentário em pauseTimer(). */
  get runToken() {
    return this._runToken;
  }

  /** Versão pública de `_currentRemainingSeconds()` (segundos restantes agora mesmo,
   *  recalculados a partir do relógio de parede, ou congelados se pausado) — exposta
   *  para consultas externas somente-leitura (ex.: o atalho de teclado F2 em app.js) que
   *  não devem depender de um método interno prefixado com "_". */
  get remainingSecondsNow() {
    return this._currentRemainingSeconds();
  }

  getLevelDef(level) {
    return LEVEL_DEFS.find((l) => l.level === level) || LEVEL_DEFS[0];
  }

  _setState(state, payload) {
    this.state = state;
    this.onStateChange(state, payload);
  }

  /** Inicia uma fase (nível). `announceFn` e `playSequenceFn` são funções assíncronas fornecidas pelo app.js. */
  async startLevel(level, { announceFn, playSequenceFn }) {
    // Trava de reentrância (revisão técnica): startLevel() é assíncrona — ela aguarda o
    // anúncio falado e a reprodução da sequência antes de liberar a digitação. Se por
    // qualquer motivo for chamada de novo antes da primeira chamada terminar (ex.: um
    // clique duplo muito rápido no mesmo nível, ou "Tentar novamente"/"Próximo nível"
    // disparados duas vezes), a segunda chamada sobrescreveria this.sequence e
    // this.currentLevel enquanto a primeira ainda estivesse "no meio do caminho" — as
    // duas acabariam chamando _setState()/_beginInputPhase() de forma entrelaçada,
    // podendo inclusive deixar DOIS intervalos de cronômetro rodando ao mesmo tempo por
    // uma janela curta. Um token de execução resolve isso de forma simples: cada
    // chamada marca sua própria geração; ao retomar de um await, se a geração mudou
    // (uma chamada mais nova já assumiu), esta chamada mais antiga aborta em silêncio.
    const myRun = ++this._runToken;

    this.currentLevel = level;
    const levelDef = this.getLevelDef(level);
    const availableKeys = this.getSoundKeysForLevel(level);
    this.sequence = generateSequence(levelDef, availableKeys);
    this.replayUsedThisRound = false;
    this.secondChancesLeft = Number(this.modifiers.secondChances) || 0;
    this.roundStartedAt = Date.now();

    this._setState(EcoGameStates.ANNOUNCING, { level, levelDef });
    if (typeof announceFn === "function") {
      await announceFn(level, levelDef);
    }
    if (myRun !== this._runToken) return; // uma chamada mais nova assumiu enquanto aguardávamos

    this._setState(EcoGameStates.PLAYING_SEQUENCE, { level, sequence: this.sequence });
    if (typeof playSequenceFn === "function") {
      await playSequenceFn(this.sequence, this.getIntervalMs(level));
    }
    if (myRun !== this._runToken) return;

    this._beginInputPhase();
  }

  _beginInputPhase() {
    // Cronômetro baseado em relógio de parede (Date.now()), não em contagem regressiva
    // ingênua por tick — ver _startTicking() para o porquê.
    this._deadlineAt = Date.now() + this.roundSeconds * 1000;
    this._pausedRemainingMs = null;
    this.remainingSeconds = this.roundSeconds;
    this._setState(EcoGameStates.AWAITING_INPUT, {
      level: this.currentLevel,
      sequenceLength: this.sequence.length,
      remainingSeconds: this.remainingSeconds
    });
    this._startTicking();
  }

  /** Quantos segundos realmente restam agora, com base no relógio de parede (ou congelados, se pausado). */
  _currentRemainingSeconds() {
    if (this._pausedRemainingMs != null) {
      return Math.max(0, Math.ceil(this._pausedRemainingMs / 1000));
    }
    return Math.max(0, Math.ceil((this._deadlineAt - Date.now()) / 1000));
  }

  _startTicking() {
    clearInterval(this.timerHandle);
    this.timerHandle = setInterval(() => {
      // Revisão técnica: um `setInterval` que apenas decrementa "-= 1" a cada disparo
      // ACUMULA imprecisão (o event loop nunca dispara em exatamente 1000ms) e, pior,
      // "congela" de forma enganosa quando a aba vai para segundo plano — os navegadores
      // atrasam/enfileiram temporizadores de abas inativas, então o cronômetro pareceria
      // parado enquanto a aba estivesse minimizada e, ao voltar o foco, continuaria
      // contando normalmente a partir de onde tinha ficado, dando tempo extra de graça
      // que não deveria existir. Recalcular a cada tick a partir de um "prazo final"
      // absoluto (Date.now() vs. this._deadlineAt) elimina os dois problemas: o valor
      // mostrado sempre reflete o tempo real decorrido, e ao recuperar o foco da aba o
      // cronômetro pula direto para o valor correto (inclusive encerrando a fase na
      // hora, como timeout, se o prazo já tiver estourado enquanto em segundo plano).
      this.remainingSeconds = this._currentRemainingSeconds();
      this.onTick(this.remainingSeconds);
      if (this.remainingSeconds <= 0) {
        clearInterval(this.timerHandle);
        this._finishRound({ success: false, reason: "timeout" });
      }
    }, 1000);
  }

  /** Pausa o cronômetro (usado enquanto a sequência é reproduzida novamente, via replay). */
  pauseTimer() {
    clearInterval(this.timerHandle);
    // Congela o tempo restante em milissegundos (não só em segundos inteiros), para não
    // perder precisão se o jogador pausar/retomar (replay) mais de uma vez na mesma fase.
    this._pausedRemainingMs = Math.max(0, this._deadlineAt - Date.now());
    // Marca de qual "geração" de fase esta pausa pertence (ver runToken acima). O botão
    // "Desistir e voltar" continua clicável durante a reprodução do replay — se o
    // jogador desistir e iniciar OUTRO nível antes do áudio do replay terminar de tocar,
    // a Promise pendente de app.js só deve poder retomar o cronômetro/campo de resposta
    // da MESMA fase em que a pausa começou, nunca de uma fase mais nova que já esteja
    // em andamento (senão o campo de resposta de um nível recém-iniciado poderia ser
    // liberado cedo demais, antes da nova sequência sonora terminar de tocar).
    this._pausedRunToken = this._runToken;
  }

  /** Retoma o cronômetro de onde parou (após o replay terminar de tocar). */
  resumeTimer() {
    if (this.state !== EcoGameStates.AWAITING_INPUT) return;
    if (this._pausedRunToken != null && this._pausedRunToken !== this._runToken) {
      // Uma fase mais nova já começou desde a pausa — esta retomada é obsoleta.
      this._pausedRunToken = null;
      return;
    }
    this._pausedRunToken = null;
    const frozenMs = this._pausedRemainingMs != null ? this._pausedRemainingMs : this.remainingSeconds * 1000;
    this._deadlineAt = Date.now() + frozenMs;
    this._pausedRemainingMs = null;
    this._startTicking();
  }

  /**
   * Consome o replay do round atual (uma vez por fase).
   * @returns {{allowed:boolean, method:'coins'|'time'|null}}
   */
  requestReplay({ coinsAvailable }) {
    if (this.state !== EcoGameStates.AWAITING_INPUT) return { allowed: false, method: null };
    if (this.replayUsedThisRound) return { allowed: false, method: null };

    this.replayUsedThisRound = true;
    const cost = this.replayCoinCost;
    if (coinsAvailable >= cost) {
      return { allowed: true, method: "coins", cost };
    }
    // Sem moedas suficientes: penalidade leve de tempo (nunca deixa menos de 3s reais
    // restantes). Aplicada diretamente sobre o "prazo final" absoluto, não sobre um
    // contador solto — funciona corretamente tanto com o cronômetro ainda rodando
    // (chamada acontece antes de pauseTimer(), ver app.js) quanto já pausado.
    const currentRemainingS = this._currentRemainingSeconds();
    const penalizedRemainingS = Math.max(3, currentRemainingS - REPLAY_TIME_PENALTY_S);
    this._deadlineAt = Date.now() + penalizedRemainingS * 1000;
    if (this._pausedRemainingMs != null) this._pausedRemainingMs = penalizedRemainingS * 1000;
    this.remainingSeconds = penalizedRemainingS;
    this.onTick(this.remainingSeconds);
    return { allowed: true, method: "time", penaltySeconds: REPLAY_TIME_PENALTY_S };
  }

  /**
   * Submete a resposta digitada pelo jogador e valida contra a sequência esperada.
   * A REGRA DE APROVAÇÃO DA FASE NÃO MUDOU (v8): a resposta precisa acertar a palavra
   * de cada som da sequência, na ordem certa — exatamente como sempre foi. A mecânica
   * nova de derivados/relacionados é só um BÔNUS por cima de uma resposta já correta:
   * ela nunca faz uma resposta certa virar errada, e nunca é obrigatória para passar de
   * fase — só para ganhar mais moedas/XP/pontuação e, no combo perfeito, medalhas e
   * pacotes de sons grátis.
   */
  submitAnswer(rawInput) {
    if (this.state !== EcoGameStates.AWAITING_INPUT) return null;
    clearInterval(this.timerHandle);
    // Recalcula o tempo restante NO INSTANTE EXATO da submissão, em vez de confiar no
    // último valor cacheado pelo tick do cronômetro (que só atualiza a cada ~1000ms).
    // Sem isso, uma resposta enviada entre dois ticks usaria um valor de "segundos
    // restantes" até 1s desatualizado para calcular o bônus de pontuação — e, no caso
    // extremo de o prazo já ter estourado no instante exato da submissão (mas o
    // callback do setInterval ainda não ter tido a chance de rodar, porque a própria
    // submissão está sendo processada agora), isso garante bônus zero corretamente em
    // vez de um valor desatualizado positivo indevido.
    this.remainingSeconds = this._currentRemainingSeconds();
    this._setState(EcoGameStates.VALIDATING, {});

    const groups = parseAnswerGroups(rawInput);
    const expectedKeys = this.sequence; // comparação é feita pela própria chave do som

    let success = groups.length === expectedKeys.length;
    if (success) {
      for (let i = 0; i < expectedKeys.length; i++) {
        if (!wordMatches(groups[i][0], expectedKeys[i])) {
          success = false;
          break;
        }
      }
    }

    let derivativeInfo = null;
    if (success) {
      let totalValidDerivatives = 0;
      let wordsWithFullCombo = 0;
      const perWord = expectedKeys.map((expectedKey, i) => {
        const typedDerivatives = groups[i].slice(1);
        const validCount = countValidDerivatives(typedDerivatives, expectedKey);
        totalValidDerivatives += validCount;
        if (validCount >= MAX_DERIVATIVES_PER_WORD) wordsWithFullCombo += 1;
        return { key: expectedKey, validCount };
      });
      derivativeInfo = {
        perWord,
        totalValidDerivatives,
        wordsWithFullCombo,
        wholeRoundPerfectCombo: expectedKeys.length > 0 && wordsWithFullCombo === expectedKeys.length
      };
    }

    // Habilidade do Astronauta: uma resposta errada não encerra a fase enquanto houver
    // segunda chance. O cronômetro continua de onde estava (o prazo final não muda).
    if (!success && this.secondChancesLeft > 0 && this._currentRemainingSeconds() > 0) {
      this.secondChancesLeft -= 1;
      this.remainingSeconds = this._currentRemainingSeconds();
      this._setState(EcoGameStates.AWAITING_INPUT, {
        level: this.currentLevel,
        sequenceLength: this.sequence.length,
        remainingSeconds: this.remainingSeconds,
        secondChance: true
      });
      this._startTicking();
      return { secondChance: true };
    }

    return this._finishRound({ success, reason: success ? "correct" : "wrong", derivativeInfo });
  }

  _finishRound({ success, reason, derivativeInfo }) {
    clearInterval(this.timerHandle);
    const levelDef = this.getLevelDef(this.currentLevel);
    const timeMs = Date.now() - this.roundStartedAt;
    const remaining = Math.max(0, this.remainingSeconds);

    // Revisão técnica v8.6: precisa ser lido ANTES de marcar o nível como tentado
    // logo abaixo — é exatamente essa ordem que permite distinguir "esta é a
    // primeira vez que este nível é jogado nesta sessão" de tentativas seguintes.
    const isFirstAttemptThisLevel = !this._attemptedLevels.has(this.currentLevel);
    this._attemptedLevels.add(this.currentLevel);

    let score = 0;
    let coinsEarned = 0;
    let xpEarned = 0;
    const badgesUnlocked = [];
    let derivativeBonus = { score: 0, coins: 0, xp: 0 };

    if (success) {
      score = levelDef.level * 100 + remaining * 5;
      coinsEarned = 10 + levelDef.level * 2 + (Number(this.modifiers.bonusCoins) || 0);
      xpEarned = Math.round(score / 10);

      if (remaining > FAST_TYPING_THRESHOLD_S + (this.roundSeconds - ROUND_SECONDS)) badgesUnlocked.push(BADGES.DIGITACAO_VELOZ.id);
      // Corrigido (revisão técnica v8.6): antes, esta badge era concedida em QUALQUER
      // vitória no nível 9, mesmo após falhas anteriores no mesmo nível na mesma
      // sessão — contradizendo sua própria descrição ("na primeira tentativa"). Ver
      // comentário de `_attemptedLevels` no construtor para o limite assumido.
      if (levelDef.level === 9 && isFirstAttemptThisLevel) badgesUnlocked.push(BADGES.OUVIDO_ABSOLUTO.id);
      if (levelDef.level === 10) {
        badgesUnlocked.push(BADGES.MESTRE_ECO.id);
        badgesUnlocked.push(BADGES.MARATONISTA.id);
      }

      // Bônus de derivados/relacionados (v8): soma-se ao prêmio normal da fase, nunca o
      // substitui. Cada som com pelo menos 1 derivado válido contribui um pouco mais de
      // pontuação/moedas/XP, escalando com quantos derivados (até o máximo de 5) o
      // jogador acertou para aquele som.
      if (derivativeInfo) {
        derivativeInfo.perWord.forEach(({ validCount }) => {
          const bonus = derivativeBonusForCount(validCount);
          derivativeBonus.score += bonus.score;
          derivativeBonus.coins += bonus.coins;
          derivativeBonus.xp += bonus.xp;
        });
        score += derivativeBonus.score;
        coinsEarned += derivativeBonus.coins;
        xpEarned += derivativeBonus.xp;

        if (derivativeInfo.wordsWithFullCombo > 0) badgesUnlocked.push(BADGES.ECO_PERFEITO.id);
        // O combo perfeito na fase INTEIRA (badge MESTRE_DOS_DERIVADOS + prêmio de 3
        // pacotes grátis) depende de histórico da conta (se já foi conquistado antes),
        // que este módulo não guarda — por isso só reporta o fato aqui; quem decide o
        // prêmio único é o app.js/storage.js, do mesmo jeito que a badge PERSISTENTE já
        // é decidida em app.js a partir do total de partidas jogadas.
        if (derivativeInfo.wholeRoundPerfectCombo) badgesUnlocked.push(BADGES.MESTRE_DOS_DERIVADOS.id);
      }
    } else {
      // Mesmo em derrota, pontuação parcial simbólica computa no ranking final da tentativa.
      score = 0;
      coinsEarned = 0;
      xpEarned = Math.round(levelDef.level * 2); // XP de consolação por participação
    }

    const result = {
      level: this.currentLevel,
      success,
      reason,
      score,
      coinsEarned,
      xpEarned,
      timeMs,
      remainingSeconds: remaining,
      sequence: this.sequence.slice(),
      badgesUnlocked,
      isFinalLevel: this.currentLevel >= 10,
      derivativeInfo, // null em rodadas perdidas; caso contrário { perWord, totalValidDerivatives, wordsWithFullCombo, wholeRoundPerfectCombo }
      derivativeBonus // { score, coins, xp } já somados acima, exposto à parte para a tela de resultado explicar o bônus
    };

    this._setState(EcoGameStates.RESULT, result);
    return result;
  }

  reset() {
    clearInterval(this.timerHandle);
    this._pausedRemainingMs = null;
    // Revisão técnica v8.6: invalida qualquer continuação assíncrona pendente de
    // startLevel() (aguardando announceFn/playSequenceFn) ou de um replay em
    // andamento (ver handleReplay() em app.js), incrementando a mesma "geração"
    // que essas Promises já verificam antes de agir. Sem isso, desistir de uma
    // fase (via "Desistir e voltar") enquanto o anúncio, a sequência sonora ou um
    // replay ainda estavam tocando não impedia essa fase abandonada de "acordar"
    // mais tarde e reativar a tela de jogo (habilitando o campo de resposta,
    // focando-o, e até iniciando o cronômetro) mesmo com o jogador já de volta à
    // Campanha — confirmado com um teste dedicado que desiste durante ANNOUNCING
    // e observa o estado avançar sozinho até AWAITING_INPUT depois do quit.
    this._runToken += 1;
    this._setState(EcoGameStates.IDLE, {});
  }
}

// Exponha utilidades puras para testes/uso externo (ex.: tela de configurações de dificuldade).
EcoGame.normalizeWord = normalizeWord;
EcoGame.tokenizeInput = tokenizeInput;
EcoGame.levenshtein = levenshtein;
EcoGame.wordMatches = wordMatches;
EcoGame.generateSequence = generateSequence;
EcoGame.parseAnswerGroups = parseAnswerGroups;
EcoGame.countValidDerivatives = countValidDerivatives;
EcoGame.derivativeBonusForCount = derivativeBonusForCount;
EcoGame.MAX_DERIVATIVES_PER_WORD = MAX_DERIVATIVES_PER_WORD;
EcoGame.REPLAY_COIN_COST = REPLAY_COIN_COST;
EcoGame.REPLAY_TIME_PENALTY_S = REPLAY_TIME_PENALTY_S;
EcoGame.ROUND_SECONDS = ROUND_SECONDS;
