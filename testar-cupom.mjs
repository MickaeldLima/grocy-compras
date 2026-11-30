/**
 * Testa o parser de cupom (compras/js/cupom.js).
 *
 * São cupons digitados à mão, imitando os formatos que aparecem nas notas.
 * O ponto não é testar se o parser acerta um caso feliz já preparado — é
 * botar na frente dele as formas que quebram parser de verdade:
 *
 *   · cabeçalho de loja virando "produto" (nome, CNPJ, endereço, coluna)
 *   · troco e parcela virando "produto" depois da lista
 *   · preço de prateleira contra preço de caixa (o descconto)
 *   · "1L" dentro do nome sendo lido como quantidade
 *   · peso com três casas ("0,500 KG") não virando R$ 0,50
 *
 * arquivo: testar-cupom.mjs   ·   rodar: node testar-cupom.mjs
 */

const caminho = "file:///C:/Users/Mick/Documents/Projetos/grocy-compras/compras/js/";
const C = await import(caminho + "cupom.js");

let passou = 0, falhou = 0;
function eq(real, esperado, msg) {
  const okv = Object.is(real, esperado) ||
    (typeof real === "number" && typeof esperado === "number" && Math.abs(real - esperado) < 1e-9);
  if (okv) { passou++; console.log("  ok   " + msg); }
  else { falhou++; console.log(`  FALHA ${msg}\n         esperado ${JSON.stringify(esperado)}, veio ${JSON.stringify(real)}`); }
}
function ok(cond, msg) { eq(!!cond, true, msg); }
function grupo(titulo) { console.log("\n" + titulo); }

// ─────────────────────────────────────────────────────────────────────────────
// Fixture 1: o formato mais comum. Tudo numa linha: nome, qtd, unitário, total.
grupo("[1] formato de linha única, com desconto e peso");
const CUPOM_A = [
  "******************************************",
  "        SUPERMERCADO EXEMPLO LTDA",
  "        CNPJ 12.345.678/0001-95",
  "IE 1234567 - RUA DAS FLORES, 100 - RECIFE - PE",
  "******************************************",
  "CUPOM: 0001  TERM: 01  OP: 1234  05/10/2026 18:22",
  "------------------------------------------",
  "ITEM              QTD    VL.UN    VL.TOT",
  "------------------------------------------",
  "LEITE ITALAC INTEGRAL 1L 1 UN 6,49 6,49",
  "ARROZ TIO JOAO 5KG 2 UN 24,90 49,80",
  "PAO FRANCIS FRANCES 0,500 KG 14,00 7,00",
  "OLEO SOYA 900ML 1 UN 9,99 7,29",
  "------------------------------------------",
  "Qtd total de itens: 4",
  "TOTAL DOS ITENS 65,58",
  "DESCONTO 5,00",
  "TOTAL A PAGAR 70,58",
  "FORMA DE PAGAMENTO CARTAO DE CREDITO",
  "PARCELAS 2 X 35,29",
  "TROCO 0,00",
  "******************************************",
  "OBRIGADO PELA PREFERENCIA",
].join("\n");

const a = C.analisarCupom(CUPOM_A);
eq(a.ok, true, "reconhece o cupom");
eq(a.itens.length, 4, "quatro itens — cabeçalho, rodapé e troco não entraram como produto");
eq(a.total, 70.58, "soma das linhas dá o total do cupom");
eq(a.totalImpresso, 70.58, "lê o total impresso, não o dos itens nem o desconto");
eq(a.confere, true, "soma das linhas confere com o impresso");
eq(a.chave, null, "sem chave de acesso, devolve nulo em vez de inventar uma");

const leite = a.itens.find((i) => /LEITE/.test(i.nome));
eq(leite.total, 6.49, "o leite custou 6,49");
eq(leite.precoUnit, 6.49, "preço unitário do leite");
eq(leite.quantidade, 1, "quantidade 1");
eq(leite.unidade, "un", "unidade 'un' — não 'l' do '1L' que está no nome");

const oleo = a.itens.find((i) => /OLEO/.test(i.nome));
eq(oleo.total, 7.29, "o óleo saiu por 7,29");
eq(oleo.precoUnit, 7.29, "preço gravado é o que saiu no cartão, não o 9,99 de prateleira");
eq(oleo.unitarioImpresso, 9.99, "mas o preço de prateleira fica guardado para comparação");

const arroz = a.itens.find((i) => /ARROZ/.test(i.nome));
eq(arroz.quantidade, 2, "arroz: 2 unidades");
eq(arroz.total, 49.8, "arroz: 49,80");
eq(arroz.precoUnit, 24.9, "arroz: 24,90 por unidade");

const pao = a.itens.find((i) => /PAO FRANCIS/.test(i.nome));
eq(pao.quantidade, 0.5, "pão: meio quilo");
eq(pao.unidade, "peso", "pão marcado como peso");
eq(pao.precoUnit, 14, "pão: 14,00 por quilo");
eq(pao.total, 7, "pão: 7,00 no cupom");

eq(a.cnpj ?? a.loja?.cnpj, "12345678000195", "acha o CNPJ da loja no cabeçalho");
eq(a.data, "2026-10-05", "lê a data do cupom");

// ─────────────────────────────────────────────────────────────────────────────
// Fixture 2: nome numa linha, código e preço na outra.
grupo("[2] nome numa linha, código e preço na seguinte");
const CUPOM_B = [
  "ATACADAO DO BAIXO",
  "CNPJ 11.222.333/0001-81",
  "------------------------------",
  "7891000053508",
  "LEITE INTEGRAL NATURAL 1L",
  "1 UN 6,49 6,49",
  "7891910000197",
  "ARROZ AGULHINHA TIPO 1 1KG",
  "2 UN 5,49 10,98",
  "------------------------------",
  "TOTAL 17,47",
].join("\n");

const b = C.analisarCupom(CUPOM_B);
eq(b.itens.length, 2, "dois itens");
eq(b.itens[0].nome, "LEITE INTEGRAL NATURAL 1L", "nome preserva o tamanho: 1L é identidade do produto");
eq(b.itens[0].nomeComparacao, "LEITE INTEGRAL NATURAL", "para comparar, o tamanho sai — e só ele");
eq(b.itens[0].codigo, "7891000053508", "código vem da linha de cima");
eq(b.itens[0].total, 6.49, "preço vem da linha de baixo");
eq(b.itens[1].quantidade, 2, "segunda linha: 2 unidades");
eq(b.itens[1].precoUnit, 5.49, "5,49 por unidade");
eq(b.total, 17.47, "soma confere");

