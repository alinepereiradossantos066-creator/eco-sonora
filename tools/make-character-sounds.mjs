/**
 * tools/make-character-sounds.mjs — monta as vinhetas sonoras dos personagens
 * ------------------------------------------------------------
 * NÃO faz parte do jogo: é uma ferramenta usada só para (re)gerar os
 * arquivos da pasta characters/.
 *
 * Cada personagem ganha dois arquivos, montados misturando gravações livres
 * que o jogo já usa (pasta sounds/, ver CREDITOS.md):
 *   - characters/<id>.mp3        vinheta de apresentação (uns 4 segundos, em estéreo,
 *                                com sons que passam da esquerda para a direita);
 *   - characters/<id>-marca.mp3  "marca" curta (1 a 2 segundos), tocada ao passar
 *                                pelo personagem na lista e ao começar cada fase.
 *
 * E há sons extras do jogo (EXTRAS), como characters/portao.mp3: o portão que
 * se abre ao vencer a Prova de Iniciação.
 *
 * Uso:  node tools/make-character-sounds.mjs
 * Precisa do ffmpeg instalado (variável FFMPEG ou ffmpeg no PATH).
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const OUT = path.join(ROOT, "characters");
fs.mkdirSync(OUT, { recursive: true });

/**
 * Camada: { s: som em sounds/, at: início (s), vol: volume, pan: -1 (esquerda) a 1 (direita),
 *           panTo: se houver, o som "anda" de pan até panTo, len: corta em len segundos,
 *           fx: filtro extra do ffmpeg (ex.: eco) }
 */
