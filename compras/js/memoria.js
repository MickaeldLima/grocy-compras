/**
 * Memória do aparelho: o que você chamou este código de barras, e por quanto.
 *
 * Existe separada do Grocy por dois motivos que a compra de verdade impôs:
 *
 * 1) Compra abandonada não vira produto no catálogo. A pessoa digita o nome,
 *    olha o preço, desiste (ou o Chrome mata a aba no meio do corredor) e o
 *    Grocy nunca viu aquilo. Na compra seguinte ela digita tudo de novo. A
 *    memória é local e grava no momento em que o item entra na lista, não no
 *    "Finalizar" — por isso sobrevive a sessão que nunca terminou.
 *
 * 2) O Grocy não tem campo de apelido. Existe `products.description`, mas ele
 *    serve para outra coisa e enchê-lo de histórico de nomes vira lixo de
 *    catálogo.
 *
 * Quando o produto é finalmente criado no Grocy, lá sim o nome definitivo
 * passa a valer — e a memória vira só o que a API ainda não sabe.
 */

const CHAVE = "compras:memorias";
const LIMITE = 400;      // códigos guardados; acima disso, o mais antigo sai
const NOMES_MAX = 4;     // apelidos por código
const MIN_BUSCA = 2;     // letras para a sugestão por nome aparecer

/** Storage tolerante: modo privado lança, e o Node dos testes não tem localStorage. */
function storageSeguro(bruto) {
  if (bruto) return bruto;
  try {
    const t = "__memoria_probe__";
    localStorage.setItem(t, "1");
    localStorage.removeItem(t);
    return localStorage;
  } catch {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    };
  }
}

/**
 * Texto sem acento e minúsculo, para comparar "Açúcar" com "acucar".
 * A busca por nome e o catálogo não podem falhar por causa de til.
 */