// ─────────────────────────────────────────────────────────────────────────────
// Fixture 3: nome e preço na mesma linha, código solto na frente.
grupo("[3] código solto na mesma linha do nome");
const c = C.analisarCupom([
  "CODIGO PRODUTO QTD VL.UN VL.TOT",
  "7891000053508 LEITE ITALAC 1L 1 UN 6,49 6,49",
  "7896004000238 BISCOITO MAIZENA 200G 3 UN 3,29 9,87",
  "TOTAL 16,36",
].join("\n"));
eq(c.itens.length, 2, "dois itens");
eq(c.itens[0].codigo, "7891000053508", "código na frente do nome");
eq(c.itens[0].nome, "LEITE ITALAC 1L", "nome limpo do código, tamanho preservado");
eq(c.itens[0].nomeComparacao, "LEITE ITALAC", "para comparar, sem o código e sem o tamanho");
eq(c.itens[1].quantidade, 3, "segunda linha: 3 unidades");
eq(c.itens[1].precoUnit, 3.29, "3,29 por unidade");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[4] o que NÃO pode virar produto");
const sujos = C.analisarCupom([
  "SUPERMERCADO BOM PRECO LTDA",
  "CNPJ 12.345.678/0001-95",
  "Rua das Acacias, 250 - Bairro Boa Vista - RECIFE - PE",
  "CEP 50.000-000 Telefone (81) 3333-4444",
  "--------------------------------",
  "REFEICAO 1 UN 3,50 3,50",
  "--------------------------------",
  "TROCO 10,00",
  "MOEDA 10,00",
  "CARTao Visa final 4321",
  "AUTORIZACAO 009999",
  "VENDEDOR: MARIA",
  "CPF DO CONSUMIDOR 123.456.789-09",
  "PROJETO REBLICA",
  "PROTECDOR AUDITIVO",
].join("\n"));
eq(sujos.itens.length, 1, "só a refeição; troco, moeda, cartão, autorização, vendedor, CPF e propaganda fora");
eq(sujos.itens[0].nome, "REFEICAO", "e o nome certo");
eq(sujos.total, 3.5, "total só da refeição");

const semColuna = C.analisarCupom([
  "PADARIA SAO JOSE",
  "PAO FRANCES 7,00",
  "BOLACHA 4,50",
  "TOTAL 11,50",
].join("\n"));
eq(semColuna.itens.length, 2, "sem coluna de quantidade, as linhas ainda são produtos");
eq(semColuna.itens[0].total, 7, "pão 7,00");
eq(semColuna.itens[0].quantidade, null, "e sem quantidade inventada");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[5] dinheiro não é peso, e peso não é dinheiro");
const misto = C.analisarCupom([
  "CARNE BOVINA GROUND 1KG",
  "1,250 KG 39,90 49,88",
  "PEITO DE FRANGO CONGELADO",
  "0,750 KG 17,90 13,43",
  "TOTAL 63,31",
].join("\n"));
eq(misto.itens.length, 2, "as duas linhas de peso");
eq(misto.itens[0].quantidade, 1.25, "1,250 kg lido como 1,25 — não como R$ 1,25");
eq(misto.itens[0].precoUnit, 39.9, "39,90 por quilo (49,88 / 1,25)");
eq(misto.itens[0].total, 49.88, "49,88 na linha");
eq(misto.itens[1].quantidade, 0.75, "0,750 kg lido como 0,75");
eq(misto.itens[1].unidade, "peso", "marcado como peso");
eq(misto.itens[0].unidade, "peso", "o primeiro também");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[6] chave de acesso");
const CHAVE = "2626 1012 3456 7800 0195 6500 1000 0001 2310 0000 0001";
const CHAVE44 = CHAVE.replace(/\s/g, "");
eq(CHAVE44.length, 44, "a chave de referência tem 44 dígitos (PE, AAMM 2610)");
const comChave = C.analisarCupom([
  "CHAVE DE ACESSO",
  CHAVE,
  "CONSULTE EM WWW.FAZENDA.PE.GOV.BR",
  "REFEICAO 1 UN 3,50 3,50",
  "TOTAL 3,50",
].join("\n"));
eq(comChave.chave, CHAVE44, "a chave sai com os 44 dígitos, sem os separadores");

const chaveQuebrada = C.analisarCupom([
  "2626 1012 3456 7800 0195 6500 1000",
  "0001 2310 0000 0001",
  "REFEICAO 1 UN 3,50 3,50",
].join("\n"));
eq(chaveQuebrada.chave, CHAVE44, "chave partida entre duas linhas também vale");

const chaveSuja = C.analisarCupom([
  "OP: 1234 TERM: 01 " + CHAVE,
  "REFEICAO 1 UN 3,50 3,50",
].join("\n"));
eq(chaveSuja.chave, CHAVE44,
  "colada no número do terminal, a validação de UF/AAMM acha a janela certa");

eq(C.analisarCupom("TOTAL 10,00").chave, null, "número de cupom não vira chave");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[7] divergência entre a soma e o impresso");
const furado = C.analisarCupom([
  "LEITE 1 UN 6,49 6,49",
  "PAO 1 UN 7,00 7,00",
  "TOTAL 20,00",
].join("\n"));
eq(furado.confere, false, "3,51 de diferença entre 13,49 e 20,00");
ok(/não bate/.test(furado.motivo || ""), "e diz o que aconteceu: " + furado.motivo);

const semImpresso = C.analisarCupom(["LEITE 1 UN 6,49 6,49", "PAO 1 UN 7,00 7,00"].join("\n"));
eq(semImpresso.totalImpresso, null, "sem rodapé, o total impresso é nulo");
eq(semImpresso.confere, true, "e não há o que comparar — não é divergência");

