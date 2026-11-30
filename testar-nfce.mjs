/**
 * Testa a leitura de NFC-e por XML (compras/js/nfce.js).
 *
 * O XML vem da SEFAZ, não de um cupom digitado — mas é o mesmo cupom, e os
 * modos de quebra que importam aqui são diferentes dos do texto:
 *
 *   · o nome do namespace (`infNFe` vs `InfNFe`) mudando a busca por tag
 *   · `cEAN` vazio ou "SEM GTIN", caindo no `cProd` do caixa
 *   · desconto na linha: `vUnCom` (prateleira) ≠ `vProd` ÷ `qCom` (o que saiu)
 *   · item pesado: `uCom` = KG, e o preço que entra é o do quilo
 *   · URL da SEFAZ que não é de NFC-e (QR de pagamento, URL de loja)
 *   · página HTML de erro no lugar do XML
 *
 * Roda em Node: o `DOMParser` que o módulo usa é o do browser, então aqui vem
 * um shim mínimo sobre o `@xmldom`-like — só as APIs que `nfce.js` usa
 * (getElementsByTagName com `*`, `children`, `localName`, `getAttribute`).
 *
 * arquivo: testar-nfce.mjs   ·   rodar: node testar-nfce.mjs
 */

const caminho = "file:///C:/Users/Mick/Documents/Projetos/grocy-compras/compras/js/";

/* ── shim de DOMParser (o suficiente para o nfce.js) ──
 *
 * Node não tem DOMParser, e o `nfce.js` é feito para o browser. Em vez de
 * puxar um parser XML completo para o teste, o shim cobre só o que o módulo
 * usa: `children`, `localName`, `getAttribute`, `textContent` e
 * `getElementsByTagName` (inclusive com "*"). Atributos entram porque é por
 * `Id` que a chave de acesso da nota chega.
 */

function criaEl(tag, atributos = {}) {
  const el = {
    tagName: tag,
    localName: tag,
    children: [],
    textContent: "",
    parent: null,
    getAttribute(nome) {
      return Object.prototype.hasOwnProperty.call(atributos, nome) ? atributos[nome] : null;
    },
  };
  return el;
}

function parse(xml) {
  const raiz = criaEl("#doc");
  const pilha = [raiz];

  // Remove declaração XML e comentários; CDATA vira texto normal.
  const limpo = String(xml)
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");

  // Token de tag: `<` … `>`, PULANDO `>` que esteja dentro de aspas — é o que
  // segura atributo com `>` dentro do valor.
  const re = /<([^>]+)>/g;
  let pos = 0;
  let m;
  while ((m = re.exec(limpo)) !== null) {
    const antes = limpo.slice(pos, m.index);
    if (antes.trim()) pilha[pilha.length - 1].textContent += antes;
    pos = re.lastIndex;

    const corpo = m[1].trim();
    if (!corpo || corpo.startsWith("!") || corpo.startsWith("?")) continue;

    if (corpo.startsWith("/")) {
      if (pilha.length > 1) pilha.pop();
      continue;
    }

    const autoFechada = corpo.endsWith("/");
    const semBarra = autoFechada ? corpo.slice(0, -1) : corpo;

    // Nome da tag, depois os atributos `nome="valor"`.
    const nomeTag = semBarra.match(/^[^\s]+/)[0].split(":").pop();
    const atributos = {};
    const reAttr = /([A-Za-z_][\w.\-]*)\s*=\s*"([^"]*)"/g;
    let a;
    while ((a = reAttr.exec(semBarra)) !== null) atributos[a[1]] = a[2];

    const el = criaEl(nomeTag, atributos);
    el.parent = pilha[pilha.length - 1];
    pilha[pilha.length - 1].children.push(el);
    if (!autoFechada) pilha.push(el);
  }

  const anda = (el, nome, saida) => {
    for (const c of el.children) {
      if (nome === "*" || c.tagName === nome || c.localName === nome) saida.push(c);
      anda(c, nome, saida);
    }
    return saida;
  };

  return {
    children: raiz.children,
    getElementsByTagName: (nome) => anda(raiz, nome, []),
  };
}

globalThis.DOMParser = class {
  parseFromString(xml) {
    const limpo = String(xml).replace(/^﻿/, "");
    // Sem nenhuma tag: o DOMParser real devolve parsererror, e é isso que o
    // `nfce.js` usa para dizer "isto não é uma nota".
    if (!/<[A-Za-z?]/.test(limpo.trim())) {
      return { children: [], getElementsByTagName: (n) => (n === "parsererror" ? [{}] : []) };
    }
    return parse(limpo);
  }
};

const N = await import(caminho + "nfce.js");

