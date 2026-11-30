/**
 * NFC-e pelo QR Code.
 *
 * ─── Por que o QR e não o OCR ───
 *
 * A NFC-e impressa tem um QR Code com a URL da consulta da SEFAZ:
 *
 *   https://www.fazenda.pr.gov.br/nfce/qrcode?p=<chave>|<versão>|<tpAmb>|<cIdToken>&n=<nNF>&v=<vNF>
 *
 * Ela devolve o XML da nota, com `cProd` (o mesmo código de barras que você
 * escaneou na prateleira), `vUnCom` (preço), `qCom` (quantidade) e `vProd`
 * (total da linha). Isso é o cupom **exato**, lido pela fonte — sem OCR, sem
 * chute. O parser de texto (`cupom.js`) continua valendo para quem colar o
 * cupom digitado, mas o caminho principal é este.
 *
 * ─── Por que passa pelo Caddy ───
 *
 * A SEFAZ não manda cabeçalho de CORS. Um `fetch` direto da PWA morre com
 * "TypeError: Failed to fetch" antes de sair do navegador — testado. O Caddy
 * faz de intermediário em `/nfce?u=…` (ver Caddyfile), que é a mesma origem do
 * app e por isso não esbarra em CORS. O destino vem na própria query porque a
 * URL de consulta muda por estado; o Caddy só aceita host `*.gov.br`.
 */

import { nomeComparavel } from "./cupom.js";
import { arred2 } from "./util.js";

/** A chave de acesso da nota: 44 dígitos. É o que identifica a nota, e a
 *  única coisa que o QR precisa conter para valer alguma coisa. */
export function extraiChave(texto) {
  const t = String(texto || "");
  // Só fora de outro número: `p=...4124...15|2` começa a chave logo depois do
  // `=`, e um CNPJ de 14 dígitos no meio da query não deve ser confundido.
  const m = t.match(/(?:^|[^0-9])(\d{44})(?:[^0-9]|$)/);
  return m ? m[1] : null;
}

/**
 * O texto lido é uma URL de consulta de nota?
 *
 * O critério é o que o padrão garante e o que sobrevive à variação por estado:
 *
 *   • é uma URL (http/https);
 *   • o host é da SEFAZ (`*.gov.br`);
 *   • carrega uma chave de acesso de 44 dígitos.
 *
 * Exigir o caminho `/qrcode` foi o primeiro critério e estava errado: ele
 * funciona para a nota que motivou o teste e rejeita a nota real, porque cada
 * estado publica a consulta num caminho próprio e alguns nem mantêm `/qrcode`.
 * A chave é o que faz a nota ser esta nota, e ela está em qualquer formato.
 */