// ─────────────────────────────────────────────────────────────────────────────
// Dani-fi real, de uma NFC-e do RN lida na consulta da SEFAZ em 09/10/2026.
// É o formato que o app recebe quando a pessoa resolve o código anti-robô:
// tabela em colunas, com TAB, e a primeira coluna sendo a numeração do item.
grupo("[7b] DANFE NFC-e em colunas (texto real da SEFAZ)");
const DANFE = [
  "GOVERNO DO ESTADO DO RIO GRANDE DO NORTE",
  "SECRETARIA DE ESTADO DA TRIBUTAÇÃO",
  "DANFE NFC-e - Documento Auxiliar da Nota Fiscal do Consumidor Eletrônica",
  "NÚMERO: 190751 SÉRIE: 105",
  "Emitente:",
  "RAZÃO SOCIAL: DOCELANDIA COMERCIO DE DOCES LTDA (01)",
  "NOME FANTASIA: DOCE 01 - AV CEL ESTEVAM 616",
  "CNPJ: 08.684.477/0002-26 | IE: 20.204.885-3",
  "ENDEREÇO: AVENIDA CORONEL ESTEVAM, 616, BLOCO A, ALECRIM, NATAL, RN, 59031-000",
  "Destinatário: CONSUMIDOR NÃO IDENTIFICADO",
  "\tItem\tDescrição\tQtde.\tUnid.\tVl. unid.\tDesconto\tVl. total",
  "\t001\tPIPPOS 75 G CACHORRO QUENTE\t1,0\tUN\t3,99\t0,00\t3,99",
  "\t002\tPIPPOS 75 G BACON\t1,0\tUN\t3,99\t0,00\t3,99",
  "Valor Total dos Produtos (R$)\t7,98",
  "Valor Descontos (R$)\t0,00",
  "Valor Pago (R$)\t7,98",
  "Forma Pagamento\tNão catalogado",
  "CHAVE DE ACESSO NFC-e",
  "24261008684477000226651050001907511020783396",
  "Data de Emissão: 09/10/2026 12:32:38",
  "Protocolo: 224260369750111",
  "Situação: Autorizada",
].join("\n");

const danfe = C.analisarCupom(DANFE);
ok(danfe.ok, "DANFE é reconhecida como cupom");
eq(danfe.itens.length, 2, "os dois itens da nota entram");
eq(danfe.total, 7.98, "soma dos itens: 2 × R$ 3,99");
eq(danfe.totalImpresso, 7.98, "e bate com o Valor Pago impresso");
ok(danfe.confere, "conferência passa");
eq(danfe.chave, "24261008684477000226651050001907511020783396", "chave de acesso sai da nota");
eq(danfe.data, "2026-10-09", "data de emissão sai da nota");
eq(danfe.loja?.nome, "DOCELANDIA COMERCIO DE DOCES LTDA", "nome da loja sai do rótulo, sem o nº do estabelecimento");
eq(danfe.loja?.cnpj, "08684477000226", "CNPJ sem máscara");

// A numeração do item não pode virar parte do nome: "001 PIPPOS…" nunca casa
// com o "Pippos…" que já está no catálogo.
eq(danfe.itens[0].nome, "PIPPOS 75 G CACHORRO QUENTE", "número da linha sai do nome, mas o tamanho fica");
eq(danfe.itens[0].nomeComparacao, "PIPPOS CACHORRO QUENTE", "na comparação o tamanho também sai");
eq(danfe.itens[0].quantidade, 1, "quantidade 1,0 lida");
eq(danfe.itens[0].precoUnit, 3.99, "preço unitário do caixa");
eq(danfe.itens[0].total, 3.99, "total da linha");

// A coluna antes do total no DANFE é o DESCONTO ("0,00" quando não houve), e
// não o preço de prateleira. Mostrar R$ 0,00 de prateleira parece item grátis.
const reconciliado = C.reconciliar(danfe.itens, { carrinho: [], catalogo: [] });
eq(reconciliado[0].precoDePrateleira, null, "desconto 0,00 não vira preço de prateleira");
eq(reconciliado[0].preco, 3.99, "e o preço real continua sendo o do caixa");

// Nome idêntico autoriza a correção de preço; nome parecido, não. Nota de
// mercado quase nunca tem código de barras impresso, então sem essa distinção
// o app nunca ajustaria preço de cupom para ninguém.
const casaExata = C.reconciliar(danfe.itens, { carrinho: [{ nome: "PIPPOS 75 G CACHORRO QUENTE" }], catalogo: [] });
ok(casaExata[0].nomeExato, "nome igual na nota e no carrinho: casamento exato");
const casaParcial = C.reconciliar(danfe.itens, { carrinho: [{ nome: "PIPPOS CACHORRO QUENTE" }], catalogo: [] });
eq(casaParcial[0].alvo?.nome, "PIPPOS CACHORRO QUENTE", "nome sem o tamanho ainda casa");
ok(!casaParcial[0].nomeExato, "mas sem o tamanho não é exato — e não pode mexer no preço");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[8] entradas degeneradas");
eq(C.analisarCupom("").ok, false, "texto vazio");
eq(C.analisarCupom("   \n  ").ok, false, "só espaço");
eq(C.analisarCupom(null).ok, false, "null");
eq(C.analisarCupom(undefined).ok, false, "undefined");
eq(C.analisarCupom(123).ok, false, "número solto");
eq(C.analisarCupom("ABC DEF GHI").ok, false, "texto sem nenhum número");
ok(/nenhuma linha/.test(C.analisarCupom("ABC DEF GHI").motivo || ""), "com motivo legível");

const soLixo = C.analisarCupom([
  "**********",
  "----------",
  "----------",
  "==========",
].join("\n"));
eq(soLixo.ok, false, "só moldura e divisores não são cupom");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[9] totalImpresso escolhe o total geral, não o subtotal");
const doisTotais = C.totalImpresso([
  "SUBTOTAL 13,49",
  "TOTAL DOS ITENS 13,49",
  "DESCONTO 2,00",
  "TOTAL A PAGAR 11,49",
].join("\n"));
eq(doisTotais, 11.49, "o maior valor de total, pulando o subtotal e o desconto");

eq(C.totalImpresso("nada aqui"), null, "sem linha de total, nulo");
eq(C.totalImpresso(""), null, "texto vazio, nulo");
eq(C.totalImpresso(null), null, "null, nulo");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[10] o peso do nome não pode virar preço");
// "LEITE 1L" é nome com volume; "1 UN" é coluna. Se a quantidade vier do
// começo do texto, "1L" ganha e o item sai errado.
const nomeComVolume = C.analisarCupom([
  "AGUA MINERAL 1,5L 2 UN 4,50 9,00",
  "TOTAL 9,00",
].join("\n"));
eq(nomeComVolume.itens.length, 1, "uma linha, um item");
eq(nomeComVolume.itens[0].quantidade, 2, "quantidade vem da coluna, não do '1,5L' do nome");
eq(nomeComVolume.itens[0].total, 9, "total da linha");

