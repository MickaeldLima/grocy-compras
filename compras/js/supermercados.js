/**
 * Cadastro de supermercados — pré-definidos + criados pelo usuário.
 *
 * localStorage:
 *   `compras:supermercados`         → criados pelo usuário [{id, nome, criadoEm}]
 *   `compras:supermercados:ocultos` → ids removidos da lista (inclusive pré-definidos)
 *
 * Os pré-definidos vivem no código, não no storage: assim uma rede nova
 * adicionada aqui aparece para todo mundo, e "remover" uma rede só a esconde.
 * Esconder em vez de apagar mantém o nome nas compras antigas que a usaram.
 *
 * O `id` é local ao app. No Grocy a loja vira um `shopping_location`
 * resolvido pelo nome na hora de finalizar (ver app.js → lojaGrocy).
 */

const CHAVE = "compras:supermercados";
const CHAVE_OCULTOS = "compras:supermercados:ocultos";

/** Grandes redes (com presença no Nordeste). IDs fixos — não mudar. */
export const PRE_DEFINIDOS = [
  { id: "sm_atacadao", nome: "Atacadão" },
  { id: "sm_assaí", nome: "Assaí" },
  { id: "sm_carrefour", nome: "Carrefour" },
  { id: "sm_pao_acucar", nome: "Pão de Açúcar" },
  { id: "sm_extra", nome: "Extra" },
  { id: "sm_mateus", nome: "Mateus" },
  { id: "sm_makro", nome: "Makro" },
  { id: "sm_minas", nome: "Supermercados Minas" },
];

function lerJSON(chave) {
  try {
    const v = JSON.parse(localStorage.getItem(chave) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function gravarJSON(chave, valor) {
  localStorage.setItem(chave, JSON.stringify(valor));
}

/** Criados pelo usuário (ignora restos do formato antigo, que guardava os pré-definidos). */
function proprios() {
  const fixos = new Set(PRE_DEFINIDOS.map((p) => p.id).concat("sm_outro"));
  return lerJSON(CHAVE)
    .filter((s) => s && s.id && s.nome && !fixos.has(s.id))
    .map((s) => ({ id: s.id, nome: String(s.nome).trim(), criadoEm: s.criadoEm || null }));
}

function ocultos() {
  return new Set(lerJSON(CHAVE_OCULTOS));
}

function chaveNome(nome) {
  return String(nome || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

/** Todos que já existiram (para mostrar o nome em compras antigas). */
function todos() {
  return [...PRE_DEFINIDOS, ...proprios()];
}

/** Os que aparecem para escolher na "Nova compra". */
export function listar() {
  const esc = ocultos();
  return todos().filter((s) => !esc.has(s.id));
}

export function buscarPorId(id) {
  return todos().find((s) => s.id === id) || null;
}

/** Cria (ou reaproveita, se o nome já existe) e garante que fique visível. */
export function criar(nome) {
  const limpo = String(nome || "").trim();
  if (!limpo) throw new Error("nome do supermercado vazio");

  const existente = todos().find((s) => chaveNome(s.nome) === chaveNome(limpo));
  if (existente) {
    mostrar(existente.id);
    return existente;
  }

  const slug = chaveNome(limpo).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const novo = { id: `sm_u_${slug}_${Date.now().toString(36)}`, nome: limpo, criadoEm: new Date().toISOString() };
  gravarJSON(CHAVE, [...proprios(), novo]);

  (async () => {
    try {
      const { api } = await import("./api.js");
      const sync = await import("./sync-grocy.js");
      let existeLoja = false;
      try {
        const lojas = await api.lojas();
        existeLoja = Array.isArray(lojas) && lojas.some((l) => chaveNome(l.name) === chaveNome(novo.nome));
      } catch {}
      if (!existeLoja) {
        try { await api.criarLoja(novo.nome); } catch (e) { console.warn("[supermercados] criarLoja:", e); }
      }
      sync.espelharSupermercadoExtra(novo).catch(() => {});
    } catch (e) {
      console.warn("[supermercados] sync grocy:", e);
    }
  })();
  return novo;
}

/** Tira da lista de escolha. Compras antigas continuam mostrando o nome. */
export function remover(id) {
  if (!buscarPorId(id)) return false;
  const esc = ocultos();
  esc.add(id);
  gravarJSON(CHAVE_OCULTOS, [...esc]);
  return true;
}

function mostrar(id) {
  const esc = ocultos();
  if (esc.delete(id)) gravarJSON(CHAVE_OCULTOS, [...esc]);
}
