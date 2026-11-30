/**
 * Utilidades de número e moeda no padrão brasileiro.
 *
 * Aqui mora o detalhe que mais quebra app de compras: o usuário digita
 * "1.234,56" ou "12,50" ou "12.50" e a gente precisa entender os três.
 */

/** Aceita "1.234,56", "1.234,567", "12,50", "12.50", "1234" → number. */
export function paraNumero(txt) {
  if (txt === null || txt === undefined) return null;
  let s = String(txt).trim().replace(/[R$\s ]/g, "");
  if (!s) return null;

  const temPonto = s.includes(".");
  const temVirgula = s.includes(",");

  if (temPonto && temVirgula) {
    // "1.234,56" -> ponto é milhar, vírgula é decimal
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (temVirgula) {
    // vírgula é decimal
    s = s.replace(",", ".");
  } else if (temPonto) {
    // "1.234" é ambíguo: milhar (1.234 = mil duzentos e trinta e quatro)
    // ou decimal (1.234 kg). Em dinheiro a leitura brasileira é milhar, e
    // quem precisa de peso usa `paraPeso`, que não tem essa ambiguidade.
    const partes = s.split(".");
    if (partes.length === 2 && partes[1].length === 3) {
      s = s.replace(".", "");
    }
  }

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Arredonda para 2 casas evitando o clássico erro de float (1.005 → 1.01). */
export function arred2(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** 3 casas, para preço por kg. */
export function arred3(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

/**
 * Peso em kg. Separador decimal pode ser vírgula OU ponto.
 *
 * Existe separada de propósito: em `paraNumero`, "1.250" significa mil e
 * vinte e cinco (notação brasileira), mas nobody weighs 1250 kg of anything.
 * No balcão da padaria, "1.250" é um kilo e meio.
 */
export function paraPeso(txt) {
  if (txt === null || txt === undefined) return null;
  const s = String(txt).trim().replace(/\s|kg/gi, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const fmtMoeda = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const fmtNum = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

/** 12.5 → "R$ 12,50" */
export function moeda(n) {
  return fmtMoeda.format(Number.isFinite(n) ? n : 0);
}

/** 1.25 → "1,25" */
export function numero(n) {
  if (!Number.isFinite(n)) return "";
  return fmtNum.format(n);
}

/**
 * Formata quantidade respeitando o modo:
 * unidades mostra inteiro, peso mostra 3 casas.
 */
export function quantidade(n, modo) {
  if (!Number.isFinite(n)) return "0";
  return modo === "peso" ? arred3(n).toFixed(3).replace(".", ",") : String(Math.round(n));
}

export function hojeBR() {
  return new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
  });
}

/** "2026-10-05" no formato que o Grocy espera. */
export function dataGrocy(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
