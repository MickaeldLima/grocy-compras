/**
 * Cliente da API do Grocy.
 *
 * Não manda chave nenhuma: o Caddy injeta o header GROCY-API-KEY em /api/*.
 * Se algum dia aparecer 401 aqui, o culpado é o Caddy não estar com
 * GROCY_API_KEY no ambiente — não é a PWA.
 */

import { buscarPorGtin, salvarProduto } from "./catalogo.js";

/**
 * Achata as duas formas de resposta de produto do Grocy num formato só.
 *
 * `by-barcode` embrulha em `{product: {...}}`; `stock/products/{id}` devolve a
 * linha do produto direto. Os campos de preço também mudam de lugar e de nome:
 * são `last_price`, `avg_price`, `current_price` e `oldest_price` — não existe
 * campo `average_price` em lugar nenhum.
 */
function normalizar(r) {
  if (!r) return null;
  const p = r.product ?? r;
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return {
    id: p.id ?? null,
    nome: p.name ?? "",
    descricao: p.description ?? "",
    locationId: p.location_id ?? null,
    // Barcodes: `by-barcode` põe na raiz, `products/{id}` traz dentro do objeto.
    barcodes: r.product_barcodes ?? p.product_barcodes ?? [],
    ultimoPreco: num(r.last_price ?? p.last_price),
    precoMedio: num(r.avg_price ?? p.avg_price),
    precoAtual: num(r.current_price ?? p.current_price),
    precoMaisAntigo: num(r.oldest_price ?? p.oldest_price),
  };
}

async function req(metodo, caminho, corpo) {
  const opcoes = { method: metodo, headers: {} };
  if (corpo !== undefined) {
    opcoes.headers["Content-Type"] = "application/json";
    opcoes.body = JSON.stringify(corpo);
  }

  const r = await fetch("/api" + caminho, opcoes);
  const texto = await r.text();
  let dados = null;
  if (texto) {
    try { dados = JSON.parse(texto); } catch { dados = texto; }
  }

  if (!r.ok) {
    const e = new Error(typeof dados === "string" ? dados : JSON.stringify(dados));
    e.status = r.status;
    throw e;
  }
  return dados;
}

const get = (c, p) => req("GET", c + (p && Object.keys(p).length ? "?" + new URLSearchParams(p).toString() : ""), undefined);
const post = (c, b) => req("POST", c, b);
const put = (c, b) => req("PUT", c, b);

/**
 * Host do catálogo público da DotCompany.
 *
 * Não é o mesmo da API documentada (`api.dotcompany.com.br`), que exige chave.
 * Este `erp.` é o que a página de teste grátis usa, e aceita sem chave nenhuma.
 */
const BASE_DOTCOMPANY = "https://erp.dotcompany.com.br";

/** Prefixo do cache em localStorage — só para "não encontrado" (cota de 25/dia). */
const CACHE_DOTCOMPANY = "dotcompany:";

/**
 * Cache NEGATIVO em localStorage (7 dias).
 *
 * O catálogo positivo vai para o IndexedDB (`catalogo.js`) — fica para sempre
 * e não gasta cota. O "não encontrado" precisa de cache curto em localStorage
 * para não repetir consultas de códigos que a base não tem (limpeza, hortifrúti,
 * farmácia) e queimar as 25 consultas do dia.
 */
const CACHE_NEGATIVO_MS = 7 * 24 * 60 * 60 * 1000;

function cacheNegativoLer(chave) {
  try {
    const bruto = localStorage.getItem(CACHE_DOTCOMPANY + chave);
    if (!bruto) return false;
    const { t, v } = JSON.parse(bruto);
    if (v !== null) return false; // só guarda null
    if (Date.now() - t > CACHE_NEGATIVO_MS) {
      localStorage.removeItem(CACHE_DOTCOMPANY + chave);
      return false;
    }
    return true; // "já consultou e não tem"
  } catch {
    return false;
  }
}

function cacheNegativoGravar(chave) {
  try {
    localStorage.setItem(CACHE_DOTCOMPANY + chave, JSON.stringify({ t: Date.now(), v: null }));
  } catch {
    // storage cheio: o pior que acontece é consultar de novo no dia seguinte.
  }
}


const patch = (c, b) => req("PATCH", c, b);
const del = (c) => req("DELETE", c);

/* ---- Espelho no Grocy via userentities/userfields/userobjects ---- */
const cacheIdsEntidade = new Map();

