/**
 * Testa a lógica pura do app: parsing de dinheiro no padrão brasileiro e
 * cálculo de subtotal. São as duas coisas mais fáceis de errar e as que
 * maisdegeneram em erro de centavo silencioso.
 */

const caminho = "file:///C:/Users/Mick/Documents/Projetos/grocy-compras/compras/js/";
const U = await import(caminho + "util.js");
const E = await import(caminho + "state.js");
const M = await import(caminho + "memoria.js");

let passou = 0, falhou = 0;
function eq(real, esperado, msg) {
  const okv = Object.is(real, esperado) ||
    (typeof real === "number" && typeof esperado === "number" && Math.abs(real - esperado) < 1e-9);
  if (okv) { passou++; console.log("  ok   " + msg); }
  else { falhou++; console.log(`  FALHA ${msg}\n         esperado ${esperado}, veio ${real}`); }
}

console.log("\n[1] paraNumero — dinheiro, notacao brasileira");
const casos = [
  ["12,50", 12.5, "vírgula decimal"],
  ["12.50", 12.5, "ponto decimal"],
  ["1.234,56", 1234.56, "milhar com ponto + decimal com vírgula"],
  ["1.234", 1234, "milhar com ponto (3 casas = milhar em dinheiro)"],
  ["1.250", 1250, "1.250 em dinheiro são mil e duzentos e cinquenta"],
  ["0,99", 0.99, "centavos"],
  ["R$ 21,90", 21.9, "com o símbolo de moeda"],
  ["21,90", 21.9, "espaço e vírgula"],
  ["7", 7, "inteiro"],
  ["", null, "vazio"],
  [null, null, "nulo"],
  ["abc", null, "lixo"],
];
for (const [entrada, esperado, msg] of casos) eq(U.paraNumero(entrada), esperado, `${JSON.stringify(entrada)} -> ${esperado} (${msg})`);

console.log("\n[1b] paraPeso — no balcao ninguem pesa 1250 kg");
const pesos = [
  ["1,250", 1.25, " virgula decimal"],
  ["1.250", 1.25, "ponto decimal tambem (aqui nao e milhar)"],
  ["0,750", 0.75, "tres casas"],
  ["0.75", 0.75, "ponto"],
  ["1.5kg", 1.5, "com a unidade escrita"],
  ["1,5 kg", 1.5, "com espaco e unidade"],
  ["2", 2, "inteiro"],
  ["", null, "vazio"],
  ["abc", null, "lixo"],
];
for (const [entrada, esperado, msg] of pesos) eq(U.paraPeso(entrada), esperado, `${JSON.stringify(entrada)} -> ${esperado} (${msg})`);

console.log("\n[2] arredondamento de dinheiro");
eq(U.arred2(1.005), 1.01, "1.005 arredonda pra 1.01 (o bug clássico do float)");
eq(U.arred2(0.1 + 0.2), 0.3, "0.1 + 0.2 = 0.3, não 0.30000000000000004");
eq(U.arred2(2.675), 2.68, "2.675 arredonda pra 2.68");
eq(U.arred3(1.2345), 1.235, "preço por kg com 3 casas");
eq(U.arred2(NaN), 0, "NaN não quebra a tela");

console.log("\n[3] subtotal por modo de informacao");
const item = (extra) => E.novoItem({ nome: "Teste", ...extra });
eq(E.subtotal(item({ modo: "unitario", quantidade: 3, precoUnitario: 5.5 })), 16.5, "3 un × R$ 5,50");
eq(E.subtotal(item({ modo: "unitario", quantidade: 1, precoUnitario: 12.34 })), 12.34, "1 un × R$ 12,34");
eq(E.subtotal(item({ modo: "peso", peso: 1.25, precoUnitario: 39.9 })), 49.88, "1,25 kg × R$ 39,90/kg");
eq(E.subtotal(item({ modo: "peso", peso: 0.35, precoUnitario: 10 })), 3.5, "0,35 kg × R$ 10,00/kg");
eq(E.subtotal(item({ modo: "fechado", totalFechado: 7.77 })), 7.77, "valor fechado vai direto");
eq(E.subtotal(item({ modo: "unitario", quantidade: 0, precoUnitario: 10 })), 0, "quantidade zero");
eq(E.subtotal(item({ modo: "unitario", quantidade: 2, precoUnitario: null })), 0, "preço null não vira NaN");
eq(E.subtotal(item({ modo: "fechado", totalFechado: null })), 0, "fechado null não vira NaN");

