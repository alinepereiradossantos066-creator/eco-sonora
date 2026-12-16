/**
 * tools/process-music.mjs — prepara as músicas de fundo de cada tela
 * ------------------------------------------------------------
 * NÃO faz parte do jogo: é uma ferramenta usada só para (re)gerar a
 * pasta music/, o arquivo js/music-files.js e o CREDITOS-MUSICAS.md.
 *
 * Para cada música listada em tools/music-picks.json:
 *   1. baixa o arquivo original do OpenGameArt.org (todas CC0) para
 *      tools/raw/music/ (pasta ignorada pelo git);
 *   2. limita a no máximo MAX_SECONDS, aplica fade in/out (para a volta
 *      do loop não dar "tranco"), deixa o volume num nível baixo e igual
 *      entre as faixas (música é fundo: a narração e os sons do jogo
 *      precisam ficar por cima) e grava um MP3 leve em music/<chave>.mp3;
 *   3. gera js/music-files.js (lista usada pelo jogo e pelo service worker)
 *      e CREDITOS-MUSICAS.md.
 *
 * Uso:  node tools/process-music.mjs
 * Precisa do ffmpeg instalado (variável FFMPEG ou ffmpeg no PATH).
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const picks = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/music-picks.json"), "utf8"));
const RAW = path.join(ROOT, "tools/raw/music");
const OUT = path.join(ROOT, "music");
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const MAX_SECONDS = 95;
const FADE_IN = 1.5;
const FADE_OUT = 3;

function probeDuration(file) {
  const r = spawnSync(FFMPEG.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1"), [
    "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file
  ], { encoding: "utf8" });
  return parseFloat(r.stdout) || 0;
}

const entries = {};
for (const [key, p] of Object.entries(picks)) {
  const raw = path.join(RAW, p.file);
  if (!fs.existsSync(raw) || fs.statSync(raw).size < 10000) {
    const url = `https://opengameart.org/sites/default/files/${encodeURIComponent(p.file)}`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (EcoSonora asset tool)" } });
    if (!res.ok) throw new Error(`download ${url}: HTTP ${res.status}`);
    fs.writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
  }
  const length = Math.min(MAX_SECONDS, probeDuration(raw));
  const out = path.join(OUT, `${key}.mp3`);
  const filter = [
    `atrim=0:${length.toFixed(2)}`,
    `afade=t=in:d=${FADE_IN}`,
    `afade=t=out:st=${(length - FADE_OUT).toFixed(2)}:d=${FADE_OUT}`,
    "loudnorm=I=-20:TP=-2:LRA=11"
  ].join(",");
  const r = spawnSync(FFMPEG, [
    "-y", "-v", "error", "-i", raw, "-af", filter,
    "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "80k", out
  ], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg ${key}: ${r.stderr}`);
  entries[key] = { file: `music/${key}.mp3`, title: p.title, author: p.author, license: p.license, page: p.page };
  console.log(`${key}: ${length.toFixed(1)} s, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}

fs.writeFileSync(
  path.join(ROOT, "js/music-files.js"),
  `/**
 * music-files.js — GERADO por tools/process-music.mjs (não edite à mão).
 * Música de fundo de cada clima do jogo, com origem e licença (todas CC0).
 * Usado pelo music-manager.js e pelo service worker (cache offline).
 */
self.ECO_MUSIC_FILES = ${JSON.stringify(entries, null, 2)};
`
);

const rows = Object.entries(picks).map(
  ([key, p]) => `| ${p.label} | [${p.title}](${p.page}) | ${p.author} | ${p.license} |`
);
fs.writeFileSync(
  path.join(ROOT, "CREDITOS-MUSICAS.md"),
  `# Créditos das músicas

As músicas de fundo do Eco Sonora vêm do [OpenGameArt.org](https://opengameart.org)
e estão todas em domínio público (CC0 1.0): podem ser usadas, alteradas e publicadas
sem pagar e sem pedir permissão. Mesmo assim, agradecemos aos autores:

- **The Cynic Project** — cynicmusic.com / pixelsphere.org
- **RandomMind**

Os arquivos em \`music/\` são versões mais leves das originais (até ${MAX_SECONDS} segundos,
com entrada e saída suaves e volume ajustado por \`tools/process-music.mjs\`).

| Onde toca no jogo | Música original | Autor | Licença |
|---|---|---|---|
${rows.join("\n")}
`
);
console.log("ok: music/, js/music-files.js e CREDITOS-MUSICAS.md");
