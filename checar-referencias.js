/**
 * Acha chamadas a funções que não existem.
 *
 * Nasceu de um bug real: `ligarEventos()` chamava `voltarLista`, que nunca foi
 * criada (a edição que a criava falhou). `node --check` só olha sintaxe, então
 * a verificação passava inteira — e no navegador o ReferenceError parava o
 * `ligarEventos` no meio: nenhum botão depois daquela linha funcionava.
 *
 * Não é um analisador de escopo completo: confere se todo nome chamado como
 * `nome(` aparece declarado em algum lugar do arquivo (function, const/let/var,
 * import, parâmetro) ou é um global conhecido. Pega o caso que importa:
 * função apagada/renomeada/nunca escrita.
 *
 * Uso: node checar-referencias.js arquivo.js [...]
 *      (sai com código 1 e lista os nomes quando acha algum)
 */

const fs = require("fs");

const GLOBAIS = new Set(`
  if for while switch catch function return typeof await async new super import
  Number String Boolean Array Object JSON Math Date Promise Set Map WeakMap Error
  TypeError RegExp Symbol Intl BigInt parseInt parseFloat isNaN isFinite encodeURIComponent
  decodeURIComponent fetch setTimeout clearTimeout setInterval clearInterval
  requestAnimationFrame cancelAnimationFrame queueMicrotask structuredClone confirm alert prompt atob btoa
  URL URLSearchParams AbortController Blob File FileReader FormData Headers Request Response
  Image TextEncoder TextDecoder IntersectionObserver ResizeObserver MutationObserver
  BarcodeDetector Html5Qrcode console caches self importScripts require
  DOMParser XMLSerializer DOMException crypto performance encodeURI
`.split(/\s+/).filter(Boolean));

function semComentariosEStrings(src) {
  // Remove comentários e o conteúdo de strings simples, mas mantém o que está
  // dentro de ${...} nos template literals (lá dentro há chamadas reais).
  let out = "";
  let i = 0;
  const pilha = []; // contexto de template: profundidade de chaves
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") { i = src.indexOf("*/", i + 2); i = i < 0 ? src.length : i + 2; continue; }
    if (c === '"' || c === "'") {
      const q = c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; }
      i++; out += '""'; continue;
    }
    if (c === "`") {
      i++;
      while (i < src.length && src[i] !== "`") {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === "$" && src[i + 1] === "{") {
          // copia a expressão interna, contando chaves
          let prof = 1; i += 2; let expr = "";
          while (i < src.length && prof > 0) {
            if (src[i] === "{") prof++;
            else if (src[i] === "}") { prof--; if (!prof) break; }
            expr += src[i]; i++;
          }
          out += " " + semComentariosEStrings(expr) + " ";
        }
        i++;
      }
      i++; out += '""'; continue;
    }
    out += c; i++;
  }
  void pilha;
  return out;
}

function checar(arquivo) {
  const src = semComentariosEStrings(fs.readFileSync(arquivo, "utf8"));
  const chamados = new Set();
  for (const m of src.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) chamados.add(m[1]);
  // Função passada como handler, sem parênteses — foi exatamente o caso do
  // `addEventListener("click", voltarLista)` que quebrou o app.
  for (const m of src.matchAll(/addEventListener\(\s*""\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/g)) chamados.add(m[1]);

  const faltando = [];
  for (const nome of chamados) {
    if (GLOBAIS.has(nome)) continue;
    // \b não funciona com "$" (não é caractere de palavra): bordas explícitas
    const n = `(?<![\\w$])${nome.replace(/\$/g, "\\$")}(?![\\w$])`;
    const declarado = new RegExp(
      `function\\s*\\*?\\s+${n}` +                          // function nome
      `|\\b(?:const|let|var|class)\\s+${n}` +              // const nome
      `|\\b(?:const|let|var)\\s*[{[][^=;]*${n}[^=;]*[}\\]]\\s*=` + // desestruturação
      `|\\bimport\\s*\\{[^}]*${n}[^}]*\\}` +               // import { nome }
      `|\\bimport\\s+${n}|\\bas\\s+${n}` +                 // import nome / as nome
      `|\\(\\s*(?:[\\w$]+\\s*,\\s*)*${n}\\s*[,)=]` +        // parâmetro (… nome)
      `|${n}\\s*=>` +                                      // nome => …
      `|^\\s*(?:async\\s+)?${n}\\s*\\([^)]*\\)\\s*\\{`,   // método curto { nome() {} }
      "m"
    ).test(src);
    if (!declarado) faltando.push(nome);
  }
  return faltando;
}

module.exports = { checar };

if (require.main === module) {
  let erro = false;
  for (const arq of process.argv.slice(2)) {
    const f = checar(arq);
    if (f.length) { erro = true; console.log(`${arq}: chama mas não declara → ${f.join(", ")}`); }
  }
  process.exit(erro ? 1 : 0);
}