// ─────────────────────────────────────────────────────────────────────────────
// ─── Casamento com o que o app já conhece ───
// ─────────────────────────────────────────────────────────────────────────────
grupo("[11] casamento por codigo de barras, sem discussao");
const ctx = {
  carrinho: [{ nome: "Leite Italac Integral 1L", codigo: "7891000053508", id: 1 }],
  catalogo: [
    { nome: "Arroz Tio Joao Tipo 1 1kg", barcodes: ["7891910000197"], id: 2 },
    { nome: "Pao Frances", barcodes: [], id: 3 },
    { nome: "Oleo de Soja 900ml", barcodes: ["7896105000743"], id: 4 },
  ],
};
const porCodigo = C.reconciliar([
  { nome: "LEITE ITALAC INTEGRAL", codigo: "7891000053508", quantidade: 1, unidade: "un", precoUnit: 6.49, total: 6.49, unitarioImpresso: 6.49 },
], ctx);
eq(porCodigo[0].alvo?.id, 1, "código bate com o item do carrinho");
eq(porCodigo[0].como, "carrinho", "e o app diz de onde veio");
eq(porCodigo[0].confianca, "certa", "confiança máxima");

const soCatalogo = C.reconciliar([
  { nome: "OLEO SOYA 900ML", codigo: "7896105000743", quantidade: 1, unidade: "un", precoUnit: 7.29, total: 7.29, unitarioImpresso: 9.99 },
], ctx);
eq(soCatalogo[0].alvo?.id, 4, "código bate com um produto do catálogo");
eq(soCatalogo[0].como, "catalogo", "mesmo sem estar no carrinho, é casamento certo");
eq(soCatalogo[0].preco, 7.29, "o preço gravado é o que saiu no cartão");
eq(soCatalogo[0].precoDePrateleira, 9.99, "e o de prateleira fica disponível para comparação");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[12] casamento por nome: quando aceita e quando recusa");
const porNome = C.reconciliar([
  { nome: "ARROZ TIO JOAO TIPO 1", codigo: null, quantidade: 2, unidade: "un", precoUnit: 5.49, total: 10.98, unitarioImpresso: 5.49 },
  { nome: "PAO FRANCES", codigo: null, quantidade: 1, unidade: "un", precoUnit: 14, total: 14, unitarioImpresso: 14 },
], ctx);
eq(porNome[0].alvo?.id, 2, "nome da nota, abreviado e sem o peso, casa com o do catálogo");
eq(porNome[0].como, "nome", "mas o app registra que casou pelo nome, não pelo código");
eq(porNome[0].confianca, "media", "confiança média — o usuário precisa olhar");
eq(porNome[0].codigo, null, "e sem código no cupom, o código continua null");
eq(porNome[1].alvo?.id, 3, "segunda linha casa pelo nome");

// O que NÃO pode casar. Cada linha aqui, casando errado, grava o preço de um
// produto no histórico de outro — e esse tipo de erro não aparece depois.
const naoCasa = C.reconciliar([
  { nome: "QUEIJO MUSSARELA PICADO", codigo: null, quantidade: 1, precoUnit: 12, total: 12 },
], {
  catalogo: [
    { nome: "Queijo Mussarela Fatiado", barcodes: [], id: 10 },
    { nome: "Queijo Mussarela Inteiro", barcodes: [], id: 11 },
  ],
});
eq(naoCasa[0].alvo, null, "PICADO não casa com FATIADO nem com INTEIRO — e é \"picado\" que distingue um do outro");
eq(naoCasa[0].confianca, "nenhuma", "e fica sem par, para o usuário decidir");

const generico = C.reconciliar([
  { nome: "LEITE INTEGRAL", codigo: null, quantidade: 1, precoUnit: 5, total: 5 },
], { catalogo: [{ nome: "Leite Italac Integral 1L", barcodes: [], id: 1 }] });
eq(generico[0].alvo, null, "\"LEITE INTEGRAL\" não entra em \"Leite Italac Integral 1L\" — nome de 1 token contra 3 não é casamento");

const soUmToken = C.reconciliar([
  { nome: "LEITE", codigo: null, quantidade: 1, precoUnit: 5, total: 5 },
], { catalogo: [{ nome: "Leite Italac Integral 1L", barcodes: [], id: 1 }] });
eq(soUmToken[0].alvo, null, "\"LEITE\" sozinho também não: senão toda linha de leite casaria com o mesmo produto");

const iguais = C.reconciliar([
  { nome: "MISTURA", codigo: null, quantidade: 1, precoUnit: 5, total: 5 },
], { catalogo: [{ nome: "Mistura", barcodes: [], id: 1 }] });
eq(iguais[0].alvo?.id, 1, "mas dois nomes de um token iguais casam, porque só são idênticos");

const acento = C.reconciliar([
  { nome: "PAO FRANCÊS", codigo: null, quantidade: 1, precoUnit: 14, total: 14 },
], { catalogo: [{ nome: "Pao Frances", barcodes: [], id: 3 }] });
eq(acento[0].alvo?.id, 3, "acento e caixa não atrapalham: PÃO FRANCÊS casa com Pao Frances");

const qualificador = C.reconciliar([
  { nome: "PAO FRANCÊS", codigo: null, quantidade: 1, precoUnit: 14, total: 14 },
], { catalogo: [{ nome: "Pao Frances Tradicional", barcodes: [], id: 3 }] });
eq(qualificador[0].alvo, null,
  "mas \"Tradicional\" é qualificador, não medida — do mesmo jeito que \"Italac\", então também barra");

const generico2 = C.reconciliar([
  { nome: "ACHOCOLATADO", codigo: null, quantidade: 1, precoUnit: 9, total: 9 },
], { catalogo: [{ nome: "Achocolatado", barcodes: [], id: 20 }] });
eq(generico2[0].alvo?.id, 20, "\"ACHOCOLATADO\" e \"Achocolatado\" casam — acento é o mesmo nome");

const maisEspecifico = C.reconciliar([
  { nome: "PAO FRANCIS FRANCES", codigo: null, quantidade: 1, precoUnit: 14, total: 14 },
], { catalogo: [{ nome: "Pao Frances", barcodes: [], id: 3 }] });
eq(maisEspecifico[0].alvo?.id, 3,
  "a assimetria: palavra a mais no CUPOM é evidência a favor, então casar é o certo");

