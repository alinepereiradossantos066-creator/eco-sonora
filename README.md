# Eco Sonora 🔊

Jogo acessível (PWA) de treino de memória auditiva, coordenação motora e agilidade,
feito para pessoas com deficiência visual total, baixa visão e público geral.

100% HTML5 + CSS3 + JavaScript puro (ES6+). **Sem Firebase, sem backend, sem build
step** — abre direto no navegador. Todo o catálogo (10 sons base + 16 pacotes de
10 sons cada = **170 sons no total**) é **sintetizado em tempo real com a Web
Audio API** (não são arquivos de áudio externos), e a narração usa a Web Speech
API nativa em pt-BR.

## Estrutura de arquivos

```
eco-sonora/
├── index.html          # marcação semântica de todas as telas
├── style.css            # tema escuro de alto contraste, responsivo
├── manifest.json         # metadados do PWA
├── sw.js                 # service worker (cache offline)
├── icons/                # ícones do PWA (192px e 512px)
├── js/
│   ├── storage.js           # persistência local (localStorage) — usuários, progresso, ranking
│   ├── speech-manager.js    # Web Speech API (leitor de tela nativo em pt-BR)
│   ├── audio-manager.js     # Web Audio API (sons sintéticos, vibração, efeitos) — 170 sons
│   ├── derivatives-data.js  # (v8) banco de palavras derivadas/sinônimos por som, para o bônus
│   ├── game.js               # máquina de estados, níveis, cronômetro, validação, pontuação
│   └── app.js                 # wiring da interface (navegação, teclado, eventos, tela de tutorial)
├── build_bundle.py        # gera eco-sonora.single-file.html a partir dos arquivos acima
└── data/                  # (não faz parte do jogo em si) scripts Python usados para gerar o
                              catálogo de 170 sons e o banco de derivados — ver seção "Catálogo v8" abaixo
```

## Como executar

O jogo é um site estático, mas **precisa ser servido por HTTP** (não abra o
`index.html` direto como `file://`) para que o Service Worker e o cache offline
funcionem corretamente. Basta escolher uma das opções abaixo, todas rodando na
pasta `eco-sonora/`:

**Opção 1 — Python (já vem instalado na maioria dos sistemas):**
```bash
cd eco-sonora
python3 -m http.server 8080
```
Depois abra `http://localhost:8080` no navegador.

**Opção 2 — Node.js:**
```bash
cd eco-sonora
npx serve -l 8080
```

**Opção 3 — VS Code:** instale a extensão "Live Server" e clique em "Go Live" com
a pasta `eco-sonora` aberta.

Depois de abrir uma vez com internet (para o navegador cachear os arquivos), o
jogo passa a funcionar **offline** normalmente — pode testar isso desligando o
Wi-Fi e recarregando a página.

### Testar no celular (importante para o público-alvo)

1. Rode o servidor no computador (`python3 -m http.server 8080`).
2. Descubra o IP local do computador (`ipconfig` no Windows, `ifconfig`/`ip a` no
   Mac/Linux — algo como `192.168.0.x`).
3. No celular, na mesma rede Wi-Fi, abra `http://192.168.0.x:8080`.
4. No Android (Chrome), use o menu ⋮ → "Adicionar à tela inicial" para instalar
   como app (PWA). No iPhone (Safari), use Compartilhar → "Adicionar à Tela de
   Início".
5. Ative o leitor de tela do sistema (TalkBack no Android, VoiceOver no iOS) para
   testar a compatibilidade com a camada `aria-live` além da narração nativa do
   próprio jogo.

## Como testar

### Teste manual (recomendado primeiro)

1. Abra o jogo pelo servidor local.
2. Preencha apelido e e-mail na tela de entrada.
3. Vá em **Galeria de Sons** e ative alguns itens — deve tocar o som, falar o
   nome e depois soletrar a palavra.
4. Vá em **Campanha** → **Nível 1**. Ouça a sequência (o campo de resposta fica
   bloqueado durante a reprodução) e note que, assim que o som termina, o campo
   é focado automaticamente.
5. Digite os nomes dos sons na ordem. Cada som ouvido é um "grupo" de resposta
   separado por **vírgula**; dentro de cada grupo, a primeira palavra (separada
   por espaço) é a obrigatória, e as seguintes são derivados/sinônimos daquela
   palavra — opcionais, mas dão bônus de pontos, moedas e XP (ver seção
   "Catálogo v8 e bônus de derivados" abaixo). Se digitar sem nenhuma vírgula
   (formato antigo), cada palavra separada por espaço continua valendo como um
   som da sequência, sem bônus — 100% compatível com o modo de jogo anterior.
   Aperte Enter para confirmar. Teste também errar de propósito para ver a tela
   de resultado.
