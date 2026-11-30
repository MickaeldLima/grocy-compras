/**
 * Teste de integração do caminho de escrita da Fase 1.
 *
 * O read já étrivial; o risco real é o POST de compra, porque é ele que
 * alimenta o preço médio e o histórico. Se isso não funcionar, o app
 * "funciona" e não guarda nada — falha silenciosa, a pior delas.
 *
 * Faz o ciclo inteiro e apaga tudo no final, para não deixar lixo.
 */

const https = require("https");
const HOST = "kalis.tailfce40f.ts.net";
const CODIGO_TESTE = "7891234567895";
const NOME_TESTE = "__TESTE Fase 1__";

let passou = 0, falhou = 0;
function ok(cond, msg, extra) {
  if (cond) { passou++; console.log("  ok   " + msg); }
  else { falhou++; console.log("  FALHA " + msg + (extra ? "  <- " + JSON.stringify(extra) : "")); }
  return cond;
}

function chamar(metodo, caminho, corpo) {
  return new Promise((res, rej) => {
    const dados = corpo === undefined ? null : JSON.stringify(corpo);
    const req = https.request(
      {
        host: HOST, path: "/api" + caminho, method: metodo,
        headers: dados
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(dados) }
          : {},
      },
      (r) => {
        let b = "";
        r.on("data", (d) => (b += d));
        r.on("end", () => {
          let j = null;
          try { j = JSON.parse(b); } catch { j = b; }
          res({ status: r.statusCode, body: j });
        });
      }
    );
    req.on("error", rej);
    if (dados) req.write(dados);
    req.end();
  });
}