const maisVago = C.reconciliar([
  { nome: "LEITE ITALAC INTEGRAL 1L", codigo: null, quantidade: 1, precoUnit: 6.49, total: 6.49 },
], { catalogo: [{ nome: "Leite Italac", barcodes: [], id: 30 }] });
eq(maisVago[0].alvo?.id, 30,
  "e o inverso também: catálogo mais curto que o cupom casa, porque a sobra é da nota");

const marcaNaNota = C.reconciliar([
  { nome: "OLEO SOYA 900ML", codigo: null, quantidade: 1, precoUnit: 7.29, total: 7.29 },
], { catalogo: [{ nome: "Oleo de Soja 900ml", barcodes: [], id: 4 }] });
eq(marcaNaNota[0].alvo, null,
  "mas \"SOYA\" (marca) e \"SOJA\" (produto) não casam por nenhum lado — e o app não adivinha que são o mesmo óleo");

const prefixado = C.reconciliar([
  { nome: "LEITE ITALAC INT 1L", codigo: null, quantidade: 1, precoUnit: 6.49, total: 6.49 },
], { catalogo: [{ nome: "Leite Italac Integral 1L", barcodes: [], id: 31 }] });
eq(prefixado[0].alvo?.id, 31, "abreviação de cupom casa por prefixo: \"INT\" cobre \"INTEGRAL\" e não sobra palavra");

const doisPrefixos = C.reconciliar([
  { nome: "PAO FRANC FRANCES", codigo: null, quantidade: 1, precoUnit: 14, total: 14 },
], { catalogo: [{ nome: "Pao Frances Tradicional", barcodes: [], id: 40 }] });
eq(doisPrefixos[0].alvo, null,
  "dois tokens casando só por prefixo é coincidência, não o mesmo nome — aqui nem sobra palavra, e ainda assim não casa");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[13] um produto, um casamento");
const duplicado = C.reconciliar([
  { nome: "LEITE", codigo: null, quantidade: 1, precoUnit: 5, total: 5 },
  { nome: "LEITE", codigo: null, quantidade: 1, precoUnit: 5.5, total: 5.5 },
], { catalogo: [{ nome: "Leite", barcodes: [], id: 1 }] });
eq(duplicado[0].alvo?.id, 1, "a primeira linha de leite casa");
eq(duplicado[1].alvo, null, "a segunda não: cada produto entra uma vez, senão o preço do primeiro gravaria duas vezes");

const doisCodigos = C.reconciliar([
  { nome: "ITEM A", codigo: "111", quantidade: 1, precoUnit: 5, total: 5 },
  { nome: "ITEM B", codigo: "111", quantidade: 1, precoUnit: 6, total: 6 },
], { catalogo: [{ nome: "Item Unico", barcodes: ["111"], id: 1 }] });
eq(doisCodigos[0].alvo?.id, 1, "mesmo código repetido no cupom: a primeira leva");
eq(doisCodigos[1].alvo, null, "a segunda vira item sem par");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[14] contexto vazio e formas invalidas");
eq(C.reconciliar([], ctx).length, 0, "nenhuma linha");
eq(C.reconciliar([{ nome: "X", codigo: null, quantidade: 1, precoUnit: 1, total: 1 }], null).length, 1,
  "contexto null não derruba");
eq(C.reconciliar([{ nome: "X", codigo: null, quantidade: 1, precoUnit: 1, total: 1 }], {}).length, 1,
  "contexto {} não derruba");
eq(C.reconciliar([{ nome: "X", codigo: null, quantidade: 1, precoUnit: 1, total: 1 }],
  { catalogo: "nao-e-array" }).length, 1, "catalogo fora do formato não derruba");

const semNome = C.reconciliar([{ codigo: null, quantidade: 1, precoUnit: 1, total: 1 }], ctx);
eq(semNome[0].alvo, null, "item sem nome não casa com nada");

// ─────────────────────────────────────────────────────────────────────────────
// A pegadinha real do cupom: a mesma compra com o mesmo produto em dois tamanhos.
// Sem separar, o app grava o preço do 900ml no 450ml e o histórico vira lixo.
grupo("[15] o mesmo nome em dois tamanhos");
const OIL = C.analisarCupom([
  "OLEO DE SOJA LIZAMORA 900ML 1 UN 9,99 9,99",
  "OLEO DE SOJA LIZAMORA 450ML 1 UN 6,49 6,49",
  "REFRIGERANTE COCA COLA 2L 1 UN 7,49 7,49",
  "REFRIGERANTE COCA COLA 350ML 1 UN 2,99 2,99",
  "TOTAL 26,96",
].join("\n"));
eq(OIL.itens.length, 4, "quatro linhas");
eq(OIL.itens[0].nome !== OIL.itens[1].nome, true, "900ML e 450ML não podem virar o mesmo nome");
eq(OIL.itens[2].nome !== OIL.itens[3].nome, true, "2L e 350ML também");
eq(OIL.itens[0].nome, "OLEO DE SOJA LIZAMORA 900ML", "o tamanho fica no nome como veio impresso");
eq(OIL.itens[1].nome, "OLEO DE SOJA LIZAMORA 450ML", "e na outra linha o outro tamanho");

// E o de longe mais importante: um produto = um par. Senão a linha do 450ml
// casa no 900ml e herda o preço de prateleira errado.
const tam = C.reconciliar(OIL.itens, {
  catalogo: [
    { nome: "Oleo de Soja Lizamora 900ml", barcodes: [], id: 50 },
    { nome: "Oleo de Soja Lizamora 450ml", barcodes: [], id: 51 },
    { nome: "Refrigerante Coca Cola 2l", barcodes: [], id: 52 },
    { nome: "Refrigerante Coca Cola 350ml", barcodes: [], id: 53 },
  ],
});
eq(tam.map((l) => l.alvo?.id).join(","), "50,51,52,53",
  "900ml→900ml, 450ml→450ml, 2l→2l, 350ml→350ml: o par é pelo tamanho, nunca pela posição na lista");
eq(tam.filter((l) => l.alvo).length, 4, "as quatro casaram");
eq(tam.every((l) => l.como === "nome"), true, "todas por nome (o cupom não traz código)");
eq(tam.map((l) => l.preco).join(","), "9.99,6.49,7.49,2.99", "cada linha fica com o preço que foi pago nela");
eq(tam.reduce((s, l) => s + l.total, 0), OIL.total, "os totais batem com o cupom");

