/**
 * storage.js — Persistência local do Eco Sonora
 * ------------------------------------------------------------
 * Regra de negócio explícita do projeto: NENHUM servidor externo,
 * NENHUM Firebase. Tudo é salvo com `localStorage` do próprio
 * navegador. Isso também significa que o "Ranking Global" descrito
 * no briefing é, na prática, um ranking LOCAL: reúne todos os
 * perfis já criados neste mesmo navegador/dispositivo. Esse ponto é
 * assumido deliberadamente (ver README) para respeitar a restrição
 * "apenas localStorage, sem backend".
 *
 * Este módulo expõe um objeto global `EcoStorage` com métodos de
 * alto nível; nenhum outro arquivo deve tocar em `localStorage`
 * diretamente, para manter um único ponto de verdade do schema.
 */

const EcoStorage = (() => {
  const DB_KEY = "ecoSonora:v1";
  const SCHEMA_VERSION = 1;

  /** @returns {object} banco de dados default (schema vazio) */
  function emptyDb() {
    return {
      schemaVersion: SCHEMA_VERSION,
      currentUserId: null,
      users: {},
      ranking: [] // snapshots agregados para a tela de Ranking
    };
  }

  function loadDb() {
    try {
      const raw = window.localStorage.getItem(DB_KEY);
      if (!raw) return emptyDb();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !parsed.users) return emptyDb();
      // Prova de Iniciação (Etapa B): quem já jogava antes dela existir fica dispensado.
      // Só passa a valer para quem está começando (nenhuma partida e nível 1).
      Object.values(parsed.users).forEach((u) => {
        if (!u || !u.progress || typeof u.progress.initiationPassed === "boolean") return;
        const played = (u.stats && u.stats.gamesPlayed > 0) || u.progress.unlockedLevel > 1;
        u.progress.initiationPassed = !!played;
      });
      return parsed;
    } catch (err) {
      console.warn("[EcoStorage] Falha ao ler localStorage, iniciando banco vazio.", err);
      return emptyDb();
    }
  }

  let saveErrorListeners = [];

  /** Permite que o app.js seja avisado quando uma escrita no localStorage falhar
   *  (quota cheia, navegação privada bloqueando armazenamento, etc.), para poder
   *  mostrar/falar um aviso em vez de perder progresso silenciosamente. */
  function onSaveError(fn) {
    if (typeof fn === "function") saveErrorListeners.push(fn);
  }

  function saveDb(db) {
    try {
      window.localStorage.setItem(DB_KEY, JSON.stringify(db));
      return true;
    } catch (err) {
      console.error("[EcoStorage] Falha ao salvar no localStorage (quota cheia ou bloqueado?).", err);
      saveErrorListeners.forEach((fn) => fn(err));
      return false;
    }
  }

  function slugify(str) {
    return String(str)
      .normalize("NFD")
      // Faixa Unicode explícita (marcas diacríticas combinantes, U+0300–U+036F) em vez de
      // caracteres literais dentro da classe — literais podem ser copiados/colados de forma
      // sutilmente incorreta e são difíceis de auditar visualmente; a faixa é
      // inequívoca e cobre os mesmos acentos.
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
  }

  /** Gera um id novo a partir do apelido, sem colidir com ids já existentes. */
  function makeUserId(nickname, users) {
    const base = slugify(nickname) || "jogador";
    let id = base;
    let n = 2;
    while (users[id]) id = `${base}-${n++}`;
    return id;
  }

  /** Procura um jogador já salvo com o mesmo apelido (sem diferenciar maiúsculas e acentos). */
  function findUserByNickname(users, nickname) {
    const wanted = slugify(nickname);
    if (!wanted) return null;
    return Object.values(users).find((u) => u && slugify(u.nickname) === wanted) || null;
  }

  function defaultSettings() {
    return {
      rate: 1,
      pitch: 1,
      vibration: true,
      highContrast: true
    };
  }

  function defaultProgress() {
    return {
      unlockedLevel: 1, // maior nível liberado na Campanha
      ownedPacks: ["base"],
      bestByLevel: {}, // { [level]: { score, timeMs, stars } }
      // v8: o prêmio de 3 pacotes grátis do combo perfeito (palavra + 5 derivados em
      // TODOS os sons de uma fase) só pode ser resgatado uma vez por conta — sem essa
      // trava, replays da mesma fase dariam pacotes grátis ilimitados.
      wholeRoundComboRewardClaimed: false,
      // Etapa B: a Campanha só abre depois da Prova de Iniciação.
      initiationPassed: false
    };
  }

  function defaultStats() {
    return {
      coins: 20, // bônus de boas-vindas
      xp: 0,
      playerLevel: 1,
      totalScore: 0,
      gamesPlayed: 0,
      wins: 0,
      currentStreak: 0,
      bestStreak: 0,
      maxLevelReached: 0,
      totalTimeMs: 0,
      totalTimedGames: 0,
      badges: [],
      totalValidDerivatives: 0 // v8: soma de derivados/relacionados válidos digitados em todas as partidas
    };
  }

  /** Cria (se novo) ou carrega (se o apelido já existir) um usuário local e o define como atual.
   *  O jogo não pede mais e-mail: o apelido é o que separa o progresso de cada pessoa no
   *  aparelho. Contas antigas (que eram identificadas pelo e-mail) continuam valendo: são
   *  encontradas pelo apelido, e o e-mail guardado nelas é apagado. */
  function loginOrCreateUser(nickname) {
    const db = loadDb();
    Object.values(db.users).forEach((u) => {
      if (u && "email" in u) delete u.email;
    });
    const existing = findUserByNickname(db.users, nickname);
    const id = existing ? existing.id : makeUserId(nickname, db.users);
    if (!db.users[id]) {
      db.users[id] = {
        id,
        nickname: nickname.trim(),
        createdAt: Date.now(),
        settings: defaultSettings(),
        progress: defaultProgress(),
        stats: defaultStats()
      };
    } else {
      // Atualiza nickname caso o usuário tenha digitado algo diferente ao reentrar.
      db.users[id].nickname = nickname.trim() || db.users[id].nickname;
    }
    db.currentUserId = id;
    saveDb(db);
    return db.users[id];
  }

  function getCurrentUser() {
    const db = loadDb();
    if (!db.currentUserId) return null;
    return db.users[db.currentUserId] || null;
  }

  function logout() {
    const db = loadDb();
    db.currentUserId = null;
    saveDb(db);
  }

  /** Atualiza campos do usuário atual via função de merge (patch parcial). */
  function updateCurrentUser(patchFn) {
    const db = loadDb();
    const id = db.currentUserId;
    if (!id || !db.users[id]) return null;
    const user = db.users[id];
    patchFn(user);
    db.users[id] = user;
    saveDb(db);
    return user;
  }

  function saveSettings(settings) {
    return updateCurrentUser((user) => {
      user.settings = { ...user.settings, ...settings };
    });
  }

  /** Guarda o personagem escolhido (ver characters.js). Fica fora de "progress" de
   *  propósito: reiniciar o progresso não apaga quem a pessoa escolheu ser. */
  function setCharacter(characterId) {
    return updateCurrentUser((user) => {
      user.character = characterId;
    });
  }

  /** Registra o resultado de uma partida e recalcula agregados/ranking. */
  function recordRoundResult({ level, success, score, coinsEarned, xpEarned, timeMs, badgesUnlocked, derivativeInfo }) {
    // Blindagem contra NaN/null/undefined (revisão técnica): normalmente esses valores
    // vêm sempre numéricos de _finishRound() em game.js, mas persistência é o pior lugar
    // para confiar cegamente no chamador — um único NaN aqui contaminaria totalScore,
    // coins e xp para sempre (NaN + qualquer coisa = NaN), corrompendo o perfil salvo.
    const safeLevel = Number(level) || 0;
    const safeScore = Number(score) || 0;
    const safeCoins = Number(coinsEarned) || 0;
    const safeXp = Number(xpEarned) || 0;
    const safeTimeMs = Number(timeMs) || 0;
    const safeDerivatives = Number(derivativeInfo && derivativeInfo.totalValidDerivatives) || 0;

    return updateCurrentUser((user) => {
      const stats = user.stats;
      stats.gamesPlayed += 1;
      stats.totalScore += safeScore;
      stats.coins = Math.max(0, stats.coins + safeCoins);
      stats.xp += safeXp;
      stats.playerLevel = 1 + Math.floor(stats.xp / 500);
      stats.totalTimeMs += safeTimeMs;
      stats.totalTimedGames += 1;
      stats.totalValidDerivatives = (Number(stats.totalValidDerivatives) || 0) + safeDerivatives;

      if (success) {
        stats.wins += 1;
        stats.currentStreak += 1;
        stats.bestStreak = Math.max(stats.bestStreak, stats.currentStreak);
        stats.maxLevelReached = Math.max(stats.maxLevelReached, safeLevel);
        user.progress.unlockedLevel = Math.max(user.progress.unlockedLevel, Math.min(safeLevel + 1, 10));

        const prevBest = user.progress.bestByLevel[safeLevel];
        if (!prevBest || safeScore > prevBest.score) {
          user.progress.bestByLevel[safeLevel] = { score: safeScore, timeMs: safeTimeMs };
        }
      } else {
        stats.currentStreak = 0;
      }

      (badgesUnlocked || []).forEach((badgeId) => {
        if (!stats.badges.includes(badgeId)) stats.badges.push(badgeId);
      });
    });
  }

  function spendCoins(amount) {
    return updateCurrentUser((user) => {
      user.stats.coins = Math.max(0, user.stats.coins - amount);
    });
  }

  /**
   * Concede pacotes de sons GRATUITAMENTE (sem cobrar moedas) e marca o prêmio de combo
   * perfeito como já resgatado nesta conta — usado uma única vez, na primeira vez que o
   * jogador acerta o combo máximo (palavra + 5 derivados) em TODOS os sons de uma fase.
   * Sem a trava `wholeRoundComboRewardClaimed`, repetir essa proeza depois daria pacotes
   * grátis ilimitados, o que esvaziaria o sentido da loja.
   */
  function grantFreePacks(packIds) {
    return updateCurrentUser((user) => {
      (packIds || []).forEach((packId) => {
        if (!user.progress.ownedPacks.includes(packId)) {
          user.progress.ownedPacks.push(packId);
        }
      });
      user.progress.wholeRoundComboRewardClaimed = true;
    });
  }

  function buyPack(packId, cost) {
    let ok = false;
    updateCurrentUser((user) => {
      if (user.progress.ownedPacks.includes(packId)) {
        ok = true; // já possui
        return;
      }
      if (user.stats.coins >= cost) {
        user.stats.coins -= cost;
        user.progress.ownedPacks.push(packId);
        ok = true;
      }
    });
    return ok;
  }

  /** Ranking local: agrega o melhor snapshot de cada usuário já criado neste navegador. */
  function getRanking() {
    const db = loadDb();
    const entries = Object.values(db.users || {}).map((u) => {
      // Blindagem contra registros malformados: se `stats` faltar ou vier com campos
      // não numéricos (por exemplo, um dado antigo de uma versão anterior do schema),
      // caímos em 0 em vez de propagar undefined/NaN para o ranking inteiro.
      const stats = (u && u.stats) || {};
      const totalTimedGames = Number(stats.totalTimedGames) || 0;
      const totalTimeMs = Number(stats.totalTimeMs) || 0;
      return {
        id: u.id,
        nickname: u.nickname || "Jogador",
        maxLevelReached: Number(stats.maxLevelReached) || 0,
        totalScore: Number(stats.totalScore) || 0,
        avgTimeMs: totalTimedGames > 0 ? totalTimeMs / totalTimedGames : Infinity
      };
    });

    entries.sort((a, b) => {
      if (b.maxLevelReached !== a.maxLevelReached) return b.maxLevelReached - a.maxLevelReached;
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      // BUG CONFIRMADO E CORRIGIDO (revisão técnica): quando dois jogadores nunca
      // completaram uma partida cronometrada, avgTimeMs é Infinity para os dois, e
      // "Infinity - Infinity" resulta em NaN. Um comparador de sort() que retorna NaN
      // tem resultado NÃO especificado pela linguagem — a ordem final do array fica
      // imprevisível e pode variar entre navegadores/motores JS. A checagem de
      // igualdade abaixo intercepta esse caso (e o caso normal de empate) ANTES da
      // subtração, garantindo sempre um número válido (-1, 0 ou 1... aqui, 0).
      if (a.avgTimeMs === b.avgTimeMs) return 0;
      return a.avgTimeMs - b.avgTimeMs;
    });

    return entries;
  }

  /** Marca a Prova de Iniciação como vencida e dá o prêmio em moedas. */
  function passInitiation(rewardCoins) {
    return updateCurrentUser((user) => {
      if (user.progress.initiationPassed) return;
      user.progress.initiationPassed = true;
      user.stats.coins += Number(rewardCoins) || 0;
    });
  }

  function resetCurrentUserProgress() {
    return updateCurrentUser((user) => {
      // Reiniciar o progresso não obriga a refazer a Prova de Iniciação.
      const passed = !!(user.progress && user.progress.initiationPassed);
      user.progress = defaultProgress();
      user.progress.initiationPassed = passed;
      // Mapa (Etapa D): recomeça só com a Floresta aberta, sem pedir chave de novo.
      if (passed) user.progress.regionsOpen = ["floresta"];
      user.stats = defaultStats();
    });
  }

  return {
    loginOrCreateUser,
    getCurrentUser,
    logout,
    saveSettings,
    setCharacter,
    // Altera o jogador atual com uma função (usado pela mochila, em items.js).
    mutateCurrentUser: updateCurrentUser,
    passInitiation,
    recordRoundResult,
    spendCoins,
    buyPack,
    grantFreePacks,
    getRanking,
    resetCurrentUserProgress,
    onSaveError
  };
})();
