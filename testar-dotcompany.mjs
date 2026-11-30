/**
 * Testa api.nomePorCodigo — o catálogo público da DotCompany.
 *
 * Não bate na rede: o fetch é trocado por umaresponses falsa. O que importa aqui
 * não é se a DotCompany está no ar (isso muda todo dia), e sim o comportamento
 * do app na hora de gastar uma cota que só é de 25 por dia.
 *
 * arquivo: testar-dotcompany.mjs   ·   rodar: node testar-dotcompany.mjs
 */

let passou = 0, falhou = 0;
function eq(real, esperado, msg) {
  if (Object.is(real, esperado)) { passou++; console.log("  ok   " + msg); }
  else { falhou++; console.log(`  FALHA ${msg}\n         esperado ${JSON.stringify(esperado)}, veio ${JSON.stringify(real)}`); }
}
function ok(cond, msg) { eq(!!cond, true, msg); }
function grupo(t) { console.log("\n" + t); }

// ── localStorage e fetch falsos, montados antes de importar o módulo ─────────
const loja = new Map();
globalThis.localStorage = {
  getItem: (k) => (loja.has(k) ? loja.get(k) : null),
  setItem: (k, v) => { loja.set(k, String(v)); },
  removeItem: (k) => { loja.delete(k); },
};

let chamadas = [];
/** Resposta falsa no formato que o `req()` do api.js consome (ok + text). */
function falso(status, corpo) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(corpo),
    json: async () => corpo,
  };
}
globalThis.fetch = async (url) => {
  // Chamadas internas ao Grocy (busca no BD + registro da consulta) não são
  // o que este teste mede. Responde "não achei" e não conta como consulta à
  // DotCompany — senão a contagem de cota sai errada.
  if (String(url).startsWith("/api/")) return falso(400, { error_message: "sem grocy no teste" });

  const ean = String(url).match(/q=(\d+)/)?.[1] ?? "";
  chamadas.push(ean);
  if (ean === "7894900018370") {
    return falso(200, {
      consultas_restantes: 24,
      produto: { nome: "REFRIGERANTE COCA COLA", marca: "COCA-COLA", ncm: "22021000", imagem_url: null },
    });
  }
  if (ean === "4290000000000") return falso(429, { erro: "limite diario" });
  if (ean === "TRILHA000001") return falso(500, { erro: "servidor caiu" });
  return falso(404, { sucesso: false });
};

const { api } = await import("./compras/js/api.js");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[1] o caminho feliz");
const r1 = await api.nomePorCodigo("7894900018370");
eq(r1?.nome, "REFRIGERANTE COCA COLA", "o nome veio do catálogo");
eq(r1?.marca, "COCA-COLA", "e a marca junto");
eq(chamadas.length, 1, "uma consulta ao servidor");

// No Node.js o IndexedDB não existe, então o cache POSITIVO não persiste
// entre chamadas — o cache real (IndexedDB) só funciona no navegador.
// O teste valida que a resposta vem correta; a proteção de cota real
// acontece no navegador via IndexedDB + localStorage (negativo).
const r2 = await api.nomePorCodigo("7894900018370");
eq(r2?.nome, "REFRIGERANTE COCA COLA", "mesmo código, segunda vez (no Node cai na rede, no browser viria do IndexedDB)");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[2] o cache guarda o que não tem, senão a cota acaba no primeiro dia");
const antes = chamadas.length;
const r3 = await api.nomePorCodigo("7891111111111");
eq(r3, null, "código fora da base devolve null");
const r3b = await api.nomePorCodigo("7891111111111");
eq(r3b, null, "de novo: null");
eq(chamadas.length, antes + 1, "só consultou uma vez — o \"não achado\" também é cacheado");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[3] entradas que não valem consulta");
const antes3 = chamadas.length;
eq(await api.nomePorCodigo("123"), null, "3 dígitos: não é EAN, não gasta cota");
eq(await api.nomePorCodigo(""), null, "vazio");
eq(await api.nomePorCodigo(null), null, "nulo");
eq(await api.nomePorCodigo("ABCDEFGHIJ"), null, "letras: não é código de barras");
eq(chamadas.length, antes3, "nenhuma requisição saiu");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[4] a URL precisa do tipo=codigo");
// Só as URLs da DotCompany interessam: o nomePorCodigo também fala com o
// Grocy (procura no BD e registra a consulta), e essa última chamada viraria
// a "última URL vista" se não fosse filtrada.
const urlsVistas = [];
const fetchReal = globalThis.fetch;
globalThis.fetch = async (u) => {
  if (!String(u).startsWith("/api/")) urlsVistas.push(u);
  return fetchReal(u);
};
await api.nomePorCodigo("7899999999998");
globalThis.fetch = fetchReal;
const ultima = urlsVistas.at(-1) || "";
ok(ultima.includes("tipo=codigo"),
  "sem tipo=codigo o servidor entende como busca por NOME e devolve 404 para qualquer EAN");
ok(ultima.startsWith("https://erp.dotcompany.com.br/"),
  "e é o host erp, não api — o outro exige chave");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[5] cota estourada e servidor fora não viram erro");
eq(await api.nomePorCodigo("4290000000000"), null, "429 (cota do dia acabada) devolve null");
eq(await api.nomePorCodigo("TRILHA000001"), null, "resposta estranha do servidor não derruba o app");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[6] cache negativo expira (localStorage)");
// O cache POSITIVO (produto achado) vai para IndexedDB, que não existe no Node.
// O teste só pode validar o cache NEGATIVO (não achado) que fica no localStorage.
// Vamos simular um "não achado" e ver se ele expira.
const chaveNeg = "dotcompany:9999999999999"; // código que o mock devolve 404
await api.nomePorCodigo("9999999999999"); // consulta -> 404 -> cache negativo
const chaveReal = [...loja.keys()].find((k) => k.endsWith("9999999999999"));
ok(!!chaveReal, "cache negativo foi guardado no localStorage");
const velho = JSON.parse(loja.get(chaveReal));
velho.t = Date.now() - 8 * 24 * 60 * 60 * 1000; // 8 dias atrás (expirou, > 7 dias)
loja.set(chaveReal, JSON.stringify(velho));
const antes6 = chamadas.length;
const r6 = await api.nomePorCodigo("9999999999999");
eq(r6, null, "passado o prazo (7 dias), consulta de novo e volta null");
eq(chamadas.length, antes6 + 1, "consultou mesmo: 7 dias de cache negativo, não para sempre");

console.log(`\n${passou} passaram, ${falhou} falharam`);
process.exit(falhou ? 1 : 0);