// O caminho dangerouso: catálogo com um tamanho só. A nota tem 900 e 450.
// Só um pode casar — o outro tem de ficar para a conferência, senão o preço
// do 900ml gravaria no 450ml.
const soUm = C.reconciliar(OIL.itens, {
  catalogo: [
    { nome: "Oleo de Soja Lizamora 900ml", barcodes: [], id: 60 },
    { nome: "Refrigerante Coca Cola 2l", barcodes: [], id: 61 },
  ],
});
eq(soUm[0].alvo?.id, 60, "900ml casa com o 900ml do catálogo");
eq(soUm[1].alvo, null, "450ml NÃO casa com o 900ml: catálogo diz 900, nota diz 450 — são produtos diferentes");
eq(soUm[1].preco, 6.49, "e mesmo sem par, o preço real da linha continua intacto: 6,49");
eq(soUm[2].alvo?.id, 61, "2L casa com o 2L");
eq(soUm[3].alvo, null, "350ml NÃO casa com o 2L");
eq(soUm[3].preco, 2.99, "preço real preservado: 2,99");
eq(soUm.filter((l) => l.alvo).length, 2, "só duas das quatro casam — as outras duas vão para a conferência");
eq(soUm.filter((l) => l.confianca === "nenhuma").length, 2, "e o app marca exatamente essas duas como sem par");

// ─────────────────────────────────────────────────────────────────────────────
grupo("[16] cupom inteiro, reconciliado");
// Com código impresso, o casamento é por código e o nome nem entra.
const c2 = C.analisarCupom(CUPOM_B);
eq(c2.itens.every((i) => i.codigo), true, "o cupom com código traz o código em todas as linhas");
const l2 = C.reconciliar(c2.itens, {
  catalogo: [
    { nome: "Leite Integral Natural 1L", barcodes: ["7891000053508"], id: 1 },
    { nome: "Arroz Agulhinha Tipo 1 1kg", barcodes: ["7891910000197"], id: 2 },
  ],
});
eq(l2[0].como, "catalogo", "leite casou pelo código");
eq(l2[1].como, "catalogo", "arroz também");
eq(l2[1].preco, 5.49, "preço unitário real do arroz, 10,98 dividido por 2");
eq(l2.reduce((s, l) => s + l.total, 0), 17.47, "os totais somam o cupom");

// Sem código impresso — e é o caso comum — o casamento passa a depender do nome,
// e nem tudo casa. Vale medir isso em vez de supor que casa.
const cupomReal = C.analisarCupom(CUPOM_A);
eq(cupomReal.itens.every((i) => !i.codigo), true, "e o cupom sem código não tem código em nenhuma linha");
const linhas = C.reconciliar(cupomReal.itens, ctx);
eq(linhas.length, 4, "quatro linhas");
eq(linhas.find((l) => /LEITE/.test(l.nome)).alvo?.id, 1, "leite: pelo nome");
eq(linhas.find((l) => /LEITE/.test(l.nome)).como, "nome", "e o app diz que foi pelo nome");
eq(linhas.find((l) => /PAO/.test(l.nome)).alvo?.id, 3, "pão: pelo nome");
eq(linhas.find((l) => /ARROZ/.test(l.nome)).alvo, null,
  "arroz fica sem par: o catálogo diz \"Tipo 1\", a nota não diz — e Tipo 1 contra Tipo 2 é produto diferente");
eq(linhas.find((l) => /OLEO/.test(l.nome)).alvo, null, "óleo fica sem par: SOYA é marca, SOJA é produto");
eq(linhas.find((l) => /OLEO/.test(l.nome)).preco, 7.29, "mas o preço real do óleo continua disponível: 7,29");
eq(linhas.find((l) => /OLEO/.test(l.nome)).precoDePrateleira, 9.99, "e o de prateleira também: 9,99");
eq(linhas.filter((l) => l.confianca === "nenhuma").length, 2,
  "duas das quatro linhas vão para a tela de conferência — é isso que a tela existe para resolver");
eq(linhas.reduce((s, l) => s + l.total, 0), 70.58, "os totais somam o cupom");

// ─── a tabela da página da SEFAZ: uma célula por linha ───
//
// Regressão, vista na primeira consulta bem-sucedida (RN, 09/10/2026). O
// texto vem do `textoDaPagina` do HTML de retorno, e a tabela sai com cada
// célula em uma linha. O parser de linha entendia "1,0" como item sem nome e
// "UN" como nome de produto: a tela mostrava dois itens de nome vazio a
// R$ 0,00, com o total certo. Os totais do rodapé não dependem da lista, e era
// por isso que a nota parecia estar funcionando.
const NFCE_RN = `GOVERNO DO ESTADO DO RIO GRANDE DO NORTE
SECRETARIA DE ESTADO DA TRIBUTAÇÃO
DANFE NFC-e - Documento Auxiliar da Nota Fiscal do Consumidor Eletrônica
NÚMERO: 190751 SÉRIE: 105
Emitente:
RAZÃO SOCIAL: DOCELANDIA COMERCIO DE DOCES LTDA (01)
NOME FANTASIA: DOCE 01 - AV CEL ESTEVAM 616
CNPJ: 08.684.477/0002-26 | IE: 20.204.885-3
ENDEREÇO: AVENIDA CORONEL ESTEVAM, 616, BLOCO A, ALECRIM, NATAL, RN, 59031-000
Destinatário:
CONSUMIDOR NÃO IDENTIFICADO
Item
Descrição
Qtde.
Unid.
Vl. unid.
Desconto
Vl. total
001
PIPPOS 75 G CACHORRO QUENTE
1,0
UN
3,99
0,00
3,99
002
PIPPOS 75 G BACON
1,0
UN
3,99
0,00
3,99
Valor Total dos Produtos (R$)
7,98
Valor Descontos (R$)
0,00
Valor Pago (R$)
7,98
Forma Pagamento
Não catalogado
CHAVE DE ACESSO NFC-e
24261008684477000226651050001907511020783396
Data de Emissão: 09/10/2026 12:32:38
Protocolo: 224260369750111
Situação: Autorizada`;

grupo("[17] a tabela da SEFAZ vem uma célula por linha");

