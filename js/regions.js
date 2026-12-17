/**
 * regions.js — Mapa da Campanha (Etapa D)
 * ------------------------------------------------------------
 * Os 10 níveis ficam em 5 regiões de 2 níveis. Cada região abre com uma chave:
 *  - a Floresta abre com a Chave do Portão, ganha na Prova de Iniciação;
 *  - vencer o último nível de uma região dá a chave da próxima.
 * Abrir uma região gasta a chave (ela fica na fechadura).
 *
 * As chaves ficam no chaveiro (user.keys), que não ocupa espaço na mochila.
 * As regiões abertas ficam em user.progress.regionsOpen.
 */

const EcoRegions = (() => {
  const LIST = [
    {
      id: "floresta",
      name: "Floresta",
      emoji: "🌲",
      levels: [1, 2],
      key: "chave_portao",
      intro: "Riacho correndo, pássaros e grilos entre as árvores."
    },
    {
      id: "porto",
      name: "Porto",
      emoji: "⚓",
      levels: [3, 4],
      key: "chave_porto",
      intro: "Ondas no cais, gaivotas e o apito dos navios."
    },
    {
      id: "cidade",
      name: "Cidade",
      emoji: "🏙️",
      levels: [5, 6],
      key: "chave_cidade",
      intro: "Trânsito, buzinas e muita gente andando pelas ruas."
    },
    {
      id: "montanhas",
      name: "Montanhas",
      emoji: "🏔️",
      levels: [7, 8],
      key: "chave_montanhas",
      intro: "Vento forte, neve caindo e o grito de um corvo lá no alto."
    },
    {
      id: "torre",
      name: "Torre do Mestre",
      emoji: "🗼",
      levels: [9, 10],
      key: "chave_torre",
      intro: "O sino da torre, o trovão lá fora e corujas no telhado. Aqui fica o Nível Mestre."
    }
  ];

  const BY_ID = Object.fromEntries(LIST.map((r) => [r.id, r]));

  function get(id) {
    return BY_ID[id] || null;
  }

  function soundFile(id) {
    return `characters/regiao-${id}.mp3`;
  }

  function allFiles() {
    return LIST.map((r) => soundFile(r.id));
  }

  function ofLevel(level) {
    return LIST.find((r) => r.levels.includes(level)) || LIST[LIST.length - 1];
  }

  /** Região que vem depois desta (ou null, se for a última). */
  function next(id) {
    const i = LIST.findIndex((r) => r.id === id);
    return i >= 0 && i < LIST.length - 1 ? LIST[i + 1] : null;
  }

  /** Quais regiões estariam abertas para quem já jogava antes do mapa existir. */
  function regionsReachedBy(unlockedLevel) {
    return LIST.filter((r) => r.levels[0] <= (unlockedLevel || 1)).map((r) => r.id);
  }

  /**
   * Acerta os dados do mapa no usuário (muta). Pode ser chamado sempre:
   *  - cria o chaveiro e tira da mochila as chaves que estavam lá (Etapa C);
   *  - quem já tinha jogado antes do mapa ganha abertas as regiões que já alcançou;
   *  - uma chave de região já aberta é retirada do chaveiro.
   */
  function migrate(user) {
    if (!user || !user.progress) return;
    if (!Array.isArray(user.keys)) user.keys = [];
    if (Array.isArray(user.bag)) {
      const keysInBag = user.bag.filter((s) => s && /^chave_/.test(s.id));
      keysInBag.forEach((s) => {
        if (!user.keys.includes(s.id)) user.keys.push(s.id);
      });
      user.bag = user.bag.filter((s) => !(s && /^chave_/.test(s.id)));
    }
    if (!Array.isArray(user.progress.regionsOpen)) {
      const played = (user.stats && user.stats.gamesPlayed > 0) || user.progress.unlockedLevel > 1;
      user.progress.regionsOpen = played ? regionsReachedBy(user.progress.unlockedLevel) : [];
    }
    user.keys = user.keys.filter((k) => {
      const region = LIST.find((r) => r.key === k);
      return !region || !user.progress.regionsOpen.includes(region.id);
    });
  }

  function isOpen(user, id) {
    return !!(user && user.progress && Array.isArray(user.progress.regionsOpen) && user.progress.regionsOpen.includes(id));
  }

  function hasKey(user, keyId) {
    return !!(user && Array.isArray(user.keys) && user.keys.includes(keyId));
  }

  /** Abre a região com a chave do chaveiro (muta). Retorna true se abriu. */
  function open(user, id) {
    const r = get(id);
    if (!r || isOpen(user, id) || !hasKey(user, r.key)) return false;
    user.progress.regionsOpen.push(id);
    user.keys = user.keys.filter((k) => k !== r.key);
    return true;
  }

  /** Ao vencer o último nível de uma região, entrega a chave da próxima (muta). */
  function grantKeyForWin(user, level) {
    const r = ofLevel(level);
    if (!r || r.levels[r.levels.length - 1] !== level) return null;
    const n = next(r.id);
    if (!n || isOpen(user, n.id) || hasKey(user, n.key)) return null;
    if (!Array.isArray(user.keys)) user.keys = [];
    user.keys.push(n.key);
    return n;
  }

  return { LIST, get, soundFile, allFiles, ofLevel, next, migrate, isOpen, hasKey, open, grantKeyForWin };
})();

if (typeof self !== "undefined") self.EcoRegions = EcoRegions;