(async () => {
  let produtoId = null;

  try {
    console.log("\n[1] sanidade");
    const info = await chamar("GET", "/system/info");
    ok(info.status === 200 && info.body?.grocy_version, "API responde com o Grocy", info.body);

    console.log("\n[2] referências que a PWA carrega no boot");
    for (const ent of ["quantity_units", "shopping_locations", "shopping_lists"]) {
      const r = await chamar("GET", "/objects/" + ent);
      ok(r.status === 200 && Array.isArray(r.body), `/objects/${ent} devolve lista`, r.body);
    }
    const qs = await chamar("GET", "/objects/quantity_units");
    const temPeca = qs.body?.some((u) => u.id === 2);
    ok(temPeca, "quantity_unit id=2 (Piece) existe — é o que crio os produtos com", qs.body);

    console.log("\n[3] criar produto + código de barras");
    const locais = await chamar("GET", "/objects/locations");
    const despensa = Array.isArray(locais.body)
      ? locais.body.find((l) => /despensa/i.test(l.name)) || locais.body[0]
      : null;
    ok(!!despensa, "existe uma location para o produto (products.location_id é NOT NULL)", locais.body);
    if (!despensa) throw new Error("sem location — rode preparar-base.php");

    const criado = await chamar("POST", "/objects/products", {
      name: NOME_TESTE, qu_id_purchase: 2, qu_id_stock: 2,
      qu_id_consume: 2, qu_id_price: 2,
      location_id: despensa.id,
      min_stock_amount: 0, active: 1,
    });
    produtoId = criado.body?.created_object_id ?? criado.body?.id;
    ok(criado.status === 200 && produtoId, "produto criado", criado.body);

    const bc = await chamar("POST", "/objects/product_barcodes", {
      product_id: produtoId, barcode: CODIGO_TESTE, qu_id: 2, amount: 1,
    });
    ok(bc.status === 200, "código de barras associado", bc.body);

    console.log("\n[4] achar pelo código (o que o scanner faz)");
    // Atenção ao formato: by-barcode NÃO devolve o produto na raiz, e sim
    // `{product: {...}, last_price, avg_price, ...}`. Ler `body.id` dá undefined.
    const achou = await chamar("GET", `/stock/products/by-barcode/${CODIGO_TESTE}`);
    const achouProduto = achou.body?.product ?? achou.body;
    ok(achou.status === 200 && achouProduto?.id == produtoId,
      "by-barcode devolve o produto em body.product.id (não na raiz)", achouProduto?.id);
    ok(Array.isArray(achou.body?.product_barcodes),
      "product_barcodes vem na raiz da resposta",
      typeof achou.body?.product_barcodes);

    // Grocy responde 400 (e não 404) para código desconhecido, porque
    // ProductDetailsByBarcode engole a exceção em GenericErrorResponse.
    // A PWA precisa tratar os dois como "produto novo".
    const inexistente = await chamar("GET", "/stock/products/by-barcode/0000000000000");
    ok(
      inexistente.status === 400 || inexistente.status === 404,
      `código desconhecido devolve ${inexistente.status} (tratado como 'criar novo')`,
      inexistente.status
    );
    ok(
      /No product with barcode/i.test(JSON.stringify(inexistente.body)),
      "mensagem é a de 'produto não encontrado', não um erro qualquer",
      inexistente.body?.error_message
    );

    console.log("\n[5] lançar a compra (o coracao da Fase 1)");
    const add1 = await chamar("POST", `/stock/products/${produtoId}/add`, {
      amount: 2, price: 5.5, best_before_date: null,
      note: "origem: compras pwa (scan)",
    });
    ok(add1.status === 200, "entrada de estoque com preço 5,50", add1.body);

    const add2 = await chamar("POST", `/stock/products/${produtoId}/add`, {
      amount: 1, price: 9.9, best_before_date: null, note: "origem: compras pwa (scan)",
    });
    ok(add2.status === 200, "segunda entrada com preço 9,90", add2.body);

    console.log("\n[6] o histórico registrou os preços?");
    const hist = await chamar("GET", `/stock/products/${produtoId}/price-history`);
    const datas = Array.isArray(hist.body) ? hist.body : [];
    ok(datas.length >= 2, "price-history tem 2 registros", datas.length);
    const tem55 = datas.some((d) => Math.abs(Number(d.price) - 5.5) < 0.001);
    const tem99 = datas.some((d) => Math.abs(Number(d.price) - 9.9) < 0.001);
    ok(tem55, "preço 5,50 no histórico");
    ok(tem99, "preço 9,90 no histórico");

    console.log("\n[7] preço médio calculado");
    const p = await chamar("GET", `/stock/products/${produtoId}`);
    const pd = p.body?.product ?? p.body;
    // Campos reais: last_price / avg_price / current_price / oldest_price.
    // NÃO existe `average_price` — foi o que a primeira versão do app lia.
    ok(p.body?.avg_price !== undefined, "campo avg_price existe", Object.keys(p.body || {}).slice(0, 8));
    const media = Number(p.body?.avg_price);
    ok(Number.isFinite(media) && media > 5 && media < 10.5, `avg_price plausível (${media})`, p.body?.avg_price);
    // last_price reflete o estoque restante ponderado, não a última compra
    // cronológica — com 2 un a 5,50 e 1 un a 9,90 o cálculo dá 6,63.
    const ultimo = Number(p.body?.last_price);
    ok(Number.isFinite(ultimo) && ultimo > 5 && ultimo < 10, `last_price plausível (${ultimo})`, p.body?.last_price);
    ok(p.body?.current_price !== undefined, "campo current_price existe", p.body?.current_price);
    ok(pd?.id == produtoId, "produto{id} normalizado bate", pd?.id);

    console.log("\n[8] preço por peso (a granel)");
    const kg = await chamar("POST", `/stock/products/${produtoId}/add`, {
      amount: 1.25, price: 39.9, note: "origem: compras pwa (peso)",
    });
    ok(kg.status === 200, "entrada fracionada de 1,25 kg aceita", kg.body);

    const hist3 = await chamar("GET", `/stock/products/${produtoId}/price-history`);
    ok(Array.isArray(hist3.body) && hist3.body.length >= 3, "histórico agora tem 3 registros", hist3.body?.length);

    console.log("\n[9] limpeza");
    // DELETE de objeto no Grocy responde 204, não 200.
    const del = await chamar("DELETE", `/objects/products/${produtoId}`);
    ok(del.status === 204 || del.status === 200, "produto de teste removido", del.status);
    produtoId = null;

    const sumiu = await chamar("GET", `/stock/products/by-barcode/${CODIGO_TESTE}`);
    ok(sumiu.status === 400 || sumiu.status === 404, "código do teste sumiu junto (sem lixo)", sumiu.status);

    const restantes = await chamar("GET", "/objects/products");
    const sobrou = Array.isArray(restantes.body)
      ? restantes.body.filter((x) => x.name === NOME_TESTE).length
      : -1;
    ok(sobrou === 0, "nenhum produto de teste sobrou", sobrou);
  } finally {
    if (produtoId) {
      console.log("\n(limpeza de emergencia do produto " + produtoId + ")");
      await chamar("DELETE", `/objects/products/${produtoId}`).catch(() => {});
    }
    console.log(`\n${passou} passaram, ${falhou} falharam`);
    process.exit(falhou ? 1 : 0);
  }
})();