const achatado = C.achatarTabelaNfce(NFCE_RN);
const linhasItem = achatado.split("\n").filter((l) => /^\d{3}\s/.test(l));
eq(linhasItem.length, 2, "os dois itens viram duas linhas");
ok(linhasItem[0].includes("PIPPOS 75 G CACHORRO QUENTE"), "a descrição entra na linha do item");
ok(/001 PIPPOS 75 G CACHORRO QUENTE 1,0 UN 3,99 0,00 3,99/.test(linhasItem[0]),
  "a linha sai na mesma forma do cupom impresso", linhasItem[0]);
ok(achatado.includes("Valor Total dos Produtos (R$)") && achatado.includes("CHAVE DE ACESSO NFC-e"),
  "cabeçalho e rodapé ficam no lugar");

const notaRn = C.analisarCupom(NFCE_RN);
eq(notaRn.ok, true, "a nota é reconhecida");
eq(notaRn.itens.length, 2, "dois itens");
eq(notaRn.itens[0].nome, "PIPPOS 75 G CACHORRO QUENTE", "o nome vem preenchido");
eq(notaRn.itens[1].nome, "PIPPOS 75 G BACON", "e o segundo também");
eq(notaRn.itens[0].precoUnit, 3.99, "preço unitário: 3,99");
eq(notaRn.itens[0].quantidade, 1, "quantidade: 1,0");
eq(String(notaRn.itens[0].unidade).toUpperCase(), "UN", "unidade: UN");
eq(notaRn.total, 7.98, "total da nota: 7,98");
eq(notaRn.confere, true, "o total dos itens bate com o da nota");
eq(notaRn.chave, "24261008684477000226651050001907511020783396", "chave da nota");
ok(/DOCELANDIA/i.test(notaRn.loja?.nome || ""), "loja: DOCELANDIA");

// É o que a tela precisava: casar por nome **exato** e habilitar a correção.
const rnLinhas = C.reconciliar(notaRn.itens, {
  carrinho: [{ nome: "PIPPOS 75 G CACHORRO QUENTE", id: "c1" }],
});
eq(rnLinhas[0].como, "nome", "casou pelo nome");
eq(rnLinhas[0].nomeExato, true, "e por nome exato — é o que autoriza corrigir o preço");
eq(rnLinhas[0].alvo?.id, "c1", "o alvo é o item do carrinho");
eq(rnLinhas[1].alvo, null, "o item que não está no carrinho fica sem par");

// Descrição que quebra em duas linhas: a posição da quantidade é procurada, não
// assumida — senão o item seguinte perde o nome.
const quebrado = `Item
Descrição
Qtde.
Unid.
Vl. unid.
Desconto
Vl. total
001
REFRIGERANTE COLA
PET 2L
2
UN
5,49
0,00
10,98
Valor Total dos Produtos (R$)
10,98`;
eq(C.analisarCupom(quebrado).itens[0].nome, "REFRIGERANTE COLA PET 2L",
  "descrição em duas linhas vira um nome só");
eq(C.analisarCupom(quebrado).itens[0].total, 10.98, "e o total continua certo");

// Cupom comum não tem o cabeçalho em linhas próprias: não pode ser mexido.
eq(C.achatarTabelaNfce("LEITE ITALAC 1L 6,49 6,49"), "LEITE ITALAC 1L 6,49 6,49",
  "linha de cupom comum volta igual");
eq(C.analisarCupom(CUPOM_A).itens.length, 4,
  "e o cupom de sempre continua com os quatro itens");

// A página real vem com linhas em branco entre uma célula e outra — foi o que
// fez a primeira correção não bastar: o pareamento de células precisa casar
// célula com célula, não com as linhas em branco no meio.
const NFCE_RN_COM_BRANCOS = NFCE_RN.replace(/\n(?=(Item|Descrição|Qtde\.|Unid\.|Vl\.|Desconto|\d{3}$|PIPPOS|UN$))/g, "\n\n  \n");
ok(NFCE_RN_COM_BRANCOS.split("\n").length > NFCE_RN.split("\n").length, "a fixture tem linhas em branco a mais");
const comBrancos = C.analisarCupom(NFCE_RN_COM_BRANCOS);
eq(comBrancos.itens.length, 2, "com linhas em branco, ainda são dois itens");
eq(comBrancos.itens[0].nome, "PIPPOS 75 G CACHORRO QUENTE", "e o nome continua preenchido");
eq(comBrancos.itens[0].precoUnit, 3.99, "e o preço unitário também");
eq(comBrancos.total, 7.98, "e o total da nota");

// ─── o nome abreviado da nota precisa autorizar a correção ───
//
// Regressão. `nomeExato` comparava a lista de palavras por igualdade literal, e
// a nota encurta o nome: "LEITE ITALAC INT 1L" contra o catálogo "Leite Italac
// Integral 1L". O item casava, a tela mostrava "pelo nome", e o preço **não**
// era corrigido — porque exato era falso. O app achava o produto e se recusava
// a usar a resposta, sem dizer por quê.
grupo("[18] nome exato tolera abreviação, e não tolera ambiguidade");

const casaPorNome = (nomeNota, nomeCarrinho) => C.reconciliar(
  C.analisarCupom(`Item  Descrição  Qtde.  Unid.  Vl. unid.  Vl. total
001   ${nomeNota}  1,0    UN     3,99       3,99`).itens,
  { carrinho: [{ nome: nomeCarrinho, id: "c1" }] },
)[0];

const abrev = casaPorNome("LEITE ITALAC INT 1L", "Leite Italac Integral 1L");
eq(abrev.como, "nome", "abreviado casa pelo nome");
eq(abrev.nomeExato, true, "e conta como exato — é o mesmo produto, escrito curto");
// O id do alvo é o que permite aplicar o preço depois. Buscar pelo **nome**
// quebrava justo aqui: "LEITE ITALAC INT 1L" no carrinho e "LEITE ITALAC
// INTEGRAL 1L" na nota são strings diferentes, o preço não era corrigido e
// nenhuma mensagem aparecia.
eq(abrev.alvo.id, "c1", "a linha aponta para o id do item do carrinho");