console.log("\n[4] total da sessao");
// 19,90 + 17,00 + (1,234 x 24,99 = 30,8377 -> 30,84) + 3,10 = 70,84
// Somando float cru daria 70.84000000000002.
const itens = [
  item({ modo: "unitario", quantidade: 1, precoUnitario: 19.9 }),
  item({ modo: "unitario", quantidade: 2, precoUnitario: 8.5 }),
  item({ modo: "peso", peso: 1.234, precoUnitario: 24.99 }),
  item({ modo: "fechado", totalFechado: 3.1 }),
];
eq(E.totalDaSessao(itens), 70.84, "soma de 4 itens com 3 casas no peso");
eq(E.totalDaSessao([]), 0, "sessão vazia");
// A conta de float puro dá 70.83765999999999 — prova de que o arredondamento
// por item (e não só no fim) é o que mantém o total certo.
eq(19.9 + 17 + 1.234 * 24.99 + 3.1 !== 70.84, true, "a conta crua de float erra de fato");
eq(E.totalDaSessao(itens), 70.84, "e o app não propaga esse erro");

// Soma de 0,1 em grupo: o caso que mais aparece em lista de mercado.
const centavos = Array.from({ length: 10 }, () => item({ modo: "fechado", totalFechado: 0.1 }));
eq(E.totalDaSessao(centavos), 1, "10 itens de R$ 0,10 somam R$ 1,00 (não 0,9999999)");

console.log("\n[5] desvio vs referência");
eq(E.desvioDoItem(item({ modo: "unitario", quantidade: 2, precoUnitario: 12, referencia: 10 })).dif, 4, "custou R$ 4 a mais");
eq(E.desvioDoItem(item({ modo: "unitario", quantidade: 2, precoUnitario: 8, referencia: 10 })).dif, -4, "custou R$ 4 a menos");
eq(E.desvioDoItem(item({ modo: "unitario", quantidade: 1, precoUnitario: 10, referencia: 10 })).dif, 0, "mesmo preço: desvio zero");
eq(E.desvioDoItem(item({ modo: "unitario", quantidade: 1, precoUnitario: 10, referencia: null })), null, "sem referência: sem desvio");
eq(E.desvioDoItem(item({ modo: "fechado", totalFechado: 9, referencia: 10 })), null, "valor fechado não compara com unitário");
eq(E.desvioDoItem(item({ modo: "peso", peso: 2, precoUnitario: 15, referencia: 10 })).dif, 10, "peso: 2 kg × (15-10)");
eq(E.desvioDoItem(item({ modo: "unitario", quantidade: 1, precoUnitario: 10, referencia: 0 })), null, "referência zero não divide por zero");

console.log("\n[6] modo corrompido vindo do storage");
eq(E.novoItem().modo, "unitario", "modo padrão");
eq(E.novoItem({ modo: "inexistente" }).modo, "inexistente", "novoItem respeita o que vier (carregar() saneia)");

