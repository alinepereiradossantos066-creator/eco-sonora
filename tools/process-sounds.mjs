/**
 * tools/process-sounds.mjs — prepara as gravações reais do catálogo
 * ------------------------------------------------------------
 * NÃO faz parte do jogo: é uma ferramenta usada só para (re)gerar os
 * arquivos da pasta sounds/ e o arquivo js/sound-files.js.
 *
 * Para cada som listado em tools/sound-picks.json:
 *   1. baixa a gravação original do BigSoundBank (licença CC0) ou de
 *      outro acervo livre indicado em "url" para tools/raw/ (pasta
 *      ignorada pelo git);
 *   2. acha automaticamente o trecho mais "cheio" da gravação (ou usa
 *      o início indicado em "start"), com no máximo "max" segundos;
 *   3. corta, aplica fade in/out, normaliza o volume e grava um MP3
 *      mono pequeno em sounds/<chave>.mp3;
 *   4. gera js/sound-files.js com a lista de arquivos e os créditos.
 *
 * Uso:  node tools/process-sounds.mjs [chave1 chave2 ...]
 * Precisa do ffmpeg instalado (variável FFMPEG ou ffmpeg no PATH).
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const picks = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/sound-picks.json"), "utf8"));
const RAW = path.join(ROOT, "tools/raw");
const OUT = path.join(ROOT, "sounds");
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const SR = 22050;
const FRAME = 0.02; // 20 ms
const DEFAULT_MAX = 2.0;

/** Origem de um som: BigSoundBank (campo "id") ou outro acervo livre (campo "url"). */
function sourceOf(p) {
  if (p.url) {
    return { url: p.url, page: p.page, author: p.author, license: p.license };
  }
  return {
    url: `https://bigsoundbank.com/UPLOAD/mp3/${p.id}.mp3`,
    page: `https://bigsoundbank.com/sound-s${p.id}.html`,
    author: "Joseph Sardin (BigSoundBank)",
    license: "CC0 1.0"
  };
}