// Casamento só com o catálogo tem o id do **produto**, que não é item de
// carrinho nenhum. A aplicação de preço tem que ignorá-lo, senão arrisca
// acertar o item errado quando o id do produto colidir com o de um item.
const casadoSoCatalogo = C.reconciliar(
  C.analisarCupom(`Item  Descrição  Qtde.  Unid.  Vl. unid.  Vl. total
001   LEITE ITALAC INTEGRAL 1L   1,0    UN     4,79       4,79`).itens,
  { carrinho: [], catalogo: [{ nome: "Leite Italac Integral 1L", barcodes: ["7891000053508"], id: 77 }] },
)[0];
eq(casadoSoCatalogo.alvo.id, 77, "casado só com o catálogo, o alvo é o produto");
eq(casadoSoCatalogo.nomeExato, true, "e ainda assim é nome exato");

eq(casaPorNome("LEITE ITALAC INT", "Leite Italac Integral 1L").nomeExato, true,
  "sem a medida no nome da nota, ainda é o mesmo produto");

eq(casaPorNome("LEITE ITALAC INT", "Leite Ninho Integral").nomeExato, false,
  "marca diferente não é nome exato");
eq(casaPorNome("LEITE INTEGRAL", "Leite Desnatado Integral").nomeExato, false,
  "'desnatado' é informação que não pode sobrar");
eq(casaPorNome("QUEIJO MUSSARELA FATIADO", "Queijo Mussarela Picado").nomeExato, false,
  "fatiado e picado são produtos diferentes");
const sobraNaNota = casaPorNome("PAO FRANCIS FRANCES", "Pao Frances");
eq(sobraNaNota.como, "nome", "a marca a mais na nota ainda casa pelo nome");
eq(sobraNaNota.nomeExato, false,
  "mas não é exato: 'COCA COLA ZERO' contra 'Coca Cola' é a mesma armadilha, e aqui o app não pode escolher");
// 'zero', 'light', 'diet' e afins são qualificador, não marca. A sobra na nota
// pode ser marca que o app não conhece — e aí casar é certo — mas também pode
// ser o produto outro. Sem dicionário de qualificador, a sobra na nota impede
// a correção automática e vai para a tela, onde a pessoa decide.
eq(casaPorNome("COCA COLA ZERO", "Coca Cola").como, "nome", "coca cola zero contra coca cola ainda casa");
eq(casaPorNome("COCA COLA ZERO", "Coca Cola").nomeExato, false, "mas não corrige preço sozinho");

// A nota escreve a medida colada e o catálogo separado. Sem cortar na fronteira
// dígito/letra, "75g" e "75" eram palavras diferentes e o item nunca casava.
eq(casaPorNome("PIPPOS 75 G CACHORRO QUENTE", "Pippos 75g Cachorro Quente").nomeExato, true,
  "'75 G' e '75G' são a mesma medida");
eq(casaPorNome("REFRIGERANTE COLA PET 2L", "Refrig Cola PET 2L").nomeExato, true,
  "abreviação de nome e de medida juntas");

// ─── o que muda entre o preço registrado e o da nota ───
//
// A tela mostrava os dois preços **da nota** e nunca o preço que estava no
// carrinho, então a comparação que a pessoa queria fazer — "o que eu anotei
// contra o que o caixa cobrou" — não existia na tela.
grupo("[19] a diferença entre o que foi anotado e o que a nota cobrou");

eq(C.diferencaDePreco(4.29, 3.99).tipo, "divergencia", "4,29 contra 3,99 é divergência");
eq(C.diferencaDePreco(4.29, 3.99).delta, -0.3, "delta: a nota cobrou 0,30 a menos");
eq(C.diferencaDePreco(4.29, 3.99).percentual, -6.99, "e isso é 6,99%");
eq(C.diferencaDePreco(3.99, 4.29).delta, 0.3, "no outro sentido, positivo");
eq(C.diferencaDePreco(3.99, 3.99).tipo, "igual", "mesmo preço é igual");
eq(C.diferencaDePreco(3.99, 3.995).tipo, "arredondamento", "meio centavo é arredondamento");
eq(C.diferencaDePreco(3.99, 4.00).tipo, "arredondamento", "um centavo ainda é arredondamento");
eq(C.diferencaDePreco(3.99, 4.02).tipo, "divergencia", "três centavos já é divergência");
eq(C.diferencaDePreco(null, 3.99), null, "sem preço no carrinho, não há diferença a dizer");
eq(C.diferencaDePreco(3.99, null), null, "sem preço na nota, idem");
eq(C.diferencaDePreco(0, 3.99).percentual, null, "preço zero não gera divisão por zero");

eq(C.precoRegistradoDe({ modo: "unitario", precoUnitario: 4.29 }), 4.29, "unitário vem do preço unitário");
eq(C.precoRegistradoDe({ modo: "fechado", totalFechado: 12.5 }), 12.5, "fechado vem do total");
eq(C.precoRegistradoDe({ nome: "x", preco: 3.1 }), 3.1, "produto de catálogo vem do preço");
eq(C.precoRegistradoDe(null), null, "sem produto, sem preço");
eq(C.precoRegistradoDe({ modo: "fechado", totalFechado: null }), null, "fechado sem total não inventa preço");

// A conferência precisa trazer os dois lados, senão a diferença é calculada e
// descartada antes de chegar na tela.
const comPreco = C.reconciliar(
  C.analisarCupom(`Item  Descrição  Qtde.  Unid.  Vl. unid.  Vl. total
001   PIPPOS 75 G CACHORRO QUENTE  1,0    UN     3,99       3,99`).itens,
  { carrinho: [{ nome: "PIPPOS 75 G CACHORRO QUENTE", id: "c1", modo: "unitario", precoUnitario: 4.29 }] },
)[0];
eq(comPreco.precoNoCarrinho, 4.29, "a linha traz o preço que estava no carrinho");
eq(comPreco.preco, 3.99, "e o que a nota cobrou");
eq(comPreco.diferenca.tipo, "divergencia", "com a diferença já classificada");
eq(comPreco.diferenca.delta, -0.3, "e o valor");

const semPreco = C.reconciliar(
  C.analisarCupom(`Item  Descrição  Qtde.  Unid.  Vl. unid.  Vl. total
001   PIPPOS 75 G CACHORRO QUENTE  1,0    UN     3,99       3,99`).itens,
  { carrinho: [{ nome: "PIPPOS 75 G CACHORRO QUENTE", id: "c1" }] },
)[0];
eq(semPreco.precoNoCarrinho, null, "item sem preço no carrinho não inventa comparação");

console.log(`\n${passou} passaram, ${falhou} falharam`);
process.exit(falhou ? 1 : 0);
