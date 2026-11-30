/**
 * Leitura de cupom de supermercado (NFC-e impressa) a partir do texto.
 *
 * Isto NÃO é OCR: aqui só entra o texto. O reconhecimento de imagem mora em
 * `ocr.js`, e a separação é deliberada — parsing é lógica pura, dá para testar
 * com um cupom digitado no teste, sem câmera, sem rede, sem wasm. Foi assim
 * que os bugs mais chatos apareceram nos outros módulos também: um `await`
 * perdido só aparece rodando; um `split` errado aparece no texto.
 *
 * ─── A regra que decide o preço ───
 *
 * A nota imprime o preço unitário (`vUnCom`) e o total da linha (`vProd`).
 * Quando tem desconto, eles discordam: o unitário é o preço de prateleira e o
 * total é o que saiu no cartão.
 *
 *   OLEO SOYA 900ML   1 UN   9,99   7,29   7,29
 *
 * Qual dos dois é o preço? **Nenhum dos dois isolado.** O que a pessoa pagou é
 * o total. Então quando há quantidade, o preço unitário verdadeiro é
 * `total / quantidade`, e o unitário impresso só entra quando a divisão não
 * fecha (o que também é sinal de que o OCR leu algum número errado).
 *
 * Isso é o mesmo cuidado do preço preenchido automaticamente a partir da média:
 * o número que entra no histórico tem que ser o que saiu do caixa, não o que
 * alguém deduziu.
 */

import { paraNumero, arred2 } from "./util.js";
import { semAcento } from "./memoria.js";

/**
 * Dinheiro brasileiro: exatamente duas casas depois da vírgula.
 *
 * O "exatamente 2" é o que separa preço de quantidade. `0,500 KG` e `1,5` são
 * peso; `6,49` é dinheiro. Se aceitasse qualquer decimal, todo cupom de peso
 * viraria item de R$ 0,50.
 *
 * O `(?![\d])` do fim não é refinamento, é o que faz a diferença: sem ele
 * `0,500` casa como `0,50` e o pão de meio quilo entra no histórico como
 * R$ 0,50 por quilo.
 */
const RE_MOEDA = /(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}(?![\d])/g;

/** Unidades que aparecem na coluna de quantidade. `l` é o problema: `1L` no
 *  nome do produto também casa aqui, e é por isso que a quantidade é lida pelo
 *  FIM do trecho à esquerda do preço, nunca pelo começo (ver `extrairQuantidade`). */
const UNIDADES = ["kg", "g", "ml", "l", "un", "und", "unid", "pc", "dz", "pct", "cx", "fd", "lat"];

/**
 * Onde a lista de itens acaba.
 *
 * Cupom de verdade tem três metades: os itens, um bloco de fechamento cheio de
 * número (troco, parcelas, código de autorização) e um bloco de propaganda.
 * Sem estas âncoras, o troco "MOEDA 10,00 / TROCO 3,61" entra como dois produtos
 * novos e o app grava compras que nunca existiram.
 *
 * A lista é comparada sem acento e sem pontuação porque o cupom varia:
 * "TOTAL DA COMPRA", "TOTAL A PAGAR", "TOTAL GERAL".
 *
 * Não entra "itens" sozinho: "QTD TOTAL DE ITENS" já está coberto por "qtd
 * total", e um item chamado "ITENS" derrubaria a lista no meio.
 */
const ANCORAS = [
  "total", "subtotal", "total a pagar", "total da compra", "total geral",
  "total dos itens", "valor total", "total do cupom", "total pago",
  "qtd total", "quantidade total", "qtd de itens",
  "vendas", "forma de pagamento", "forma pagamento", "pagamento",
  "dinheiro", "cartao", "debito", "credito", "pix", "boleto", "transferencia",
  "troco", "arredondamento", "tropico",
  "autorizacao", "autorizada", "aprovada", "aprovado", "estornada", "negada",
  "cnpj do consumidor", "cpf do consumidor", "cpf/cnpj",
  "consulte", "obrigado", "volte sempre", "obrigada",
  "cupom fiscal", "terminal", "operador", "vendedor",
  "data hora", "hora emissao", "emissao", "chave de acesso", "consulte a chave",
  "sac", "fale com", "solicite", "protec",
];

/** Cabeçalho de colunas: não é produto, e se entrar como nome captura o item
 *  seguinte (o nome da coluna ficaria "pendente" e o preço real seria descartado).
 *  Também serve de marco: até aqui é cabeçalho, o que vem depois é lista. */
const CABECALHO = /\b(itens?|descri[cç][aã]o|produtos?|qtd|quant|vl\.?|valor|unid|total|pre[cç]os?|desconto|column)\b/i;

/**
 * Registro da loja, não produto.
 *
 * Esta lista é curta e específica de propósito. A estratégia do parser é
 * tolerante — em vez de tentar reconhecer todo formato de cabeçalho, empurra
 * a linha e descarta depois as que não têm total. Essa tolerância tem um custo:
 * uma linha de cabeçalho que vire "item pendente" rouba o código de barras do
 * primeiro produto, porque código sozinho é ambíguo e o parser não sabe de
 * qual lado ele é.
 *
 * Então aqui só se descarta o que tem marca de registro: CNPJ, CPF, CEP,
 * endereço, telefone. O resto continua passando e sendo filtrado pela ausência
 * de preço, que é a regra geral e a que funciona sem conhecer o cupom.
 */
const REGISTRO_LOJA = /\b(cnpj|cpf|cep|inscri[cç][aã]o|insc|endereco|rua|avenida|av|bairro|distrito|municipio|fone|telefone|lote|sala)\b/i;

/** Distância máxima, em linhas, entre um código de barras e o nome que ele é
 *  dele. Um na nota real; dois absorve a linha em branco que alguns sistemas
 *  imprimem entre eles. */