console.log("\n[7] porProduto — agrupamento para o historico");
const agrupados = E.porProduto([
  item({ nome: "Leite", produtoId: 5, modo: "unitario", quantidade: 2, precoUnitario: 5.49 }),
  item({ nome: "Leite", produtoId: 5, modo: "unitario", quantidade: 3, precoUnitario: 5.99 }),
  item({ nome: "Peixe", produtoId: 6, modo: "peso", peso: 0.5, precoUnitario: 39.9 }),
  item({ nome: "Peixe", produtoId: 6, modo: "peso", peso: 0.25, precoUnitario: 39.9 }),
]);
eq(agrupados.length, 2, "dois produtos viram dois grupos");
const leite = agrupados.find(a => a.nome === "Leite");
// 2 x 5,49 = 10,98 e 3 x 5,99 = 17,97 -> 28,95
eq(leite.quantidadeTotal, 5, "5 unidades de leite no total");
eq(leite.totalGasto, 28.95, "R$ 28,95 no leite");
eq(leite.precos.join(","), "5.49,5.99", "guarda os dois preços (preço mudou no meio da compra)");
eq(leite.precoMedioReal, 5.79, "preço médio real da compra (28,95 / 5)");
const peixe = agrupados.find(a => a.nome === "Peixe");
eq(peixe.quantidadeTotal, 0.75, "0,75 kg de peixe");
eq(peixe.totalGasto, 29.93, "R$ 29,93 no peixe");
eq(peixe.unidades, "kg", "unidade marcada como kg");

// Item sem produtoId agrupa pelo código, senão cada linha vira um grupo.
const semId = E.porProduto([
  item({ nome: "Avulso", codigo: "7891000000001", modo: "fechado", totalFechado: 10 }),
  item({ nome: "Avulso", codigo: "7891000000001", modo: "fechado", totalFechado: 12 }),
]);
eq(semId.length, 1, "mesmo código sem produtoId ainda agrupa junto");
eq(semId[0].totalGasto, 22, "R$ 10 + R$ 12");

console.log("\n[8] memoria local — o que voce ja chamou deste codigo");
const mem = M.criarMemoria();   // storage separado: os testes nao tocam o aparelho
mem.limpar();

eq(mem.doCodigo("7891000100103"), null, "codigo nunca visto nao devolve registro");
eq(M.semAcento("Açúcar"), "acucar", "acento nao pode quebrar a busca por nome");

mem.lembrar("7891000100103", { nome: "Leite Italac integral 1L", preco: 6.49, modo: "unitario" });
const regLeite = mem.doCodigo("7891000100103");
eq(regLeite.nomes[0], "Leite Italac integral 1L", "guarda o nome usado");
eq(regLeite.preco, 6.49, "guarda o preco");
eq(regLeite.vezes, 1, "conta uma vez");

// o mesmo codigo chamado de outro jeito entra como apelido, sem duplicar
mem.lembrar("7891000100103", { nome: "leite italac INTEGRAL 1l", preco: 7.19, modo: "unitario" });
const regLeite2 = mem.doCodigo("7891000100103");
eq(regLeite2.nomes.length, 1, "apelido igual com caixa diferente nao vira entrada nova");
eq(regLeite2.preco, 7.19, "preço mais recente vence");
eq(regLeite2.vezes, 2, "conta de novo");

mem.lembrar("7891000100103", { nome: "Leite Italac 1L", preco: 6.99, modo: "unitario" });
eq(mem.doCodigo("7891000100103").nomes.length, 2, "apelido diferente entra na lista");
eq(mem.doCodigo("7891000100103").nomes[0], "Leite Italac 1L", "o mais recente fica na frente");

// código só com dígitos: o app manda o que leu, às vezes com espaço ou traço
mem.lembrar("789 1000-100103", { nome: "Leite X", preco: 5 });
eq(mem.doCodigo("7891000100103").nomes.includes("Leite X"), true, "separador no código é ignorado");

// modo "fechado" não tem preço unitário: a referência antiga não pode virar null
mem.lembrar("7895550001114", { nome: "Peça de açougue", preco: 32.5, modo: "unitario" });
mem.lembrar("7895550001114", { nome: "Peça de açougue", modo: "fechado" });
eq(mem.doCodigo("7895550001114").preco, 32.5, "item sem preço não apaga a referência antiga");