6. Na tela de jogo, aperte a tecla **Control esquerda** para reouvir a sequência uma
   vez (com custo de moedas ou penalidade de tempo).
7. Confira **Como Jogar e Regras** (novo, no menu principal — explica objetivo,
   controles, pontuação, o bônus de derivados e a loja em texto simples e
   totalmente navegável por teclado), **Configurações** (ajuste de
   velocidade/tom de voz, vibração, reiniciar progresso), **Loja** (16 pacotes
   de 10 sons cada, comprados com moedas) e **Ranking** (local, deste
   navegador). Na Loja e no Ranking, use as setas
   **para cima/para baixo** (ou Tab) para percorrer os pacotes/posições — cada
   um é lido por completo (nome do pacote, sons inclusos e preço; ou posição,
   jogador, nível máximo, pontuação e tempo médio).
8. Teste a navegação **só de teclado**: Tab, Shift+Tab, setas para cima/baixo
   (dentro das listas de Galeria, Campanha, Loja e Ranking), Enter, Espaço e Esc
   (Esc volta ao menu ou encerra a partida atual).
9. Recarregue a página — o login e o progresso devem continuar salvos
   (persistência via `localStorage`).

### Verificação automatizada dos sons (Node.js, sem navegador)

A pasta `data/` (não faz parte do jogo em si) inclui `smoke_test_audio.js`, que
mocka a Web Audio API em Node e executa o `play()` de **todas as 170 entradas**
do catálogo, pegando erros de runtime (parâmetro inválido, frequência ≤ 0
causando `RangeError`, etc.) que uma checagem só de sintaxe não pega:

```bash
cd eco-sonora
node data/smoke_test_audio.js
```

Deve terminar com "Todas as 170 entradas tocaram sem erro de runtime, com
duração > 0."

## Catálogo v8 e bônus de derivados

- **170 sons no total**: 10 na base (sempre disponíveis) + 16 pacotes temáticos
  de 10 sons cada, comprados na Loja com moedas. Os 16 pacotes cobrem categorias
  como veículos, ferramentas elétricas, animais, instrumentos, eletrônicos,
  fenômenos naturais, etc.
- **Palavras propositalmente mais difíceis/compostas** nos pacotes (por
  exemplo: helicóptero, violoncelo, liquidificador, motosserra,
  retroescavadeira, jaguatirica), a pedido explícito do usuário para aumentar o
  desafio de digitação — sem isso, o jogo ficava fácil demais depois de algumas
  partidas.
- **Como os 161 sons novos foram sintetizados**: para viabilizar 161 sons novos
  de uma vez sem gravações externas, eles reaproveitam **19 "famílias" de
  síntese paramétrica** (motor, água, impacto, mamífero, ave, inseto, sino,
  ferramenta, sirene, vocal, eletrônico, vapor, corda, sopro, atrito, fogo,
  explosão, laser, vento/ruído) — cada palavra usa a família compatível com sua
  natureza, variando parâmetros (frequência, duração, filtro etc.) gerados de
  forma determinística por palavra. Isso significa que sons da mesma família
  soam **parecidos entre si** (por exemplo, todos os sons de "impacto" têm a
  mesma "textura" percussiva, só mudam tom/duração) — uma escolha deliberada
  para entregar o catálogo completo de uma vez, mantendo o jogo 100%
  offline/sem áudio externo; 10 palavras "âncora" citadas pelo próprio usuário
  (helicóptero, violoncelo, liquidificador, ventilador, motosserra,
  retroescavadeira, bicicleta, caminhonete, jaguatirica, elefante) receberam
  ajuste manual fino de parâmetros para soarem mais características.
- **Bônus de derivados/sinônimos (a novidade pedida pelo usuário)**: ao digitar
  a resposta de uma fase, cada som ouvido pode ser respondido com a palavra
  obrigatória **e opcionalmente até 5 palavras derivadas/relacionadas**,
  separadas por espaço dentro do mesmo grupo; grupos (um por som, na ordem
  ouvida) são separados por vírgula. Exemplo: se os sons da fase foram chuva e
  cachorro, uma resposta possível é `chuva molhado raio, cachorro late focinho`.
  **Importante: isso é 100% bônus.** A regra de vitória/derrota da fase
  continua exatamente igual a antes — só a palavra obrigatória de cada som
  entra nessa checagem. Os derivados nunca podem transformar uma resposta
  errada em certa, nem o contrário; eles só adicionam pontos, moedas e XP
  extras quando a fase já foi vencida da forma tradicional. Sem vírgula
  nenhuma na resposta, o jogo se comporta exatamente como antes (cada palavra
  separada por espaço é um som da sequência, sem bônus) — compatibilidade
  total com o formato anterior.