const RECIPES = {
  guardia: {
    vinheta: [
      { s: "riacho", at: 0, vol: 0.35, pan: 0, len: 2 },
      { s: "riacho", at: 1.9, vol: 0.35, pan: 0, len: 2 },
      { s: "passos", at: 0.2, vol: 0.8, pan: -0.8, panTo: 0.8 },
      { s: "passaro", at: 0.9, vol: 0.7, pan: 0.6 },
      { s: "rouxinol", at: 2.0, vol: 0.8, pan: -0.5 }
    ],
    marca: [{ s: "rouxinol", at: 0, vol: 1, pan: 0, len: 1.6 }]
  },
  marinheiro: {
    vinheta: [
      { s: "mar", at: 0, vol: 0.55, pan: -0.3 },
      { s: "mar", at: 2.2, vol: 0.55, pan: 0.3, len: 2 },
      { s: "passos", at: 0.3, vol: 0.7, pan: 0.6, panTo: -0.4, fx: "asetrate=22050*0.85,aresample=22050" },
      { s: "gaivota", at: 1.2, vol: 0.6, pan: 0.8, len: 1.6 },
      { s: "navio", at: 2.4, vol: 0.6, pan: 0, len: 1.8 }
    ],
    marca: [
      { s: "mar", at: 0, vol: 0.5, pan: 0, len: 1.6 },
      { s: "gaivota", at: 0.1, vol: 0.9, pan: 0.4, len: 1.5 }
    ]
  },
  ferreira: {
    vinheta: [
      { s: "fogueira", at: 0, vol: 0.4, pan: -0.5, len: 2 },
      { s: "fogueira", at: 1.9, vol: 0.4, pan: -0.5, len: 2 },
      { s: "marreta", at: 0.4, vol: 0.9, pan: 0.2, len: 0.9 },
      { s: "marreta", at: 1.3, vol: 0.9, pan: 0.2, len: 0.9 },
      { s: "marreta", at: 2.2, vol: 1, pan: 0.2 },
      { s: "esmeril", at: 3.0, vol: 0.35, pan: 0.7, len: 0.9 }
    ],
    marca: [
      { s: "marreta", at: 0, vol: 1, pan: 0, len: 0.8 },
      { s: "marreta", at: 0.55, vol: 1, pan: 0 }
    ]
  },
  mensageira: {
    vinheta: [
      { s: "goteira", at: 0, vol: 0.8, pan: -0.6 },
      { s: "chuva", at: 0.8, vol: 0.6, pan: 0.4 },
      { s: "chuva", at: 2.6, vol: 0.6, pan: -0.4, len: 1.6 },
      { s: "trovao", at: 1.6, vol: 0.9, pan: 0 },
      { s: "sino", at: 2.9, vol: 0.5, pan: 0.6, len: 1.3 }
    ],
    marca: [
      { s: "chuva", at: 0, vol: 0.6, pan: 0, len: 1.6 },
      { s: "sino", at: 0.25, vol: 0.7, pan: 0.3, len: 1.4 }
    ]
  },
  maestro: {
    vinheta: [
      { s: "violino", at: 0, vol: 0.6, pan: -0.6 },
      { s: "violoncelo", at: 0.6, vol: 0.6, pan: 0.6 },
      { s: "flauta", at: 1.2, vol: 0.5, pan: -0.2 },
      { s: "piano", at: 1.9, vol: 0.8, pan: 0.2 },
      { s: "aplausos", at: 2.6, vol: 0.6, pan: 0 }
    ],
    marca: [
      { s: "violino", at: 0, vol: 0.8, pan: -0.3, len: 1.5 },
      { s: "violoncelo", at: 0.2, vol: 0.8, pan: 0.3, len: 1.4 }
    ]
  },
  detetive: {
    vinheta: [
      { s: "chuva", at: 0, vol: 0.3, pan: 0, len: 2 },
      { s: "chuva", at: 1.9, vol: 0.3, pan: 0, len: 2 },
      { s: "passos", at: 0.1, vol: 0.8, pan: -0.9, panTo: 0.2, fx: "asetrate=22050*1.1,aresample=22050" },
      { s: "goteira", at: 1.4, vol: 0.6, pan: 0.7 },
      { s: "telefone", at: 2.2, vol: 0.7, pan: 0.5, len: 1.7 }
    ],
    marca: [
      { s: "passos", at: 0, vol: 0.9, pan: -0.5, panTo: 0.5, len: 1.4, fx: "asetrate=22050*1.1,aresample=22050" }
    ]
  },
  cozinheira: {
    vinheta: [
      { s: "fritura", at: 0, vol: 0.6, pan: -0.4, len: 2 },
      { s: "fritura", at: 1.9, vol: 0.6, pan: -0.4, len: 2 },
      { s: "panela", at: 0.5, vol: 0.8, pan: 0.5, len: 1.2 },
      { s: "colher", at: 1.6, vol: 0.7, pan: 0.2, len: 1.2 },
      { s: "mastigacao", at: 2.7, vol: 0.7, pan: 0 }
    ],
    marca: [
      { s: "fritura", at: 0, vol: 0.7, pan: 0, len: 1.5 },
      { s: "colher", at: 0.4, vol: 0.7, pan: 0.4, len: 1.0 }
    ]
  },
  astronauta: {
    vinheta: [
      { s: "espaconave", at: 0, vol: 0.45, pan: 0 },
      { s: "respiracao", at: 0.3, vol: 0.8, pan: 0 },
      { s: "submarino", at: 1.0, vol: 0.6, pan: -0.7, len: 1.3 },
      { s: "submarino", at: 2.4, vol: 0.6, pan: 0.7, len: 1.3 },
      { s: "teletransporte", at: 3.0, vol: 0.4, pan: 0, len: 1.2 }
    ],
    marca: [
      { s: "submarino", at: 0, vol: 0.8, pan: -0.4, len: 1.0 },
      { s: "submarino", at: 0.6, vol: 0.7, pan: 0.4, len: 1.0 }
    ]
  },
  cavaleira: {
    vinheta: [
      { s: "passos", at: 0, vol: 0.6, pan: -0.8, panTo: 0, fx: "asetrate=22050*0.8,aresample=22050" },
      { s: "canivete", at: 0.5, vol: 0.6, pan: -0.3, len: 0.9 },
      { s: "cavalo", at: 1.2, vol: 0.9, pan: 0.5 },
      { s: "trompete", at: 2.3, vol: 0.7, pan: 0 }
    ],
    marca: [
      { s: "cavalo", at: 0, vol: 1, pan: 0.2 },
      { s: "canivete", at: 0.05, vol: 0.5, pan: -0.3, len: 0.6 }
    ]
  },
  mineiro: {
    vinheta: [
      { s: "goteira", at: 0, vol: 0.6, pan: 0.6, fx: "aecho=0.8:0.85:300|650:0.45|0.3" },
      { s: "passos", at: 0.3, vol: 0.7, pan: -0.6, panTo: 0.3, fx: "aecho=0.8:0.8:250|500:0.4|0.25" },
      { s: "marreta", at: 1.8, vol: 0.7, pan: -0.2, len: 0.8, fx: "aecho=0.8:0.9:400|800:0.5|0.3" },
      { s: "marreta", at: 2.6, vol: 0.7, pan: -0.2, len: 0.8, fx: "aecho=0.8:0.9:400|800:0.5|0.3" }
    ],
    marca: [{ s: "marreta", at: 0, vol: 0.9, pan: 0, len: 0.7, fx: "aecho=0.8:0.9:350|700:0.5|0.3" }]
  }
};