export function semAcento(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const soDigitos = (s) => String(s ?? "").replace(/\D/g, "");

/**
 * Chave canônica de um registro.
 *
 * Ler e gravar precisam cair na MESMA chave, senão o item some: o scanner
 * entrega "7891000100103", mas a pessoa pode colar "789 1000 100103" no
 * campo manual. Código vira só dígito; slug de nome (hortifruti, que não tem
 * código) é reconhecido pelo prefixo "n:" e preservado como está.
 */
function canonica(chave) {
  const s = String(chave ?? "").trim();
  return s.startsWith("n:") ? s : soDigitos(s);
}

export function criarMemoria(bruto) {
  const st = storageSeguro(bruto);
  let cache = null;
  let brutoLido = null;

  /**
   * Lê do storage, mas só reinterpreta quando o texto mudou.
   *
   * A comparação com o que foi lido por último não é micro-otimização: é o que
   * impede o cache em memória de ressuscitar dados apagados. Se outra aba — ou
   * o próprio usuário, limpando os dados do site — esvaziar o armazenamento, a
   * próxima gravação escreveria o cache velho inteiro de volta, e o que foi
   * apagado reapareceria sozinho.
   */
  function ler() {
    let atual = null;
    try { atual = st.getItem(CHAVE); } catch { atual = null; }
    if (cache && atual === brutoLido) return cache;

    brutoLido = atual;
    try {
      const o = JSON.parse(atual || "{}");
      cache = o && typeof o === "object" && !Array.isArray(o) ? o : {};
    } catch {
      cache = {};
    }
    return cache;
  }

  function gravar() {
    const m = ler();
    const chaves = Object.keys(m);
    if (chaves.length > LIMITE) {
      // o mais antigo primeiro, e o corte garante que sobrem exatamente LIMITE
      chaves
        .sort((a, b) => String(m[b]?.vez ?? "").localeCompare(String(m[a]?.vez ?? "")))
        .slice(LIMITE)
        .forEach((k) => { delete m[k]; });
    }
    try {
      st.setItem(CHAVE, JSON.stringify(m));
    } catch (e) {
      console.warn("não consegui gravar a memória", e);
    }
  }

  function valido(r) {
    return r && typeof r === "object" && !Array.isArray(r);
  }

  /** Registro de um código de barras. Null se nunca foi visto neste aparelho. */
  function doCodigo(codigo) {
    const k = canonica(codigo);
    return k ? registro(k) : null;
  }

  /** Registro cru, já normalizado, para qualquer chave (código ou slug de nome). */
  function registro(k) {
    const r = ler()[k];
    if (!valido(r)) return null;
    const preco = Number(r.preco);
    return {
      codigo: k,
      nomes: Array.isArray(r.nomes) ? r.nomes.filter((n) => typeof n === "string" && n.trim()) : [],
      preco: Number.isFinite(preco) && preco > 0 ? preco : null,
      modo: typeof r.modo === "string" ? r.modo : null,
      vezes: Number(r.vezes) || 0,
      vez: r.vez ?? null,
    };
  }

  /**
   * Guarda o nome e o preço deste código.
   *
   * O nome entra na frente da lista porque é o que se mostra como sugestão.
   * Preço nunca vira null: se este item não tem preço (modo "fechado"), o
   * anterior fica, porque a referência antiga ainda vale mais que nada.
   */
  function lembrar(chave, dados = {}) {
    const k = canonica(chave);
    if (!k) return null;
    const m = ler();
    const antes = valido(m[k]) ? m[k] : {};

    let nomes = Array.isArray(antes.nomes) ? antes.nomes.filter(Boolean) : [];
    const nome = String(dados.nome ?? "").trim();
    if (nome && !nomes.some((n) => semAcento(n) === semAcento(nome))) nomes.unshift(nome);

    const precoNovo = Number(dados.preco);
    const precoAntes = Number(antes.preco);
    const registro = {
      nomes: nomes.slice(0, NOMES_MAX),
      preco: Number.isFinite(precoNovo) && precoNovo > 0
        ? precoNovo
        : Number.isFinite(precoAntes) && precoAntes > 0 ? precoAntes : null,
      modo: dados.modo ?? antes.modo ?? null,
      vezes: (Number(antes.vezes) || 0) + 1,
      vez: new Date().toISOString(),
    };

    m[k] = registro;
    gravar();
    return registro;
  }

  /**
   * Item SEM código de barras — hortifruti, açougue, padaria.
   *
   * A chave é o próprio nome normalizado. Sem isso esses produtos nunca voltariam
   * a aparecer como sugestão, porque não existe código para consultar.
   */
  function lembrarNome(nome, dados = {}) {
    const base = semAcento(nome).replace(/\s+/g, " ");
    if (!base) return null;
    return lembrar("n:" + base, { ...dados, nome: String(nome).trim() });
  }

  /**
   * Nomes já usados que combinam com o que está sendo digitado.
   *
   * Serve para o item SEM código de barras (hortifruti, padaria, açougue),
   * que é justamente onde não há barcode para consultar. Um "tom" recupera
   * "Tomate italiano" e "Tomate cereja".
   *
   * Devolve o modo junto: da última vez a banana foi comprada por peso, e
   * descobrir isso poupa a pessoa de trocar o modo de novo.
   */
  function sugerirPorNome(texto, limite = 4) {
    const alvo = semAcento(texto);
    if (alvo.length < MIN_BUSCA) return [];

    const m = ler();
    const vistos = new Set();
    const saida = [];

    for (const r of Object.values(m)) {
      if (!valido(r) || !Array.isArray(r.nomes)) continue;
      for (const n of r.nomes) {
        const k = semAcento(n);
        if (!k.includes(alvo) || vistos.has(k)) continue;
        vistos.add(k);
        saida.push({
          nome: n,
          modo: typeof r.modo === "string" ? r.modo : null,
          vezes: Number(r.vezes) || 1,
          vez: r.vez ?? null,
        });
      }
    }

    // mais usado primeiro; empate vai para o mais recente
    saida.sort((a, b) => b.vezes - a.vezes || String(b.vez).localeCompare(String(a.vez)));
    return saida.slice(0, limite);
  }

  function limpar() {
    cache = null;
    brutoLido = null;
    try { st.removeItem(CHAVE); } catch { /* nada */ }
  }

  function tamanho() {
    return Object.keys(ler()).length;
  }

  return { doCodigo, lembrar, lembrarNome, sugerirPorNome, limpar, tamanho };
}

export const memoria = criarMemoria();
