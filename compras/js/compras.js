/**
 * Histórico de compras — várias compras persistidas em localStorage.
 *
 * Cada compra:
 *   {
 *     id,                     // uuid
 *     lojaId,                 // supermercado (id do supermercados.js, ex. "sm_assaí")
 *     obs,                    // detalhes opcionais digitados na criação
 *     inicio: ISO,            // quando o carrinho foi criado
 *     finalizadaEm: ISO|null, // null = aberta (em andamento ou reaberta)
 *     reabertaEm: ISO|null,   // última vez que foi reaberta depois do cupom
 *     itens: [...],           // itens no formato de state.novoItem()
 *     total: number,          // soma dos itens (atualizada a cada mudança)
 *     status: "andamento" | "finalizada" | "pos-cupom"
 *   }
 *
 * Itens podem ter:
 *   enviadoEm: ISO   — já entrou no estoque do Grocy (não reenviar)
 *   posCupom: true   — adicionado depois que a compra foi fechada
 *
 * Reabrir NÃO clona a compra: a mesma compra volta a ficar aberta com status
 * "pos-cupom". Ao finalizar de novo, só os itens sem `enviadoEm` vão para o
 * Grocy — senão o estoque contaria duas vezes o que já entrou.
 */

const CHAVE = "compras:historico";

function ler() {
  try {
    const bruto = localStorage.getItem(CHAVE);
    if (!bruto) return [];
    const arr = JSON.parse(bruto);
    return Array.isArray(arr) ? arr.filter((c) => c && c.id) : [];
  } catch {
    return [];
  }
}

function gravar(lista) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(lista));
  } catch (e) {
    console.warn("não salvou histórico", e);
    throw new Error("não consegui salvar no aparelho (armazenamento cheio?)");
  }
}

function novoId() {
  return (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`).toString();
}

/** Mais recentes primeiro (pela data de início). */
export function listar() {
  return ler().sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)));
}

export function buscarPorId(id) {
  return ler().find((c) => c.id === id) || null;
}

export function criar(lojaId, obs = "") {
  if (!lojaId) throw new Error("compra sem supermercado");
  const lista = ler();
  const nova = {
    id: novoId(),
    lojaId,
    obs: String(obs || "").trim(),
    inicio: new Date().toISOString(),
    finalizadaEm: null,
    reabertaEm: null,
    itens: [],
    total: 0,
    status: "andamento",
  };
  lista.unshift(nova);
  gravar(lista);
  return nova;
}

/** Aplica `fn` à compra e grava. Devolve a compra atualizada (ou null). */
function alterar(id, fn) {
  const lista = ler();
  const i = lista.findIndex((c) => c.id === id);
  if (i === -1) return null;
  lista[i] = fn(lista[i]);
  gravar(lista);
  return lista[i];
}

/** Troca a lista de itens. `total` acompanha para a tela inicial. */
export function atualizarItens(id, itens, total) {
  return alterar(id, (c) => ({
    ...c,
    itens,
    total: Number.isFinite(total) ? total : c.total,
  }));
}

/** Marca itens como já enviados ao Grocy. */
export function marcarEnviados(id, idsItens) {
  const ids = new Set(idsItens);
  const agora = new Date().toISOString();
  return alterar(id, (c) => ({
    ...c,
    itens: c.itens.map((it) => (ids.has(it.id) ? { ...it, enviadoEm: agora } : it)),
  }));
}

export function finalizar(id, total) {
  return alterar(id, (c) => ({
    ...c,
    finalizadaEm: new Date().toISOString(),
    total: Number(total) || 0,
    status: "finalizada",
  }));
}

/** Reabre uma compra finalizada para adicionar itens depois do cupom. */
export function reabrir(id) {
  return alterar(id, (c) => ({
    ...c,
    finalizadaEm: null,
    reabertaEm: new Date().toISOString(),
    status: "pos-cupom",
  }));
}

/** Remove uma compra que ainda não mandou nada ao Grocy. */
export function remover(id) {
  const lista = ler();
  const c = lista.find((x) => x.id === id);
  if (!c || c.itens.some((it) => it.enviadoEm)) return false;
  gravar(lista.filter((x) => x.id !== id));
  return true;
}
