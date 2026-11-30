/**
 * VerificaÃ§Ã£o completa do projeto, num comando sÃ³.
 *
 * Existe porque os bugs jÃ¡ encontradosACAARAM por buracos diferentes:
 * o `await` fora de funÃ§Ã£o async sÃ³ apareceu no navegador, o `letCallback`
 * sÃ³ quando a pÃ¡gina carregou de verdade, e o id-string do Grocy sÃ³ quando
 * foi finalizar uma compra. Checar cada arquivo sozinho nÃ£o cobre nada
 * disso â€” precisa rodar o caminho inteiro.
 *
 * Uso: node verificar-tudo.js
 */

const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const RAIZ = __dirname;
const HOST = process.env.GROCY_HOST || "kalis.tailfce40f.ts.net";
const HTTPS = HOST.includes("localhost") || HOST.includes("127.0.0.1") ? "http" : "https";

let passou = 0, falhou = 0;
const falhas = [];

function ok(cond, msg, extra) {
  if (cond) { passou++; console.log("  ok    " + msg); }
  else { falhou++; falhas.push(msg); console.log("  FALHA " + msg + (extra ? "  <- " + String(extra).slice(0, 160) : "")); }
  return cond;
}
function secao(t) { console.log("\n" + t); }

const api = (metodo, caminho, corpo) =>
  fetch(`${HTTPS}://${HOST}/api${caminho}`, {
    method: metodo,
    headers: corpo === undefined ? {} : { "Content-Type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  }).then(async (r) => {
    const t = await r.text();
    let j = null;
    try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, body: j };
  });

