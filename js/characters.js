/**
 * characters.js — Os 10 personagens do Eco Sonora
 * ------------------------------------------------------------
 * Cada personagem tem:
 *  - uma vinheta sonora (characters/<id>.mp3), tocada ao escolher;
 *  - uma "marca" curta (characters/<id>-marca.mp3), tocada ao passar por ele
 *    na lista e no começo de cada fase;
 *  - uma habilidade. As habilidades que mexem nas regras da fase viram
 *    "modificadores" lidos por game.js (ver EcoGame.setModifiers); as que só
 *    dão dicas faladas são tratadas em app.js.
 *
 * Os sons são montados por tools/make-character-sounds.mjs a partir das
 * gravações livres da pasta sounds/.
 */

const EcoCharacters = (() => {
  const LIST = [
    {
      id: "guardia",
      name: "Guardiã da Floresta",
      emoji: "🌳",
      intro: "Ela caminha entre folhas secas e conhece o canto de cada pássaro.",
      ability: "Antes de você digitar, ela conta quantos sons de animais tocaram na sequência."
    },
    {
      id: "marinheiro",
      name: "Marinheiro",
      emoji: "⚓",
      intro: "Ele chega pelo convés, com o mar batendo no casco e as gaivotas no céu.",
      ability: "10 segundos a mais para digitar em cada fase.",
      modifiers: { extraSeconds: 10 }
    },
    {
      id: "ferreira",
      name: "Ferreira",
      emoji: "🔨",
      intro: "Ela trabalha perto do fogo, batendo o martelo na bigorna.",
      ability: "Ouvir a sequência novamente custa só 2 moedas, em vez de 5.",
      modifiers: { replayCost: 2 }
    },
    {
      id: "mensageira",
      name: "Mensageira da Chuva",
      emoji: "🌧️",
      intro: "Ela chega com as primeiras gotas, o trovão ao longe e um sino anunciando boas novas.",
      ability: "As poções que ela toma valem por 2 fases, em vez de 1."
    },
    {
      id: "maestro",
      name: "Maestro",
      emoji: "🎻",
      intro: "Ele rege violinos, violoncelo, flauta e piano, e termina sob aplausos.",
      ability: "No começo de cada fase, ele avisa quantos sons vão tocar."
    },
    {
      id: "detetive",
      name: "Detetive",
      emoji: "🔎",
      intro: "Passos apressados na calçada molhada e um telefone tocando com uma nova pista.",
      ability: "Em cada fase, revela a primeira letra de um dos sons."
    },
    {
      id: "cozinheira",
      name: "Cozinheira",
      emoji: "🍲",
      intro: "Óleo chiando na panela, colher mexendo e alguém provando a comida.",
      ability: "Comidas e bebidas recuperam 50% a mais de energia."
    },
    {
      id: "astronauta",
      name: "Astronauta",
      emoji: "🚀",
      intro: "Respiração dentro do capacete, a nave zumbindo e bipes de rádio.",
      ability: "Se você errar a resposta, ganha uma segunda chance por fase, sem perder o tempo que sobrou.",
      modifiers: { secondChances: 1 }
    },
    {
      id: "cavaleira",
      name: "Cavaleira",
      emoji: "🛡️",
      intro: "Passos de armadura, o relincho do cavalo e um trompete anunciando a chegada.",
      ability: "Ganha 5 moedas a mais em cada vitória.",
      modifiers: { bonusCoins: 5 }
    },
    {
      id: "mineiro",
      name: "Mineiro do Eco",
      emoji: "⛏️",
      intro: "Gotas caindo numa caverna funda e a picareta ecoando nas paredes.",
      ability: "Os sons da fase tocam com mais calma, com uma pausa maior entre eles.",
      modifiers: { intervalMultiplier: 1.35 }
    }
  ];

  const BY_ID = Object.fromEntries(LIST.map((c) => [c.id, c]));

  function get(id) {
    return BY_ID[id] || null;
  }

  function vinhetaFile(id) {
    return `characters/${id}.mp3`;
  }

  function marcaFile(id) {
    return `characters/${id}-marca.mp3`;
  }

  /** Arquivos de som de todos os personagens (usado pelo service worker para o modo offline). */
  function allFiles() {
    const regions = typeof EcoRegions !== "undefined" ? EcoRegions.allFiles() : [];
    return LIST.flatMap((c) => [vinhetaFile(c.id), marcaFile(c.id)]).concat([GATE_FILE], regions);
  }

  /** Portão que se abre ao vencer a Prova de Iniciação. */
  const GATE_FILE = "characters/portao.mp3";

  /** Modificadores de regra da fase para o personagem (valores neutros quando não tem). */
  function modifiersFor(id) {
    const c = get(id);
    return Object.assign(
      { extraSeconds: 0, replayCost: null, secondChances: 0, bonusCoins: 0, intervalMultiplier: 1 },
      (c && c.modifiers) || {}
    );
  }

  return { LIST, get, vinhetaFile, marcaFile, allFiles, modifiersFor, GATE_FILE };
})();

if (typeof self !== "undefined") self.EcoCharacters = EcoCharacters;