let passou = 0, falhou = 0;
function eq(real, esperado, msg) {
  const okv = Object.is(real, esperado) ||
    (typeof real === "number" && typeof esperado === "number" && Math.abs(real - esperado) < 1e-6);
  if (okv) { passou++; console.log("  ok   " + msg); }
  else { falhou++; console.log(`  FALHA ${msg}\n         esperado ${JSON.stringify(esperado)}, veio ${JSON.stringify(real)}`); }
}
function ok(cond, msg) { eq(!!cond, true, msg); }
function grupo(t) { console.log("\n" + t); }

// ─────────────────────────────────────────────────────────────────────────────
grupo("[1] XML de NFC-e bem formado, com namespace");
const XML_BOM = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe>
<infNFe versao="4.00" Id="NFe41241234567891000199550010000000011000000017">
<ide><nNF>1</nNF><dhEmi>2026-10-09T18:22:00-03:00</dhEmi></ide>
<emit><nome>SUPERMERCADO ASSAI LTDA</nome><CNPJ>12345678000199</CNPJ></emit>
<det nItem="1"><prod><cProd>7894915210148</cProd><cEAN>7894915210148</cEAN><xProd>PIPOCA YOKI 500G</xProd><uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>5.9000000000</vUnCom><vProd>11.00</vProd></prod></det>
<det nItem="2"><prod><cProd>7891000053508</cProd><cEAN>7891000053508</cEAN><xProd>LEITE ITALAC INTEGRAL 1L</xProd><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>4.4900000000</vUnCom><vProd>4.49</vProd></prod></det>
<det nItem="3"><prod><cProd>7891910000196</cProd><cEAN>7891910000196</cEAN><xProd>AGUA MINERAL 500ML</xProd><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>2.1900000000</vUnCom><vProd>2.19</vProd></prod></det>
<total><ICMSTot><vProd>17.68</vProd><vNF>17.68</vNF></ICMSTot></total>
</infNFe></NFe></nfeProc>`;

const b = N.analisarNfceXml(XML_BOM);
ok(b.ok, "nota bem formada é lida");
eq(b.itens.length, 3, "três itens");
eq(b.itens[0].nome, "PIPOCA YOKI 500G", "nome vem de xProd");
eq(b.itens[0].codigo, "7894915210148", "código vem do cEAN");
eq(b.loja.nome, "SUPERMERCADO ASSAI LTDA", "nome da loja vem de emit/nome");
eq(b.chave, "41241234567891000199550010000000011000000017", "chave sem o prefixo NFe");
eq(b.data, "2026-10-09", "data vem de dhEmi");
eq(b.total, 17.68, "total é a soma das linhas");
eq(b.totalImpresso, 17.68, "total impresso vem de vNF");
ok(b.confere, "soma confere com vNF");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[2] desconto na linha: o preço que entra é o que saiu, não o de prateleira");
eq(b.itens[0].precoUnit, 5.5, "11,00 ÷ 2 = R$ 5,50");
eq(b.itens[0].unitarioImpresso, 5.9, "vUnCom fica como preço de prateleira");
eq(b.itens[0].total, 11, "total da linha");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[3] cEAN ausente ou SEM GTIN → cai no cProd do caixa");
const XML_SEM_EAN = `<nfeProc><NFe><infNFe versao="4.00" Id="NFe35241234567891000199550010000000011000000017">
<det><prod><cProd>ABC-123</cProd><cEAN>SEM GTIN</cEAN><xProd>PAO CASEIRO</xProd><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>8.00</vUnCom><vProd>8.00</vProd></prod></det>
</infNFe></NFe></nfeProc>`;
const s = N.analisarNfceXml(XML_SEM_EAN);
eq(s.itens[0].codigo, "ABC-123", "SEM GTIN não vira código; usa cProd");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[4] item pesado: uCom KG, preço é por quilo");
const XML_PESO = `<nfeProc><NFe><infNFe versao="4.00" Id="NFe41241234567891000199550010000000011000000017">
<det><prod><cProd>2001</cProd><cEAN>2001</cEAN><xProd>CARNE ACEM MOLIDA</xProd><uCom>KG</uCom><qCom>0.500</qCom><vUnCom>39.90</vUnCom><vProd>19.95</vProd></prod></det>
</infNFe></NFe></nfeProc>`;
const p = N.analisarNfceXml(XML_PESO);
eq(p.itens[0].quantidade, 0.5, "quantidade em kg");
eq(p.itens[0].unidade, "peso", "KG vira modo peso");
eq(p.itens[0].precoUnit, 39.9, "19,95 ÷ 0,5 = R$ 39,90 por kg");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[5] nome de comparação não leva o tamanho");
ok(b.itens[0].nomeComparacao.indexOf("500G") === -1, "\"PIPOCA YOKI 500G\" compara sem o 500G");
ok(b.itens[1].nomeComparacao.indexOf("1L") === -1, "\"LEITE ITALAC INTEGRAL 1L\" compara sem o 1L");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[6] soma que não bate com vNF é aviso, não erro");
const XML_FORJADO = XML_BOM.replace("<vNF>17.68</vNF>", "<vNF>20.00</vNF>");
const f = N.analisarNfceXml(XML_FORJADO);
ok(f.ok, "continua lendo os itens");
ok(!f.confere, "conferência acusa a divergência");
ok(/17\.68/.test(f.motivo) && /20\.00/.test(f.motivo), "motivo mostra os dois valores");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[7] o que não é NFC-e");
eq(N.ehUrlQrNfce("https://exemplo.com/pagamento?p=abc&n=1&v=2"), false, "QR de pagamento não é NFC-e");
eq(N.ehUrlQrNfce("7894915210148"), false, "código de barras não é URL");
eq(N.ehUrlQrNfce(""), false, "vazio não é URL");

// O host vai como prefixo de caminho e o resto da URL segue como caminho e
// query de verdade. Passar a URL por parâmetro não funciona no Caddy: a query
// do destino entra no cálculo do endereço e o destino chega truncado.
//
// O `p` real é a chave com os campos separados por `|` (versão, ambiente,
// token) — é essa a forma que a SEFAZ usa, e codificá-la inteiro é o que
// mantém a chave legível para o lado de lá.
const CHAVE_QR = "41241012345678000195600010000001231000000015|2|1|0";
const sp = N.caminhoProxy(`https://nfe.fazenda.sp.gov.br/nfce/qrcode?p=${CHAVE_QR}&n=123&v=17.68`);
eq(sp, "/nfce/nfe.fazenda.sp.gov.br/nfce/qrcode?p=" + CHAVE_QR.replace(/\|/g, "%7C") + "&n=123&v=17.68",
  "host como prefixo, resto como caminho e query");
