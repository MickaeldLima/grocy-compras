import { api } from "./api.js";

/** Nomes dos objetos custom no Grocy */
export const OBJ = {
  SUP_EXTRA: "app_supermercados_extra",
  HISTORICO: "app_compras_historico",
  HIST_RESUMO: "app_compras_finalizadas_resumo",
  EXT_CONSULTAS: "app_external_consultas",
};

/** Campos de cada entidade (todos text-single-line, espelho leve). */
const CAMPOS = {
  [OBJ.SUP_EXTRA]: ["app_id", "nome", "criadoEm", "sync_at"],
  [OBJ.HISTORICO]: ["app_id", "loja_id_app", "loja_nome", "inicio", "finalizadaEm", "reabertaEm", "status", "obs", "total", "itens_json", "sync_at"],
  [OBJ.HIST_RESUMO]: ["app_id", "inicio", "finalizadaEm", "loja_nome", "itens_qtd", "itens_novos", "itens_pos_cupom", "total", "sync_at"],
  [OBJ.EXT_CONSULTAS]: ["ean", "provider", "encontrado", "nome_retornado", "consultado_em", "origem", "contexto", "sync_at"],
};

let estruturasProntas = null;
/** Cria as userentities/userfields se ainda não existirem. Idempotente e 1x/sessão. */
function garantirEstruturas() {
  if (!estruturasProntas) {
    estruturasProntas = Promise.all(
      Object.entries(CAMPOS).map(([nome, campos]) => api.objetos.garantirEstrutura(nome, campos))
    ).catch((e) => {
      console.warn("[sync-grocy] garantirEstrutura:", e);
      estruturasProntas = null; // tenta de novo na próxima
    });
  }
  return estruturasProntas;
}

function nowIso() {
  return new Date().toISOString();
}

async function findByAppId(nome, appId) {
  try {
    const recs = await api.objetos.listar(nome);
    return (recs || []).find((r) => String(r.app_id) === String(appId)) || null;
  } catch (e) {
    console.warn("[sync-grocy] listar falhou:", e);
    return null;
  }
}

/** Espelha supermercado extra criado pelo app */
export async function espelharSupermercadoExtra(sm) {
  if (!sm?.id || !sm?.nome) return;
  try {
    await garantirEstruturas();
    const existente = await findByAppId(OBJ.SUP_EXTRA, sm.id);
    const payload = {
      app_id: sm.id,
      nome: sm.nome,
      criadoEm: sm.criadoEm || nowIso(),
      sync_at: nowIso(),
    };
    if (existente?.id) {
      await api.objetos.atualizar(OBJ.SUP_EXTRA, existente.id, payload);
    } else {
      await api.objetos.criar(OBJ.SUP_EXTRA, payload);
    }
  } catch (e) {
    console.warn("[sync-grocy] espelhar supermercado extra:", e);
  }
}

/** Monta resumo para compras finalizadas */
function resumoFinalizada(c) {
  const itens = c.itens || [];
  const qtd = itens.length;
  const novos = itens.filter((i) => i.produtoId && !i.enviadoEmAnterior).length; // aproximado
  const pos = itens.filter((i) => i.posCupom).length;
  return {
    app_id: c.id,
    inicio: c.inicio,
    finalizadaEm: c.finalizadaEm,
    loja_nome: c.loja_nome || null,
    itens_qtd: qtd,
    itens_novos: novos,
    itens_pos_cupom: pos,
    total: Number(c.total) || 0,
    sync_at: nowIso(),
  };
}

/** Espelha compra no histórico completo */
export async function espelharCompra(c, extras = {}) {
  if (!c?.id) return;
  try {
    await garantirEstruturas();
    const existente = await findByAppId(OBJ.HISTORICO, c.id);
    const payload = {
      app_id: c.id,
      loja_id_app: c.lojaId || null,
      loja_nome: extras.loja_nome || c.loja_nome || null,
      inicio: c.inicio,
      finalizadaEm: c.finalizadaEm || null,
      reabertaEm: c.reabertaEm || null,
      status: c.status,
      obs: c.obs || "",
      total: Number(c.total) || 0,
      itens_json: JSON.stringify(c.itens || []),
      sync_at: nowIso(),
    };
    if (existente?.id) {
      await api.objetos.atualizar(OBJ.HISTORICO, existente.id, payload);
    } else {
      await api.objetos.criar(OBJ.HISTORICO, payload);
    }

    // resumo só se finalizada
    if (c.status === "finalizada" && c.finalizadaEm) {
      const r = resumoFinalizada({ ...c, loja_nome: payload.loja_nome });
      const exr = await findByAppId(OBJ.HIST_RESUMO, c.id);
      if (exr?.id) await api.objetos.atualizar(OBJ.HIST_RESUMO, exr.id, r);
      else await api.objetos.criar(OBJ.HIST_RESUMO, r);
    }
  } catch (e) {
    console.warn("[sync-grocy] espelhar compra:", e);
  }
}

/** Registra consulta feita em API externa (só quando realmente consultou fora) */
export async function registrarConsultaExterna({ ean, provider = "dotcompany", encontrado = false, nome_retornado = "", origem = "scan", contexto = "" }) {
  if (!ean) return;
  try {
    await garantirEstruturas();
    await api.objetos.criar(OBJ.EXT_CONSULTAS, {
      ean: String(ean),
      provider,
      encontrado: Boolean(encontrado),
      nome_retornado: String(nome_retornado || ""),
      consultado_em: nowIso(),
      origem,
      contexto,
      sync_at: nowIso(),
    });
  } catch (e) {
    console.warn("[sync-grocy] registrar consulta externa:", e);
  }
}