const PAR_CODIGO = 2;

/** UFs válidas — o primeiro par de dígitos da chave de acesso. */
const UFS = new Set([
  "11", "12", "13", "14", "15", "16", "17",
  "21", "22", "23", "24", "25", "26", "27", "28", "29",
  "31", "32", "33", "35", "41", "42", "43", "50", "51", "52", "53",
]);

/** Linha que é só ruído de moldura: `*****`, `-----`, `=====`, `||||`. */
function ehDivisor(linha) {
  const s = linha.trim();
  if (s.length < 3) return false;
  return /^[\*\-\=~_#•·.\s]{3,}$/.test(s);
}

/** A linha fecha a lista de itens? */
function ehAncora(linha) {
  const chave = semAcento(linha).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!chave) return false;
  // Exige que a âncora comece a linha. "PRODUTO TOTAL" no meio de um nome não
  // pode derrubar a lista inteira.
  return ANCORAS.some((a) => chave === a || chave.startsWith(a + " ") || chave.startsWith(a));
}

/** Todos os valores monetários da linha, da esquerda para a direita. */
function valores(linha) {
  const out = [];
  RE_MOEDA.lastIndex = 0;
  let m;
  while ((m = RE_MOEDA.exec(linha)) !== null) out.push({ txt: m[0], pos: m.index });
  return out;
}

/**
 * Nome da loja, quando o cupom escreve.
 *
 * Vale mais do que parece: é o que permite reconhecer em que supermercado a
 * pessoa está, sem ela precisar escolher. O DANFE NFC-e escreve
 * `RAZÃO SOCIAL: DOCELANDIA COMERCIO DE DOCES LTDA`; cupom de supermercado
 * comum imprime o nome na primeira linha, sem rótulo — esse caso continua
 * não sendo lido de propósito, porque a primeira linha do cupom é exatamente
 * onde costuma estar o nome do produto em nota muito compacta.
 */
function extrairNomeLoja(texto) {
  const m = String(texto).match(
    /(?:raz[aã]o\s+social|nome\s+do\s+estabelecimento|estabelecimento)\s*[:\-]?\s*(.+)/i
  );
  // O "(01)" é o número do estabelecimento e sai ANTES do `arrumar`: o
  // arrumar come o ")" final por ser pontuação, e o nome virava
  // "DOCELANDIA COMERCIO DE DOCES LTDA (01".
  const bruto = m ? m[1].replace(/\s*\(\d+\)\s*$/, "") : "";
  const nome = bruto ? arrumar(bruto) : "";
  return nome.length >= 3 ? nome : null;
}

/**
 * CNPJ, com ou sem máscara. 14 dígitos com dígito verificador válido — sem essa
 * checagem o regex engoliria CPF, telefone e número de telefone do entregador,
 * que aparecem no rodapé com frequência.
 */
