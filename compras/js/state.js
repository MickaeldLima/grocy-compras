/**
 * Estado da sessão de compra (carrinho ativo).
 *
 * A sessão SÓ existe depois que o usuário cria um carrinho ("Nova compra")
 * e escolhe o supermercado. Antes disso, `obter()` retorna `null`.
 *
 * Vive em localStorage porque a compra acontece no corredor, e uma PWA que
 * perde a lista quando o Chrome mata a aba no meio da compra é inútil.
 * Só vira definitivo no Grocy quando o usuário toca em "Finalizar".
 */

import { arred2, arred3 } from "./util.js";

const CHAVE = "compras:sessao";
const MODOS = ["unitario", "peso", "fechado"];

export function novoItem(extra = {}) {
  return {
    id: (crypto.randomUUID?.() || String(Date.now() + Math.random())).toString(),
    nome: "",
    codigo: "",
    imagem: null,      // url do Open Food Facts, só para confirmar o produto
    modo: "unitario",
    quantidade: 1,
    peso: 0,
    precoUnitario: null,
    totalFechado: null,
    produtoId: null,
    referencia: null,   // preço médio/last price do Grocy, só para mostrar
    referenciaOrigem: null, // "grocy" | "lembranca" — de onde veio a referência
    codigoPendente: false,  // código de barras que ainda não foi ligado ao produto
    precoRegistrado: null, // preço que o caixa realmente cobrou (vem do cupom)
    origem: "manual",   // "scan" | "manual" | "cupom"
    status: null,       // null | "divergente" | "sem-cupom"
    obs: "",
    ...extra,
  };
}

/** Cria uma NOVA sessão (carrinho) já com o supermercado escolhido. */
export function criarSessao(lojaId) {
  const s = {
    id: (crypto.randomUUID?.() || String(Date.now())).toString(),
    inicio: new Date().toISOString(),
    lojaId,
    itens: [],
    finalizadaEm: null,
  };
  gravar(s);
  return s;
}

/** Retorna a sessão atual ou null se não houver carrinho ativo. */
export function obter() {
  try {
    const bruto = localStorage.getItem(CHAVE);
    if (!bruto) return null;
    const s = JSON.parse(bruto);
    if (!Array.isArray(s.itens)) return null;
    // Defende contra dado antigo/corrupto vindo do storage.
    return {
      ...s,
      itens: s.itens
        .filter((i) => i && typeof i === "object")
        .map((i) => ({ ...novoItem(), ...i, modo: MODOS.includes(i.modo) ? i.modo : "unitario" })),
    };
  } catch {
    return null;
  }
}

/** Verifica se há um carrinho ativo (não finalizado). */
export function temCarrinhoAtivo() {
  const s = obter();
  return s && !s.finalizadaEm && s.lojaId;
}

/** Subtotal do item conforme o modo de informacao escolhido. */
export function subtotal(item) {
  if (item.modo === "fechado") return arred2(Number(item.totalFechado) || 0);
  const q = item.modo === "peso" ? Number(item.peso) || 0 : Number(item.quantidade) || 0;
  const p = Number(item.precoUnitario) || 0;
  return arred2(q * p);
}

export function totalDaSessao(itens) {
  return arred2(itens.reduce((s, i) => s + subtotal(i), 0));
}

/** Quanto este item custou em relação à referência (Grocy / sua média). */
export function desvioDoItem(item) {
  const st = subtotal(item);
  const ref = Number(item.referencia);
  if (!Number.isFinite(ref) || ref <= 0 || item.modo === "fechado") return null;
  const esperado = arred2(ref * (item.modo === "peso" ? Number(item.peso) || 0 : Number(item.quantidade) || 0));
  if (esperado <= 0) return null;
  const dif = arred2(st - esperado);
  return { esperado, dif, pct: (dif / esperado) * 100 };
}

// ---------------- persistência ----------------

function gravar(sessao) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(sessao));
  } catch (e) {
    console.warn("não consegui gravar a sessão", e);
  }
}

export function definirItens(itens) {
  const s = obter();
  if (!s) return;
  gravar({ ...s, itens });
}

export function adicionarItem(item) {
  const s = obter();
  if (!s) return item;
  gravar({ ...s, itens: [...s.itens, item] });
  return item;
}

export function atualizarItem(id, mudancas) {
  const s = obter();
  if (!s) return;
  gravar({ ...s, itens: s.itens.map((i) => (i.id === id ? { ...i, ...mudancas } : i)) });
}

export function removerItem(id) {
  const s = obter();
  if (!s) return;
  gravar({ ...s, itens: s.itens.filter((i) => i.id !== id) });
}

export function definirLoja(lojaId) {
  const s = obter();
  if (!s) return;
  gravar({ ...s, lojaId });
}

/** Finaliza a sessão atual — marca data/hora e limpa para a próxima compra. */
export function finalizarSessao() {
  const s = obter();
  if (!s) return;
  gravar({ ...s, finalizadaEm: new Date().toISOString() });
}

/** Recomeça: apaga a sessão finalizada e cria uma nova vazia (sem lojaId). */
export function recomecar() {
  const s = obter();
  const lojaId = s?.lojaId ?? null; // mantém o último supermercado como sugestão
  const nova = {
    id: (crypto.randomUUID?.() || String(Date.now())).toString(),
    inicio: new Date().toISOString(),
    lojaId: null, // intencional: volta a pedir o supermercado na próxima
    itens: [],
    finalizadaEm: null,
  };
  gravar(nova);
  return nova;
}

/**
 * Resumo por produto, para a tela de histórico.
 *
 * Agrupa por produto somando quantidade e subtotal, e guarda os preços
 * unitários distintos — é daqui que sai a comparação entre duas compras.
 */
export function porProduto(itens) {
  const mapa = new Map();
  for (const i of itens) {
    const chave = i.produtoId ?? `cod:${i.codigo || i.nome}`;
    if (!mapa.has(chave)) {
      mapa.set(chave, {
        chave,
        produtoId: i.produtoId ?? null,
        nome: i.nome || "Sem nome",
        codigo: i.codigo || "",
        imagem: i.imagem ?? null,
        quantidadeTotal: 0,
        totalGasto: 0,
        precos: [],
        unidades: new Set(),
      });
    }
    const acc = mapa.get(chave);
    acc.totalGasto = arred2(acc.totalGasto + subtotal(i));
    if (i.modo === "peso") {
      acc.quantidadeTotal += Number(i.peso) || 0;
      acc.unidades.add("kg");
      acc.precos.push(arred3(i.precoUnitario));
    } else {
      acc.quantidadeTotal += Number(i.quantidade) || 0;
      acc.unidades.add("un");
      acc.precos.push(arred2(i.precoUnitario ?? i.totalFechado ?? 0));
    }
  }
  return Array.from(mapa.values()).map((a) => ({
    ...a,
    quantidadeTotal: arred3(a.quantidadeTotal),
    totalGasto: arred2(a.totalGasto),
    precos: Array.from(new Set(a.precos)).filter((p) => p > 0),
    unidades: Array.from(a.unidades).join("/"),
    // Preço médio real da compra: quanto saiu ao todo, por unidade.
    precoMedioReal:
      a.quantidadeTotal > 0 ? arred3(a.totalGasto / a.quantidadeTotal) : 0,
  }));
}