(async () => {
  secao("[1/8] sintaxe de todos os modulos");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "compras-sintaxe-"));
  const modulos = [
    ...fs.readdirSync(path.join(RAIZ, "compras/js")).filter((f) => f.endsWith(".js"))
      .map((f) => ["compras/js/" + f, f]),
    ["compras/sw.js", "sw.js"],
  ];
  for (const [rel] of modulos) {
    const destino = path.join(tmp, path.basename(rel, ".js") + ".mjs");
    fs.copyFileSync(path.join(RAIZ, rel), destino);
    const r = spawnSync(process.execPath, ["--check", destino], { encoding: "utf8" });
    ok(r.status === 0, `${rel} parseia`, r.stderr);
  }
  // `--check` só vê sintaxe. Função chamada que não existe (ex.: voltarLista)
  // passava aqui e derrubava o app inteiro no navegador.
  const { checar } = require("./checar-referencias.js");
  for (const [rel] of modulos) {
    const faltando = checar(path.join(RAIZ, rel));
    ok(faltando.length === 0, `${rel} nao chama funcao inexistente`, faltando.join(", "));
  }

  secao("[2/8] HTML sem id orfao nem referencia quebrada");
  const html = fs.readFileSync(path.join(RAIZ, "compras/index.html"), "utf8");
  const idsHtml = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  // todo id usado por querySelector no JS precisa existir no HTML
  const js = Object.fromEntries(
    ["app.js", "api.js", "state.js", "util.js", "scan.js", "memoria.js"].map((f) => [
      f, fs.readFileSync(path.join(RAIZ, "compras/js", f), "utf8"),
    ])
  );
  const usados = new Set();
  for (const codigo of Object.values(js)) {
    for (const m of codigo.matchAll(/\$\("#([a-zA-Z0-9_-]+)"\)/g)) usados.add(m[1]);
  }
  // A folha de ajuda Ã© montada por innerHTML dentro de ajuda(), entÃ£o os ids
  // que moram nela nÃ£o existem no HTML estÃ¡tico. Cada um Ã© conferido pelo
  // grep do prÃ³prio id no app.js, que Ã© o que garante que ele Ã© criado mesmo.
  // A tela de cupom é montada por innerHTML em abrirCupom(), então
  // btn-cupom-scan / btn-cupom-texto / cupom-resultado também não vivem no HTML
  // estático — vão na lista de criados em runtime.
  const criadosEmRuntime = new Set(["h-endereco", "h-scanner", "op-preco-auto", "prod-busca", "prod-lista",
                                    "btn-cupom-scan", "btn-cupom-conferir", "btn-cupom-trocar",
                                    "cupom-texto", "cupom-tipo", "cupom-entrada",
                                    "cupom-ver-nota", "cupom-resultado", "btn-nota-add-todos",
                                    "nfce-nova-tentativa", "nfce-abrir-pagina"]);
  for (const id of usados) {
    if (criadosEmRuntime.has(id)) {
      ok(js["app.js"].includes(`id="${id}"`), `#${id} Ã© criado em runtime por ajuda() ou abrirCupom()`);
      continue;
    }
    ok(idsHtml.has(id), `#${id} existe no HTML`);
  }
  // e o CSS precisa ter as classes que o JS cria via innerHTML
  const css = fs.readFileSync(path.join(RAIZ, "compras/css/app.css"), "utf8");
  for (const cls of ["item-foto", "tag", "rev-linha", "aviso", "erro", "toast", "subtotal", "lookup",
                     "sug", "sug-topo", "sug-nomes", "chip", "sug-item", "sug-acao", "sug-code",
                     "repetir", "check", "nota-preco"]) {
    ok(css.includes("." + cls), `classe .${cls} existe no CSS`);
  }

  secao("[3/8] manifest e icones coerentes com o que existe em disco");
  const manifest = JSON.parse(fs.readFileSync(path.join(RAIZ, "compras/manifest.webmanifest"), "utf8"));
  for (const ic of manifest.icons) {
    ok(fs.existsSync(path.join(RAIZ, "compras", ic.src)), `icone ${ic.src} existe`, ic.src);
  }
  const sw = fs.readFileSync(path.join(RAIZ, "compras/sw.js"), "utf8");
  for (const rel of ["./index.html", "./css/app.css", "./js/app.js", "./js/api.js", "./js/util.js", "./js/memoria.js"]) {
    ok(sw.includes(rel), `sw.js prÃ©-carrega ${rel}`);
  }
  // a API nunca pode entrar em cache do service worker
  ok(/pathname\.startsWith\("\/api\/"\)/.test(sw), "sw.js exclui /api/ do cache");

  secao("[4/8] logica de dinheiro (testar-logica.mjs)");
  const logica = spawnSync(process.execPath, [path.join(RAIZ, "testar-logica.mjs")], { encoding: "utf8" });
  const mLogica = logica.stdout.match(/(\d+) passaram, (\d+) falharam/);
  ok(logica.status === 0, `testar-logica.mjs passou (${mLogica ? mLogica[1] : "?"} asserts)`,
    logica.stdout.split("\n").filter((l) => l.includes("FALHA")).join(" | "));
  if (mLogica) { passou += Number(mLogica[1]); falhou += Number(mLogica[2]); }
  else fs.rmSync(tmp, { recursive: true, force: true });

  secao("[5/8] leitura de cupom (testar-cupom.mjs)");
  const cupom = spawnSync(process.execPath, [path.join(RAIZ, "testar-cupom.mjs")], { encoding: "utf8" });
  const mCupom = cupom.stdout.match(/(\d+) passaram, (\d+) falharam/);
  ok(cupom.status === 0, `testar-cupom.mjs passou (${mCupom ? mCupom[1] : "?"} asserts)`,
    cupom.stdout.split("\n").filter((l) => l.includes("FALHA")).join(" | "));
  if (mCupom) { passou += Number(mCupom[1]); falhou += Number(mCupom[2]); }
  else fs.rmSync(tmp, { recursive: true, force: true });

  secao("[6/8] stack de pÃ© (verificar.js)");
  const stack = spawnSync(process.execPath, [path.join(RAIZ, "verificar.js")], { encoding: "utf8" });
  ok(stack.status === 0, "verificar.js (containers, rotas, chave da API)", stack.stdout.slice(-400));

  secao("[7/8] catalogo DotCompany (testar-dotcompany.mjs)");
  const dot = spawnSync(process.execPath, [path.join(RAIZ, "testar-dotcompany.mjs")], { encoding: "utf8" });
  const mDot = dot.stdout.match(/(\d+) passaram, (\d+) falharam/);
  ok(dot.status === 0, `testar-dotcompany.mjs passou (${mDot ? mDot[1] : "?"} asserts)`,
    dot.stdout.split("\n").filter((l) => l.includes("FALHA")).join(" | "));
  if (mDot) { passou += Number(mDot[1]); falhou += Number(mDot[2]); }

  secao("[7b] historico de compras e supermercados (testar-compras.mjs)");
  const hist = spawnSync(process.execPath, [path.join(RAIZ, "testar-compras.mjs")], { encoding: "utf8" });
  const mHist = hist.stdout.match(/(\d+) passaram, (\d+) falharam/);
  ok(hist.status === 0, `testar-compras.mjs passou (${mHist ? mHist[1] : "?"} asserts)`,
    hist.stdout.split("\n").filter((l) => l.includes("FALHA")).join(" | "));
  if (mHist) { passou += Number(mHist[1]); falhou += Number(mHist[2]); }

  secao("[8/8] escrita real no Grocy (testar-escrita.js)");
  const escrita = spawnSync(process.execPath, [path.join(RAIZ, "testar-escrita.js")], { encoding: "utf8" });
  const mEsc = escrita.stdout.match(/(\d+) passaram, (\d+) falharam/);
  ok(escrita.status === 0, `testar-escrita.js passou (${mEsc ? mEsc[1] : "?"} asserts)`,
    escrita.stdout.split("\n").filter((l) => l.includes("FALHA")).join(" | "));
  if (mEsc) { passou += Number(mEsc[1]); falhou += Number(mEsc[2]); }

  console.log("\n" + "=".repeat(60));
  if (falhou === 0) {
    console.log(`TUDO OK â€” ${passou} verificaÃ§Ãµes passaram`);
  } else {
    console.log(`${passou} passaram, ${falhou} FALHARAM:`);
    for (const f of falhas) console.log("  - " + f);
  }
  console.log("=".repeat(60));
  process.exit(falhou ? 1 : 0);
})();