/** Sons extras (não são de um personagem), gravados em characters/<nome>.mp3. */
const EXTRAS = {
  // Ambiente de cada região do mapa (Etapa D, ver js/regions.js)
  "regiao-floresta": [
    { s: "riacho", at: 0, vol: 0.5, pan: -0.4 },
    { s: "riacho", at: 1.9, vol: 0.5, pan: -0.4 },
    { s: "grilo", at: 0.2, vol: 0.35, pan: 0.7 },
    { s: "passaro", at: 0.8, vol: 0.7, pan: 0.5 },
    { s: "grilo", at: 2.3, vol: 0.35, pan: 0.7 }
  ],
  "regiao-porto": [
    { s: "mar", at: 0, vol: 0.6, pan: -0.3 },
    { s: "mar", at: 2.3, vol: 0.6, pan: 0.3 },
    { s: "gaivota", at: 0.7, vol: 0.6, pan: 0.7, len: 1.6 },
    { s: "navio", at: 2.2, vol: 0.55, pan: -0.6, len: 2 }
  ],
  "regiao-cidade": [
    { s: "transito", at: 0, vol: 0.55, pan: -0.5 },
    { s: "transito", at: 1.9, vol: 0.55, pan: 0.5 },
    { s: "multidao", at: 0.4, vol: 0.5, pan: 0 },
    { s: "multidao", at: 2.3, vol: 0.5, pan: 0 },
    { s: "buzina", at: 1.5, vol: 0.5, pan: 0.7 }
  ],
  "regiao-montanhas": [
    { s: "vendaval", at: 0, vol: 0.6, pan: -0.6, panTo: 0.6 },
    { s: "nevasca", at: 1.8, vol: 0.5, pan: 0.4 },
    { s: "corvo", at: 1.0, vol: 0.5, pan: 0.6, len: 1.4, fx: "aecho=0.8:0.85:400|800:0.4|0.25" }
  ],
  "regiao-torre": [
    { s: "sino", at: 0, vol: 0.8, pan: 0, fx: "aecho=0.8:0.85:500|900:0.35|0.2" },
    { s: "trovao", at: 1.4, vol: 0.6, pan: -0.5 },
    { s: "coruja", at: 2.6, vol: 0.5, pan: 0.7 }
  ],
  portao: [
    { s: "catraca", at: 0, vol: 0.9, pan: -0.4, len: 1.0 },
    { s: "catraca", at: 0.8, vol: 0.9, pan: 0.4, len: 1.0, fx: "asetrate=22050*0.8,aresample=22050" },
    { s: "sino", at: 1.7, vol: 0.7, pan: 0 },
    { s: "passos", at: 2.4, vol: 0.6, pan: -0.6, panTo: 0.6 }
  ]
};

const MAX_LEN = { vinheta: 4.6, marca: 2.0 };

function build(id, kind, layers) {
  const out = path.join(OUT, kind === "marca" ? `${id}-marca.mp3` : `${id}.mp3`);
  const args = ["-y", "-v", "error"];
  layers.forEach((l) => args.push("-i", path.join(ROOT, "sounds", `${l.s}.mp3`)));
  const chains = layers.map((l, i) => {
    const parts = ["aresample=22050", "aformat=channel_layouts=mono"];
    if (l.len) parts.push(`atrim=0:${l.len}`, `afade=t=out:st=${Math.max(0, l.len - 0.25)}:d=0.25`);
    if (l.fx) parts.push(l.fx);
    parts.push(`volume=${l.vol}`);
    // pan fixo ou "andando" de pan até panTo ao longo do som
    const from = l.pan || 0;
    const to = l.panTo != null ? l.panTo : from;
    const dur = l.len || 2.5;
    const p = `(${from}+(${to}-(${from}))*min(t/${dur}\\,1))`;
    parts.push(
      "aformat=channel_layouts=stereo",
      `aeval=val(0)*sqrt((1-${p})/2):val(1)*sqrt((1+${p})/2):c=stereo`
    );
    const ms = Math.round(l.at * 1000);
    parts.push(`adelay=${ms}|${ms}`);
    return `[${i}:a]${parts.join(",")}[a${i}]`;
  });
  const mixIn = layers.map((_, i) => `[a${i}]`).join("");
  const len = MAX_LEN[kind];
  const filter =
    chains.join(";") +
    `;${mixIn}amix=inputs=${layers.length}:normalize=0:duration=longest,` +
    `atrim=0:${len},afade=t=in:d=0.02,afade=t=out:st=${len - 0.5}:d=0.5,` +
    `loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100[out]`;
  args.push(
    "-filter_complex", filter, "-map", "[out]",
    "-codec:a", "libmp3lame", "-b:a", kind === "vinheta" ? "96k" : "80k",
    "-map_metadata", "-1", out
  );
  execFileSync(FFMPEG, args, { stdio: "inherit" });
  return out;
}

const onlyExtras = process.argv.includes("--extras");
for (const [id, layers] of Object.entries(EXTRAS)) {
  build(id, "vinheta", layers);
  console.log(`ok: ${id}`);
}
if (!onlyExtras) for (const [id, r] of Object.entries(RECIPES)) {
  build(id, "vinheta", r.vinheta);
  build(id, "marca", r.marca);
  console.log(`ok: ${id}`);
}