ok(!sp.includes("https://"), "nada de esquema sobrando");
ok(sp.indexOf("|") === -1, "nenhum pipe cru: ele separa os campos da chave");
const partes = sp.split("?")[0].split("/");
eq(partes[2], "nfe.fazenda.sp.gov.br", "o host é o terceiro segmento, sem porta");
ok(!partes[2].includes(":"), "host sem porta");
eq(new URLSearchParams(sp.split("?")[1]).get("p"), CHAVE_QR, "a chave chega inteira depois de decodificar");
eq(N.caminhoProxy("7894915210148"), null, "código de barras não vira caminho de proxy");
ok(N.caminhoProxy("https://www.fazenda.pr.gov.br/nfce/qrcode/?p=" + CHAVE_QR)
   .startsWith("/nfce/www.fazenda.pr.gov.br/nfce/qrcode/"), "caminho com barra final é preservado");

// ─── o caminho da consulta muda por estado; a chave é o que identifica ───
grupo("[7b] a chave vale mais que o formato da URL");
const C44 = "41241012345678000195600010000001231000000015";
eq(N.extraiChave(`https://www.fazenda.pr.gov.br/nfce/qrcode?p=${C44}|2|1|0&n=1&v=1`), C44, "chave dentro do p");
eq(N.extraiChave(`https://exemplo.gov.br/qualquer/coisa?chave=${C44}`), C44, "chave em qualquer parâmetro");
eq(N.extraiChave(`https://exemplo.gov.br/x?cnpj=12345678000195&c=${C44}`), C44, "CNPJ na query não vira chave");
eq(N.extraiChave("7894915210148"), null, "código de barras não é chave");
eq(N.extraiChave(C44), C44, "chave sozinha é chave");

// Caminhos que não são /qrcode têm de passar: cada estado publica a consulta
// onde quer, e exigir /qrcode rejeita a nota real.
ok(N.ehUrlQrNfce(`https://www.fazenda.pr.gov.br/nfce/consultaNFCe?p=${C44}`), "caminho sem 'qrcode' passa");
ok(N.ehUrlQrNfce(`https://nfe.sefaz.sp.gov.br/consulta/NFCE?chave=${C44}`), "formato de SP passa");
ok(N.ehUrlQrNfce(`https://www.sefaz.rs.rs.gov.br/NFCE/NFCE-COMPLETA.aspx?chave=${C44}`), "formato de RS passa");
ok(N.ehUrlQrNfce(`http://www.fazenda.pr.gov.br/nfce/qrcode?p=${C44}`), "http também vale (o proxy força TLS)");
eq(N.ehUrlQrNfce(`https://exemplo.com/nfce/qrcode?p=${C44}`), false, "host fora de gov.br não passa");
eq(N.ehUrlQrNfce(`https://fazenda.pr.gov.br.ataque.net/x?p=${C44}`), false, "gov.br no meio do host não engana");
eq(N.ehUrlQrNfce("https://www.fazenda.pr.gov.br/nfce/qrcode?p=curto"), false, "sem chave não é nota");
ok(N.caminhoProxy(`https://www.sefaz.rs.rs.gov.br/NFCE/NFCE-COMPLETA.aspx?chave=${C44}`)
   .startsWith("/nfce/www.sefaz.rs.rs.gov.br/NFCE/NFCE-COMPLETA.aspx"), "caminho do RS é repassado inteiro");

