/**
 * Histórico de compras (js/compras.js) e cadastro de supermercados
 * (js/supermercados.js). Roda em Node com um localStorage falso.
 *
 * Uso: node testar-compras.mjs
 */

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
};

const base = new URL("./compras/js/", import.meta.url);
const C = await import(new URL("compras.js", base));
const SM = await import(new URL("supermercados.js", base));

let passou = 0, falhou = 0;
function ok(cond, msg) {
  if (cond) { passou++; console.log("  ok    " + msg); }
  else { falhou++; console.log("  FALHA " + msg); }
}

console.log("\n[1] supermercados");
ok(SM.listar().length === 8, "8 redes pré-definidas visíveis");
ok(SM.buscarPorId("sm_assaí")?.nome === "Assaí", "busca por id com acento");
const ata = SM.criar("Atakarejo");
ok(ata.id.startsWith("sm_u_") && SM.listar().some((s) => s.id === ata.id), "cria mercado novo e ele aparece");
ok(SM.criar("  atakarejo ").id === ata.id, "mesmo nome (caixa/espaço) reaproveita, não duplica");
ok(SM.criar("assai").id === "sm_assaí", "nome sem acento acha a rede pré-definida");
ok(SM.remover("sm_makro") && !SM.listar().some((s) => s.id === "sm_makro"), "remove rede pré-definida da lista");
ok(SM.buscarPorId("sm_makro")?.nome === "Makro", "removida continua com nome (compras antigas)");
ok(SM.remover(ata.id) && !SM.listar().some((s) => s.id === ata.id), "remove mercado criado");
ok(SM.criar("Atakarejo").id === ata.id && SM.listar().some((s) => s.id === ata.id), "recriar volta a mostrar o mesmo");
let lancou = false; try { SM.criar("   "); } catch { lancou = true; }
ok(lancou, "nome vazio é recusado");
// formato antigo guardava os pré-definidos no storage: não pode duplicar
localStorage.setItem("compras:supermercados", JSON.stringify([
  { id: "sm_atacadao", nome: "Atacadão" }, { id: "sm_outro", nome: "Outro (criar...)" }, ata,
]));
ok(SM.listar().filter((s) => s.id === "sm_atacadao").length === 1 && !SM.buscarPorId("sm_outro"),
  "dado do formato antigo não duplica nem traz o botão 'Outro'");

console.log("\n[2] compras");
localStorage.removeItem("compras:historico");
lancou = false; try { C.criar(null); } catch { lancou = true; }
ok(lancou, "compra sem supermercado é recusada");
const c1 = C.criar("sm_assaí", " compra do mês ");
ok(c1.status === "andamento" && c1.finalizadaEm === null && c1.obs === "compra do mês", "cria em andamento com detalhes");
const c2 = C.criar("sm_carrefour");
ok(C.listar()[0].id === c2.id || C.listar()[0].inicio >= C.listar()[1].inicio, "lista mais recente primeiro");
const itens = [{ id: "a", nome: "Pipoca", quantidade: 2, precoUnitario: 4.5 }];
C.atualizarItens(c1.id, itens, 9);
ok(C.buscarPorId(c1.id).itens.length === 1 && C.buscarPorId(c1.id).total === 9, "grava itens e total");
C.marcarEnviados(c1.id, ["a"]);
ok(Boolean(C.buscarPorId(c1.id).itens[0].enviadoEm), "marca item enviado ao Grocy");
C.finalizar(c1.id, 9);
ok(C.buscarPorId(c1.id).status === "finalizada" && C.buscarPorId(c1.id).finalizadaEm, "finaliza");
ok(!C.remover(c1.id), "não remove compra que já mandou itens ao Grocy");

console.log("\n[3] reabrir após o cupom");
const antes = C.listar().length;
C.reabrir(c1.id);
const r = C.buscarPorId(c1.id);
ok(C.listar().length === antes, "reabrir NÃO cria cópia (antes duplicava a compra)");
ok(r.status === "pos-cupom" && r.finalizadaEm === null && r.reabertaEm, "fica aberta, status pós-cupom");
ok(Boolean(r.itens[0].enviadoEm), "itens antigos continuam marcados como enviados");
ok(r.itens.filter((i) => !i.enviadoEm).length === 0, "nada pendente até adicionar item novo");
C.atualizarItens(c1.id, [...r.itens, { id: "b", nome: "Sacola", posCupom: true }], 9.25);
ok(C.buscarPorId(c1.id).itens.filter((i) => !i.enviadoEm).map((i) => i.id).join() === "b",
  "só o item novo fica pendente para o Grocy");
ok(C.remover(c2.id) && !C.buscarPorId(c2.id), "remove compra vazia em andamento");

console.log("\n[4] storage corrompido");
localStorage.setItem("compras:historico", "{nao é json");
ok(Array.isArray(C.listar()) && C.listar().length === 0, "histórico corrompido vira lista vazia");
localStorage.setItem("compras:supermercados", "lixo");
ok(SM.listar().length >= 7, "supermercados corrompido volta aos pré-definidos");

console.log(`\n${passou} passaram, ${falhou} falharam`);
process.exit(falhou ? 1 : 0);