async function obterEntidadeId(nome) {
  if (cacheIdsEntidade.has(nome)) return cacheIdsEntidade.get(nome);
  const todas = await get("/objects/userentities");
  let ent = (todas || []).find((e) => e.name === nome);
  if (!ent) {
    const r = await post("/objects/userentities", {
      name: nome,
      caption: nome,
      description: "Persistência do app Compras",
      show_in_sidebar_menu: 1,
      icon_css_class: "",
    });
    ent = { id: Number(r?.created_object_id) };
  }
  cacheIdsEntidade.set(nome, Number(ent.id));
  return Number(ent.id);
}

/** Serializa valores para texto (userfield_values é tudo string). */
function paraValores(dados) {
  const out = {};
  for (const [k, v] of Object.entries(dados || {})) {
    if (v === null || v === undefined) out[k] = "";
    else if (typeof v === "boolean") out[k] = v ? "1" : "0";
    else out[k] = String(v);
  }
  return out;
}

export const api = {
  info: () => get("/system/info"),
  versaoDb: () => get("/system/db-changed-time"),

  // ---- produtos ----
  produtos: () => get("/objects/products"),
  produto: (id) => get(`/stock/products/${id}`).then(normalizar),

  /**
   * Acha um produto pelo código de barras.
   *
   * Dois detalhes do Grocy que custaram tempo para descobrir:
   *
   * 1) A resposta NÃO é o produto. É `{product: {...}, product_barcodes: [...],
   *    last_price, avg_price, ...}`. Ler `body.id` dá undefined e o app
   *    acha que o produto não existe mesmo tendo acabado de achar.
   *
   * 2) Código desconhecido devolve **400**, não 404 — `ProductDetailsByBarcode`
   *    engole a exceção e cai no `GenericErrorResponse`. Só tratar 404 estourava
   *    exceção no caso mais comum do mercado: produto fora do catálogo.
   *
   * Devolve null quando não existe. O resto já vem normalizado.
   */
  async produtoPorCodigo(codigo) {
    try {
      return normalizar(await get(`/stock/products/by-barcode/${encodeURIComponent(codigo)}`));
    } catch (e) {
      // 400 é o "não encontrado" do Grocy; 404 é o mesmo caso em outras rotas.
      if (e.status === 400 || e.status === 404) return null;
      throw e;
    }
  },

  /**
   * Consulta externa (Open Food Facts) para descobrir o nome do produto.
   *
   * O plugin do Grocy devolve `{name, __barcode, __image_url, qu_id_*}`.
   * Falhar é o caso comum: a base brasileira do Open Food Facts é esparsa,
   * então a maioria dos códigos volta vazia. Por isso nunca é erro — só
   * significa "preencha o nome à mão".
   */
  async olharExterno(codigo) {
    try {
      const r = await get(`/stock/barcodes/external-lookup/${encodeURIComponent(codigo)}`);
      if (!r || !r.name) return null;
      return { nome: r.name, imagem: r.__image_url || null };
    } catch {
      return null;
    }
  },

  /**
   * Nome do produto pelo código de barras, no catálogo da DotCompany.
   *
   * ─── Por que isto e o Open Food Facts ───
   *
   * Testado contra os dois em 06/10/2026. O Open Food Facts tem 36.665 produtos
   * brasileiros e **zero preço** — e o problema dele não é só o preço: para
   * supermercado ele quase sempre volta vazio. A DotCompany respondeu 5 de 5
   * códigos de supermercado, e a base é de 1.905.847 produtos com 15.996 marcas.
   *
   * O truque é o caminho: a API documentada (`/api/v1/catalogo/produtos/gtin/…`)
   * exige chave e custa R$ 0,04 por consulta. Mas a página pública de teste usa
   * `/api/catalogo/public/buscar` no host `erp.dotcompany.com.br`, que aceita
   * `tipo=codigo` **sem cadastro e sem chave**. É esse que o app chama.
   *
   * ─── O limite ───
   *
   * 25 consultas por dia **por IP** — e é o IP da casa, não do celular, porque
   * o tráfego passa pelo Caddy. Reseta à meia-noite. Por isso:
   *   - Positivo (achou): vai para IndexedDB (`catalogo.js`), fica para sempre.
   *   - Negativo (não achou): cache 7 dias em localStorage, para não repetir.
   *     Sem o cache negativo o app queimaria a cota do dia repetindo códigos
   *     fora da base — que é o caso comum (limpeza, hortifrúti, farmácia).
   */
  async nomePorCodigo(codigo) {
    const chave = String(codigo || "").replace(/\D/g, "");
    if (chave.length < 8) return null;

    // 1) Catálogo local (IndexedDB) — não gasta cota, não precisa de rede.
    const local = await buscarPorGtin(chave);
    if (local) return { nome: local.nome, marca: local.marca, imagem: local.imagem, ncm: local.ncm, fonte: "local" };

    // 2) Cache negativo (localStorage) — "já consultei hoje e não tem".
    if (cacheNegativoLer(chave)) return null;

    // 3) BD do Grocy — produto que já existe no estoque (espelhado no app).
    const doGrocy = await api.produtoPorCodigo(chave).catch(() => null);
    if (doGrocy?.nome) {
      await salvarProduto({ gtin: chave, nome: doGrocy.nome, fonte: "grocy" });
      return { nome: doGrocy.nome, fonte: "grocy" };
    }

    // Lista de provedores externos com cota grátis. Ordem: primeiro BD? mas já tentamos acima.
    // Aqui tentamos externos. Fácil adicionar mais: [{id:'dotcompany', fn:...}]
    const externos = [
      {
        id: "dotcompany",
        async buscar() {
          try {
            const url = `${BASE_DOTCOMPANY}/api/catalogo/public/buscar?q=${chave}&tipo=codigo`;
            const r = await fetch(url, { headers: { Accept: "application/json" } });
            const corpo = await r.json().catch(() => null);
            if (r.status === 429) return { hit: false, lim: true };
            if (corpo?.produto?.nome) {
              const registro = {
                nome: corpo.produto.nome,
                marca: corpo.produto.marca || null,
                imagem: corpo.produto.imagem_url || null,
                ncm: corpo.produto.ncm || null,
              };
              await salvarProduto({ gtin: chave, ...registro, fonte: "dotcompany" });
              return { hit: true, registro };
            }
            return { hit: false };
          } catch {
            return { hit: false };
          }
        },
      },
    ];

    for (const prov of externos) {
      const res = await prov.buscar();
      if (res.hit) {
        try {
          const { registrarConsultaExterna } = await import("./sync-grocy.js");
          registrarConsultaExterna({ ean: chave, provider: prov.id, encontrado: true, nome_retornado: res.registro.nome, origem: "lookup" }).catch(() => {});
        } catch {}
        return res.registro;
      }
      // registra negativo só se realmente consultou e não deu lim
      if (!res.lim) {
        try {
          const { registrarConsultaExterna } = await import("./sync-grocy.js");
          registrarConsultaExterna({ ean: chave, provider: prov.id, encontrado: false, nome_retornado: "", origem: "lookup" }).catch(() => {});
        } catch {}
      }
      // se lim (429), não marca negativo pra tentar outros? mas só dotcompany por enquanto
      if (res.lim) break;
    }

    cacheNegativoGravar(chave);
    return null;
  },

  /**
   * Cria produto.
   *
   * O Grocy responde `{created_object_id: "6"}` — e o id vem como **string**,
   * não número. Reenviar esse id direto em `/stock/products/{id}/add` quebra
   * com `Argument #1 ($productId) must be of type int, string given`, porque
   * o PHP tem tipagem estrita. Por isso convertemos para Number aqui.
   *
   * quId 2 = Piece, 3 = Pack (os que o Grocy cria por padrão).
   */
  async criarProduto(dados) {
    const r = await post("/objects/products", dados);
    const id = Number(r?.created_object_id);
    if (!Number.isFinite(id) || id <= 0) {
      throw new Error("criação de produto não devolveu id utilizável: " + JSON.stringify(r));
    }
    return { id };
  },
  atualizarProduto: (id, dados) => patch(`/objects/products/${id}`, dados),

  /**
   * Todos os códigos de barras ligados a produtos, numa requisição só.
   *
   * Existe para o autocomplete: sem isso, puxar o código de um produto escolhido
   * pelo nome exigiria um GET por produto. A tabela é minúscula (uma linha por
   * código cadastrado), então vale mais a pena baixar inteira do que descobrir
   * aos poucos.
   */
  barcodes: () => get("/objects/product_barcodes"),

  /**
   * Associa um código de barras a um produto.
   * Grocy guarda last_price e shopping_location_id aqui — é por essa tabela
   * que o histórico por loja se sustenta.
   */
  criarProdutoBarcode: (produtoId, codigo, lojaId) =>
    post("/objects/product_barcodes", {
      product_id: produtoId,
      barcode: codigo,
      qu_id: 2,
      amount: 1,
      shopping_location_id: lojaId ? Number(lojaId) : null,
    }),

  historicoPreco: (id) => get(`/stock/products/${id}/price-history`),

  /**
   * Lança uma compra: cria a entrada de estoque com preço e quantidade.
   * É o que alimenta o preço médio e o histórico.
   *
   * O id é convertido para Number porque o PHP do Grocy tem tipagem estrita
   * e rejeita string com `Argument #1 ($productId) must be of type int`.
   * Como `criarProduto` devolve `{created_object_id: "6"}` (string), sem
   * essa conversão a compra inteira falharia já no primeiro item.
   */
  adicionarAoEstoque: (produtoId, dados) =>
    post(`/stock/products/${Number(produtoId)}/add`, {
      best_before_date: null,
      location_id: null,
      ...dados,
    }),

  // ---- referências ----
  unidades: () => get("/objects/quantity_units"),
  lojas: () => get("/objects/shopping_locations"),

  /** Cria uma loja no Grocy. Devolve {id} numérico (o Grocy manda string). */
  criarLoja: async (nome) => {
    const r = await post("/objects/shopping_locations", { name: nome });
    const id = Number(r?.created_object_id);
    if (!Number.isFinite(id) || id <= 0) {
      throw new Error("criação de loja não devolveu id: " + JSON.stringify(r));
    }
    return { id };
  },
  locais: () => get("/objects/locations"),
  grupos: () => get("/objects/product_groups"),

  /** Criar uma location (despensa/geladeira). products.location_id é NOT NULL. */
  criarLocal: async (dados) => {
    const r = await post("/objects/locations", dados);
    const id = Number(r?.created_object_id);
    if (!Number.isFinite(id) || id <= 0) {
      throw new Error("criação de location não devolveu id: " + JSON.stringify(r));
    }
    return { id };
  },

  // ---- objetos custom (espelho no Grocy) ----
  // O Grocy não expõe entidades arbitrárias em /objects/{nome}. As entidades
  // custom do app são "user entities": userentities + userfields + userobjects,
  // e os valores ficam em userfield_values (via PUT /userfields/{entity}/{id}).
  objetos: {
    /** Cria a userentity (se faltar) e garante que os campos existam. */
    garantirEstrutura: async (nome, campos = []) => {
      const eid = await obterEntidadeId(nome);
      const definidos = await get(`/objects/userfields?query[]=entity=userentity-${nome}`);
      const tem = new Set((definidos || []).map((f) => f.name));
      for (const campo of campos) {
        const nomeCampo = typeof campo === "string" ? campo : campo.nome;
        if (tem.has(nomeCampo)) continue;
        await post("/objects/userfields", {
          entity: `userentity-${nome}`,
          name: nomeCampo,
          caption: nomeCampo,
          type: typeof campo === "object" && campo.type ? campo.type : "text-single-line",
        });
      }
      return eid;
    },

    /** Lista os objetos da entidade, com os valores dos userfields achatados. */
    listar: async (nome) => {
      const eid = await obterEntidadeId(nome);
      const rows = await get(`/objects/userobjects?query[]=userentity_id=${eid}`);
      const out = [];
      for (const r of rows || []) {
        try {
          const vals = await get(`/userfields/userentity-${nome}/${r.id}`);
          out.push({ id: r.id, userentity_id: r.userentity_id, ...(vals || {}) });
        } catch {
          out.push({ id: r.id, userentity_id: r.userentity_id });
        }
      }
      return out;
    },

    criar: async (nome, dados) => {
      const eid = await obterEntidadeId(nome);
      const r = await post("/objects/userobjects", { userentity_id: eid });
      const id = Number(r?.created_object_id);
      if (!Number.isFinite(id) || id <= 0) {
        throw new Error("criação de userobject não devolveu id: " + JSON.stringify(r));
      }
      await put(`/userfields/userentity-${nome}/${id}`, paraValores(dados));
      return { id };
    },

    atualizar: (nome, id, dados) => put(`/userfields/userentity-${nome}/${id}`, paraValores(dados)),

    excluir: (nome, id) => del(`/objects/userobjects/${id}`),
  },

  // ---- lista de compras ----
  listas: () => get("/objects/shopping_lists"),
  itensDaLista: (listaId) =>
    get(`/objects/shopping_list?shopping_list_id=${listaId}`),
  adicionarNaLista: (dados) => post("/stock/shoppinglist/add-product", dados),
  removerDaLista: (dados) => post("/stock/shoppinglist/remove-product", dados),
  limparLista: () => post("/stock/shoppinglist/clear", {}),
};