function extrairCnpj(texto) {
  const re = /(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/g;
  let melhor = null;
  let m;
  while ((m = re.exec(texto)) !== null) {
    const dig = m[1].replace(/\D/g, "");
    if (cnpjValido(dig)) melhor = dig;
  }
  return melhor;
}

function cnpjValido(cnpj) {
  if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
  const DV = (base, pesos) => {
    let soma = 0;
    for (let i = 0; i < pesos.length; i++) soma += Number(base[i]) * pesos[i];
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  return DV(cnpj.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(cnpj[12]) &&
         DV(cnpj, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(cnpj[13]);
}

/**
 * A chave tem cara de chave?
 *
 * Não existe checksum público da chave, então a validação é semântica: os dois
 * primeiros dígitos são a UF emissora e os quatro seguintes são AAMM. Isso
 * descarta quase toda janela errada quando o bloco capturado tem dígitos a mais
 * (o "chave" às vezes vem colada com o número do cupom).
 */
function chavePlausivel(c) {
  if (!/^\d{44}$/.test(c)) return false;
  return UFS.has(c.slice(0, 2)) &&
    Number(c.slice(2, 4)) <= 30 &&
    Number(c.slice(4, 6)) >= 1 && Number(c.slice(4, 6)) <= 12;
}

/**
 * Chave de acesso da NFC-e: 44 dígitos.
 *
 * No cupom impresso ela vem partida em grupos de 4, com espaço, e as vezes
 * atravessa quebra de linha. Por isso casa um trecho de dígitos com separadores
 * e conta os dígitos de verdade. Se sobrar dígito demais, tenta todas as
 * janelas de 44 — `chavePlausivel` escolhe a certa.
 */
function extrairChave(texto) {
  const re = /\d[\d\s.\/-]{42,}\d/g;
  let m;
  while ((m = re.exec(texto)) !== null) {
    const d = m[0].replace(/\D/g, "");
    if (d.length > 80) continue;             // veio QR inteiro, não é chave
    for (let off = 0; off + 44 <= d.length; off++) {
      const cand = d.slice(off, off + 44);
      if (chavePlausivel(cand)) return cand;
    }
  }
  return null;
}

/** "12/03/2026 18:22" ou "12/03/26" → "2026-03-12" */
function extrairData(texto) {
  const m = texto.match(/\b(\d{2})[\/\-.](\d{2})[\/\-.](\d{2,4})\b/);
  if (!m) return null;
  let [, dd, mm, aa] = m;
  const ano = aa.length === 2 ? 2000 + Number(aa) : Number(aa);
  if (ano < 2000 || ano > 2100) return null;
  if (Number(mm) < 1 || Number(mm) > 12) return null;
  if (Number(dd) < 1 || Number(dd) > 31) return null;
  return `${ano}-${mm}-${dd}`;
}

/**
 * Ajusta o texto sem mexer no conteúdo: espaços, "R$" solto, pontuação no fim.
 *
 * Separado de `limparNome` porque as duas coisas precisam ser diferentes, e
 * quando eram uma só o app gravava produto com nome errado.
 */
function arrumar(texto) {
  return texto
    .replace(/\s+/g, " ")
    .replace(/\bR\$\s*$/, " ")
    .replace(/[^A-Za-z0-9À-ÿ&.\-\/ ]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Nome do produto **para comparar**, sem o tamanho.
 *
 * Corta "500G", "1L", "2 UN" do meio do nome: "PAO FRANCIS 500G" é o nome
 * "PAO FRANCIS" com o peso 500G, e se o "500G" fosse para o nome a comparação
 * com o catálogo nunca bateria.
 *
 * ─── Por que isto NÃO é o nome que vai para o catálogo ───
 *
 * Porque o tamanho é a identidade do produto. Num mesmo cupom:
 *
 *   OLEO DE SOJA LIZAMORA 900ML   9,99
 *   OLEO DE SOJA LIZAMORA 450ML   6,49
 *
 * Limpando os dois viram "OLEO DE SOJA LIZAMORA", que é o mesmo produto com
 * duas vezes o preço. E o casamento passa a emparelhar as linhas por ordem de
 * chegada, não pelo tamanho — se a ordem do catálogo mudar, o preço do 450ml
 * grava no produto de 900ml. É o mesmo estrago silencioso que as demais regras
 * deste arquivo existem para impedir, entrando por outra porta.
 *
 * Por isso são dois campos: `nome` é o que a nota disse e vira o produto;
 * `nomeComparacao` é o que se compara.
 */
/**
 * Tira a numeração de linha do DANFE.
 *
 * A tabela vem em colunas e a primeira é "Item", então a linha de produto
 * começa com "001 PIPPOS 75 G CACHORRO QUENTE". Sem tirar o "001", o produto
 * entra no histórico com o número grudado e nunca casa com o mesmo produto da
 * próxima compra.
 *
 * O risco é um produto que comece com 2 a 4 dígitos ("1001 REFRIGERANTE").
 * Preferi esse erro ao outro: nome sujo nunca casa com o catálogo, e o item
 * errado casando é o estrago que a reconciliação existe para evitar.
 */
function semNumeroItem(texto) {
  return String(texto).replace(/^\d{2,4}[\s.:-]+(?=\D)/, "");
}

function limparNome(antes) {
  let s = semNumeroItem(arrumar(antes));
  s = s.replace(/\bx\s?\d+\b/gi, " ");                            // "x12" = 12 unidades
  s = s.replace(new RegExp("\\b\\d+(?:[.,]\\d+)?\\s*(?:" + UNIDADES.join("|") + ")\\b\\.?", "gi"), " ");
  return s.replace(/\s{2,}/g, " ").trim();
}

/**
 * Quantidade da linha, lida pelo FIM do trecho à esquerda do primeiro preço.
 *
 * Lendo pelo começo o resultado é "`INTEGRAL 1L` virou 1 litro de leite, e a
 * quantidade de verdade (1 UN) ficou de fora". A nota alinha a quantidade na
 * coluna imediatamente antes do preço, então é de trás para frente que a
 * informação é confiável.
 *
 * Devolve também `fim`: onde o nome termina. Cortar o nome por aí em vez de
 * procurar padrão é o que evita o nome virar "ARROZ TIO JOAO 2".
 *
 * @returns {{quantidade: number|null, unidade: string|null, fim: number}}
 */
function extrairQuantidade(cauda) {
  const t = cauda.trimEnd();
  const re = new RegExp("(\\d+(?:[.,]\\d+)?)\\s*(" + UNIDADES.join("|") + ")\\b\\.?$", "i");
  const comUnidade = t.match(re);
  if (comUnidade) {
    const q = paraPesoNumero(comUnidade[1]);
    if (q != null && q > 0) {
      const un = comUnidade[2].toLowerCase();
      return { quantidade: arred2(q), unidade: un === "kg" || un === "g" ? "peso" : un, fim: comUnidade.index };
    }
  }
  // Sem unidade escrita. Um "1" sozinho é posição de coluna, não quantidade:
  // toda linha tem "1" na frente do preço quando a nota omite a coluna.
  const cru = t.match(/(\d+(?:[.,]\d+)?)\s*$/);
  if (cru) {
    const q = paraPesoNumero(cru[1]);
    if (q != null && q > 1) return { quantidade: arred2(q), unidade: null, fim: cru.index };
  }
  return { quantidade: null, unidade: null, fim: t.length };
}

function paraPesoNumero(txt) {
  const n = Number(String(txt).replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Interpreta o texto bruto de um cupom.
 *
 * @param {string} texto saída do OCR (ou digitada no teste)
 * @returns {{
 *   ok: boolean, itens: object[], total: number|null, totalImpresso: number|null,
 *   loja: object|null, chave: string|null, data: string|null,
 *   confere: boolean, motivo: string|null
 * }}
 */
const NUM = /^\d{1,3}(?:\.\d{3})*,\d{2}$/;   // 3,99 · 1.234,56
const QTD = /^\d+(?:,\d{1,4})?$/;           // 1 · 1,0 · 0,350
const UNID = /^[A-Za-z%]{0,6}$/;            // UN · KG · CX · (vazio)

/**
 * A tabela da página da SEFAZ vem **uma célula por linha**. O cupom impresso vem
 * **uma linha por item**. O parser de linha só conhece a segunda forma.
 *
 * Sem isto a consulta pela NFC-e não traz nome nem preço: cada valor vira uma
 * "linha de item" sozinha, o "001" vira lixo, "UN" vira nome de produto, e o
 * item sai com o nome vazio e o preço em 0,00 — que foi o que apareceu na
 * primeira consulta bem-sucedida (RN, 09/10/2026, DOCELANDIA, chave
 * 2426…3396). Os totais e as quantidades continuavam certos porque vêm do
 * rodapé; só a lista é que não casava.
 *
 * Só achata quando o cabeçalho bate **e** o grupo de células valida. Se não
 * validar, devolve o texto como estava — para não inventar item onde o texto é
 * de cupom comum.
 */
export function achatarTabelaNfce(texto) {
  // A página da SEFAZ vem cheia de linhas em branco entre uma célula e outra, e
  // o pareamento de células não pode errar por causa delas. O achatamento
  // trabalha só com as linhas cheias — e só quando reconheceu o cabeçalho da
  // tabela da nota, então cupom comum volta inteiro, com as linhas em branco no
  // lugar.
  const cheias = String(texto || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

  let inicio = -1;
  for (let i = 0; i + 1 < cheias.length; i++) {
    if (/^item$/i.test(cheias[i]) && /descri/i.test(cheias[i + 1])) {
      // O cabeçalho tem sete rótulos ("Item", "Descrição", "Qtde.", "Unid.",
      // "Vl. unid.", "Desconto", "Vl. total") e nenhum deles é sequência de
      // item. Pular só dois parava em "Qtde." e não achava item nenhum.
      let j = i + 2;
      while (j < cheias.length && !/^\d{2,4}$/.test(cheias[j]) && j - i <= 12) j++;
      inicio = j;
      break;
    }
  }
  if (inicio < 0) return String(texto || "");

  const ult = cheias.length - 5;
  const dentro = [];
  let i = inicio;
  let achatadas = 0;

  while (i < cheias.length) {
    const seq = cheias[i];
    if (!/^\d{2,4}$/.test(seq)) break;

    // A descrição pode ocupar mais de uma linha, então a posição da quantidade
    // é procurada em vez de assumida: a primeira que casar quantidade, unidade
    // e os três valores seguintes é a do item.
    let achou = -1;
    for (let j = i + 1; j <= Math.min(i + 5, ult); j++) {
      if (QTD.test(cheias[j])
        && UNID.test(cheias[j + 1])
        && NUM.test(cheias[j + 2])
        && NUM.test(cheias[j + 3])
        && NUM.test(cheias[j + 4])) {
        achou = j;
        break;
      }
    }
    if (achou < 0) break;

    dentro.push([
      seq, cheias.slice(i + 1, achou).join(" "),
      cheias[achou], cheias[achou + 1],
      cheias[achou + 2], cheias[achou + 3], cheias[achou + 4],
    ].join(" "));
    achatadas++;
    i = achou + 5;
  }

  if (!achatadas) return String(texto || "");
  return [...cheias.slice(0, inicio), ...dentro, ...cheias.slice(i)].join("\n");
}

export function analisarCupom(texto) {
  if (typeof texto !== "string" || !texto.trim()) {
    return vazio("texto vazio");
  }

  // A tabela da SEFAZ vem achatada aqui; chave, CNPJ, data, loja e total são
  // lidos do texto cru, porque vivem no cabeçalho e no rodapé — que o
  // achatamento preserva, mas por outro caminho.
  const linhas = achatarTabelaNfce(texto).split(/\r?\n/);
  const chave = extrairChave(texto);
  const cnpj = extrairCnpj(texto);
  const data = extrairData(texto);
  const impresso = totalImpresso(texto);
  const nomeLoja = extrairNomeLoja(texto);

  const brutos = [];
  let pendente = -1;          // índice do item cujo nome ficou sozinho na linha
  let codigoAcima = null;     // { codigo, linha } de um código em linha própria
  let comPreco = 0;            // quantos itens já têm total — define "começou"

  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i].replace(/\s+/g, " ").trim();
    if (!linha || ehDivisor(linha)) continue;

    // Âncora só fecha a lista depois que ela começou. No cabeçalho há
    // "CNPJ DO ESTABELECIMENTO" e "DATA HORA", que parecem âncora mas são
    // registro da loja.
    if (ehAncora(linha)) {
      if (comPreco) break;
      continue;
    }

    const vs = valores(linha);
    // Cabeçalho de colunas é o marco entre a loja e a lista: zera o que ficou
    // pendente do cabeçalho, senão ele rouba o código do primeiro item.
    if (!vs.length && CABECALHO.test(linha) && !/\d/.test(linha)) {
      pendente = -1;
      codigoAcima = null;
      continue;
    }
    if (!vs.length && REGISTRO_LOJA.test(linha)) continue;

    // Linha só com código de barras. A nota pode imprimir o código acima ou
    // abaixo do nome, e como código sozinho não diz de que lado ele é, a
    // decisão é por proximidade: o par de um item está a uma linha de distância.
    // Sem isso, a linha do nome da loja (que é só texto, indistinguível de um
    // nome de produto) ficaria "pendente" e engoliria o código do primeiro item.
    const soCodigo = linha.match(/^\**(\d{8,14})\**$/);
    if (soCodigo) {
      const vizinho = pendente >= 0 ? brutos[pendente] : null;
      if (vizinho && !vizinho.codigo && i + 1 - vizinho.linha <= PAR_CODIGO) vizinho.codigo = soCodigo[1];
      else codigoAcima = { codigo: soCodigo[1], linha: i + 1 };
      continue;
    }

    // Código solto na frente do nome: "7891000053508 LEITE ITALAC 1L 6,49"
    const codigoNaLinha = linha.match(/^(\d{8,14})\s+(.*)$/);
    // Tudo abaixo fatia `corpo`, que é a linha sem o código da frente. Fatiando
    // a linha inteira o nome sairia "7891000053508 LEITE ITALAC" e nunca casaria
    // com o catálogo.
    const corpo = codigoNaLinha ? codigoNaLinha[2] : linha;

    // Parou na linha seguinte: o código era mesmo deste item.
    let codigo = codigoNaLinha ? codigoNaLinha[1] : null;
    if (!codigo && codigoAcima && i + 1 - codigoAcima.linha <= PAR_CODIGO) {
      codigo = codigoAcima.codigo;
      codigoAcima = null;
    }

    if (!vs.length) {
      // Sem dinheiro: só nome. Vira pendente esperando a linha de preço.
      const nome = semNumeroItem(arrumar(corpo));
      if (nome.length < 3 || /^\d+$/.test(nome)) continue;
      brutos.push({ nome, nomeComparacao: limparNome(corpo), codigo, quantidade: null, unidade: null, precoUnit: null, total: null, linha: i + 1 });
      pendente = brutos.length - 1;
      continue;
    }

    // Com dinheiro: o ÚLTIMO valor é o total da linha (vProd), sempre o mais à
    // direita na nota impressa.
    const total = paraNumero(vs[vs.length - 1].txt);
    const antes = corpo.slice(0, vs[vs.length - 1].pos - (linha.length - corpo.length));
    const vsAntes = valores(antes);
    const unitarioImpresso = vsAntes.length ? paraNumero(vsAntes[vsAntes.length - 1].txt) : null;
    const atePrimeiroValor = vsAntes.length ? antes.slice(0, vsAntes[0].pos) : antes;
    const { quantidade, unidade, fim } = extrairQuantidade(atePrimeiroValor);

    // O nome pode ter vindo na linha anterior (forma "nome \n 1 UN 6,49 6,49").
    // `bruto` é o texto sem a coluna de quantidade; o produto grava com o
    // tamanho, a comparação usa sem.
    const bruto = atePrimeiroValor.slice(0, fim);
    let nome = semNumeroItem(arrumar(bruto));
    let nomeComparacao = limparNome(bruto);
    // O item pendente é removido do array e o novo entra no lugar dele. O código
    // de barras foi parar no pendente quando ele era só nome, então tem de
    // ir junto — senão o item sai sem código e a reconciliação com o que foi
    // escaneado no mercado não tem por onde começar.
    let codigoHerdado = null;
    if (nome.length < 3 && pendente >= 0) {
      nome = brutos[pendente].nome;
      nomeComparacao = brutos[pendente].nomeComparacao;
      codigoHerdado = brutos[pendente].codigo;
      brutos.splice(pendente, 1);
      pendente = -1;
    } else {
      // O nome veio na própria linha: o pendente é lixo de cabeçalho e morre aqui.
      pendente = -1;
    }

    if (nome.length < 3) continue;

    brutos.push({
      nome,
      nomeComparacao,
      codigo: codigo || codigoHerdado,
      quantidade,
      unidade,
      precoUnit: precoVerdadeiro({ quantidade, unitarioImpresso, total }),
      total,
      unitarioImpresso: unitarioImpresso != null ? arred2(unitarioImpresso) : null,
      linha: i + 1,
    });
    comPreco++;
  }

  // Cabeçalho e propaganda entram sem total e saem aqui. Filtrar no fim — em vez
  // de tentar reconhecer cabeçalho na hora — é o que deixa o parsing tolerante a
  // layouts que nunca foram vistos.
  const itens = brutos.filter((i) => i.total != null && i.total > 0);

  if (!itens.length) return vazio("nenhuma linha de item reconhecida", { chave, cnpj, data, impresso });

  const total = arred2(itens.reduce((acc, i) => acc + i.total, 0));
  // A soma das linhas é a verdade; o que está impresso no rodapé serve para
  // checar se o OCR perdeu alguma coisa. Divergir é sinal, não erro.
  const confere = impresso == null || Math.abs(impresso - total) < 0.011;

  return {
    ok: true,
    itens,
    total,
    totalImpresso: impresso,
    loja: cnpj || nomeLoja ? { cnpj, nome: nomeLoja } : null,
    chave,
    data,
    confere,
    motivo: confere ? null : `soma dos itens (${total.toFixed(2)}) não bate com o total impresso (${impresso.toFixed(2)})`,
  };
}

function vazio(motivo, extra = {}) {
  return {
    ok: false, itens: [], total: null,
    totalImpresso: extra.impresso ?? null,
    loja: extra.cnpj ? { cnpj: extra.cnpj, nome: null } : null,
    chave: extra.chave ?? null, data: extra.data ?? null,
    confere: false, motivo,
  };
}

/**
 * Nome só para comparar, exposto para os módulos que já têm o nome da nota.
 *
 * A NFC-e chega por XML e não passa por `limparNome`, mas precisa da mesma
 * comparação: "LEITE ITALAC 1L" casa com o catálogo "Leite Italac Integral 1L"
 * se o "1L" sair dos dois lados. Duplicar a regra aqui faria os dois caminhos
 * divergirem na primeira abreviação de cupom.
 */
export function nomeComparavel(nome) {
  return limparNome(nome);
}

/**
 * Preço unitário que realmente saiu do caixa.
 *
 * `total / quantidade` é a fonte da verdade. O unitário impresso só entra
 * quando não há quantidade para dividir — e aí o número é o que a nota disse.
 */
function precoVerdadeiro({ quantidade, unitarioImpresso, total }) {
  if (quantidade && total != null) {
    const div = arred2(total / quantidade);
    if (div > 0) return div;
  }
  return unitarioImpresso != null ? arred2(unitarioImpresso) : null;
}

/** Preço unitário que o app tem registrado para um item do carrinho ou catálogo. */
export function precoRegistradoDe(p) {
  if (!p) return null;
  if (p.modo === "fechado") {
    return p.totalFechado == null ? null : arred2(Number(p.totalFechado) || 0);
  }
  const v = p.precoUnitario != null ? p.precoUnitario : p.preco;
  return v == null || !Number.isFinite(Number(v)) ? null : arred2(Number(v));
}

/**
 * O que muda entre o preço que foi registrado e o que a nota cobrou.
 *
 * Sem isto a tela só mostrava os dois números e deixava a conta com a pessoa.
 * O que interessa é a natureza da diferença: um centavo de diferença é a nota
 * arredondando a linha, e não é o mesmo que 30% de diferença.
 *
 * **A tolerância não é chute.** A nota arredonda o **total da linha** para o
 * centavo, então o erro por unidade é no máximo `0,005 / quantidade` — sempre
 * menos de meio centavo. Ao repartir o total pela quantidade, a diferença fica
 * dentro de um centavo. Passar disso é preço diferente, não arredondamento.
 *
 * @returns {{tipo: "igual"|"arredondamento"|"divergencia", delta: number,
 *   percentual: number|null, doCarrinho: number, daNota: number}|null}
 *   `null` quando algum dos dois lados não tem preço.
 */
export function diferencaDePreco(doCarrinho, daNota) {
  if (doCarrinho == null || daNota == null) return null;
  const a = arred2(Number(doCarrinho) || 0);
  const b = arred2(Number(daNota) || 0);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const delta = arred2(b - a);
  const tipo = Math.abs(delta) < 0.005
    ? "igual"
    : Math.abs(delta) <= 0.015 ? "arredondamento" : "divergencia";
  return { tipo, delta, percentual: a > 0 ? arred2((delta / a) * 100) : null, doCarrinho: a, daNota: b };
}

/**
 * Total impresso no rodapé, para conferir contra a soma das linhas.
 *
 * "Pega o maior valor" parece certo e não é: num cupom com desconto o total
 * geral fica **abaixo** do total dos itens (65,58 → 70,58 sem desconto, mas
 * 13,49 → 11,49 com ele). O que separa os dois é o nome da linha, não o valor.
 * Então: quem se declara total geral ("TOTAL A PAGAR", "VALOR TOTAL") ganha;
 * "TOTAL" a secas e "TOTAL DOS ITENS" só entram como reserva.
 */
export function totalImpresso(texto) {
  const gerais = [];
  const reservas = [];
  for (const linha of String(texto || "").split(/\r?\n/)) {
    // Desconto e parcela são linhas com dinheiro que não são total.
    if (/desconto|parcial|pago\s+em|saldo\s+anterior/i.test(linha)) continue;
    const l = linha.replace(/\s+/g, " ");
    const vs = valores(l);
    if (!vs.length) continue;
    const v = paraNumero(vs[vs.length - 1].txt);
    if (v == null) continue;
    if (/\btotal\s+(?:a\s+pagar|da\s+compra|geral|do\s+cupom|pago)\b|\bvalor\s+total\b/i.test(l)) gerais.push(v);
    // `(?:^|\s)` é o que barra "SUBTOTAL": o "TOTAL" dele não começa a linha.
    else if (/(?:^|\s)total\b/i.test(l) && !/sub\s?total/i.test(l)) reservas.push(v);
  }
  const alvo = gerais.length ? gerais : reservas;
  return alvo.length ? arred2(Math.max(...alvo)) : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// ─── Casamento com o que o app já conhece ───
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Palavras que não distinguem um produto de outro.
 *
 * "LEITE ITALAC INTEGRAL" e "LEITE INTEGRAL NATURAL" precisam casar, mas
 * "QUEIJO MUSSARELA FATIADO" e "QUEIJO MUSSARELA PICADO" não podem — a diferença
 * está em "fatiado"/"picado" e perder isso seria gravar o preço de um no outro.
 * Por isso a lista remove o que é genérico e mantém o que é qualificador.
 */
const GENERICOS = new Set([
  "de", "da", "do", "das", "dos", "em", "com", "sem", "e", "la", "lbs",
  "kg", "gr", "ml", "l", "un", "und", "unid", "cx", "pct", "dz", "pc",
  "ltda", "me", "epp", "sa", "d", "n",
]);

/** Palavras que fazem sentido comparar. Mínimo de 2 letras: "D" não é pista. */
function tokens(nome) {
  const out = new Set();
  // A mesma medida é escrita de jeitos diferentes: a nota imprime "75 G", o
  // catálogo costuma ter "75G". Sem cortar na fronteira dígito/letra, "75g" e
  // "75" são tokens diferentes e o produto nunca casa — e é exatamente o caso
  // do "PIPPOS 75 G CACHORRO QUENTE" da nota real do RN.
  const base = semAcento(nome)
    .replace(/(\d)([a-z])/gi, "$1 $2")
    .replace(/([a-z])(\d)/gi, "$1 $2");
  for (const p of base.replace(/[^a-z0-9\s]/g, " ").split(/\s+/)) {
    if (p.length < 2 || GENERICOS.has(p)) continue;
    out.add(p);
  }
  return out;
}

/**
 * Um token da nota casa com um do catálogo?
 *
 * Igual, ou prefixo a partir de 3 letras. O prefixo cobre a abreviação de
 * cupom — "INT" é "INTEGRAL", "FRANC" é "FRANCES" — que é a regra mais comum de
 * nome encurtado e é o que separa "achar o produto" de "criar um duplicado a
 * cada compra".
 *
 * Igual sai sempre na frente do prefixo. Sem essa ordem, "LEI" casaria com
 * "LEITE" por prefixo quando o próprio nome já trazia "leite": o `find`
 * pegaria a primeira ocorrência da lista, e a palavra errada é a que sobra.
 */
function tokenCasa(a, b) {
  if (a === b) return "igual";
  if (a.length >= 3 && b.startsWith(a)) return "prefixo";
  if (b.length >= 3 && a.startsWith(b)) return "prefixo";
  return null;
}

/**
 * Os dois nomes falam do mesmo produto?
 *
 * Duas condições, e a segunda é assimétrica de propósito:
 *
 *  1. todo token do nome mais curto aparece no mais longo, igual ou por prefixo;
 *  2. o que sobra **só no catálogo** tem que ser genérico — medida, unidade,
 *     embalagem.
 *
 * A 2 é o que impede o estrago. "LEITE INTEGRAL" está inteiro dentro de
 * "Leite Italac Integral 1L", e sem ela casaria — e casaria também com "Leite
 * Ninho Integral 1L". "Italac" é marca, não medida: casar os dois é gravar o
 * preço de um no histórico do outro, e esse erro não aparece nunca mais, porque
 * ninguém vai atrás conferir uma média que parece plausível.
 *
 * A assimetria é o ponto. Palavra sobrando **no catálogo** é perigosa: pode ser
 * a marca que a nota não imprimiu. Palavra sobrando **no cupom** é o contrário,
 * é evidência a favor. "PAO FRANCIS FRANCES" contra o catálogo "Pao Frances"
 * casa, e casar é o certo: "frances" está lá dentro e a sobra é "francis", que
 * é a marca que o usuário digitou uma vez e depois deixou de repetir.
 *
 * E o lado bom do prefixo: "LEITE ITALAC INT 1L" casa com "Leite Italac
 * Integral 1L" porque "INT" cobre "INTEGRAL" por prefixo e não sobra nada. É a
 * abreviação de cupom, que é a regra mais comum de nome encurtado.
 *
 * Por que não pontuação parcial nem similaridade de string: porque o custo do
 * erro é assimétrico. Errar o preço de um item é um número feio; errar o
 * *produto* corrompe uma média que ninguém vai suspectar. Preferi perder um
 * casamento a fazer um errado.
 */
function nomeCombina(receita, alvo) {
  const R = tokens(receita);
  const C = tokens(alvo);
  if (!R.size || !C.size) return false;

  // Nome de um token só casa com outro de um token, e apenas se for o mesmo.
  if (R.size === 1 || C.size === 1) {
    return R.size === 1 && C.size === 1 && [...R][0] === [...C][0];
  }

  const [menor, maior] = R.size <= C.size ? [R, C] : [C, R];
  let porPrefixo = 0;
  for (const t of menor) {
    // Igual primeiro, prefixo só para o que sobrou sem par exato.
    const exato = [...maior].find((u) => u === t);
    const par = exato ?? [...maior].find((u) => tokenCasa(t, u));
    if (par === undefined) return false;
    if (par !== t) porPrefixo++;
  }
  // Dois ou mais tokens casando só por prefixo é coincidência, não o mesmo nome.
  if (porPrefixo > 1) return false;

  // Só o que sobra no CATÁLOGO é problema. A sobra no cupom é o oposto:
  // é evidência a favor, e é por isso que a regra é assimétrica.
  const sobraNoCatalogo = [...C].filter((u) => ![...R].some((t) => tokenCasa(t, u)));
  return sobraNoCatalogo.every((u) => GENERICOS.has(u) || /^\d/.test(u));
}

/**
 * Casa as linhas do cupom com o que o app já conhece.
 *
 * A ordem de tentativa é código de barras primeiro, nome depois, e é essa
 * ordem que dá a confiança: quando o código bate, não há dúvida; quando só o
 * nome bate, o app diz que foi pelo nome — porque o nome na nota é abreviado,
 * truncado, e às vezes com o peso grudado ("LEITE ITALAC INT 1L"). Mostrar a
 * origem do casamento é o que permite ao usuário desconfiar do resultado.
 *
 * Cada produto do contexto é usado **uma vez**. Sem isso, duas linhas de
 * "LEITE" na mesma nota casariam com o mesmo leite do catálogo, e o preço
 * gravado seria o de um deles repetido.
 *
 * @param {object[]} itens saída de `analisarCupom().itens`
 * @param {{carrinho?: object[], catalogo?: object[]}} [contexto]
 *   `carrinho`: itens já escaneados nesta sessão — `{ nome, codigo }`
 *   `catalogo`: produtos do Grocy — `{ nome, barcodes: [], id }`
 * @returns {object[]} uma decisão por linha, na ordem do cupom
 */
export function reconciliar(itens, contexto = {}) {
  // `contexto = {}` só cobre undefined; quem chama passando null explicitamente
  // não pode derrubar o app no meio da leitura de um cupom.
  const ctx = contexto || {};
  const carrinho = Array.isArray(ctx.carrinho) ? ctx.carrinho : [];
  const catalogo = Array.isArray(ctx.catalogo) ? ctx.catalogo : [];

  // Índice código → origem. O carrinho ganha do catálogo: o que você está
  // segurando agora é mais provável ser o que está no cupom.
  const porCodigo = new Map();
  for (const p of catalogo) for (const b of p.barcodes || []) if (b) porCodigo.set(String(b), { ...p, como: "catalogo" });
  for (const p of carrinho) if (p.codigo) porCodigo.set(String(p.codigo), { ...p, como: "carrinho" });

  const usados = new Set();
  const marcaUsado = (p) => {
    if (p && p.id != null) usados.add(p.id);
    else if (p && p.codigo) usados.add("c:" + p.codigo);
    else if (p && p.nome) usados.add("n:" + p.nome);
  };
  const disponivel = (p) => {
    if (p.id != null) return !usados.has(p.id);
    if (p.codigo) return !usados.has("c:" + p.codigo);
    return p.nome ? !usados.has("n:" + p.nome) : false;
  };

  const linhas = [];

  // 1ª passada: código de barras. É o único casamento sem ambiguidade.
  // A disponibilidade é conferida aqui também, e não só na passada por nome:
  // cupom repete código quando o mesmo item é pesado em duas baladas, e sem
  // essa checagem as duas linhas casariam com o mesmo produto e o preço
  // dele entraria no histórico duas vezes.
  for (const item of itens) {
    const alvo = item.codigo ? porCodigo.get(String(item.codigo)) : null;
    if (alvo && disponivel(alvo)) {
      marcaUsado(alvo);
      linhas.push({ item, alvo, como: alvo.como });
    } else {
      linhas.push({ item, alvo: null, como: null });
    }
  }

  // 2ª passada: nome, só para os que sobraram sem par. A comparação usa o nome
  // sem o tamanho, porque é o tamanho que separa as variantes.
  const todos = [...carrinho, ...catalogo];
  for (const linha of linhas) {
    if (linha.alvo) continue;
    const busca = linha.item.nomeComparacao || linha.item.nome;
    for (const p of todos) {
      if (!disponivel(p)) continue;
      if (nomeCombina(busca, p.nome)) {
        linha.alvo = p;
        linha.como = "nome";
        marcaUsado(p);
        break;
      }
    }
  }

  return linhas.map(({ item, alvo, como }) => ({
    // `nome` é o que a nota disse e o que vira produto; tamanho faz parte da
    // identidade e não pode ser jogado fora.
    nome: item.nome,
    nomeComparacao: item.nomeComparacao || item.nome,
    codigo: item.codigo || (alvo && alvo.codigo) || null,
    quantidade: item.quantidade ?? 1,
    unidade: item.unidade,
    // O preço que entra no histórico é o unitário real (total ÷ quantidade),
    // não o unitário impresso: em cupom com desconto eles são valores diferentes.
    preco: item.precoUnit,
    total: item.total,
    // Preço de prateleira: só o que for positivo. No DANFE NFC-e a coluna antes
    // do total é o DESCONTO, e sem desconto ela vem "0,00" — mostrar "prateleira
    // R$ 0,00" é pior que não mostrar, porque parece que o item era de graça.
    precoDePrateleira: item.unitarioImpresso > 0 ? item.unitarioImpresso : null,
    // O preço que o app tinha antes da nota. É o outro lado da comparação: sem
    // ele a tela mostra só o que a nota cobrou, e a pessoa não consegue ver o
    // que o caixa mudou em relação ao que ela tinha anotado.
    precoNoCarrinho: precoRegistradoDe(alvo),
    // A diferença já classificada: "igual", "arredondamento" ou "divergencia".
    diferenca: diferencaDePreco(precoRegistradoDe(alvo), item.precoUnit),
    alvo: alvo ? { nome: alvo.nome, id: alvo.id ?? null } : null,
    como,
    // Casamento de nome que é o **mesmo** nome, palavra por palavra. É o que
    // autoriza escrever o preço da nota no item do carrinho.
    //
    // A regra contra escrever preço por nome existe porque "LEITE ITALAC INT"
    // casa com "Leite Italac Integral" e também com "Leite Ninho Integral" — e
    // escolher o errado grava o preço de um no histórico do outro. Quando os
    // nomes são idênticos não há o que escolher. E é o caso comum: nota de
    // mercado quase nunca imprime código de barras, então sem esta distinção
    // o app nunca ajustaria preço de cupom para ninguém.
    nomeExato: Boolean(alvo) && mesmoNome(item.nome, alvo.nome),
    confianca: como === "carrinho" || como === "catalogo" ? "certa" : como === "nome" ? "media" : "nenhuma",
  }));
}

/**
 * Os dois nomes dizem o mesmo produto, sem sobrar palavra de nenhum lado?
 *
 * Esta é a condição que **autoriza mexer no preço**, então é bem mais restrita
 * que `nomeCombina`. Aí a regra já é assimétrica de propósito: sobra no cupom
 * é evidência a favor. Aqui não pode sobrar nada, em nenhum dos dois lados —
 * senão "LEITE INTEGRAL" casaria com "LEITE DESNATADO INTEGRAL" e o preço de um
 * entraria no histórico do outro.
 *
 * A única diferença aceita é a **abreviação**, que é a regra mais comum de nome
 * encurtado em cupom: a nota escreve "INT" onde o catálogo tem "INTEGRAL", e a
 * pessoa que digitou no mercado também não escreve igual. Exigir igualdade
 * literal fazia o app casar o item e mesmo assim se recusar a corrigir o preço
 * — que é o pior dos dois mundos.
 *
 * Por isso o par tem que ser **único** dos dois lados: cada token da nota casa
 * com exatamente um token do catálogo, e nenhum é usado duas vezes. Sem essa
 * exclusividade, "INTEGRAL" casaria com "INTEGRAL" e "INTEGRAL" de novo, e
 * "DESNATADO" ficaria sem par nenhum.
 *
 * E por isso a contagem de palavras é igual dos dois lados. Sobra é o que
 * machuca aqui: em `nomeCombina` sobrar no cupom é evidência a favor — a nota
 * repete a marca e o app não a conhece, e "PAO FRANCIS FRANCES" contra "Pao
 * Frances" é o mesmo pão. Mas para **escrever preço** não dá para abrir essa
 * exceção: a sobra na nota pode ser marca, e também pode ser qualificador, e
 * "COCA COLA ZERO" contra "Coca Cola" é o estrago exato que a regra existe para
 * impedir. Sem dicionário que separe "francis" de "zero", a sobra impede a
 * correção automática — o item casa, aparece na conferência, e a pessoa decide.
 */
function mesmoNome(a, b) {
  const R = [...tokens(a)];
  const C = [...tokens(b)];
  if (!R.length || !C.length || R.length !== C.length) return false;

  const usados = new Set();
  for (const t of R) {
    const candidatos = C.filter((u) => !usados.has(u) && tokenCasa(t, u));
    // Zero candidatos é nome diferente. Mais de um é ambíguo, e ambíguo não
    // autoriza escrever preço.
    if (candidatos.length !== 1) return false;
    usados.add(candidatos[0]);
  }
  return usados.size === C.length;
}