async function download(pick) {
  const { url } = sourceOf(pick);
  const name = pick.id ? `${pick.id}.mp3` : decodeURIComponent(url.split("/").pop()).replace(/[^w.-]+/g, "_");
  const file = path.join(RAW, name);
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return file;
  const res = await fetch(encodeURI(decodeURI(url)), {
    headers: { "User-Agent": "Mozilla/5.0 (EcoSonora asset tool)" }
  });
  if (!res.ok) throw new Error(`download ${url}: HTTP ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  await new Promise((r) => setTimeout(r, 400)); // gentileza com o servidor
  return file;
}

function frameRms(file) {
  const pcm = execFileSync(FFMPEG, ["-v", "error", "-i", file, "-ac", "1", "-ar", String(SR), "-f", "s16le", "-"], {
    maxBuffer: 1024 * 1024 * 512
  });
  const n = Math.floor(pcm.length / 2);
  const per = Math.round(SR * FRAME);
  const frames = [];
  for (let i = 0; i + per <= n; i += per) {
    let s = 0;
    for (let j = 0; j < per; j++) {
      const v = pcm.readInt16LE((i + j) * 2) / 32768;
      s += v * v;
    }
    frames.push(Math.sqrt(s / per));
  }
  return frames;
}

/** Escolhe início e duração do trecho a usar. */
function chooseSegment(frames, { start, max = DEFAULT_MAX }) {
  const total = frames.length * FRAME;
  const win = Math.max(1, Math.round(Math.min(max, total) / FRAME));
  let s0;
  if (typeof start === "number") {
    s0 = Math.round(start / FRAME);
  } else {
    // janela de maior energia
    let sum = 0;
    for (let i = 0; i < win; i++) sum += frames[i] || 0;
    let best = sum;
    let bestI = 0;
    for (let i = win; i < frames.length; i++) {
      sum += frames[i] - frames[i - win];
      if (sum > best) {
        best = sum;
        bestI = i - win + 1;
      }
    }
    // recua até o começo do evento (ataque) para não cortar no meio
    const peak = Math.max(...frames.slice(bestI, bestI + win));
    let i = bestI;
    const lookBack = Math.round(0.6 / FRAME);
    for (let k = 0; k < lookBack && i > 0 && frames[i - 1] > peak * 0.08; k++) i--;
    // e avança se a janela começa em silêncio
    while (i < bestI + win - 1 && frames[i] < peak * 0.08) i++;
    s0 = Math.max(0, i - 2);
  }
  let e0 = Math.min(frames.length, s0 + win);
  // apara silêncio no fim (sons curtos: latido, clique, campainha)
  const peak = Math.max(...frames.slice(s0, e0));
  while (e0 - s0 > Math.round(0.9 / FRAME) && frames[e0 - 1] < peak * 0.015) e0--;
  return { start: s0 * FRAME, duration: (e0 - s0) * FRAME };
}

function render(raw, out, { start, duration }) {
  const fadeOut = Math.min(0.25, duration * 0.3);
  const tmp = out + ".tmp.wav";
  const af = [
    "afade=t=in:d=0.012",
    `afade=t=out:st=${(duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`,
    // compressor leve: sons com picos isolados (mastigar, chuva) ficam mais audíveis
    "acompressor=threshold=-28dB:ratio=3:attack=5:release=120:makeup=2",
    "loudnorm=I=-16:TP=-1.5:LRA=11",
    "aresample=44100"
  ].join(",");
  execFileSync(FFMPEG, [
    "-v", "error", "-y",
    "-ss", start.toFixed(3), "-t", duration.toFixed(3), "-i", raw,
    "-af", af, "-ac", "1", tmp
  ]);
  // Sons curtos (cliques, estalos) ficam baixos com o loudnorm: sobe o volume
  // até o pico ficar em -1 dB, para todos soarem com força parecida.
  const stats = spawnSync(FFMPEG, ["-hide_banner", "-i", tmp, "-af", "volumedetect", "-f", "null", "-"], {
    encoding: "utf8"
  }).stderr;
  const peak = parseFloat((stats.match(/max_volume: (-?[d.]+)/) || [])[1] || "0");
  const gain = Math.max(0, -1 - peak);
  execFileSync(FFMPEG, [
    "-v", "error", "-y", "-i", tmp,
    "-af", `volume=${gain.toFixed(2)}dB`,
    "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "80k", "-map_metadata", "-1", out
  ]);
  fs.unlinkSync(tmp);
}

const only = process.argv.slice(2);
const entries = Object.entries(picks).filter(([k]) => !only.length || only.includes(k));
const manifestPath = path.join(ROOT, "tools/sound-segments.json");
const segments = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {};

for (const [key, pick] of entries) {
  try {
    const raw = await download(pick);
    const seg = chooseSegment(frameRms(raw), pick);
    render(raw, path.join(OUT, `${key}.mp3`), seg);
    segments[key] = { ...seg, start: +seg.start.toFixed(2), duration: +seg.duration.toFixed(2) };
    console.log(`${key.padEnd(18)} ${pick.id ? "#" + pick.id : "(url)"}  ${seg.start.toFixed(2)}s +${seg.duration.toFixed(2)}s`);
  } catch (err) {
    console.error(`ERRO ${key}: ${err.message}`);
    process.exitCode = 1;
  }
}
fs.writeFileSync(manifestPath, JSON.stringify(segments, null, 1) + "\n");

// ---- js/sound-files.js (lista de arquivos + créditos, usada pelo jogo e pelo service worker)
const lines = Object.entries(picks)
  .filter(([key]) => fs.existsSync(path.join(OUT, `${key}.mp3`)))
  .map(([key, p]) => {
    const src = sourceOf(p);
    return `  ${JSON.stringify(key)}: { file: "sounds/${key}.mp3", title: ${JSON.stringify(p.title)}, source: ${JSON.stringify(src.page)}, author: ${JSON.stringify(src.author)}, license: ${JSON.stringify(src.license)} }`;
  });
fs.writeFileSync(
  path.join(ROOT, "js/sound-files.js"),
  `/**
 * sound-files.js — GERADO por tools/process-sounds.mjs (não edite à mão)
 * Gravações reais usadas no catálogo, todas de uso livre (domínio público /
 * CC0 1.0 ou sem restrições). A origem e o autor de cada uma estão abaixo.
 */
self.ECO_SOUND_FILES = {
${lines.join(",\n")}
};
`
);
console.log(`\n${lines.length} sons em js/sound-files.js`);

// ---- CREDITOS.md (lista legível de origem e licença de cada som)
{
  const src = fs.readFileSync(path.join(ROOT, "js/audio-manager.js"), "utf8");
  const labels = {};
  for (const m of src.matchAll(/(\w+): \{ label: "([^"]+)", pack: "(\w+)" \}/g)) labels[m[1]] = m[2];
  const rows = Object.entries(picks)
    .filter(([key]) => fs.existsSync(path.join(OUT, `${key}.mp3`)))
    .map(([key, p]) => {
      const s = sourceOf(p);
      return `| ${labels[key] || p.label || key} | [${p.title}](${s.page}) | ${s.author} | ${s.license} |`;
    });
  fs.writeFileSync(
    path.join(ROOT, "CREDITOS.md"),
    `# Créditos dos sons

Todos os sons do Eco Sonora (o catálogo e os sons de aviso do jogo) são gravações
reais de uso livre.
Nenhum foi gerado por inteligência artificial.

As músicas de fundo de cada tela têm os créditos em [CREDITOS-MUSICAS.md](CREDITOS-MUSICAS.md).

- **BigSoundBank.com**: gravações de Joseph Sardin, em domínio público (CC0 1.0).
  "Additional sounds: Joseph SARDIN - BigSoundBank.com"
- **University of Iowa Electronic Music Studios**: amostras de instrumentos musicais,
  liberadas para uso "sem restrições".

Os arquivos em \`sounds/\` são trechos curtos das gravações originais
(cortados e com o volume ajustado por \`tools/process-sounds.mjs\`).

Os sons dos personagens, em \`characters/\`, são misturas desses mesmos trechos
(com eco, mudança de velocidade e posição esquerda/direita), feitas por
\`tools/make-character-sounds.mjs\`. Valem os mesmos créditos e licenças da tabela abaixo.

| Som no jogo | Gravação original | Autor | Licença |
|---|---|---|---|
${rows.join("\n")}
`
  );
}