- **Combo perfeito**: acertar a palavra obrigatória + todos os 5 derivados
  válidos em **todos** os sons de uma mesma fase concede, uma única vez por
  conta (para não virar exploit por replay), 3 medalhas/conquistas e 3 pacotes
  de sons grátis, além de um bônus extra de pontuação/moedas/XP.
- **Tela "Como Jogar e Regras"** (novo botão no menu principal): explica em
  texto simples, totalmente navegável por teclado e leitor de tela (mesma
  navegação por setas já usada em Galeria/Campanha/Loja/Ranking), o objetivo do
  jogo, os controles, como funciona a pontuação, o novo bônus de derivados, o
  combo perfeito, a loja de pacotes, o ranking e as conquistas — pensada para
  quem está chegando agora ou quer relembrar as regras sem precisar perguntar.

## Decisões de implementação (vale a pena saber)

- **Sons 100% sintéticos.** Para não depender de arquivos de áudio externos
  (licenciamento, download, hospedagem), todo o catálogo — Chuva, Sino, Mar, Pássaro,
  Trovão, Passos, Fogueira, Torneira, Telefone, Campainha, além dos pacotes extras da
  loja — é gerado ao vivo com osciladores e ruído filtrado da Web Audio API. São
  representações estilizadas e reconhecíveis, não gravações realistas.
- **"Ranking Global" é, na prática, local.** A regra explícita do projeto foi
  "nenhum servidor externo, apenas `localStorage`". Sem backend não existe como
  sincronizar um ranking entre dispositivos diferentes — então o ranking mostra
  todos os perfis já criados **neste navegador**. Isso está deixado claro na
  própria tela do jogo. Se no futuro quiser um ranking realmente global, vai
  precisar de algum backend (ainda que simples) para agregar os dados.
- **Atalho de replay (Control esquerda / Espaço).** A tecla **Control esquerda**
  sempre funciona como atalho de replay, inclusive digitando dentro do campo de
  resposta — ela não corresponde a nenhuma letra, então nunca conflita com o que
  está sendo digitado. (A versão inicial usava a tecla R, mas isso disparava o
  replay sem querer sempre que a palavra a ser digitada tinha a letra "r", como
  em "carro", "porta" ou "trovão" — corrigido a pedido do usuário.) A **barra de
  espaço** continua funcionando como atalho alternativo, mas só quando o foco não
  está dentro do campo de texto (por exemplo, logo após entrar na fase, antes de
  começar a digitar) — lá dentro, espaço é o separador entre palavras.
- **Login "simplificado".** Como pedido, não há senha nem verificação de
  e-mail — é só um identificador local. Reentrar com o mesmo e-mail carrega o
  mesmo perfil salvo neste navegador.
- **Sequências dos níveis 9 e 10** sempre usam os 10 sons do catálogo base (a
  "sequência completa" descrita no briefing), mesmo que o jogador já tenha
  comprado pacotes extras na loja — esses pacotes entram na variedade dos
  níveis 1 a 8.
- **Leitura automática completa (self-voicing).** Todo botão/campo focado (Tab,
  clique, ou foco programático) é lido automaticamente; cada caractere digitado
  tem eco falado; avisos de tempo restante (15/10/5s) passam pela voz sintética
  interna, não só pela região aria-live. Corrigido a pedido do usuário depois que
  a primeira versão só narrava transições de tela.
- **Loja e Ranking totalmente navegáveis e lidos.** Os cartões da Loja eram uma
  `<div>` com um botão "Comprar" dentro — só o botão recebia foco, e seu texto não
  dizia qual pacote era nem quais sons continha, então a leitura da loja parecia
  não funcionar. Agora cada pacote é um único botão focável com um resumo
  completo (nome, sons inclusos, preço/status), como já acontecia na Campanha. As
  linhas do Ranking (células de tabela não recebem foco por padrão) agora também
  são itens focáveis com um resumo completo por posição. Além do Tab, as **setas
  para cima e para baixo** passam a mover o foco dentro de Galeria, Campanha, Loja
  e Ranking, sem interferir nos controles deslizantes de voz (que já usam as
  setas nativamente) nem no campo de resposta do jogo.