// item sem código de barras: a chave é o próprio nome
mem.lembrarNome("Tomate italiano", { modo: "peso" });
eq(mem.sugerirPorNome("toma").map(s => s.nome).includes("Tomate italiano"), true, "hortifruti volta pela busca por nome");
eq(mem.sugerirPorNome("tomate ita")[0].nome, "Tomate italiano", "busca por nome ignora acento e caixa");
eq(mem.sugerirPorNome("tomate ita")[0].modo, "peso", "a sugestão carrega o modo da última compra");
eq(mem.sugerirPorNome("xyz").length, 0, "palavra sem correspondência não inventa sugestão");
eq(mem.sugerirPorNome("a").length, 0, "menos de 2 letras não dispara busca");

// item de horta não pode aparecer na lista quando o que combina é outro
eq(mem.sugerirPorNome("leite").map(s => s.nome).includes("Tomate italiano"), false, "sugestão é filtrada pelo que combina");

// mais usado primeiro
mem.limpar();
mem.lembrarNome("Banana prata", { modo: "peso" });
mem.lembrarNome("Banana nanica", { modo: "peso" });
mem.lembrarNome("Banana prata", { modo: "peso" });
eq(mem.sugerirPorNome("ban")[0].nome, "Banana prata", "o mais comprado vem antes");
eq(mem.sugerirPorNome("ban").length, 2, "as duas bananas, sem repetir a mais comprada");

// limite: nunca mais de 4 apelidos por código
mem.limpar();
for (const n of ["A", "B", "C", "D", "E", "F"]) mem.lembrar("7891234567895", { nome: n + "某某", preco: 1 });
eq(mem.doCodigo("7891234567895").nomes.length, 4, "no máximo 4 apelidos por código");

console.log("\n[9] memoria sobrevive a 'abrir o app de novo'");
// nova instância sobre o mesmo storage = o que acontece quando o Chrome mata a aba
const storageFalso = (() => { const m = new Map(); return {
  getItem: (k) => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => m.set(k, String(v)),
  removeItem: (k) => m.delete(k) }; })();
M.criarMemoria(storageFalso).lembrar("7899999999999", { nome: "Café Melitta 500g", preco: 18.9 });
const outraVez = M.criarMemoria(storageFalso);
eq(outraVez.doCodigo("7899999999999").nomes[0], "Café Melitta 500g", "o nome reaparece na sessão seguinte");
eq(outraVez.doCodigo("7899999999999").preco, 18.9, "e o preço junto");

// storage corrompido não pode derrubar o app
const storageLixo = { getItem: () => "{isto não é json", setItem: () => {}, removeItem: () => {} };
eq(M.criarMemoria(storageLixo).doCodigo("7891000100103"), null, "storage corrompido vira memória vazia, não exceção");
eq(M.criarMemoria(storageLixo).lembrar("7891000100103", { nome: "X", preco: 1 }).nomes[0], "X",
  "e ainda dá para gravar em cima do lixo");

console.log("\n[10] cache nao ressuscita o que foi apagado fora do app");
const store = (() => { const m = new Map(); return {
  getItem: (k) => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => m.set(k, String(v)),
  removeItem: (k) => m.delete(k) }; })();
const viva = M.criarMemoria(store);
viva.lembrar("7891000100103", { nome: "Fantasma", preco: 3 });
eq(viva.doCodigo("7891000100103").nomes[0], "Fantasma", "gravou");
// simula o usuário limpando os dados do site (ou outra aba apagando)
store.removeItem("compras:memorias");
eq(viva.doCodigo("7891000100103"), null, "apagado por fora some na leitura");
viva.lembrar("7895550001114", { nome: "Novo", preco: 1 });
eq(Object.keys(JSON.parse(store.getItem("compras:memorias"))).join(","), "7895550001114",
  "o registro apagado não volta na próxima gravação");

console.log(`\n${passou} passaram, ${falhou} falharam`);
process.exit(falhou ? 1 : 0);