export function ehUrlQrNfce(texto) {
  const t = String(texto || "").trim();
  if (!/^https?:\/\//i.test(t)) return false;
  const host = t.replace(/^https?:\/\//i, "").split("/")[0].split("?")[0];
  if (!/^[a-z0-9.-]+\.gov\.br$/i.test(host)) return false;
  return Boolean(extraiChave(t));
}

/**
 * URL da SEFAZ → caminho local do proxy (`/nfce/<host>/<caminho>?<query>`).
 *
 * O host vira prefixo de caminho e o resto da URL segue como caminho e query
 * de verdade, sem passar por parâmetro nenhum. As duas alternativas não
 * funcionam com o Caddy, e por motivos que só aparecem em produção:
 *
 *   • `?u=<url inteira>`: o `reverse_proxy` lê a query do destino como parte
 *     do endereço e falha com `dial https:: unknown network https:`;
 *   • `?h=…&p=…`: o Caddy decodifica `%3F`/`%3D`/`%26` ao montar o URI e
 *     reparte o valor de `p` entre caminho e query, truncando o destino.
 *
 * Devolve o caminho já pronto para o `fetch` — o `|` do parâmetro `p` (que
 * separa os campos da chave) vai percent-codificado, e o Caddy devolve
 * `%7C` intacto para a SEFAZ.
 */
export function caminhoProxy(texto) {
  if (!ehUrlQrNfce(texto)) return null;
  let u;
  try {
    u = new URL(String(texto).trim());
  } catch {
    return null;
  }
  return caminhoDoProxy(u.host, u);
}

/**
 * Monta `/nfce/<host><caminho>?<query>` a partir de uma URL já analisada.
 *
 * **Aqui não pode passar `encodeURI`.** `URL` devolve caminho e query *já*
 * percent-codificados, e `encodeURI` escapa o `%` — `%7C` (o `|` que separa os
 * campos da chave) virava `%257C`. A SEFAZ decodifica uma vez só, recebia
 * `%7C` como texto em vez do separador, montava a página com a chave errada e
 * respondia `alert('Código de verificação inválido.')` para qualquer código
 * digitado. Era esse o motivo de o código nunca passar — não era o código
 * expirado nem a sessão perdida.
 *
 * O único caractere que ainda precisa de codificação é o `|`, que `URL` deixa
 * solto (verificado: `new URL('http://h/x?p=a|b').search` → `?p=a|b`).
 */
function caminhoDoProxy(host, url) {
  return "/nfce/" + encodeURIComponent(host)
    + url.pathname + url.search.replace(/\|/g, "%7C");
}

/* ─── redirects dentro do proxy ─── */

const PREFIXO_NFCE = /^\/nfce\/([^/?#]+)/;

/** `/nfce/<host>/caminho?query` → `https://<host>/caminho?query`. */
function caminhoParaUrl(caminho) {
  const m = String(caminho).match(PREFIXO_NFCE);
  if (!m) return null;
  return "https://" + m[1] + (caminho.slice(m[0].length) || "/");
}

/**
 * Busca no SEFAZ, refazendo o caminho quando um redirect escapa do proxy.
 *
 * A SEFAZ responde com caminho **absoluto** (`Location: /portalDFE/NFCe/…`).
 * Seguindo isso, o navegador sai do prefixo `/nfce/<host>` e a página
 * seguinte cai no painel do Grocy — era o que dava "a página não tem
 * formulário" e a imagem quebrada.
 *
 * A saída é notar **para onde** o navegador caiu (`response.url`) e refazer a
 * mesma endereço com o prefixo de volta. Não usa `redirect: "manual"` porque
 * ele não é confiável para ler o `Location` em navegador de verdade — e o
 * caminho de arrival é informação que o navegador dá de qualquer jeito.
 *
 * O POST tem o mesmo cuidado: sem isso a resposta do formulário nunca chega.
 */
async function buscarNoSevaz(caminho, opcoes = {}) {
  let atual = caminho;
  const vistas = new Set();

  for (let i = 0; i < 6; i++) {
    if (vistas.has(atual)) return { ok: false, motivo: "a consulta entrou em laço de redirect" };
    vistas.add(atual);

    const r = await fetch(atual, { credentials: "same-origin", ...opcoes });
    const chegada = new URL(r.url);

    // Chegou fora do prefixo: foi um redirect absoluto da SEFAZ. Refaz com o
    // host certo e tenta de novo.
    if (!chegada.pathname.startsWith("/nfce/")) {
      atual = caminhoDoProxy(mHost(atual), chegada);
      continue;
    }

    if (r.status >= 400) return { ok: false, motivo: "a SEFAZ respondeu " + r.status + " para a consulta" };
    return { ok: true, html: await r.text(), url: caminhoParaUrl(atual) };
  }
  return { ok: false, motivo: "a consulta redirecionou demais" };
}

/* ─── consulta com código anti-robô ─── */

/**
 * Abre a página de consulta e recolhe o formulário.
 *
 * **Por que o app conduz o formulário, em vez de a página abrir num iframe.**
 * A resposta de redirect da SEFAZ é um caminho **absoluto** (`/portalDFE/…`),
 * então o navegador sai do prefixo do proxy e a segunda página cai no painel
 * do Grocy. Nenhuma configuração de proxy resolve isso sem reescrever o
 * cabeçalho `Location`, e a página seguinte tem os mesmos links relatives
 * (`../JpegImage.aspx`) apontando para um prefixo que já não existe mais.
 *
 * Fazendo o app conduzir, todo mundo fica na nossa origem: a imagem do código,
 * o POST e a leitura do resultado. E o ponto que importa continua valendo — a
 * pessoa digita o código. O app não resolve o desafio: ele preenche o
 * formulário que a SEFAZ mandou, com o `__VIEWSTATE` que ela mandou, e
 * espera a resposta dela.
 *
 * @returns {Promise<{ok: true, acao: string, campos: object, chave: string|null,
 *                    urlImagem: string, titulo: string} | {ok: false, motivo: string}>}
 */
export async function abrirConsulta(url) {
  const caminho = caminhoProxyDe(url);
  if (!caminho) return { ok: false, motivo: "esse endereço não é de um site da SEFAZ" };

  let html;
  let finalCaminho;
  try {
    const r = await buscarNoSevaz(caminho);
    if (!r.ok) return r;
    html = r.html;
    // `r.url` já vem como URL completa da SEFAZ. Passar por `caminhoParaUrl`
    // de novo dava `null` (o regex espera o prefixo `/nfce/…`) e o código caía
    // no fallback de raiz — o que fazia o action e a imagem perderem o
    // `/portalDFE/NFCe/` e irem 404.
    finalCaminho = r.url;
  } catch (e) {
    return { ok: false, motivo: "não consegui abrir a consulta: " + e.message };
  }

  const doc = new DOMParser().parseFromString(html, "text/html");

  // A SEFAZ redireciona da página de consulta para a do formulário. O `fetch`
  // já seguiu o redirect; se mesmo assim o formulário não estiver aí, é outra
  // página — e não dá para deduzir qual.
  const form = doc.querySelector("form");
  if (!form) return { ok: false, motivo: "a página da SEFAZ não tem formulário de consulta" };

  // action vem relativo (`./mDadosNFCeV2.aspx?…`). Ele precisa ser resolvido
  // contra o endereço FINAL da consulta — que é a página do formulário, não a
  // de consulta que pedimos. Resolver contra a primeira daria um caminho de
  // um nível acima, e o POST cairia em 404.
  const baseFinal = finalCaminho || "https://" + mHost(caminho) + "/";
  let acao = form.getAttribute("action") || "";
  const base = new URL(acao, baseFinal);
  const acaoProxiada = caminhoProxyDe(base.href);
  if (!acaoProxiada) return { ok: false, motivo: "o formulário aponta para um endereço que não é da SEFAZ" };

  // Campos ocultos: __VIEWSTATE e companhia. Sem eles o POST volta erro.
  const campos = {};
  for (const inp of doc.querySelectorAll('input[type=hidden]')) {
    const nome = inp.getAttribute("name");
    if (nome) campos[nome] = inp.getAttribute("value") || "";
  }
  const botao = doc.querySelector('input[type=submit], button');
  if (botao) {
    campos[botao.getAttribute("name") || "btn"] = botao.getAttribute("value") || "Ver DANFE";
  }

  // A imagem do código. Procurar por "img" solto pega o brasão do órgão — que
  // também tem "imagens" no nome do arquivo e é a primeira `<img>` da página.
// O caminho do campo de texto é a pista que não erra: a imagem fica na mesma
// linha do campo que recebe o que está nela.
  const campoCodigo = doc.querySelector('input[name*="antirobo"], input[name*="captcha"], input[name*="codigo"], input[id*="antirobo"]');
  let img = null;
  if (campoCodigo) {
    const linha = campoCodigo.closest("tr, td, div, p, li");
    img = (linha && linha.querySelector("img")) || null;
  }
  if (!img) {
    img = doc.querySelector('img[src*="Jpeg"], img[src*="jpeg"], img[src*="captcha"], img[src*="Captcha"]');
  }
  if (!img) {
    // Último recurso: a maior imagem pequena da página. O brasão é quadrado e
    // pequeno; o código tem proporção de faixa.
    const pequenas = [...doc.querySelectorAll("img")].filter((i) => {
      const w = i.getAttribute("width") || i.getAttribute("style") || "";
      return /(\d{2,3})px/.test(w);
    });
    img = pequenas[pequenas.length - 1] || null;
  }
  // URL relativo resolve contra a **página**, nunca contra a `action` do
  // formulário. São duas URLs diferentes: a imagem é `../JpegImage.aspx`
  // dentro de `/portalDFE/NFCe/mDadosNFCe.aspx`, e resolver contra a action
  // (`mDadosNFCeV2.aspx`, mesmo diretório) jogava um nível fora e pedia
  // `/JpegImage.aspx` em vez de `/portalDFE/JpegImage.aspx` — 404, e a imagem
  // ficava 0x0 sem nenhuma mensagem de erro.
  const imgAbs = img ? new URL(img.getAttribute("src"), baseFinal).href : null;

  return {
    ok: true,
    acao: acaoProxiada,
    campos,
    urlOriginal: url,
    chave: extraiChave(base.href) || extraiChave(html),
    // A imagem também precisa ir pelo proxy: fora dela o cookie de sessão não
    // acompanha, e a SEFAZ devolve HTML em vez de JPEG.
    urlImagem: imgAbs ? caminhoProxyDe(imgAbs) : null,
    titulo: (doc.title || "").trim(),
  };
}

/** Host de um caminho `/nfce/<host>/…`. */
function mHost(caminho) {
  const m = String(caminho).match(PREFIXO_NFCE);
  return m ? m[1] : "";
}

/**
 * Envia o código digitado e devolve o que a SEFAZ respondeu.
 *
 * **É aqui que a sessão tem de continuar a mesma.** A SEFAZ amarra o código ao
 * `__VIEWSTATE` e ao `Token` que vieram na página do formulário — se o app
 * buscasse a página de novo entre mostrar a imagem e enviar o POST, o código
 * seria validado contra um viewstate que já não existe e a resposta seria o
 * formulário de volta, com a mesma cara de "código errado".
 *
 * Por isso o `sessao` é capturado **uma vez** em `abrirConsulta` e reutilizado
 * inteiro aqui: mesma origem (cookie de sessão via proxy), mesmo `acao` (com o
 * `Token`), mesmos `campos` (com o `__VIEWSTATE`). Nada é re-buscado.
 *
 * @returns {Promise<{ok: true, html: string} | {ok: false, motivo: string}>}
 */
export async function enviarConsulta(sessao, codigo) {
  const corpo = new URLSearchParams(sessao.campos);
  corpo.set("txt_cod_antirobo", String(codigo || "").trim());

  try {
    // Mesmo caminho do GET: redirect_manual + re-prefixo. Sem isso a resposta
    // do POST (que também redireciona) nunca chega.
    const r = await buscarNoSevaz(sessao.acao, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: corpo.toString(),
    });
    if (!r.ok) return r;
    return { ok: true, html: r.html };
  } catch (e) {
    return { ok: false, motivo: "não consegui enviar o código: " + e.message };
  }
}

/**
 * A resposta é a página do código anti-robô de novo?
 *
 * Serve para distinguir duas coisas que o texto sozinho não separa: código
 * recusado (a SEFAZ devolve o formulário com uma imagem nova) e nota entregue
 * como imagem. Adivinhar por palavra como "erro" erra nos dois sentidos — o
 * formulário tem "Código Gerado:" no meio do texto, e a nota também é
 * mostrada numa imagem sem texto nenhum.
 *
 * A pergunta precisa é se o campo que recebe o código voltou na resposta.
 */
export function PediuCodigoDeNovo(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  return Boolean(doc.querySelector('input[name*="antirobo"], input[name*="captcha"], input[id*="antirobo"]'));
}

/** Texto legível de uma resposta da SEFAZ, para o parser de cupom. */
export function textoDaPagina(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  (doc.querySelectorAll("script, style")).forEach((e) => e.remove());
  return (doc.body ? doc.body.innerText || doc.body.textContent : "") || "";
}

/**
 * A mensagem de erro que a SEFAZ devolve — quando devolve.
 *
 * A página de validação **não escreve o erro no corpo**. Ela embute um
 * `alert('…')` num bloco `//<![CDATA[ … ]]>` e devolve o formulário de novo,
 * idêntico, com a imagem nova. Por isso `textoDaPagina` não acha nada e o app
 * só conseguia dizer "código não aceito" — e adivinhar a causa. A primeira
 * palpite era "expirou", e estava errado: a mensagem é
 * `Código de verificação inválido.`
 *
 * @returns {string|null}
 */
export function erroDaPagina(html) {
  const m = String(html || "").match(/alert\s*\(\s*['"]([^'"]+)['"]\s*\)/i);
  return m ? m[1].trim() : null;
}

/**
 * Qualquer URL da SEFAZ → caminho do proxy, sem exigir que seja de NFC-e.
 *
 * Serve para o botão "Ver a nota oficial": ali o app só quer **mostrar** a
 * página, e não ler XML dela, então exigir os três campos da chave seria uma
 * condição a mais sem motivo. Continua exigindo `*.gov.br` — o proxy barra
 * qualquer outro host com 403, e é essa checagem que precisa casar.
 */
export function caminhoProxyDe(texto) {
  let u;
  try {
    u = new URL(String(texto || "").trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  // Continua exigindo `*.gov.br` — o proxy barra qualquer outro host com 403,
  // e é essa checagem que precisa casar.
  if (!/^[a-z0-9.-]+\.gov\.br$/i.test(u.host)) return null;
  return caminhoDoProxy(u.host, u);
}

/* ─── helpers de XML ─── */

/** Filhos pelo nome local — o XML da NF-e usa namespace, e `InfNFe` vs
 *  `infNFe` muda o que `getElementsByTagName` acha. `localName` ignora prefixo
 *  e caixa, então casa nos dois. */
function filhos(el, nome) {
  return el ? [...el.children].filter((c) => c.localName === nome) : [];
}
function primeiro(el, nome) {
  return filhos(el, nome)[0] || null;
}
function textoDe(el, nome) {
  const f = primeiro(el, nome);
  return f ? f.textContent.trim() : null;
}
function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
function porLocalName(doc, nome) {
  return [...doc.getElementsByTagName("*")].find((e) => e.localName === nome) || null;
}

/* ─── interpretação do XML ─── */

/**
 * Lê o XML da NFC-e e devolve o mesmo formato de `cupom.js`, para que a
 * reconciliação com o carrinho e o catálogo seja a mesma nos dois caminhos.
 *
 * `nomeComparacao` é o nome sem o tamanho ("LEITE ITALAC 1L" → "LEITE ITALAC"):
 * o tamanho é o que separa "900ML" de "450ML" do mesmo produto, então fica
 * fora da comparação e dentro do nome.
 */
export function analisarNfceXml(xmlTexto) {
  const texto = String(xmlTexto || "");
  const doc = new DOMParser().parseFromString(texto, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) {
    return { ok: false, motivo: "XML inválido ou não é uma nota fiscal", itens: [], total: null, totalImpresso: null, loja: null, chave: null, data: null, confere: false };
  }

  const infNFe = porLocalName(doc, "infNFe");
  if (!infNFe) {
    return { ok: false, motivo: "XML sem infNFe — a consulta não achou a nota", itens: [], total: null, totalImpresso: null, loja: null, chave: null, data: null, confere: false };
  }

  const dets = filhos(infNFe, "det");
  const itens = [];
  for (const det of dets) {
    const prod = primeiro(det, "prod");
    if (!prod) continue;

    // cEAN vem sem máscara quando existe; cProd é a string que o caixa digitou.
    // Prefiro o EAN porque é com ele que o app casa no escaneamento.
    const ean = textoDe(prod, "cEAN");
    const cProd = textoDe(prod, "cProd");
    const codigo = (ean && ean !== "SEM GTIN" ? ean : cProd) || null;
    const nome = (textoDe(prod, "xProd") || "").trim();
    if (!nome) continue;

    const quantidade = num(textoDe(prod, "qCom")) ?? 1;
    const vUnCom = num(textoDe(prod, "vUnCom"));
    const vProd = num(textoDe(prod, "vProd"));
    const unidade = (textoDe(prod, "uCom") || "").toLowerCase();

    // Preço que entrou no histórico: o que o caixa cobrou (total ÷ quantidade).
    // Com desconto na linha, vUnCom é o preço de prateleira e vProd é o que saiu
    // — mesma regra do cupom de texto.
    const precoUnit = quantidade > 0 && vProd != null ? arred2(vProd / quantidade) : vUnCom;

    itens.push({
      nome,
      nomeComparacao: nomeComparavel(nome),
      codigo,
      quantidade,
      unidade: unidade === "kg" || unidade === "g" ? "peso" : unidade || null,
      precoUnit,
      total: vProd != null ? arred2(vProd) : vUnCom != null ? arred2(vUnCom) : null,
      unitarioImpresso: vUnCom != null ? arred2(vUnCom) : null,
    });
  }

  if (!itens.length) {
    return { ok: false, motivo: "a nota não tem itens", itens: [], total: null, totalImpresso: null, loja: null, chave: null, data: null, confere: false };
  }

  const total = arred2(itens.reduce((s, i) => s + (i.total || 0), 0));
  const blocoTotal = primeiro(infNFe, "total");
  const icmsTot = blocoTotal ? primeiro(blocoTotal, "ICMSTot") || blocoTotal : null;
  const impresso = icmsTot ? num(textoDe(icmsTot, "vNF")) : null;

  const emit = primeiro(infNFe, "emit");
  const ide = primeiro(infNFe, "ide");
  const chave = (infNFe.getAttribute("Id") || "").replace(/^NFe/, "") || null;
  const dhEmi = ide ? textoDe(ide, "dhEmi") || textoDe(ide, "dEmi") : null;
  const data = dhEmi ? dhEmi.slice(0, 10) : null;

  const confere = impresso == null || Math.abs(impresso - total) < 0.011;
  return {
    ok: true,
    itens,
    total,
    totalImpresso: impresso != null ? arred2(impresso) : null,
    loja: emit ? { cnpj: null, nome: (textoDe(emit, "nome") || "").trim() || null } : null,
    chave,
    data,
    confere,
    motivo: confere ? null : `soma dos itens (${total.toFixed(2)}) não bate com o total da nota (${impresso.toFixed(2)})`,
  };
}

/**
 * Lê a URL do QR, baixa o XML pelo proxy e interpreta.
 *
 * Erro de rede é devolvido como `ok: false` com o motivo — a SEFAZ fora do ar é
 * comum, e isso não pode virar tela branca.
 */
export async function lerQrNfce(textoQr) {
  const caminho = caminhoProxy(textoQr);
  if (!caminho) return erro("não parece o QR Code de uma NFC-e");

  // O filtro de chave é permissivo de propósito: chave sozinha, http, caminho
  // fora do padrão. Preferir deixar passar e a SEFAZ recusar (o que ela faz
  // com mensagem) a recusar aqui algo que era nota — o erro do proxy é
  // indistinguível do erro da SEFAZ quando chega na tela, e a segunda chance
  // de ler a nota acaba.

  let corpo;
  try {
    const r = await fetch(caminho, { headers: { Accept: "application/xml, text/xml, */*" } });

    // O proxy responde 403 quando o host não é `*.gov.br`. É o Caddy
    // recusando, não a SEFAZ — e a mensagem é diferente de propósito, porque
    // as duas causas pedirão coisas diferentes do usuário.
    if (r.status === 403) {
      return erro("o endereço da nota não é um site da SEFAZ — este proxy só fala com *.gov.br");
    }
    if (r.status === 400) {
      return erro("o app não mandou o endereço da nota para o proxy");
    }

    corpo = await r.text();
  } catch (e) {
    return erro("não consegui falar com a SEFAZ: " + e.message);
  }

  // A SEFAZ devolve uma página de erro em HTML quando não consegue responder, e
  // a página é quase sempre genérica ("The website encountered an unexpected
  // error"). Ela não diz se a chave está errada, se a nota não existe ou se o
  // serviço está fora — então a mensagem cobre o caso geral em vez de inventar
  // um motivo específico que não dá para saber daqui.
  if (!/<\?xml|<nfeProc|<NFe/i.test(corpo)) {
    // Sem parênteses dentro do regex de propósito: o `checar-referencias.js`
    // trata regex como código e "(foi )?" vira uma chamada à função `o`.
    //
    // "Erro interno no servidor" é a resposta que a SEFAZ dá quando a chave
    // não existe — então ela aparece como causa própria, e não como "devolveu
    // uma página qualquer". É o caso mais comum de QR que o app lê e não
    // consegue usar, e dizer isso é mais útil que dizer que veio HTML.
    const motivo = /not found|não encontrad|noSuchNFe|404/i.test(corpo)
      ? "a SEFAZ não achou essa nota"
      : /erro interno|internal server error|unexpected error|algo deu errado|erro ao processar/i.test(corpo)
        ? "a SEFAZ recusou a consulta desta nota (erro no servidor deles)"
        : "a SEFAZ devolveu uma página em vez do XML";
    return erro(motivo);
  }

  return analisarNfceXml(corpo);
}

/** Falha de leitura no mesmo formato de `analisarNfceXml`, para quem trata as
 *  duas do mesmo jeito. */
function erro(motivo) {
  return {
    ok: false, motivo, itens: [], total: null, totalImpresso: null,
    loja: null, chave: null, data: null, confere: false,
  };
}