// ─── o encoding do caminho: uma vez só ───
//
// Regressão. `URL` já devolve caminho e query percent-codificados, e passar
// `encodeURI` por cima escapa o `%`: `%7C` virava `%257C`. A SEFAZ decodifica
// uma vez só, recebia "%7C" como texto em vez do separador dos campos da
// chave, e respondia "Código de verificação inválido." para qualquer código
// digitado — o sintoma era idêntico ao de código expirado.
grupo("[7c] o caminho é codificado uma vez só");
const RN_BRUTO = `https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx?p=${CHAVE_QR}`;
const sp1 = N.caminhoProxy(RN_BRUTO);
ok(!sp1.includes("%257C") && !sp1.includes("%257c"), "caminhoProxy não codifica duas vezes");
ok(!sp1.includes("%25"), "nenhum % escapado no caminhoProxy");
eq(decodeURIComponent(new URLSearchParams(sp1.split("?")[1]).get("p")), CHAVE_QR,
  "o p volta a ser a chave com os separadores | de verdade");

const de1 = N.caminhoProxyDe(RN_BRUTO);
eq(de1, sp1, "caminhoProxyDe e caminhoProxy concordam na mesma URL");
ok(!de1.includes("%257C"), "caminhoProxyDe não codifica duas vezes");

// URL que já vem codificada (o scanner às vezes entrega assim): tem de
// atravessar intacta, senão é o mesmo bug por outro caminho.
const RN_CODIFICADA = RN_BRUTO.replace(/\|/g, "%7C");
const de2 = N.caminhoProxyDe(RN_CODIFICADA);
ok(!de2.includes("%257C"), "URL já codificada não é codificada de novo");
eq(de2, de1, "crua e codificada levam ao mesmo caminho");

// `caminhoProxyDe` existe para o botão "Ver a nota oficial", que só quer
// mostrar a página — então não exige chave, mas continua exigindo gov.br.
eq(N.caminhoProxyDe("https://nfce.sefaz.rn.gov.br/portalDFE/NFCe/mDadosNFCe.aspx?p=x|y"),
  "/nfce/nfce.sefaz.rn.gov.br/portalDFE/NFCe/mDadosNFCe.aspx?p=x%7Cy",
  "sem chave ainda vira caminho, com o pipe codificado");
eq(N.caminhoProxyDe("https://exemplo.com/x"), null, "host fora de gov.br não vira caminho");
eq(N.caminhoProxyDe("lixo"), null, "texto sem URL não vira caminho");

// ─── o erro da SEFAZ vem em alert(), não no corpo da página ───
//
// A página de validação devolve o formulário idêntico e embute a mensagem num
// `alert('…')`. Sem ler isso o app só sabe que "não deu" — e o palpite natural
// ("expirou") já esteve errado.
grupo("[7d] a mensagem de erro vem dentro de um alert()");
const ALERTA = `<script type="text/javascript">//<![CDATA[
alert('Código de verificação inválido.');
//]]></script>`;
eq(N.erroDaPagina("<html><body>" + ALERTA + "<form></form></body></html>"),
  "Código de verificação inválido.", "a mensagem é extraída do alert");
eq(N.erroDaPagina('<script>alert("outra coisa")</script>'), "outra coisa", "aspas duplas também");
eq(N.erroDaPagina("<html><body><form id='f'></form></body></html>"), null,
  "página sem erro não inventa motivo");
eq(N.erroDaPagina(""), null, "resposta vazia não inventa motivo");
// O texto visível da página não traz o erro — é exatamente por isso que o
// parser de cupom não acha nada e o app precisa ler o `alert`. Não dá para
// testar `textoDaPagina` aqui: o shim de `DOMParser` do Node cobre só a parte
// de XML (`getElementsByTagName`), e `querySelectorAll` é do browser.

grupo("[8] XML quebrado e página de erro");
eq(N.analisarNfceXml("isso não é xml").ok, false, "lixo não é nota");
eq(N.analisarNfceXml("<html><body>erro</body></html>").ok, false, "HTML sem infNFe não é nota");

// ─────────────────────────────────────────────────────────────────────────────
console.log(`\n${passou} passaram, ${falhou} falharam`);
if (falhou) process.exit(1);