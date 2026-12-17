/**
 * items.js — Mochila, itens e energia (Etapa C)
 * ------------------------------------------------------------
 * Regras (todas aqui, sem tocar no DOM, para ficarem fáceis de conferir):
 *  - A mochila tem 10 espaços. Comida, bebida e poções se empilham (até 5 por espaço);
 *    roupas, calçados e chaves ocupam um espaço cada.
 *  - Roupa e calçado vestidos saem da mochila e dão um bônus enquanto estiverem no corpo.
 *  - Energia vai de 0 a 100. Cada fase jogada gasta energia. Com energia baixa a fase
 *    começa com menos tempo, mas a energia NUNCA impede de jogar.
 *  - Comida e água devolvem energia (a Cozinheira recupera 50% a mais).
 *  - Poções valem para a próxima fase (a Mensageira da Chuva faz durarem 2 fases).
 *  - Chaves não entram na mochila: ficam no chaveiro (user.keys, ver regions.js).
 *
 * Os dados ficam no próprio usuário (storage.js): user.bag, user.equipped,
 * user.energy e user.effects.
 */

const EcoItems = (() => {
  const BAG_SLOTS = 10;
  const STACK_MAX = 5;
  const MAX_ENERGY = 100;
  const ENERGY_PER_PHASE = 10;
  const TIRED_AT = 30; // abaixo disso: cansado
  const TIRED_PENALTY_S = 20;
  const EXHAUSTED_PENALTY_S = 40; // energia zerada

  const KIND_LABEL = {
    roupa: "Roupa",
    calcado: "Calçado",
    comida: "Comida",
    bebida: "Bebida",
    pocao: "Poção",
    chave: "Chave"
  };

  /** Som de cada ação (arquivos em sounds/, ver CREDITOS.md). */
  const SOUNDS = {
    abrir: ["sounds/acao_ziper.mp3"],
    comer: ["sounds/mastigacao.mp3"],
    beber: ["sounds/acao_beber.mp3"],
    pocao: ["sounds/rolha.mp3", "sounds/acao_bolhas.mp3"],
    roupa: ["sounds/acao_roupa.mp3"],
    calcado: ["sounds/acao_calcado.mp3"],
    chave: ["sounds/acao_chave.mp3"],
    largar: ["sounds/acao_pegar.mp3"],
    guardar: ["sounds/acao_pegar.mp3"],
    comprar: ["sounds/acao_caixa.mp3", "sounds/acao_moedas.mp3"]
  };

  const LIST = [
    { id: "capa_chuva", name: "Capa de Chuva", emoji: "🧥", kind: "roupa", price: 40,
      desc: "Enquanto estiver vestida: 5 segundos a mais em cada fase.", wear: { extraSeconds: 5 } },
    { id: "manto_viajante", name: "Manto do Viajante", emoji: "🧣", kind: "roupa", price: 60,
      desc: "Enquanto estiver vestido: 3 moedas a mais em cada vitória.", wear: { bonusCoins: 3 } },
    { id: "botas_silenciosas", name: "Botas Silenciosas", emoji: "🥾", kind: "calcado", price: 50,
      desc: "Enquanto estiverem calçadas: 5 segundos a mais em cada fase.", wear: { extraSeconds: 5 } },
    { id: "sandalias_leves", name: "Sandálias Leves", emoji: "🩴", kind: "calcado", price: 35,
      desc: "Enquanto estiverem calçadas: cada fase gasta 6 de energia, em vez de 10.", wear: { energyCost: 6 } },
    { id: "maca", name: "Maçã", emoji: "🍎", kind: "comida", price: 3, desc: "Recupera 10 de energia.", energy: 10 },
    { id: "pao", name: "Pão", emoji: "🍞", kind: "comida", price: 5, desc: "Recupera 15 de energia.", energy: 15 },
    { id: "sopa", name: "Sopa Quente", emoji: "🍲", kind: "comida", price: 12, desc: "Recupera 35 de energia.", energy: 35 },
    { id: "agua", name: "Cantil de Água", emoji: "💧", kind: "bebida", price: 4, desc: "Recupera 15 de energia.", energy: 15 },
    { id: "suco", name: "Suco de Frutas", emoji: "🧃", kind: "bebida", price: 7, desc: "Recupera 25 de energia.", energy: 25 },
    { id: "pocao_tempo", name: "Poção do Tempo", emoji: "⏳", kind: "pocao", price: 20,
      desc: "Na próxima fase: 20 segundos a mais.", effect: { extraSeconds: 20 } },
    { id: "pocao_eco", name: "Poção do Eco", emoji: "🫧", kind: "pocao", price: 15,
      desc: "Na próxima fase: ouvir a sequência de novo sai de graça, sem gastar moedas nem tempo.", effect: { replayCost: 0 } },
    { id: "pocao_chance", name: "Poção da Segunda Chance", emoji: "💗", kind: "pocao", price: 25,
      desc: "Na próxima fase: se errar a resposta, você tem uma segunda chance.", effect: { secondChances: 1 } },
    // Chaves: ficam no chaveiro (user.keys), fora da mochila. Ver regions.js.
    { id: "chave_portao", name: "Chave do Portão", emoji: "🗝️", kind: "chave", price: null,
      desc: "Ganha na Prova de Iniciação. Abre a Floresta, a primeira região do mapa." },
    { id: "chave_porto", name: "Chave do Porto", emoji: "🔑", kind: "chave", price: null,
      desc: "Ganha ao vencer a Floresta. Abre o Porto." },
    { id: "chave_cidade", name: "Chave da Cidade", emoji: "🔑", kind: "chave", price: null,
      desc: "Ganha ao vencer o Porto. Abre a Cidade." },
    { id: "chave_montanhas", name: "Chave das Montanhas", emoji: "🔑", kind: "chave", price: null,
      desc: "Ganha ao vencer a Cidade. Abre as Montanhas." },
    { id: "chave_torre", name: "Chave da Torre", emoji: "🔑", kind: "chave", price: null,
      desc: "Ganha ao vencer as Montanhas. Abre a Torre do Mestre." }
  ];

  const BY_ID = Object.fromEntries(LIST.map((i) => [i.id, i]));

  /** Item inicial de cada personagem, recebido junto com a mochila. */
  const STARTING_ITEM = {
    guardia: { id: "maca", qty: 3 },
    marinheiro: { id: "agua", qty: 2 },
    ferreira: { id: "pocao_tempo", qty: 1 },
    mensageira: { id: "pocao_eco", qty: 1 },
    maestro: { id: "suco", qty: 2 },
    detetive: { id: "capa_chuva", qty: 1 },
    cozinheira: { id: "sopa", qty: 2 },
    astronauta: { id: "agua", qty: 2 },
    cavaleira: { id: "manto_viajante", qty: 1 },
    mineiro: { id: "pao", qty: 2 }
  };

  function get(id) {
    return BY_ID[id] || null;
  }

  function stackable(item) {
    return item && ["comida", "bebida", "pocao"].includes(item.kind);
  }

  function hasBag(user) {
    return !!(user && Array.isArray(user.bag));
  }

  function energyOf(user) {
    const e = user && Number(user.energy);
    return Number.isFinite(e) ? Math.max(0, Math.min(MAX_ENERGY, e)) : MAX_ENERGY;
  }

  function slotsUsed(user) {
    return hasBag(user) ? user.bag.length : 0;
  }

  /** Quantos de um item cabem na mochila agora. */
  function roomFor(user, id) {
    const item = get(id);
    if (!item || !hasBag(user)) return 0;
    const free = BAG_SLOTS - user.bag.length;
    if (!stackable(item)) return free;
    const partial = user.bag
      .filter((s) => s.id === id)
      .reduce((sum, s) => sum + (STACK_MAX - s.qty), 0);
    return partial + free * STACK_MAX;
  }

  /** Põe itens na mochila (muta o usuário). Retorna quantos couberam. */
  function addItem(user, id, qty = 1) {
    const item = get(id);
    if (!item || !hasBag(user)) return 0;
    let left = qty;
    if (stackable(item)) {
      user.bag.forEach((s) => {
        if (left > 0 && s.id === id && s.qty < STACK_MAX) {
          const put = Math.min(left, STACK_MAX - s.qty);
          s.qty += put;
          left -= put;
        }
      });
    }
    while (left > 0 && user.bag.length < BAG_SLOTS) {
      const put = stackable(item) ? Math.min(left, STACK_MAX) : 1;
      user.bag.push({ id, qty: put });
      left -= put;
    }
    return qty - left;
  }

  /** Tira um item do espaço `index` da mochila (muta o usuário). */
  function removeAt(user, index, qty = 1) {
    const slot = hasBag(user) && user.bag[index];
    if (!slot) return false;
    slot.qty -= qty;
    if (slot.qty <= 0) user.bag.splice(index, 1);
    return true;
  }

  /** Dá a mochila (só uma vez): Chave do Portão, um lanche e o item do personagem. */
  function grantBag(user) {
    if (hasBag(user)) return false;
    user.bag = [];
    user.equipped = { roupa: null, calcado: null };
    user.energy = MAX_ENERGY;
    user.effects = [];
    if (!Array.isArray(user.keys)) user.keys = [];
    if (!user.keys.includes("chave_portao")) user.keys.push("chave_portao");
    addItem(user, "pao", 2);
    addItem(user, "agua", 1);
    const start = STARTING_ITEM[user.character];
    if (start) addItem(user, start.id, start.qty);
    return true;
  }

  /** Quanto de energia um alimento devolve para este personagem. */
  function energyGain(user, item) {
    const base = Number(item.energy) || 0;
    return user && user.character === "cozinheira" ? Math.round(base * 1.5) : base;
  }

  /**
   * Usa o item do espaço `index`: come, bebe, toma a poção ou veste.
   * Muta o usuário e devolve { ok, action, item, text } para o app falar e tocar o som.
   */
  function useAt(user, index) {
    const slot = hasBag(user) && user.bag[index];
    const item = slot && get(slot.id);
    if (!item) return { ok: false, text: "Item não encontrado." };

    if (item.kind === "comida" || item.kind === "bebida") {
      const before = energyOf(user);
      if (before >= MAX_ENERGY) {
        return { ok: false, item, text: `Sua energia já está cheia. Guarde ${item.name} para depois.` };
      }
      const after = Math.min(MAX_ENERGY, before + energyGain(user, item));
      user.energy = after;
      removeAt(user, index, 1);
      const verb = item.kind === "comida" ? "Você comeu" : "Você bebeu";
      return {
        ok: true,
        action: item.kind === "comida" ? "comer" : "beber",
        item,
        text: `${verb} ${item.name}. Energia: ${after} de ${MAX_ENERGY}.`
      };
    }

    if (item.kind === "pocao") {
      const phases = user.character === "mensageira" ? 2 : 1;
      user.effects = (user.effects || []).filter((e) => e.id !== item.id);
      user.effects.push({ id: item.id, phases });
      removeAt(user, index, 1);
      return {
        ok: true,
        action: "pocao",
        item,
        text:
          `Você tomou a ${item.name}. Vale para ${phases === 1 ? "a próxima fase" : "as próximas 2 fases"}.` +
          (phases === 2 ? " A Mensageira da Chuva fez a poção durar mais." : "")
      };
    }

    if (item.kind === "roupa" || item.kind === "calcado") {
      user.equipped = user.equipped || { roupa: null, calcado: null };
      const previous = user.equipped[item.kind];
      removeAt(user, index, 1);
      user.equipped[item.kind] = item.id;
      let text = `Você ${item.kind === "roupa" ? "vestiu" : "calçou"} ${item.name}. ${item.desc}`;
      if (previous) {
        addItem(user, previous, 1); // sempre cabe: acabou de liberar um espaço
        text += ` ${get(previous).name} voltou para a mochila.`;
      }
      return { ok: true, action: item.kind, item, text };
    }

    if (item.kind === "chave") {
      return { ok: true, action: "chave", item, text: `${item.name}. ${item.desc}` };
    }
    return { ok: false, item, text: "Este item não pode ser usado agora." };
  }

  /** Tira a roupa ou o calçado vestido e devolve para a mochila. */
  function unequip(user, kind) {
    const id = user && user.equipped && user.equipped[kind];
    const item = get(id);
    if (!item) return { ok: false, text: "Nada vestido aqui." };
    if (roomFor(user, id) < 1) {
      return { ok: false, item, text: `A mochila está cheia. Largue algum item antes de tirar ${item.name}.` };
    }
    user.equipped[kind] = null;
    addItem(user, id, 1);
    return {
      ok: true,
      action: kind,
      item,
      text: `Você ${kind === "roupa" ? "tirou" : "descalçou"} ${item.name} e guardou na mochila.`
    };
  }

  /**
   * Prepara uma fase: junta os bônus de roupas, calçados, poções e o efeito da energia,
   * gasta a energia da fase e consome as poções. Muta o usuário.
   * Retorna { mods, notes } — mods para EcoGame.setModifiers (somados aos do personagem
   * pelo app), notes são frases para anunciar no começo da fase.
   */
  function preparePhase(user) {
    const mods = { extraSeconds: 0, bonusCoins: 0, secondChances: 0, replayCost: null };
    const notes = [];
    if (!hasBag(user)) return { mods, notes };

    let energyCost = ENERGY_PER_PHASE;
    Object.values(user.equipped || {}).forEach((id) => {
      const item = get(id);
      if (!item || !item.wear) return;
      mods.extraSeconds += item.wear.extraSeconds || 0;
      mods.bonusCoins += item.wear.bonusCoins || 0;
      if (item.wear.energyCost != null) energyCost = Math.min(energyCost, item.wear.energyCost);
    });

    (user.effects || []).forEach((e) => {
      const item = get(e.id);
      if (!item || !item.effect) return;
      mods.extraSeconds += item.effect.extraSeconds || 0;
      mods.secondChances += item.effect.secondChances || 0;
      if (item.effect.replayCost != null) mods.replayCost = item.effect.replayCost;
      notes.push(`${item.name} ativa.`);
      e.phases -= 1;
    });
    user.effects = (user.effects || []).filter((e) => e.phases > 0);

    const energy = energyOf(user);
    if (energy <= 0) {
      mods.extraSeconds -= EXHAUSTED_PENALTY_S;
      notes.push(`Você está exausto: ${EXHAUSTED_PENALTY_S} segundos a menos. Coma ou beba algo da mochila, com a tecla F6.`);
    } else if (energy < TIRED_AT) {
      mods.extraSeconds -= TIRED_PENALTY_S;
      notes.push(`Você está cansado: ${TIRED_PENALTY_S} segundos a menos. Coma ou beba algo da mochila, com a tecla F6.`);
    }
    user.energy = Math.max(0, energy - energyCost);
    return { mods, notes };
  }

  function describeSlot(slot) {
    const item = get(slot.id);
    if (!item) return "";
    return `${item.name}${slot.qty > 1 ? `, ${slot.qty} unidades` : ""}. ${KIND_LABEL[item.kind]}. ${item.desc}`;
  }

  function actionLabel(item) {
    switch (item.kind) {
      case "comida":
        return "Comer";
      case "bebida":
        return "Beber";
      case "pocao":
        return "Tomar";
      case "roupa":
        return "Vestir";
      case "calcado":
        return "Calçar";
      case "chave":
        return "Examinar";
      default:
        return "Usar";
    }
  }

  return {
    LIST,
    BAG_SLOTS,
    MAX_ENERGY,
    SOUNDS,
    KIND_LABEL,
    get,
    hasBag,
    energyOf,
    slotsUsed,
    roomFor,
    addItem,
    removeAt,
    grantBag,
    useAt,
    unequip,
    preparePhase,
    describeSlot,
    actionLabel,
    energyGain
  };
})();
