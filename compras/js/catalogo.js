/**
 * Catálogo local (IndexedDB) — produtos vindos de fontes externas.
 *
 * Guarda o que a DotCompany (ou Open Food Facts) devolveu, com a data da
 * consulta. Isso vira a "memória longa" do app: mesmo se o cache de 30 dias
 * expirar, o produto continua aqui e não gasta cota para ser achado de novo.
 *
 * Estrutura:
 *   catalogo_produtos: { gtin (PK), nome, marca, imagem, ncm, fonte, consultadoEm, atualizadoEm }
 *
 * Índices:
 *   - gtin (único, chave primária)
 *   - nome (para busca futura por prefixo)
 *   - consultadoEm (para limpeza por idade)
 *
 * No Node.js (testes) IndexedDB não existe — as funções viram no-op e
 * retornam null/array vazio. O teste em `testar-dotcompany.mjs` usa apenas
 * localStorage mockado, que continua funcionando para o cache negativo.
 */

const DB_NAME = "compras-catalogo";
const DB_VERSION = 1;
const STORE = "catalogo_produtos";

let dbPromise = null;
let indexedDBAvailable = false;

// Detecta se IndexedDB existe (navegador) vs não existe (Node.js)
try {
  indexedDBAvailable = typeof indexedDB !== "undefined" && indexedDB !== null;
} catch {
  indexedDBAvailable = false;
}

function abrirDB() {
  if (!indexedDBAvailable) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "gtin" });
        store.createIndex("nome", "nome", { unique: false });
        store.createIndex("consultadoEm", "consultadoEm", { unique: false });
        store.createIndex("fonte", "fonte", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/**
 * Salva ou atualiza um produto no catálogo local.
 * @param {Object} p - { gtin, nome, marca, imagem, ncm, fonte }
 * @returns {Promise<void>}
 */
export async function salvarProduto({ gtin, nome, marca, imagem, ncm, fonte }) {
  if (!gtin || !nome) return;
  if (!indexedDBAvailable) return;
  const db = await abrirDB();
  if (!db) return;
  const agora = new Date().toISOString();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const getReq = store.get(gtin);
    getReq.onsuccess = () => {
      const existente = getReq.result;
      const registro = {
        gtin,
        nome,
        marca: marca || null,
        imagem: imagem || null,
        ncm: ncm || null,
        fonte: fonte || "desconhecida",
        consultadoEm: existente?.consultadoEm || agora,
        atualizadoEm: agora,
      };
      const putReq = store.put(registro);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
  });
}

/**
 * Busca um produto pelo GTIN no catálogo local.
 * @param {string} gtin
 * @returns {Promise<Object|null>}
 */
export async function buscarPorGtin(gtin) {
  if (!gtin) return null;
  if (!indexedDBAvailable) return null;
  const db = await abrirDB();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(gtin);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Busca produtos por prefixo do nome (case-insensitive, simples).
 * Útil para autocomplete futuro.
 * @param {string} prefixo - mínimo 3 caracteres
 * @param {number} limite - default 20
 * @returns {Promise<Array>}
 */
export async function buscarPorNome(prefixo, limite = 20) {
  if (!prefixo || prefixo.length < 3) return [];
  if (!indexedDBAvailable) return [];
  const db = await abrirDB();
  if (!db) return [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const idx = tx.objectStore(STORE).index("nome");
    const lower = prefixo.toLowerCase();
    const resultados = [];
    const cursorReq = idx.openCursor();
    cursorReq.onsuccess = (ev) => {
      const cursor = ev.target.result;
      if (cursor && resultados.length < limite) {
        const p = cursor.value;
        if (p.nome?.toLowerCase().startsWith(lower)) {
          resultados.push(p);
        }
        cursor.continue();
      } else {
        resolve(resultados);
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
}

/**
 * Remove registros mais antigos que N dias (manutenção opcional).
 * @param {number} dias - default 180
 * @returns {Promise<number>} quantos foram removidos
 */
export async function limparAntigos(dias = 180) {
  if (!indexedDBAvailable) return 0;
  const db = await abrirDB();
  if (!db) return 0;
  const corte = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const idx = tx.objectStore(STORE).index("consultadoEm");
    let removidos = 0;
    const cursorReq = idx.openCursor(IDBKeyRange.upperBound(corte));
    cursorReq.onsuccess = (ev) => {
      const cursor = ev.target.result;
      if (cursor) {
        cursor.delete();
        removidos++;
        cursor.continue();
      } else {
        resolve(removidos);
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
}

/**
 * Conta quantos produtos têm no catálogo local.
 * @returns {Promise<number>}
 */
export async function contar() {
  if (!indexedDBAvailable) return 0;
  const db = await abrirDB();
  if (!db) return 0;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Lista todas as fontes distintas usadas.
 * @returns {Promise<Array<string>>}
 */
export async function listarFontes() {
  if (!indexedDBAvailable) return [];
  const db = await abrirDB();
  if (!db) return [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const idx = tx.objectStore(STORE).index("fonte");
    const fontes = new Set();
    const cursorReq = idx.openCursor();
    cursorReq.onsuccess = (ev) => {
      const cursor = ev.target.result;
      if (cursor) {
        fontes.add(cursor.value.fonte);
        cursor.continue();
      } else {
        resolve(Array.from(fontes).sort());
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
}