/**
 * Compras — montagem da interface.
 *
 * Grocy guarda o que é definitivo. Esta tela cuida do que é temporário:
 * a compra em andamento, o total correndo e o lançamento no final.
 */

import { api } from "./api.js";
import * as E from "./state.js";
import * as C from "./compras.js";
import * as scanner from "./scan.js";
import * as SM from "./supermercados.js";
import * as SyncGrocy from "./sync-grocy.js";
import { reconciliar, analisarCupom, diferencaDePreco } from "./cupom.js";
import { lerQrNfce, extraiChave, abrirConsulta, enviarConsulta, textoDaPagina, erroDaPagina, ehUrlQrNfce } from "./nfce.js";
import { memoria, semAcento } from "./memoria.js";
import { moeda, numero, quantidade as fmtQtd, paraNumero, paraPeso, hojeBR, esc } from "./util.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

// ---------- estado de navegação ----------
let viewAtual = "lista"; // "lista" | "detalhe"
let compraAtualId = null; // id da compra aberta no detalhe
let lojas = [];
let listas = [];
let editando = null;
let modoAtual = "unitario";
let localPadrao = null;
let catalogo = null;
let escolhido = null;
let codigoResolvido = null;
let smSelecionado = null;

// ---------- helpers da compra atual (detalhe) ----------

/** Retorna a compra aberta no detalhe, ou null. */
function compraAtual() {
  if (!compraAtualId) return null;
  return C.buscarPorId(compraAtualId);
}

/** Grava a nova lista de itens da compra atual, com o total recalculado. */
function gravarItensCompra(itens) {
  const upd = C.atualizarItens(compraAtualId, itens, E.totalDaSessao(itens));
  if (upd) {
    const sm = SM.buscarPorId(upd.lojaId);
    SyncGrocy.espelharCompra(upd, { loja_nome: sm?.nome }).catch(() => {});
  }
  return upd;
}

/** Adiciona item à compra atual. Em compra reaberta, marca como pós-cupom. */
function adicionarItemCompra(item) {
  const c = compraAtual();
  if (!c) return null;
  const novo = c.status === "pos-cupom" ? { ...item, posCupom: true } : item;
  gravarItensCompra([...c.itens, novo]);
  return novo;
}

/** Atualiza item na compra atual. */
function atualizarItemCompra(id, mudancas) {
  const c = compraAtual();
  if (!c) return;
  gravarItensCompra(c.itens.map((i) => (i.id === id ? { ...i, ...mudancas } : i)));
}

/** Remove item da compra atual. */
function removerItemCompra(id) {
  const c = compraAtual();
  if (!c) return;
  gravarItensCompra(c.itens.filter((i) => i.id !== id));
}

/** Redesenha o detalhe da compra aberta (depois de qualquer mudança). */
function redesenharDetalhe() {
  const c = compraAtual();
  if (c) desenharDetalhe(c);
}

/** Itens da compra atual. */
function itensCompra() {
  const c = compraAtual();
  return c?.itens || [];
}


// ============================================================ inicialização

async function iniciar() {
  // Tela e botões primeiro: tudo aqui é local (localStorage). Esperar o Grocy
  // antes deixava o app inteiro sem resposta ao toque enquanto a rede demorava.
  ligarEventos();
  mostrarLista();

  // Grocy em segundo plano — só é preciso para buscar produto e finalizar.
  // `window.__comprasPronto` desarma o aviso de "Não consegui carregar" do
  // index.html; sem ele, um app que subiu mas demorou mais de 8s levaria
  // engano na tela.
  window.__comprasPronto = true;
  api.info().catch((e) => {
    toast("Não consegui falar com o Grocy: " + e.message, "erro", 4000);
  });
  carregarReferencias().catch((e) => console.warn("referências:", e));
  garantirCatalogo().catch(() => {});
  if (!scanner.suportaNativo()) {
    console.info("BarcodeDetector ausente — usando html5-qrcode como reserva.");
  }
}

// ============================================================ navegação / telas

const ROTULO_STATUS = {
  andamento: ["Em andamento", "tag-ok"],
  finalizada: ["Finalizado", ""],
  "pos-cupom": ["Após o cupom", "tag-alerta"],
};

/** Tela inicial: histórico de compras. */
function mostrarLista() {
  viewAtual = "lista";
  compraAtualId = null;
  $("#view-lista").hidden = false;
  $("#view-detalhe").hidden = true;
  $("#btn-voltar").hidden = true;
  $("#btn-finalizar").hidden = true;
  $("#nome-loja").textContent = "Minhas compras";
  $("#data-hoje").textContent = hojeBR();
  desenharLista();
}

/** Abre uma compra (carrinho). */
function mostrarDetalhe(compraId) {
  const compra = C.buscarPorId(compraId);
  if (!compra) {
    toast("Compra não encontrada", "erro");
    mostrarLista();
    return;
  }
  viewAtual = "detalhe";
  compraAtualId = compraId;
  $("#view-lista").hidden = true;
  $("#view-detalhe").hidden = false;
  $("#btn-voltar").hidden = false;
  const sm = SM.buscarPorId(compra.lojaId);
  $("#nome-loja").textContent = sm ? sm.nome : "Supermercado";
  $("#data-hoje").textContent = new Date(compra.inicio).toLocaleDateString("pt-BR");
  desenharDetalhe(compra);
  window.scrollTo(0, 0);
}

function voltarLista() {
  fecharSheets();
  mostrarLista();
}

/** Desenha o histórico na tela inicial. */
function desenharLista() {
  const lista = C.listar();
  const totalGeral = lista
    .filter((c) => c.status !== "andamento")
    .reduce((s, c) => s + (Number(c.total) || 0), 0);
  $("#total-rotulo").textContent = "Total gasto (finalizadas)";
  $("#total-valor").textContent = moeda(totalGeral);
  $("#contador").textContent = lista.length === 1 ? "1 compra" : `${lista.length} compras`;

  const el = $("#lista-compras");
  if (!lista.length) {
    el.innerHTML = `
      <div class="vazio">
        <div class="vazio-icone">&#128722;</div>
        <p class="vazio-titulo">Nenhuma compra ainda</p>
        <p class="vazio-texto">Toque em <b>+ Nova compra</b> para começar.</p>
      </div>`;
    return;
  }

  el.innerHTML = lista.map((c) => {
    const sm = SM.buscarPorId(c.lojaId);
    const data = new Date(c.inicio).toLocaleDateString("pt-BR");
    const total = Number(c.total) || E.totalDaSessao(c.itens || []);
    const [txt, cls] = ROTULO_STATUS[c.status] || ROTULO_STATUS.andamento;
    const n = (c.itens || []).length;
    return `
      <button type="button" class="compra-linha" data-compra="${esc(c.id)}">
        <span class="compra-info">
          <span class="compra-topo">
            <span class="compra-loja">${esc(sm?.nome || "Supermercado")}</span>
            <span class="compra-data">${data}</span>
          </span>
          <span class="compra-status">
            <span class="tag ${cls}">${txt}</span>
            <span class="compra-itens">${n === 1 ? "1 item" : `${n} itens`}</span>
          </span>
        </span>
        <span class="compra-dir">
          <span class="compra-total">${moeda(total)}</span>
          <span class="compra-acao">${c.status === "finalizada" ? "Detalhes" : "Abrir"} &#8250;</span>
        </span>
      </button>`;
  }).join("");
}

/** Desenha o carrinho aberto. */
function desenharDetalhe(compra) {
  const itens = compra.itens || [];
  const fechada = Boolean(compra.finalizadaEm);
  const total = E.totalDaSessao(itens);

  $("#total-rotulo").textContent = "Total da compra";
  $("#total-valor").textContent = moeda(total);
  $("#contador").textContent = itens.length === 1 ? "1 item" : `${itens.length} itens`;

  $("#vazio").hidden = itens.length > 0;
  $("#lista").innerHTML = itens.map(linhaItem).join("");

  // Aviso de estado (um único elemento, reescrito a cada desenho)
  const aviso = $("#aviso-compra");
  if (fechada) {
    aviso.hidden = false;
    aviso.className = "aviso-compra";
    aviso.innerHTML = `Compra finalizada em ${new Date(compra.finalizadaEm).toLocaleString("pt-BR")}.
      <button type="button" id="btn-reabrir" class="btn btn-largo">+ Adicionar itens após o cupom</button>`;
  } else if (compra.status === "pos-cupom") {
    aviso.hidden = false;
    aviso.className = "aviso-compra alerta";
    aviso.innerHTML = "Compra reaberta. Os itens novos ficam marcados como <b>após o cupom</b>.";
  } else {
    aviso.hidden = true;
    aviso.innerHTML = "";
  }
  if (compra.obs) {
    aviso.hidden = false;
    aviso.insertAdjacentHTML("afterbegin", `<div class="compra-obs">${esc(compra.obs)}</div>`);
  }

  // Ações: só com a compra aberta
  $("#acoes").hidden = fechada;
  const pendentes = itens.filter((i) => !i.enviadoEm).length;
  $("#btn-finalizar").hidden = fechada || pendentes === 0;
}

/** Compra finalizada → volta a aceitar itens, marcados como pós-cupom. */
function reabrirCompra() {
  const c = compraAtual();
  if (!c) return;
  const r = C.reabrir(c.id);
  if (r) {
    const sm = SM.buscarPorId(r.lojaId);
    SyncGrocy.espelharCompra(r, { loja_nome: sm?.nome }).catch(() => {});
  }
  redesenharDetalhe();
  toast("Compra reaberta — itens novos ficam marcados como após o cupom", "ok", 2500);
}

/**
 * Baixa o catálogo do Grocy uma vez e filtra na memória.
 *
 * Não existe busca por nome na API: `GET /objects/products?query=...` devolve
 * 500 no Grocy 4.7, e `GET /stock/products` volta vazio. A própria interface
 * do Grocy também baixa tudo e filtra no navegador — para uma despensa com
 * algumas centenas de itens isso é instantâneo.
 *
 * Os códigos de barras vêm na mesma ida. Sem eles, escolher um produto pelo
 * nome não poderia preencher o código, e o próximo escaneamento do item
 * continuaria cego — que é exatamente o que se quer evitar.
 */
async function garantirCatalogo() {
  if (catalogo) return catalogo;

  const [lista, codigos] = await Promise.all([
    api.produtos(),
    // Falhar aqui não impede o autocomplete: ele só deixa de trazer o código.
    api.barcodes().catch((e) => { console.warn("product_barcodes:", e); return []; }),
  ]);

  const porProduto = new Map();
  for (const b of Array.isArray(codigos) ? codigos : []) {
    if (!b?.product_id || !b.barcode) continue;
    const chave = Number(b.product_id);
    if (!porProduto.has(chave)) porProduto.set(chave, []);
    porProduto.get(chave).push(String(b.barcode));
  }

  catalogo = (Array.isArray(lista) ? lista : [])
    .filter((p) => p && p.id != null)
    .map((p) => ({
      id: Number(p.id),
      nome: String(p.name ?? "").trim(),
      barcodes: porProduto.get(Number(p.id)) || [],
    }))
    .filter((p) => p.nome);
  return catalogo;
}

function buscarNoCatalogo(texto, limite = 5) {
  const alvo = semAcento(texto);
  if (alvo.length < 2) return [];
  return (catalogo || [])
    .filter((p) => semAcento(p.nome).includes(alvo))
    // quem começa com o que foi digitado vem antes; empate, nome mais curto
    .sort((a, b) => {
      const pa = semAcento(a.nome).startsWith(alvo) ? 0 : 1;
      const pb = semAcento(b.nome).startsWith(alvo) ? 0 : 1;
      return pa - pb || a.nome.length - b.nome.length;
    })
    .slice(0, limite);
}

async function carregarReferencias() {
  // Location primeiro: sem ela, `POST /objects/products` é rejeitado por
  // violar o NOT NULL de products.location_id e a compra não entra no
  // histórico. É a dependência mais invisível do Grocy.
  try {
    const locais = await api.locais();
    const despensa = locais.find((l) => /despensa|pantry/i.test(l.name));
    localPadrao = (despensa || locais[0])?.id ?? null;

    // Instalação virgem não tem location nenhuma: cria a nossa para não
    // travar a primeira compra.
    if (localPadrao === null) {
      const nova = await api.criarLocal({ name: "Despensa" });
      localPadrao = nova.id;
      console.info("location 'Despensa' criada (#" + localPadrao + ")");
    }
  } catch (e) {
    console.warn("locations:", e);
  }

  try {
    lojas = await api.lojas();
  } catch (e) {
    console.warn("lojas:", e);
  }
  try {
    listas = await api.listas();
    const sel = $("#f-lista");
    sel.innerHTML = '<option value="">Não</option>' +
      listas.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
  } catch (e) {
    console.warn("listas:", e);
  }
}

// ============================================================ desenho (detalhe da compra)

function linhaItem(i) {
  const st = E.subtotal(i);
  const d = E.desvioDoItem(i);
  const tags = [];

  if (i.origem === "scan") tags.push('<span class="tag">scaneado</span>');
  if (i.origem === "cupom") tags.push('<span class="tag">do cupom</span>');
  if (i.posCupom) tags.push('<span class="tag alerta">após o cupom</span>');
  if (i.enviadoEm) tags.push('<span class="tag ok">no Grocy</span>');
  if (!i.produtoId && i.codigo) tags.push('<span class="tag alerta">novo no catálogo</span>');
  if (i.status === "divergente") tags.push('<span class="tag erro">não saiu no caixa</span>');
  if (d && Math.abs(d.dif) >= 0.01) {
    const cls = d.dif > 0 ? "erro" : "ok";
    const sinal = d.dif > 0 ? "+" : "−";
    tags.push(`<span class="tag ${cls}">${sinal}${moeda(Math.abs(d.dif))} vs média</span>`);
  }

  const qtdTxt = i.modo === "peso"
    ? `${fmtQtd(i.peso, "peso")} kg`
    : i.modo === "fechado"
      ? "valor fechado"
      : `${fmtQtd(i.quantidade, "unitario")} un`;

  const unitTxt = i.modo === "fechado"
    ? ""
    : ` × ${moeda(Number(i.precoUnitario) || 0)}${i.modo === "peso" ? "/kg" : ""}`;

  return `
    <div class="item" data-id="${i.id}">
      ${
        i.imagem
          ? `<img class="item-foto" src="${esc(i.imagem)}" alt="" loading="lazy"
               onerror="this.remove()">`
          : ""
      }
      <div class="item-corpo">
        <div class="item-nome">${esc(i.nome || "(sem nome)")}</div>
        <div class="item-meta">${esc(qtdTxt)}${esc(unitTxt)}</div>
        ${tags.length ? `<div class="item-tags">${tags.join("")}</div>` : ""}
      </div>
      <div class="item-dir">
        <div class="item-sub">${moeda(st)}</div>
        <div class="item-qtd">${esc(i.codigo ? i.codigo.slice(-8) : "manual")}</div>
      </div>
    </div>`;
}

// ============================================================ eventos

function ligarEventos() {
  $("#btn-escanear").addEventListener("click", () => { if (verificaCarrinho()) abrirScanner(); });
  $("#btn-manual").addEventListener("click", () => { if (verificaCarrinho()) abrirItem(null); });
  $("#btn-cupom").addEventListener("click", () => { if (verificaCarrinho()) abrirCupom(); });
  $("#btn-cupom-aplicar").addEventListener("click", aplicarPrecosDaNota);
  $("#btn-nfce-ler").addEventListener("click", lerNotaResolvida);
  $("#btn-nfce-trocar").addEventListener("click", () => {
    if (consultaSessao?.urlOriginal) abrirNotaOficial(consultaSessao.urlOriginal, "");
    else $("#nfce-form").hidden = true;
  });
  $("#nfce-digito").addEventListener("keydown", (e) => {
    // Enter envia: no celular o teclado tem botão de voltar, e o caminho óbvio
    // para quem está com o cupom na mão é só confirmar.
    if (e.key === "Enter") { e.preventDefault(); lerNotaResolvida(); }
  });
  // O botão da direita virou "Finalizar" (some quando não há item), então a
  // ajuda fica no ☰. O optional chaining do `?.` esconde bug de digitação
  // desse tipo — melhor o erro aparecer aqui.
  $("#btn-menu").addEventListener("click", abrirMenu);
  $("#menu-voltar").addEventListener("click", () => mostrarPainelMenu("inicio"));
  // O conteúdo do menu é recriado a cada painel; delegados no contêiner fixo.
  $("#menu-conteudo").addEventListener("click", (e) => {
    const op = e.target.closest("[data-painel]");
    if (op) mostrarPainelMenu(op.dataset.painel);
  });
  $("#menu-conteudo").addEventListener("input", (e) => {
    if (e.target.id === "prod-busca") desenharProdutos();
  });
  $("#menu-conteudo").addEventListener("change", (e) => {
    if (e.target.id !== "op-preco-auto") return;
    gravarOpcao("precoAutomatico", e.target.checked);
    toast(e.target.checked ? "Vou preencher o preço com a média" : "Vou pedir o preço sempre", "ok", 2000);
  });
  $("#btn-finalizar").addEventListener("click", abrirFinal);
  $("#btn-nova-compra").addEventListener("click", abrirNovaCompra);
  $("#btn-voltar").addEventListener("click", voltarLista);

  // Histórico: o conteúdo é recriado por innerHTML, o contêiner não —
  // um delegado só cobre todas as linhas.
  $("#lista-compras").addEventListener("click", (e) => {
    const linha = e.target.closest("[data-compra]");
    if (linha) mostrarDetalhe(linha.dataset.compra);
  });
  $("#aviso-compra").addEventListener("click", (e) => {
    if (e.target.closest("#btn-reabrir")) reabrirCompra();
  });

  $$("[data-fechar]").forEach((b) => b.addEventListener("click", fecharSheets));

  // "Nova compra": mesmo esquema — o grid é fixo, os cards são recriados.
  $("#grid-supermercados").addEventListener("click", onGridSupermercadosClick);
  $("#btn-nc-criar").addEventListener("click", criarCarrinho);
  $("#nc-novo-nome").addEventListener("input", () => {
    // Digitar um nome novo é escolher "Outro": desmarca o card anterior.
    if ($("#nc-novo-nome").value.trim()) selecionarSupermercado("criar");
  });
  $("#nc-novo-nome").addEventListener("keydown", (e) => {
    if (e.key === "Enter") criarCarrinho();
  });

  // abas de modo
  $$(".seg").forEach((b) => b.addEventListener("click", () => {
    trocarModo(b.dataset.modo);
    recalcularSubtotal();
  }));

  // cliques nos campos numéricos recalculam
  ["#i-qtd", "#i-preco-unit", "#i-peso", "#i-preco-kg", "#i-total-fechado"].forEach((sel) => {
    $(sel).addEventListener("input", () => {
      recalcularSubtotal();
      // Mexer no preço é a confirmação de que ele é real. A nota de "conferir"
      // some aqui — e só aqui — para não piscar a cada tecla.
      if (sel.includes("preco") || sel === "#i-total-fechado") marcarPrecoAutomatico(false);
    });
  });

  // O nome é o campo que dirige as sugestões, então cada tecla refaz o
  // contexto. A busca é local (catálogo em memória) e a memória varre few
  // centenas de registros — barato o bastante para rodar a cada tecla.
  $("#i-nome").addEventListener("input", atualizarContexto);
  // O código só muda de propósito; recomputar no `input` gastaria trabalho
  // colando os 13 dígitos um a um.
  $("#i-codigo").addEventListener("change", () => {
    $("#i-salvar-catalogo").checked = true;   // código novo, decisão nova
    const codigo = $("#i-codigo").value.replace(/\D/g, "");
    // Código digitado à mão precisa da mesma busca que o escaneamento faz —
    // senão quem prefere digitar (código rasgado, câmera suja) continua
    // digitando nome e preço toda vez, que é o problema que a memória existe
    // para resolver.
    if (codigo && codigo !== codigoResolvido) resolverCodigoDigitado(codigo);
    atualizarContexto();
  });

  // Sugestões são botões criados por innerHTML, então um único delegado cobre
  // todos — inclusive os que ainda não existem no momento do bind.
  $("#sheet-item").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-mem]");
    if (chip) { usarApelido(chip.dataset.mem, chip.dataset.modo); return; }

    if (e.target.closest("[data-mem-preco]")) {
      const reg = memoria.doCodigo($("#i-codigo").value.replace(/\D/g, ""));
      if (reg?.preco > 0) {
        // Este botão é um pedido explícito ("coloque R$ 6,49 aqui"), então
        // escreve mesmo com a opção desligada. A nota de conferir aparece
        // igual, porque continua sendo um palpite até a pessoa mexer.
        preencherPreco(reg.preco, { automatico: true });
        toast(`Preenchido com ${moeda(reg.preco)} da última vez`, "ok", 1500);
      }
      return;
    }

    const cat = e.target.closest("[data-cat]");
    if (cat) { usarDoCatalogo(cat.dataset.cat); return; }
    if (e.target.closest("#i-repetir")) somarRepetido();
  });

  $("#btn-item-salvar").addEventListener("click", salvarItem);
  $("#btn-item-excluir").addEventListener("click", () => {
    if (editando) {
      removerItemCompra(editando.id);
      editando = null;
      fecharSheets();
      redesenharDetalhe();
    }
  });
  $("#btn-modo-manual-scan").addEventListener("click", digitarCodigo);
  $("#btn-scan-confirmar").addEventListener("click", confirmarCodigoDigitado);
  $("#scan-codigo").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") confirmarCodigoDigitado();
  });
  $("#btn-salvar-compra").addEventListener("click", finalizar);

  // editar item pelo toque na linha
  $("#lista").addEventListener("click", (e) => {
    const alvo = e.target.closest(".item");
    if (!alvo) return;
    const item = itensCompra().find((i) => i.id === alvo.dataset.id);
    if (!item) return;
    // Já entrou no estoque do Grocy: mudar aqui deixaria app e Grocy diferentes.
    if (item.enviadoEm || compraAtual()?.finalizadaEm) {
      toast("Este item já foi registrado no Grocy e não pode ser alterado aqui.", "erro", 2500);
      return;
    }
    abrirItem(item);
  });
}

// ============================================================ carrinho / supermercado

/** Verifica se há compra aberta no detalhe; se não, avisa e volta pra lista. */
function verificaCarrinho() {
  if (viewAtual !== "detalhe" || !compraAtualId) {
    toast("Abra uma compra primeiro.", "erro", 2000);
    mostrarLista();
    return false;
  }
  const compra = C.buscarPorId(compraAtualId);
  if (!compra) {
    toast("Compra não encontrada.", "erro", 2000);
    mostrarLista();
    return false;
  }
  if (compra.finalizadaEm) {
    toast("Compra finalizada. Toque em \"Adicionar itens após o cupom\" para reabrir.", "erro", 3000);
    return false;
  }
  return true;
}

/** Clique no grid de supermercados (um delegado, ligado uma vez em ligarEventos). */
function onGridSupermercadosClick(e) {
  const del = e.target.closest("[data-sm-del]");
  if (del) {
    const sm = SM.buscarPorId(del.dataset.smDel);
    if (sm && confirm(`Remover "${sm.nome}" da lista de supermercados?`)) {
      SM.remover(sm.id);
      if (smSelecionado === sm.id) smSelecionado = null;
      desenharGridSupermercados();
    }
    return;
  }
  const card = e.target.closest("[data-sm]");
  if (!card) return;
  if (card.dataset.sm === "criar") {
    selecionarSupermercado("criar");
    $("#nc-novo-nome").focus();
    return;
  }
  // Escolher um card existente descarta o nome digitado
  $("#nc-novo-nome").value = "";
  selecionarSupermercado(card.dataset.sm);
}

/** Desenha os cards de supermercado mantendo a seleção atual. */
function desenharGridSupermercados() {
  const lista = SM.listar();
  $("#grid-supermercados").innerHTML = lista.map((sm) => `
      <div class="sm-wrapper">
        <button type="button" class="sm-card" data-sm="${esc(sm.id)}">
          <span class="sm-icone">&#128722;</span>
          <span class="sm-nome">${esc(sm.nome)}</span>
        </button>
        <button type="button" class="sm-del" data-sm-del="${esc(sm.id)}"
          aria-label="Remover ${esc(sm.nome)}">&#10005;</button>
      </div>`).join("") + `
      <div class="sm-wrapper">
        <button type="button" class="sm-card criar" data-sm="criar">
          <span class="sm-icone">+</span>
          <span class="sm-nome">Outro…</span>
        </button>
      </div>`;
  selecionarSupermercado(smSelecionado);
}

/** Abre a sheet "Nova compra". */
function abrirNovaCompra() {
  // Sugere o supermercado da última compra
  const ultima = C.listar()[0];
  smSelecionado = ultima && SM.listar().some((s) => s.id === ultima.lojaId) ? ultima.lojaId : null;
  $("#nc-novo-nome").value = "";
  $("#nc-obs").value = "";
  $("#nc-erro").hidden = true;
  desenharGridSupermercados();
  abrirSheet("#sheet-nova-compra");
}

/** Marca visualmente o supermercado selecionado (null = nenhum). */
function selecionarSupermercado(id) {
  smSelecionado = id || null;
  $("#nc-erro").hidden = true;
  $$("#grid-supermercados .sm-card").forEach((b) => {
    b.classList.toggle("selecionado", b.dataset.sm === smSelecionado);
  });
}

/** Cria a compra com o supermercado escolhido e abre o carrinho. */
function criarCarrinho() {
  const erro = $("#nc-erro");
  const nomeNovo = $("#nc-novo-nome").value.trim();
  let lojaId = smSelecionado;

  try {
    if (lojaId === "criar" || !lojaId) {
      if (!nomeNovo) {
        erro.textContent = lojaId === "criar"
          ? "Digite o nome do supermercado novo."
          : "Escolha um supermercado ou digite o nome de um novo.";
        erro.hidden = false;
        $("#nc-novo-nome").focus();
        return;
      }
      lojaId = SM.criar(nomeNovo).id;
    }

    const nova = C.criar(lojaId, $("#nc-obs").value);
    fecharSheets();
    mostrarDetalhe(nova.id);
    const smNova = SM.buscarPorId(lojaId);
    SyncGrocy.espelharCompra(nova, { loja_nome: smNova?.nome }).catch(() => {});
    toast(`Compra criada: ${smNova?.nome || "supermercado"}`, "ok", 1500);
  } catch (e) {
    console.error("criar compra:", e);
    erro.textContent = "Não consegui criar a compra: " + e.message;
    erro.hidden = false;
  }
}

// ============================================================ scanner

async function abrirScanner() {
  abrirSheet("#sheet-scan");
  try {
    await scanner.iniciar({
      video: $("#video"),
      dicaEl: $("#scan-dica"),
      modoFallbackEl: $("#scan-suporte"),
      aoLer: async (codigo) => {
        scanner.parar();
        await tratarCodigo(codigo);
      },
    });
  } catch {
    // mensagem já exibida em #scan-dica
  }
}

async function digitarCodigo() {
  scanner.parar();
  const campo = $("#scan-codigo");
  $("#scan-digitar").hidden = false;
  campo.value = "";
  campo.focus();
}

async function confirmarCodigoDigitado() {
  const codigo = $("#scan-codigo").value.trim();
  if (!codigo) return;
  $("#scan-digitar").hidden = true;
  await tratarCodigo(codigo);
}

async function tratarCodigo(codigo) {
  fecharSheets();
  toast("Procurando " + codigo + "…");

  // 1) já existe no catálogo?
  let produto = null;
  try {
    produto = await api.produtoPorCodigo(codigo);
  } catch (e) {
    console.warn("lookup interno:", e);
  }

  // 2) o nome: catálogo → memória deste aparelho → internet.
  //    A ordem importa: o nome que a pessoa já usou é mais útil do que o nome
  //    que a máquina deduz, e a base brasileira do Open Food Facts quase
  //    sempre volta vazia.
  const mem = memoria.doCodigo(codigo);
  let nome = produto?.nome || "";
  let imagem = null;

  if (!nome && mem?.nomes.length) {
    nome = mem.nomes[0];
    toast('Você já chamou isso de "' + nome + '"');
  }

  if (!nome) {
    // DotCompany primeiro: 1,9 mi de produtos brasileiros, e respondeu 5 de 5
    // códigos de supermercado. O Open Food Facts fica como segunda opção porque
    // acerta item importado (biscoito importado, studios) e a DotCompany
    // não tem — e cada um tem cota diferente, então perder um não impede o outro.
    const dot = await api.nomePorCodigo(codigo);
    if (dot) {
      nome = dot.nome;
      imagem = dot.imagem;
      toast("Nome encontrado no catálogo: " + nome);
    } else {
      const ext = await api.olharExterno(codigo);
      nome = ext?.nome || "";
      imagem = ext?.imagem || null;
      if (nome) toast("Nome encontrado na internet: " + nome);
    }
  }

  // 3) referência de preço: a média do Grocy manda, senão o último preço pago.
  //    Sem produto no catálogo, a última vez que este aparelho viu o código
  //    é a única referência que existe.
  //    (api.produtoPorCodigo já devolve normalizado — ver api.js)
  const referencia = produto
    ? (produto.precoMedio ?? produto.ultimoPreco)
    : (mem?.preco ?? null);

  // `precoAutomatico` diz que o preço foi sugerido pelo app, não ditado pela
  // pessoa. Escaneando um código já conhecido, a referência entra no campo — e
  // entra sem que ninguém peça. Sem esse aviso, o app grava uma compra no preço
  // médio de dois meses atrás e o histórico passa a mentir sozinho.
  abrirItem(E.novoItem({
    nome,
    codigo,
    imagem,
    produtoId: produto?.id ?? null,
    referencia,
    referenciaOrigem: produto ? "grocy" : (referencia ? "lembranca" : null),
    origem: "scan",
    precoUnitario: referencia,
  }), { precoAutomatico: referencia > 0 });
  // o scanner já resolveu este código: o campo não deve buscar de novo quando
  // a pessoa mexer nele
  codigoResolvido = codigo;
}

// ============================================================ item

function abrirItem(item, { precoAutomatico = false } = {}) {
  editando = item;
  escolhido = null;   // a escolha vale só para o item que está sendo montado
  codigoResolvido = null;
  modoAtual = item ? item.modo : "unitario";

  const naCompra = Boolean(item) && itensCompra().some((i) => i.id === item.id);
  $("#item-titulo").textContent = naCompra ? "Editar item" : "Novo item";
  $("#btn-item-excluir").hidden = !naCompra;

  $("#i-nome").value = item?.nome || "";
  $("#i-codigo").value = item?.codigo || "";
  $("#i-qtd").value = item ? fmtQtd(item.quantidade, "unitario") : "1";
  $("#i-preco-unit").value = item?.precoUnitario != null ? numero(item.precoUnitario) : "";
  $("#i-peso").value = item && item.peso ? fmtQtd(item.peso, "peso") : "";
  $("#i-preco-kg").value = item?.precoUnitario != null ? numero(item.precoUnitario) : "";
  $("#i-total-fechado").value = item?.totalFechado != null ? numero(item.totalFechado) : "";

  trocarModo(modoAtual);

  // bloco de referência (desenhado por atualizarContexto, que roda sempre)
  $("#i-salvar-catalogo").checked = true;
  marcarPrecoAutomatico(precoAutomatico);
  atualizarContexto();

  recalcularSubtotal();
  abrirSheet("#sheet-item");
}

/**
 * Bloco "sua média" / "preço da última vez".
 *
 * Fica em função própria e não dentro de abrirItem porque a busca por código
 * é assíncrona: o nome e o preço chegam depois de a folha já estar aberta, e
 * quem só redesenha na abertura deixa a tela mostrando "Produto novo" para um
 * produto que ela acabou de achar.
 */
function desenharReferencia() {
  const el = $("#i-referencia");
  const { referencia, referenciaOrigem } = rascunho();
  if (!referencia) { el.hidden = true; return; }

  el.hidden = false;
  // A origem importa: "sua média" é promessa do histórico; "da última vez" é
  // palpite de uma única compra. Chamar os dois de média seria mentira.
  const rotulo = referenciaOrigem === "lembranca"
    ? "Preço da última vez"
    : "Sua média para este item";
  el.innerHTML = `<span class="ref-rot">${rotulo}</span>
    <span class="ref-val">${moeda(referencia)}</span>`;
}

// ============================================================ contexto
//
// Tudo que o app já sabe sobre o que está sendo digitado, em quatro blocos
// que aparecem e somem sozinhos: o que o Grocy já tem deste código, o que este
// aparelho já chamou assim, o que existe no catálogo com nome parecido, e se o
// mesmo código já está na lista desta compra.

function atualizarContexto() {
  const codigo = $("#i-codigo").value.replace(/\D/g, "");
  const nomeDigitado = $("#i-nome").value.trim();
  const jaTemProduto = produtoDoRascunho() != null;

  $("#item-lookup").hidden = !codigo;
  if (codigo) {
    $("#item-lookup").innerHTML = jaTemProduto
      ? "Já está no catálogo do Grocy."
      : "<b>Produto novo.</b> " + ($("#i-salvar-catalogo").checked
          ? "Entra no catálogo agora, ao adicionar."
          : "Será criado no catálogo ao finalizar.");
  }

  atualizarMemoria(codigo, nomeDigitado);
  atualizarCatalogo(nomeDigitado, jaTemProduto);
  atualizarRepetir(codigo);
  desenharReferencia();
  $("#i-catalogo-check").hidden = !codigo || jaTemProduto;
}

/** Nomes que este aparelho já usou para este código, e o preço da última vez. */
function atualizarMemoria(codigo, nomeDigitado) {
  const el = $("#i-memoria");
  const reg = codigo ? memoria.doCodigo(codigo) : null;

  // Tudo vira {nome, modo}: o modo vem junto porque "da última vez foi por
  // peso" é a informação que evita a pessoa reconfigurar o item inteiro.
  let sugestoes = reg ? reg.nomes.map((nome) => ({ nome, modo: reg.modo })) : [];
  // Sem código (hortifruti, açougue, padaria) a memória ainda ajuda: busca pelo
  // que está sendo digitado é o único jeito de lembrar o que já foi comprado.
  if (nomeDigitado.length >= 2) sugestoes = sugestoes.concat(memoria.sugerirPorNome(nomeDigitado));

  const vistos = new Set();
  const uteis = sugestoes.filter((s) => {
    const k = semAcento(s.nome);
    if (!k || vistos.has(k) || k === semAcento(nomeDigitado)) return false;
    vistos.add(k);
    return true;
  }).slice(0, 4);

  if (!uteis.length) { el.hidden = true; return; }

  el.hidden = false;
  const cabecalho = reg?.nomes.length
    ? "Você já chamou este código de"
    : "Você já comprou algo assim";
  el.innerHTML =
    `<div class="sug-topo">${cabecalho}</div>
     <div class="sug-nomes">${uteis.map((s) =>
       `<button type="button" class="chip" data-mem="${esc(s.nome)}" data-modo="${esc(s.modo || "")}">${esc(s.nome)}</button>`
     ).join("")}</div>` +
    (reg?.preco > 0
      ? `<button type="button" class="sug-acao" data-mem-preco>
           Usar ${moeda(reg.preco)} da última vez</button>`
      : "");
}

/** Produtos do Grocy cujo nome contém o que está sendo digitado. */
function atualizarCatalogo(nomeDigitado, jaTemProduto) {
  const el = $("#i-catalogo");
  if (jaTemProduto) { el.hidden = true; return; }

  // Cache vazio: normalmente significa que uma compra acabou de criar produtos
  // e o `catalogo = null` invalidou a lista. Recarrega em segundo plano e
  // redesenha quando chegar, em vez de mostrar "não achou nada" para sempre.
  if (!catalogo) {
    garantirCatalogo()
      .then(() => atualizarCatalogo(nomeDigitado, jaTemProduto))
      .catch(() => { el.hidden = true; });
    return;
  }

  const achados = buscarNoCatalogo(nomeDigitado);
  if (!achados.length) { el.hidden = true; return; }

  el.hidden = false;
  el.innerHTML =
    `<div class="sug-topo">Já existe no catálogo — toque para reaproveitar</div>` +
    achados.map((p) =>
      `<button type="button" class="sug-item" data-cat="${p.id}">
         <span class="sug-nome">${esc(p.nome)}</span>
         ${p.barcodes.length ? '<span class="sug-code">código</span>' : ""}
       </button>`).join("");
}

/**
 * O mesmo código duas vezes na mesma compra é um produto-quantidade, não dois
 * produtos. Somar na linha existente evita a lista mostrar o mesmo item duas
 * vezes e o total ficar difícil de conferir no corredor.
 */
function atualizarRepetir(codigo) {
  const el = $("#i-repetir");
  if (!codigo) { el.hidden = true; return; }

  const jaNaLista = itensCompra().find(
    (i) => i.codigo === codigo && i.id !== editando?.id && i.modo === "unitario" && !i.enviadoEm
  );
  if (!jaNaLista) { el.hidden = true; return; }

  const n = Math.round(Number(jaNaLista.quantidade) || 1);
  el.hidden = false;
  el.innerHTML = `<b>${esc(jaNaLista.nome || codigo)}</b> já está na lista com ${n}
    ${n === 1 ? "unidade" : "unidades"} — toque para somar mais`;
}

function somarRepetido() {
  const codigo = $("#i-codigo").value.replace(/\D/g, "");
  const alvo = itensCompra().find(
    (i) => i.codigo === codigo && i.id !== editando?.id && i.modo === "unitario" && !i.enviadoEm
  );
  if (!alvo) return;
  atualizarItemCompra(alvo.id, { quantidade: (Number(alvo.quantidade) || 0) + 1 });
  editando = null;
  fecharSheets();
  redesenharDetalhe();
  toast("Somado na linha que já existia", "ok", 1500);
}

const CHAVE_OPCOES = "compras:opcoes";

/** Preencher preço com a referência é o padrão, mas não é imposição. */
function opcoes() {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(CHAVE_OPCOES) || "{}"); } catch { o = {}; }
  return { ...{ precoAutomatico: true }, ...(o && typeof o === "object" ? o : {}) };
}

function gravarOpcao(nome, valor) {
  try {
    localStorage.setItem(CHAVE_OPCOES, JSON.stringify({ ...opcoes(), [nome]: valor }));
  } catch (e) {
    console.warn("não consegui gravar a opção", e);
  }
}

function preencherPrecoAutomatico() {
  return opcoes().precoAutomatico !== false;
}

/**
 * Escreve um preço nos campos visíveis do modo atual.
 *
 * `automatico: true` marca a tela com a nota de "conferir". O risco real do
 * preenchimento automático não é o app mostrar um número velho — é a pessoa
 * não notar, deixar como está e a compra ser gravada com um preço que nunca
 * foi pago. Aí o histórico mente em silêncio, que é o pior tipo de bug
 * num app de comparar preço. Por isso o número entra sempre marcado, e some
 * assim que ela mexe no campo.
 */
function preencherPreco(p, { automatico = false } = {}) {
  if (!Number.isFinite(Number(p)) || Number(p) <= 0) return;
  if (modoAtual === "fechado") $("#i-total-fechado").value = numero(p);
  else {
    $("#i-preco-unit").value = numero(p);
    $("#i-preco-kg").value = numero(p);
  }
  marcarPrecoAutomatico(automatico);
  recalcularSubtotal();
}

function marcarPrecoAutomatico(ativo) {
  const nota = $("#preco-nota");
  nota.hidden = !ativo;
  if (ativo) {
    nota.innerHTML = "Preenchido com <b>sua média</b> — confira o preço da prateleira e ajuste se mudou.";
  }
}

/** O campo de preço do modo atual está em branco? (não sobrescrever o que a pessoa já digitou) */
function precoEmBranco() {
  const el = modoAtual === "fechado"
    ? $("#i-total-fechado")
    : $("#i-preco-unit");
  return !String(el.value).trim();
}

/**
 * Busca o que o app sabe sobre um código que a pessoa digitou à mão.
 *
 * Mesma ordem do scanner: catálogo do Grocy, memória deste aparelho, internet.
 * Nunca sobrescreve nome ou preço que a pessoa já digitou — quem está com a
 * mão no balcão sabe o que está fazendo, o app só preenche o que está vazio.
 */
async function resolverCodigoDigitado(codigo) {
  codigoResolvido = codigo;
  if (editando?.produtoId) return;

  const nomeEmBranco = !$("#i-nome").value.trim();
  let produto = null;
  try {
    produto = await api.produtoPorCodigo(codigo);
  } catch (e) {
    console.warn("lookup interno:", e);
  }

  if (produto) {
    const ref = produto.precoMedio ?? produto.ultimoPreco;
    if (nomeEmBranco) $("#i-nome").value = produto.nome;
    if (ref > 0 && precoEmBranco() && preencherPrecoAutomatico()) {
      preencherPreco(ref, { automatico: true });
    }
    // o Grocy já responde por este código: não há nada a ligar depois
    escolhido = {
      id: produto.id,
      nome: produto.nome,
      preco: ref > 0 ? ref : null,
      origem: "grocy",
      codigoPendente: false,
    };
    $("#i-salvar-catalogo").checked = false;
    atualizarContexto();
    toast("Achei no catálogo: " + produto.nome, "ok", 1800);
    return;
  }

  const mem = memoria.doCodigo(codigo);
  if (mem?.nomes.length) {
    if (nomeEmBranco) $("#i-nome").value = mem.nomes[0];
    if (mem.preco > 0 && precoEmBranco() && preencherPrecoAutomatico()) {
      preencherPreco(mem.preco, { automatico: true });
    }
    // id null de propósito: o produto ainda não existe no Grocy, então o
    // "salvar no catálogo" continua valendo e a referência é da memória.
    escolhido = {
      id: null,
      nome: mem.nomes[0],
      preco: mem.preco > 0 ? mem.preco : null,
      origem: "lembranca",
      codigoPendente: false,
    };
    atualizarContexto();
    toast('Você já chamou isso de "' + mem.nomes[0] + '"', "ok", 2000);
    return;
  }

  // Mesma ordem do scanner: catálogo brasileiro primeiro, internet depois.
  if (nomeEmBranco) {
    const dot = await api.nomePorCodigo(codigo);
    if (dot) {
      $("#i-nome").value = dot.nome;
      toast("Nome encontrado no catálogo: " + dot.nome, "ok", 2500);
      return;
    }
    const ext = await api.olharExterno(codigo);
    if (ext?.nome) {
      $("#i-nome").value = ext.nome;
      toast("Nome encontrado na internet: " + ext.nome, "ok", 2500);
    }
  }
}

/** Troca a aba de modo e mostra o campo correspondente. */
function trocarModo(modo) {
  modoAtual = modo;
  $$(".seg").forEach((x) => x.classList.toggle("active", x.dataset.modo === modo));
  $("#area-unitario").hidden = modo !== "unitario";
  $("#area-peso").hidden = modo !== "peso";
  $("#area-fechado").hidden = modo !== "fechado";
}

/**
 * Um toque no chip de apelido: nome, modo e preço que já eram conhecidos.
 *
 * O nome vem no data-mem e o modo no data-modo, e não do texto do botão: o
 * `data-mem` é a chave estável mesmo se o nome tiver acento ou aspa, e assim
 * um nome com caractere especial não quebra a busca do elemento.
 */
function usarApelido(nome, modo) {
  if (!nome) return;
  $("#i-nome").value = nome;
  // O apelido muda o NOME, não o vínculo com o catálogo: se um produto já
  // estava escolhido, perdê-lo aqui criaria um homônimo no "Finalizar".
  escolhido = escolhido ? { ...escolhido, nome } : null;

  // Da última vez foi por peso? Volta para peso. O peso em si NÃO é
  // reaproveitado: o número da balança de hoje não é o de ontem.
  if (modo && ["unitario", "peso", "fechado"].includes(modo)) trocarModo(modo);

  const reg = memoria.doCodigo($("#i-codigo").value.replace(/\D/g, ""));
  if (reg?.preco > 0 && preencherPrecoAutomatico()) {
    preencherPreco(reg.preco, { automatico: true });
  }

  atualizarContexto();
  recalcularSubtotal();
}

/**
 * Escolhe um produto do catálogo: traz nome, código de barras e preço.
 *
 * O código é preenchido junto porque é o que faz a próxima compra funcionar sem
 * digitar nada — escaneando o mesmo código, o Grocy responde direto.
 *
 * `codigoPendente` só fica true quando o produto foi escolhido SEM nenhum
 * código ligado, que é o caso da embalagem nova digitada à mão. Se ele já tem
 * código, não há nada a ligar no "Finalizar".
 */
async function usarDoCatalogo(id) {
  const alvo = Number(id);
  const local = (catalogo || []).find((p) => p.id === alvo);

  let produto = null;
  try {
    produto = await api.produto(alvo);
  } catch (e) {
    console.warn("detalhe do produto:", e);
  }

  const nome = produto?.nome || local?.nome || "";
  if (!nome) {
    // A lista de sugestões veio de um cache antigo e o produto não existe
    // mais. Descartar o cache tira o item morto da tela, senão a pessoa fica
    // tocando num resultado que nunca vai abrir.
    catalogo = null;
    atualizarCatalogo($("#i-nome").value.trim(), produtoDoRascunho() != null);
    toast("Esse produto não existe mais", "erro", 2500);
    return;
  }

  // A lista de sugestões foi desenhada antes do catálogo carregar de fato.
  if (!local) garantirCatalogo().catch(() => {});
  const codigo = local?.barcodes?.[0] || "";

  $("#i-nome").value = nome;
  if (codigo) $("#i-codigo").value = codigo;

  // O preço entra em `escolhido` mesmo quando o preenchimento automático está
  // desligado. São duas coisas diferentes: o campo é o que a pessoa vai
  // conferir e possivelmente corrigir; a referência é o número com que o app
  // compara no fim da compra. Desligar o preenchimento não pode desligar a
  // comparação — seria jogar fora a razão de existirem do histórico.
  const preco = produto?.precoMedio ?? produto?.ultimoPreco;
  escolhido = {
    id: alvo,
    nome,
    preco: preco > 0 ? preco : null,
    origem: "grocy",
    codigoPendente: !codigo,
  };

  // já existe produto escolhido: não faz sentido criar outro ao finalizar
  $("#i-salvar-catalogo").checked = false;

  if (preco > 0 && preencherPrecoAutomatico()) {
    preencherPreco(preco, { automatico: true });
  }

  atualizarContexto();
  recalcularSubtotal();
}

function recalcularSubtotal() {
  const st = E.subtotal(rascunho());
  $("#i-subtotal").textContent = moeda(st);
}

/** Id do produto ao qual este item vai ser lançado, venha ele de onde vier. */
function produtoDoRascunho() {
  return editando?.produtoId ?? escolhido?.id ?? null;
}

function rascunho() {
  // `novoItem()` já traz codigoPendente:false, então a escolha tem que
  // sobrescrever explicitamente — senão o código ficaria sem ligação.
  const daEscolha = escolhido
    ? {
        produtoId: escolhido.id,
        referencia: escolhido.preco,
        referenciaOrigem: escolhido.origem === "lembranca"
          ? "lembranca"
          : (escolhido.preco ? "grocy" : null),
        codigoPendente: escolhido.codigoPendente,
      }
    : {};

  return {
    ...(editando || E.novoItem()),
    ...daEscolha,
    nome: $("#i-nome").value,
    codigo: $("#i-codigo").value.replace(/\D/g, ""),
    modo: modoAtual,
    quantidade: paraNumero($("#i-qtd").value) ?? 0,
    peso: paraPeso($("#i-peso").value) ?? 0,
    precoUnitario: paraNumero($("#i-preco-unit").value) ?? paraNumero($("#i-preco-kg").value),
    totalFechado: paraNumero($("#i-total-fechado").value),
  };
}

function salvarItem() {
  const r = rascunho();
  if (!r.nome.trim() && !r.codigo) { toast("Informe o nome ou o código", "erro"); return; }
  if (modoAtual !== "fechado" && !(Number(r.precoUnitario) > 0)) {
    toast("Informe o preço", "erro"); return;
  }
  if (modoAtual === "fechado" && !(Number(r.totalFechado) > 0)) {
    toast("Informe o valor", "erro"); return;
  }
  r.nome = r.nome.trim() || ("Código " + r.codigo);

  // A memória grava aqui, e não no "Finalizar": é o momento em que a pessoa
  // já falou o nome e o preço. Compra abandonada depois deste ponto ainda
  // deixa o aprendizado salvo.
  if (r.codigo) {
    memoria.lembrar(r.codigo, {
      nome: r.nome,
      preco: r.modo === "fechado" ? r.totalFechado : r.precoUnitario,
      modo: r.modo,
    });
  } else {
    // Horta, açougue e padaria não têm código. Sem isso esses itens nunca
    // voltariam a aparecer como sugestão.
    memoria.lembrarNome(r.nome, { modo: r.modo });
  }

  if (!compraAtual()) {
    toast("Nenhuma compra aberta — o item não foi salvo", "erro", 3000);
    return;
  }

  // "editando" também vale para item novo pré-preenchido pelo scanner, então
  // a pergunta certa é: este id já está na compra?
  const jaExiste = editando && itensCompra().some((i) => i.id === editando.id);
  let alvo;
  if (jaExiste) {
    atualizarItemCompra(editando.id, r);
    alvo = itensCompra().find((i) => i.id === editando.id) || r;
  } else {
    alvo = adicionarItemCompra(E.novoItem(r));
  }

  const querCatalogo = Boolean(r.codigo) && !produtoDoRascunho() && $("#i-salvar-catalogo").checked;
  editando = null;
  escolhido = null;
  fecharSheets();
  redesenharDetalhe();
  toast(jaExiste ? "Atualizado" : "Adicionado", "ok", 1200);

  if (querCatalogo) criarNoCatalogo(alvo);
}

/**
 * Cria o produto no Grocy agora, e não no "Finalizar".
 *
 * O ganho é a próxima compra: escaneando o mesmo código, o nome e a referência
 * de preço já vêm do Grocy. Sem isso, cada compra recomeça digitando o nome.
 *
 * Roda em segundo plano: se falhar, o item continua na lista e o preço ainda
 * entra no histórico pelo caminho normal do "Finalizar".
 */
async function criarNoCatalogo(item) {
  try {
    const compraId = compraAtualId;
    const novo = await criarProduto(item, await lojaGrocy(compraAtual()));
    // cola o id no item da sessão para o "Finalizar" não criar um segundo
    // produto igual — o `add` dobraria a entrada de estoque.
    // (compraId capturado antes do await: o usuário pode ter voltado à lista)
    const c = C.buscarPorId(compraId);
    if (c) {
      const itens = c.itens.map((i) => (i.id === item.id ? { ...i, produtoId: novo.id } : i));
      C.atualizarItens(compraId, itens, E.totalDaSessao(itens));
    }
    catalogo = null;   // o nome novo precisa aparecer na busca da próxima compra
    if (compraAtualId === compraId) redesenharDetalhe();
    toast(`"${item.nome}" salvo no catálogo`, "ok", 2000);
  } catch (e) {
    console.warn("criação antecipada:", e);
    toast("Não consegui salvar no catálogo: " + e.message.slice(0, 90), "erro", 4000);
  }
}

// ============================================================ finalizar

/**
 * Supermercado do app → shopping_location do Grocy (id numérico).
 *
 * O app guarda ids próprios ("sm_assaí"); o Grocy quer um número. Casa pelo
 * nome sem acento e cria a loja no Grocy na primeira vez. Sem isso o
 * `Number("sm_assaí")` virava NaN e o Finalizar falhava.
 */
async function lojaGrocy(compra) {
  const sm = compra && SM.buscarPorId(compra.lojaId);
  if (!sm) return null;
  const chave = semAcento(sm.nome).toLowerCase().trim();
  const achar = (lista) =>
    (lista || []).find((l) => semAcento(String(l.name)).toLowerCase().trim() === chave);

  // Relê do Grocy toda vez que for preciso: a loja costuma ser criada em
  // segundo plano por `SM.criar`, e a cópia em memória ainda não a tem.
  let atual = lojas;
  try {
    atual = await api.lojas();
    lojas = atual;
  } catch {
    atual = lojas;
  }

  const achada = achar(atual);
  if (achada) return Number(achada.id);

  try {
    const nova = await api.criarLoja(sm.nome);
    lojas = [...lojas, { id: nova.id, name: sm.nome }];
    return nova.id;
  } catch (e) {
    // UNIQUE em shopping_locations.name = a loja JÁ existe no Grocy (criada
    // por outro aparelho ou pelo espelho em background). Sem esta volta o
    // "Adicionar" falhava com aviso vermelho mesmo com a compra funcionando.
    const relidas = await api.lojas().catch(() => []);
    lojas = relidas;
    const achadaDepois = achar(relidas);
    if (achadaDepois) return Number(achadaDepois.id);
    throw e;
  }
}

function abrirFinal() {
  const c = compraAtual();
  const pendentes = (c?.itens || []).filter((i) => !i.enviadoEm);
  if (!pendentes.length) { toast("Nada novo para salvar", "erro"); return; }

  const total = E.totalDaSessao(c.itens);
  const sm = SM.buscarPorId(c.lojaId);
  $("#rev-resumo").innerHTML = `
    ${sm ? `<div class="rev-linha" style="color:var(--ok)"><span>Supermercado</span><b>${esc(sm.nome)}</b></div>` : ""}
    <div class="rev-linha"><span>Itens a registrar</span><b>${pendentes.length}</b></div>
    ${pendentes.map((i) => `
      <div class="rev-linha">
        <span>${esc(i.nome)}<br><small style="color:var(--txt3)">
          ${i.modo === "peso" ? `${fmtQtd(i.peso, "peso")} kg`
            : i.modo === "fechado" ? "valor fechado"
            : `${fmtQtd(i.quantidade, "unitario")} un`}
        </small></span>
        <b>${moeda(E.subtotal(i))}</b>
      </div>`).join("")}
    <div class="rev-linha" style="font-size:17px"><span>Total</span><b>${moeda(total)}</b></div>`;

  $("#f-erro").hidden = true;
  abrirSheet("#sheet-final");
}

async function finalizar() {
  const c = compraAtual();
  if (!c) return;
  const btn = $("#btn-salvar-compra");
  const erro = $("#f-erro");

  btn.disabled = true;
  btn.textContent = "Salvando…";
  erro.hidden = true;

  const compraId = c.id;
  const listaId = $("#f-lista").value || null;

  try {
    const lojaId = await lojaGrocy(c);
    let criados = 0;
    let ligados = 0;
    const falhas = [];
    const pendentes = c.itens.filter((i) => !i.enviadoEm);

    for (const item of pendentes) {
      try {
        let produtoId = item.produtoId;

        if (!produtoId) {
          const novo = await criarProduto(item, lojaId);
          produtoId = novo.id;
          item.produtoId = produtoId;
          criados++;
        }

        await api.adicionarAoEstoque(produtoId, {
          amount: item.modo === "peso"
            ? Number(item.peso) || 0
            : item.modo === "fechado"
              ? 1
              : Number(item.quantidade) || 1,
          price: precoUnitarioParaGrocy(item),
          best_before_date: null,
          location_id: null,
          shopping_location_id: lojaId ? Number(lojaId) : null,
          note: `origem: compras pwa (${item.origem})`,
        });

        // Grava na hora: se o próximo item falhar, este não é reenviado
        // no "Tentar de novo" (o estoque contaria em dobro).
        const atual = C.buscarPorId(compraId);
        const itens = atual.itens.map((i) => (i.id === item.id
          ? { ...i, produtoId, codigoPendente: false, enviadoEm: new Date().toISOString() }
          : i));
        C.atualizarItens(compraId, itens, E.totalDaSessao(itens));

        if (item.codigoPendente && item.codigo) {
          try {
            await api.criarProdutoBarcode(produtoId, item.codigo, lojaId);
            ligados++;
          } catch (e) {
            console.warn("ligação de código de barras:", e);
          }
        }

        if (listaId) {
          try {
            await api.adicionarNaLista({ product_id: produtoId, list_id: Number(listaId) });
          } catch (e) { console.warn("lista:", e); }
        }
      } catch (e) {
        falhas.push(`${item.nome}: ${e.message.slice(0, 80)}`);
      }
    }

    // o catálogo mudou: a busca por nome precisa recarregar na próxima compra
    if (criados || ligados) catalogo = null;

    if (falhas.length) {
      erro.hidden = false;
      erro.textContent = "Alguns itens não foram salvos (os outros já estão no Grocy):\n" + falhas.join("\n");
      redesenharDetalhe();
      return;
    }

    const final = C.buscarPorId(compraId);
    const total = E.totalDaSessao(final.itens);
    C.finalizar(compraId, total);
    const f = C.buscarPorId(compraId);
    const smF = SM.buscarPorId(f?.lojaId);
    SyncGrocy.espelharCompra(f || { id: compraId, status: "finalizada", total, finalizadaEm: new Date().toISOString(), itens: [] }, { loja_nome: smF?.nome }).catch(() => {});
    fecharSheets();
    mostrarLista();
    toast(`Compra salva: ${moeda(total)}` + (criados ? ` · ${criados} produto(s) novo(s)` : ""), "ok", 3500);

  } catch (e) {
    erro.hidden = false;
    erro.textContent = "Erro ao salvar: " + e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = erro.hidden ? "Salvar no histórico" : "Tentar de novo";
  }
}

function precoUnitarioParaGrocy(item) {
  if (item.modo === "fechado") {
    // Grocy guarda preço por unidade; para valor fechado assumimos 1 un.
    return Number(item.totalFechado) || 0;
  }
  return Number(item.precoUnitario) || 0;
}

async function criarProduto(item, lojaId) {
  if (localPadrao === null) {
    throw new Error(
      "sem location configurada — rode preparar-base.php para criar a despensa"
    );
  }

  const novo = await api.criarProduto({
    name: item.nome,
    qu_id_purchase: 2,
    qu_id_stock: 2,
    qu_id_consume: 2,
    qu_id_price: 2,
    location_id: localPadrao,   // NOT NULL no schema; mandando null quebrava
    min_stock_amount: 0,
    active: 1,
  });

  if (item.codigo) {
    // Falha aqui não é fatal: o produto já existe e o preço ainda entra.
    // Só perde o código de barras; o próximo escaneamento acha pelo nome.
    try {
      await api.criarProdutoBarcode(novo.id, item.codigo, lojaId);
    } catch (e) {
      console.warn("barcode:", e);
    }
  }
  return novo;
}

// ============================================================ diversos

function abrirSheet(sel) {
  fecharSheets();
  $(sel).classList.add("aberto");
  $(sel).setAttribute("aria-hidden", "false");
}

function fecharSheets() {
  scanner.parar();
  $$(".sheet").forEach((s) => {
    s.classList.remove("aberto");
    s.setAttribute("aria-hidden", "true");
  });
  const v = $("#video");
  if (v) v.srcObject = null;
}

// ============================================================ cupom (NFC-e)

/** Resultado da última leitura de cupom, para o botão "aplicar". */
let cupomAtual = null;

/** Sessão da consulta da SEFAZ em aberto (formulário + campos ocultos). */
let consultaSessao = null;

/**
 * A resposta da SEFAZ é a página do código anti-robô de novo?
 *
 * Fica aqui, e não importada do `nfce.js`, de propósito. A pergunta é uma
 * linha de DOM e a dependência custou caro: quando o navegador serviu uma
 * versão antiga de `nfce.js` junto com o `app.js` novo, o `import` falhou no
 * carregamento do módulo e **o app inteiro não subia** — ficou em "Carregando…"
 * sem botão nenhum. Duas versões de arquivo em cache misturadas quebram o
 * pacote inteiro por causa de um símbolo que não existia ainda.
 *
 * Regra que fica: nada de `import` de símbolo novo entre arquivos que o
 * navegador pode servir de versões diferentes. O que é verdade para o module
 * graph precisa ser verdade para o `import` dinâmico, e o cache HTTP é
 * mentiroso.
 */
function respostaPediuCodigo(html) {
  try {
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    return Boolean(doc.querySelector('input[name*="antirobo"], input[name*="captcha"], input[id*="antirobo"]'));
  } catch {
    return false;
  }
}

/** Ordem visual das linhas da nota, casadas primeiro. */
function linhasOrdenadas(linhas) {
  const peso = { carrinho: 0, catalogo: 1, nome: 2, nenhuma: 3 };
  return [...linhas].sort((a, b) => (peso[a.como] ?? 9) - (peso[b.como] ?? 9));
}

function abrirCupom() {
  abrirSheet("#sheet-cupom");
  $("#cupom-pe").hidden = true;
  cupomAtual = null;
  // Um campo só para as duas coisas. Antes eram dois — um para a URL do QR e
  // outro para o texto do cupom — e a escolha ficava com a pessoa, que
  // normalmente só tem uma delas na mão e não sabe qual é qual. O app olha o
  // que foi colado e decide.
  $("#cupom-corpo").innerHTML = `
    <div class="aviso">
      O app confere a nota item a item com o que você escaneou, e mostra o que
      o caixa cobrou de verdade.
    </div>

    <div id="cupom-entrada">
      <label class="campo">
        <span class="campo-rotulo">Cole aqui</span>
        <textarea id="cupom-texto" rows="7" spellcheck="false"
          placeholder="a URL do QR Code da nota (https://nfce.sefaz…)
ou a lista de itens e o total do cupom"></textarea>
      </label>
      <div id="cupom-tipo" class="lookup" style="margin:-8px 0 16px"></div>

      <div style="display:grid;gap:10px">
        <button id="btn-cupom-conferir" class="btn btn-primario btn-largo">Conferir</button>
        <button id="btn-cupom-scan" class="btn">Escanear QR da NFC-e</button>
      </div>
    </div>
    <div id="cupom-resultado"></div>`;

  const campo = $("#cupom-texto");
  const digitar = () => {
    const t = campo.value.trim();
    $("#cupom-tipo").innerHTML = !t ? ""
      : ehUrlQrNfce(t)
        ? "É a URL da nota. O app tenta ler direto na SEFAZ; onde a consulta pede um código de imagem — RN, PE, SC — ele abre a nota oficial para você digitar o código."
        : "É o texto do cupom. O app lê aqui mesmo, sem precisar de internet.";
  };

  $("#btn-cupom-conferir").addEventListener("click", async () => {
    const texto = campo.value.trim();
    if (!texto) { campo.focus(); return; }
    if (ehUrlQrNfce(texto)) await carregarCupom(texto);
    else carregarTextoCupom(texto);
  });

  $("#btn-cupom-scan").addEventListener("click", () => escanearQrCupom());
  campo.addEventListener("input", digitar);

  // Ctrl+Enter confere sem tirar a mão do teclado: quem cola cupom longo
  // está com o mouse do outro lado da mesa.
  campo.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
      ev.preventDefault();
      $("#btn-cupom-conferir").click();
    }
  });
}

/** Câmera em modo QR: lê o código, devolve para a tela do cupom. */
async function escanearQrCupom() {
  abrirSheet("#sheet-scan");
  try {
    await scanner.iniciar({
      video: $("#video"),
      dicaEl: $("#scan-dica"),
      modoFallbackEl: $("#scan-suporte"),
      dica: "Centralize o QR Code da NFC-e",
      quadrado: true,
      aoLer: async (texto) => {
        scanner.parar();
        abrirCupom();
        await carregarCupom(texto);
      },
    });
  } catch {
    // mensagem já exibida em #scan-dica
  }
}

/**
 * Abre a consulta oficial da nota e mostra o código anti-robô para a pessoa
 * resolver.
 *
 * O app conduz o formulário em vez de abrir a página num iframe, e a razão é
 * técnica: o redirect da SEFAZ é um caminho **absoluto** (`/portalDFE/…`), que
 * sai do prefixo do proxy, e a página seguinte tem links relativos
 * (`../JpegImage.aspx`) que passariam a apontar para onde não existe nada.
 * Conduzindo pelo app, tudo fica na nossa origem — a imagem do código, o POST e
 * a leitura da resposta.
 *
 * **O código é digitado pela pessoa.** O app não resolve o desafio, não tenta
 * adivinhar o valor da imagem e não repete tentativa automática. Ele abre a
 * consulta que a SEFAZ mandou, mostra a imagem que ela mandou, e preenche o
 * formulário que ela mandou. Quem autoriza é a pessoa, na mão.
 *
 * @param {string} url URL vinda do QR Code
 * @param {string} origem texto a mostrar na tela de erro, se houver
 */
async function abrirNotaOficial(url, origem = "") {
  const alvo = String(url || "").trim();
  if (!/^https?:\/\//i.test(alvo)) { toast("O QR não trouxe um endereço da SEFAZ", "erro"); return; }

  abrirSheet("#sheet-nfce");
  $("#nfce-form").hidden = true;
  $("#nfce-status").innerHTML = `<div class="lookup">Abrindo a consulta na SEFAZ…</div>`;

  const sessao = await abrirConsulta(alvo);
  if (!sessao.ok) {
    $("#nfce-status").innerHTML = `<div class="aviso alerta">${esc(sessao.motivo)}</div>
      <div class="lookup">${origem ? esc(origem) + "<br><br>" : ""}
      Você pode conferir a nota pelo site da SEFAZ no botão acima.</div>`;
    return;
  }

  consultaSessao = sessao;
  $("#btn-nfce-fora").onclick = () => window.open(alvo, "_blank", "noopener");

  if (!sessao.urlImagem) {
    $("#nfce-status").innerHTML = `<div class="aviso alerta">A página da SEFAZ não mostrou a imagem do código.</div>`;
    return;
  }

  // O `?v=` quebra o cache do navegador entre uma tentativa e outra: a imagem
  // é gerada por sessão, e sem isso o app mostraria o código anterior junto
  // com o formulário novo — o código errado, sem nenhuma pista do motivo.
  const img = $("#nfce-img");
  img.src = sessao.urlImagem + (sessao.urlImagem.includes("?") ? "&" : "?") + "v=" + Date.now();
  $("#nfce-digito").value = "";
  $("#nfce-form").hidden = false;
  $("#nfce-status").innerHTML = sessao.chave
    ? `<div class="lookup">Digite o código da imagem ao lado. É a SEFAZ verificando que há uma pessoa aqui.</div>`
    : `<div class="lookup">Digite o código da imagem ao lado.</div>`;
}

/** Envia o código digitado e traz a nota para o app. */
async function lerNotaResolvida() {
  const status = $("#nfce-status");
  const codigo = $("#nfce-digito").value.trim();
  if (!codigo) { toast("Digite o código da imagem", "erro"); return; }
  if (!consultaSessao) { toast("Abra a consulta de novo", "erro"); return; }

  status.innerHTML = `<div class="lookup">Consultando…</div>`;
  const r = await enviarConsulta(consultaSessao, codigo);
  if (!r.ok) {
    status.innerHTML = `<div class="aviso alerta">${esc(r.motivo)}</div>`;
    return;
  }

  const texto = textoDaPagina(r.html).trim();
  const resultado = analisarCupom(texto);

  if (!resultado.ok) {
    const querCodigo = respostaPediuCodigo(r.html);
    // A SEFAZ não escreve o motivo no corpo: ela embute um `alert('…')` e
    // devolve o formulário igual. Sem ler isso o app só sabe que "não deu", e
    // o palpite natural — código expirado — já esteve errado uma vez.
    const motivo = erroDaPagina(r.html);

    // Código recusado. Aapp não tenta adivinhar a causa: ou a SEFAZ disse qual
    // é, ou o app diz o que sabe. E já troca o código, para não deixar a tela
    // morta na mão de quem está com o celular na outra mão.
    if (querCodigo) {
      status.innerHTML = `<div class="lookup">Código não aceito — gerando outro…</div>`;
      if (consultaSessao?.urlOriginal) {
        const nova = await abrirConsulta(consultaSessao.urlOriginal);
        if (nova.ok && nova.urlImagem) {
          consultaSessao = nova;
          $("#nfce-img").src = nova.urlImagem + "?v=" + Date.now();
          $("#nfce-digito").value = "";
          status.innerHTML = `<div class="lookup">
            ${motivo ? `A SEFAZ respondeu: <b>${motivo}</b>` : "O código não foi aceito."}
            Já entrou um <b>novo</b> na imagem ao lado — digite assim que aparecer.
          </div>`;
          $("#nfce-digito").focus();
          return;
        }
      }
    }

    status.innerHTML = `<div class="aviso alerta">
        A SEFAZ respondeu, mas os itens não vieram em texto.
      </div>
      <div class="lookup">
        O app não consegue ler preços assim — use <b>Colar texto do cupom</b>,
        que funciona com o cupom impresso.
        <br><br>
        <button id="nfce-abrir-pagina" class="btn btn-mini">Ver a nota no navegador</button>
      </div>`;
    const fora = $("#nfce-abrir-pagina");
    if (fora) fora.addEventListener("click", () => window.open(consultaSessao.urlOriginal, "_blank", "noopener"));
    $("#nfce-digito").value = "";
    return;
  }

  $("#nfce-form").hidden = true;
  status.innerHTML = "";
  fecharSheets();
  mostrarConferencia(resultado);
}

/**
 * Tela de falha do cupom: o motivo, o texto que o QR entregou e a nota
 * oficial para conferir.
 *
 * O texto lido é a peça que falta quando algo dá errado — sem ele não há como
 * saber se o QR veio em outro formato, se o host não é de SEFAZ, ou se o
 * proxy montou a URL errada. A chave vai separada porque é o que permite
 * conferir a nota no site da SEFAZ e comparar com o que o app tentou fazer.
 */
function falhaCupom(textoQr, motivo) {
  const lido = String(textoQr || "");
  const chave = extraiChave(lido) || (lido.match(/(\d{44})/)?.[1] || null);
  const podeConferir = /^https?:\/\//i.test(lido);
  return `<div class="aviso alerta">${esc(motivo)}</div>
    <div class="lookup">
      <b>Conteúdo lido pelo app</b><br>
      <code>${esc(lido.slice(0, 400))}</code>
      ${chave ? `<br><br><b>Chave de acesso</b><br><code>${esc(chave)}</code>` : ""}
      ${podeConferir ? "" : "<br><br>Isso não parece uma URL — o QR Code desta nota pode não ser o da consulta."}
    </div>
    ${podeConferir ? `
      <div style="margin-top:14px">
        <button id="cupom-ver-nota" class="btn btn-primario btn-largo">Conferir a nota na SEFAZ</button>
        <div class="lookup" style="margin-top:10px">
          Abre a página oficial da SEFAZ dentro do app. Se ela pedir um código
          de imagem, é o código anti-robô — é para a pessoa resolver.
        </div>
      </div>` : ""}`;
}

/** Baixa a nota (pelo proxy do Caddy) e mostra a comparação. */
async function carregarCupom(textoQr) {
  const alvo = $("#cupom-resultado");
  alvo.innerHTML = `<div class="lookup">Baixando a nota na SEFAZ…</div>`;

  let resultado;
  try {
    resultado = await lerQrNfce(textoQr);
  } catch (e) {
    alvo.innerHTML = `${falhaCupom(textoQr, "Não consegui ler o QR: " + e.message)}`;
    return;
  }

  if (!resultado.ok) {
    alvo.innerHTML = falhaCupom(textoQr, resultado.motivo || "não deu para ler a nota");
    ligarBotaoVerNota(textoQr);
    return;
  }

  mostrarConferencia(resultado);
}

/** Liga o botão "Conferir a nota na SEFAZ" da tela de erro. */
function ligarBotaoVerNota(url) {
  const b = $("#cupom-ver-nota");
  if (b) b.addEventListener("click", () => abrirNotaOficial(url));
}

/**
 * Mostra a conferência entre a nota e o carrinho.
 *
 * Os dois caminhos de leitura (XML da SEFAZ e texto do cupom) terminam aqui,
 * porque produzem o mesmo formato — é isso que evita ter duas telas de
 * conferência que divergem quando um dos leitores muda.
 */
function mostrarConferencia(resultado) {
  // A tela do cupom precisa estar **aberta**. No caminho da NFC-e o fluxo fecha
  // todas as sheets antes de chegar aqui (`fecharSheets`), então a comparação
  // era escrita dentro de uma sheet invisível: a pessoa voltava para o carrinho
  // sem ver nada, abria o cupom de novo — e `abrirCupom` limpava o resultado.
  // No caminho do texto colado a sheet já está aberta e isto não muda nada.
  if ($("#sheet-cupom").getAttribute("aria-hidden") !== "false") abrirCupom();

  const alvo = $("#cupom-resultado");
  const carrinho = itensCompra();
  const linhas = reconciliar(resultado.itens, { carrinho, catalogo: catalogo || [] });
  cupomAtual = { resultado, linhas, carrinho };

  const casados = linhas.filter((l) => l.alvo);
  // "Faltou na nota" precisa considerar o que casou **por nome** também. Um item
  // do cupom quase nunca tem código de barras impresso — o DANFE NFC-e não
  // traz cEAN — então casar só por código deixava tudo como "faltando", ao
  // mesmo tempo em que a tela mostrava o item como casado. As duas frases se
  // contradiziam na mesma tela.
  const casadosPorNome = new Set(casados.map((l) => semAcento(String(l.alvo?.nome || "")).toLowerCase().trim()).filter(Boolean));
  const naNota = new Set(casados.map((l) => l.codigo).filter(Boolean));
  const faltando = carrinho.filter((i) => {
    if (i.enviadoEm) return false;
    if (i.codigo && naNota.has(String(i.codigo))) return false;
    return !casadosPorNome.has(semAcento(String(i.nome || "")).toLowerCase().trim());
  });

  // Índice de origem de cada linha. A lista é ordenada para exibição, e o botão
  // de adicionar precisa saber qual linha da nota é — não a posição na tela.
  linhas.forEach((l, i) => { l.idx = i; });

  // Item da nota que não está no carrinho: quase sempre é algo que a pessoa
  // esqueceu de escanear no caixa. O app **sabe** o nome e o preço que foram
  // cobrados, então deixar de fora é perder informação que ele tem na mão.
  const paraAdicionar = linhas.filter((l) => !l.alvo && l.preco != null);

  const linhaHtml = (l) => {
    const badge = l.como === "nome" ? "media" : l.confianca === "nenhuma" ? "" : "ok";
    const textoBadge = l.confianca === "certa" ? "código" : l.confianca === "media" ? (l.nomeExato ? "nome exato" : "pelo nome") : "não casou";
    const dif = l.preco != null && l.precoDePrateleira != null && Math.abs(l.preco - l.precoDePrateleira) >= 0.005
      ? ` <small style="color:var(--txt3)">(prateleira ${moeda(l.precoDePrateleira)})</small>` : "";

    // O que a pessoa tinha anotado contra o que o caixa cobrou. É a informação
    // que a tela existia para dar: antes ela só mostrava os dois preços da nota,
    // e o preço que estava no carrinho não aparecia em lugar nenhum.
    const d = l.diferenca;
    // Percentual em vírgula: `String(12.75)` sai "12.75", e o resto do app inteiro
    // escreve número em português.
    const pct = d.percentual != null ? ` (${String(Math.abs(d.percentual)).replace(".", ",")}%)` : "";
    const contra = !d || d.tipo === "igual" ? ""
      : d.tipo === "arredondamento"
        ? `<small style="color:var(--txt3)">você tinha ${moeda(d.doCarrinho)} — diferença de centavo</small>`
        : `<small style="color:var(--txt3)">você tinha ${moeda(d.doCarrinho)} · a nota cobrou
             ${d.delta < 0 ? "menos" : "mais"} ${moeda(Math.abs(d.delta))}${pct}</small>`;

    const botao = !l.alvo && l.preco != null
      ? `<br><button class="btn-mini" data-nota-add="${l.idx}">Adicionar ao carrinho</button>` : "";
    return `
      <div class="rev-linha">
        <span>${esc(l.nome)}${dif}${botao}<br>
          <small style="color:var(--txt3)">${fmtQtd(l.quantidade, l.unidade)} × ${moeda(l.preco ?? 0)}</small>
          ${contra ? `<br>${contra}` : ""}
        </span>
        <b style="text-align:right">
          ${moeda(l.total ?? 0)}<br>
          <small class="tag ${badge}">${textoBadge}</small>
        </b>
      </div>`;
  };

  alvo.innerHTML = `
    <div class="lookup" style="margin:14px 0 4px">
      <button id="btn-cupom-trocar" class="btn-mini">Colar outro cupom</button>
    </div>
    <div class="rev">
      <div class="rev-linha"><span>Nota (${resultado.loja?.nome || "NFC-e"})</span><b>${esc(resultado.chave || "")}</b></div>
      <div class="rev-linha"><span>Seu carrinho</span><b>${moeda(E.totalDaSessao(carrinho))}</b></div>
      <div class="rev-linha"><span>Total da nota</span><b>${moeda(resultado.total)}</b></div>
      ${resultado.confere ? "" : `<div class="rev-linha"><span>Atenção</span><b>${esc(resultado.motivo)}</b></div>`}
    </div>

    <h3 class="menu-sec">Itens da nota (${linhas.length})</h3>
    <div class="rev">${linhasOrdenadas(linhas).map(linhaHtml).join("")}</div>

    ${paraAdicionar.length ? `
      <div class="aviso">
        <b>${paraAdicionar.length} item(ns) da nota não estão no seu carrinho.</b><br>
        Costumou escanear com pressa? A nota é o que o caixa cobrou — o app sabe o
        nome e o preço de cada um, então basta trazer para o carrinho.
        <br><br>
        <button id="btn-nota-add-todos" class="btn btn-mini">
          Adicionar ${paraAdicionar.length === 1 ? "o item" : "todos"} ao carrinho
        </button>
      </div>` : ""}

    ${casados.length ? "" : paraAdicionar.length ? "" : `<div class="aviso">Nenhum item da nota casou com o seu carrinho. Nada foi alterado.</div>`}
    ${faltando.length ? `
      <div class="aviso">
        <b>No seu carrinho, sem aparecer na nota (${faltando.length}):</b><br>
        ${faltando.map((i) => esc(i.nome)).join(", ")}
      </div>` : ""}
    ${casados.length ? `
      <div class="lookup">
        ${casados.filter((l) => l.como !== "nome").length} casaram por código de barras
        ${casados.filter((l) => l.como === "nome").length ? " · " + casados.filter((l) => l.como === "nome").length + " pelo nome" : ""}
        ${casados.some((l) => l.como === "nome" && l.nomeExato) ? "<br>Casamento por nome exato pode corrigir o preço; nome aproximado não, porque pode ser outro produto." : ""}
      </div>` : ""}
  `;

  // Só habilita se houver o que aplicar com segurança: casamento por código, ou
  // por nome exatamente igual.
  $("#cupom-pe").hidden = !(carrinho.length && casados.some((l) => l.preco != null && (l.como !== "nome" || l.nomeExato)));

  // Um listener só. A tela é redesenhada a cada conferência e a cada item
  // adicionado; sem este flag eles se acumulam e cada clique passa a adicionar
  // o item várias vezes — com um `paraAdicionar` velho capturado, ainda por
  // cima. Por isso o clique recalcula a lista a partir de `cupomAtual`, que é
  // sempre o estado atual.
  if (!alvo.dataset.notaLigada) {
    alvo.dataset.notaLigada = "1";
    alvo.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-nota-add]");
      if (b) { adicionarNota(Number(b.dataset.notaAdd)); return; }
      if (ev.target.closest("#btn-nota-add-todos")) {
        const atuais = cupomAtual?.linhas || [];
        adicionarNota(atuais.filter((l) => !l.alvo && l.preco != null).map((l) => l.idx));
      }
    });
  }

  // Aceita um índice ou uma lista deles: o botão da linha dá um, o "todos" dá
  // vários. Passar a lista de índices direto para `adicionarDaNota` pegava
  // `linhas[[1,2]]` — `undefined` — e não adicionava nada, sem erro nenhum.
  function adicionarNota(alvo) {
    const lista = Array.isArray(alvo) ? alvo : [alvo];
    return adicionarDaNota(lista.map((i) => cupomAtual.linhas[i]).filter(Boolean));
  }

  // Quem já tem a conferência na tela não precisa do formulário ocupando as
  // primeiras linhas — no celular era rolagem antes de chegar no resultado.
  const entrada = $("#cupom-entrada");
  if (entrada) entrada.hidden = true;
  const voltar = $("#btn-cupom-trocar");
  if (voltar) {
    voltar.addEventListener("click", () => {
      entrada.hidden = false;
      $("#cupom-texto").focus();
      // A conferência anterior sai junto. Deixá-la embaixo do formulário
      // mistura duas notas diferentes na mesma tela, e o botão de aplicar
      // continuaria valendo para a nota antiga — que é exatamente o tipo de
      // erro que o app existe para não cometer.
      $("#cupom-resultado").innerHTML = "";
      $("#cupom-pe").hidden = true;
      cupomAtual = null;
    });
  }
}

/**
 * Lê o **texto** do cupom, colado.
 *
 * Este é o caminho que funciona em todo estado, inclusive onde a SEFAZ não
 * devolve XML — a consulta de RN, PE e SC é formulário com código anti-robô
 * (verificado em 09/10/2026 no RN: o POST com código errado volta página de
 * erro). O texto impresso é o mesmo em todo Brasil, e o parser dele já tem
 * 141 casos de teste.
 *
 * A chave de 44 dígitos colada junto também vale: ela dá loja, data e total
 * mesmo sem uma linha de item reconhecida.
 */
function carregarTextoCupom(texto) {
  const alvo = $("#cupom-resultado");
  const resultado = analisarCupom(texto);
  if (!resultado.ok) {
    alvo.innerHTML = `<div class="aviso alerta">${esc(resultado.motivo || "não reconheci nenhum item no texto")}</div>
      <div class="lookup">Cole o cupom inteiro, dos itens até o total — o rodapé não atrapalha.</div>`;
    return;
  }
  mostrarConferencia(resultado);
}

/**
 * Traz item da nota para o carrinho, pelo preço que o caixa cobrou.
 *
 * Sem código de barras: o DANFE NFC-e não traz cEAN, então o item entra só com
 * nome, quantidade e preço. Item pesado vai como "peso", porque é assim que o
 * app sabe calcular o total — uma nota de 2,350 kg não é "2,35 unidades".
 *
 * Aceita um índice ou uma lista deles, para o botão "adicionar todos" não ter
 * caminho diferente do botão da linha.
 */
function adicionarDaNota(alvo) {
  if (!cupomAtual?.resultado || !alvo) return;
  const lista = Array.isArray(alvo) ? alvo : [alvo];
  const itens = [...itensCompra()];
  let n = 0;

  for (const l of lista) {
    if (!l || l.alvo || l.preco == null) continue;
    const nome = String(l.nome || "").trim();
    if (!nome) continue;
    const peso = l.unidade === "peso";
    itens.push(E.novoItem({
      nome,
      modo: peso ? "peso" : "unitario",
      quantidade: peso ? 1 : Number(l.quantidade) || 1,
      peso: peso ? Number(l.quantidade) || 0 : 0,
      precoUnitario: l.preco,
      precoRegistrado: l.preco,
      origem: "cupom",
      codigoPendente: false,
    }));
    n++;
  }

  if (!n) return;
  gravarItensCompra(itens);
  // O carrinho está atrás da sheet: sem redesenhar, a lista continuaria
  // mostrando o que era antes enquanto o total da conferência já estaria
  // correto — e a pessoa veria dois números diferentes para a mesma compra.
  redesenharDetalhe();
  toast(`${n} item(ns) da nota entraram no carrinho`, "ok", 2500);
  mostrarConferencia(cupomAtual.resultado);
}

/**
 * Escreve o preço da nota no item do carrinho que casou por código de barras.
 *
 * Só por código: casar por nome e sobrescrever o preço é exatamente o estrago
 * que a reconciliação existe para evitar (dois produtos parecidos, um preço
 * gravado no outro). Item já enviado ao Grocy fica quieto — reescrever preço de
 * estoque pronto corromperia o histórico.
 */
function aplicarPrecosDaNota() {
  const c = compraAtual();
  if (!c || !cupomAtual) return;
  const porAlvo = new Map();
  const idsDoCarrinho = new Set(c.itens.map((i) => String(i.id)));
  for (const l of cupomAtual.linhas) {
    if (l.preco == null || l.alvo?.id == null) continue;
    // Só o que é seguro: casamento por código, ou por nome **exato**. Nome
    // aproximado é o caso perigoso (dois produtos parecidos, um preço no
    // outro), e nome exato não tem por onde estar errado.
    if (l.como === "nome" && !l.nomeExato) continue;
    // E só o que é item **desta** compra: um casamento só com o catálogo tem o
    // id do produto, e não há item do carrinho para corrigir.
    const id = String(l.alvo.id);
    if (!idsDoCarrinho.has(id)) continue;
    porAlvo.set(id, l);
  }
  if (!porAlvo.size) { toast("Nenhum item casou com segurança", "erro"); return; }

  // A chave é o **id do item**, e não o nome. Usar o nome era o erro: a nota
  // escreve "LEITE ITALAC INTEGRAL 1L" e o item do carrinho se chama
  // "LEITE ITALAC INT 1L" — strings diferentes, nenhuma correspondência, e o
  // preço não era corrigido sem nenhuma mensagem. O `reconciliar` já decidiu
  // qual linha é de qual item; aqui é só usar a resposta dele.
  let mudados = 0;
  let mesmoPreco = 0;
  const itens = c.itens.map((i) => {
    if (i.enviadoEm) return i;
    const l = porAlvo.get(String(i.id));
    if (!l) return i;

    if (i.modo === "fechado") {
      // Valor fechado é comparação de total, não de unitário.
      const d = diferencaDePreco(E.subtotal(i), l.total);
      if (!d || d.tipo === "igual") { mesmoPreco++; return i; }
      mudados++;
      return { ...i, totalFechado: l.total, precoRegistrado: l.preco, origem: "cupom", status: null, obs: i.obs };
    }

    const novo = { ...i, precoUnitario: l.preco, precoRegistrado: l.preco, origem: "cupom", status: null };
    // Peso: a nota diz quantos kg saíram, e isso vale mais que o que foi digitado.
    if (i.modo === "peso" && l.unidade === "peso" && Number(l.quantidade) > 0) novo.peso = Number(l.quantidade);
    // Mesma conta da tela: "arredondamento" é a nota arredondando a linha, e
    // reescrever o preço por causa de meio centavo só suja o histórico.
    const d = diferencaDePreco(i.precoUnitario, l.preco);
    const precoIgual = !d || d.tipo !== "divergencia";
    if (precoIgual && novo.peso === i.peso) { mesmoPreco++; return i; }
    mudados++;
    return novo;
  });

  if (!mudados) {
    toast(mesmoPreco ? "Os preços já estavam iguais à nota" : "Nenhum item casou com segurança", "erro");
    return;
  }
  gravarItensCompra(itens);
  fecharSheets();
  redesenharDetalhe();
  const extra = mesmoPreco ? ` · ${mesmoPreco} já estavam certos` : "";
  toast(`${mudados} preço(s) corrigido(s) pela nota${extra}`, "ok", 2500);
}

// ============================================================ menu (☰)

/** Abre o menu na tela inicial dele. */
function abrirMenu() {
  abrirSheet("#sheet-menu");
  mostrarPainelMenu("inicio");
}

/** Troca o conteúdo da sheet do menu: inicio | produtos | preferencias | ajuda. */
function mostrarPainelMenu(painel) {
  const titulos = { inicio: "Menu", produtos: "Produtos salvos", preferencias: "Preferências", ajuda: "Como usar" };
  $("#menu-titulo").textContent = titulos[painel] || "Menu";
  $("#menu-voltar").hidden = painel === "inicio";
  $("#menu-conteudo").scrollTop = 0;
  if (painel === "produtos") painelProdutos();
  else if (painel === "preferencias") painelPreferencias();
  else if (painel === "ajuda") painelAjuda();
  else painelInicio();
}

function painelInicio() {
  const n = catalogo ? catalogo.length : null;
  $("#menu-conteudo").innerHTML = `
    <button type="button" class="menu-opcao" data-painel="produtos">
      <span class="menu-icone">&#128230;</span>
      <span class="menu-texto"><b>Produtos salvos</b>
        <small>${n === null ? "Tudo o que já está no catálogo do Grocy" : `${n} ${n === 1 ? "produto" : "produtos"} no catálogo`}</small></span>
      <span class="menu-seta">&#8250;</span>
    </button>
    <button type="button" class="menu-opcao" data-painel="preferencias">
      <span class="menu-icone">&#9881;</span>
      <span class="menu-texto"><b>Preferências</b><small>Preenchimento do preço e informações do app</small></span>
      <span class="menu-seta">&#8250;</span>
    </button>
    <button type="button" class="menu-opcao" data-painel="ajuda">
      <span class="menu-icone">?</span>
      <span class="menu-texto"><b>Como usar</b><small>Escanear, manual, finalizar</small></span>
      <span class="menu-seta">&#8250;</span>
    </button>`;
}

/**
 * Histórico de preço de cada produto, tirado das compras feitas pelo app.
 * Não pergunta nada ao Grocy: abrir a lista precisa ser instantâneo no
 * corredor, e uma consulta por produto travaria com centenas de itens.
 */
function historicoDePrecos() {
  const porProduto = new Map();
  for (const c of C.listar()) {
    const loja = SM.buscarPorId(c.lojaId)?.nome || "Supermercado";
    for (const it of c.itens || []) {
      if (!it.produtoId) continue;
      const preco = it.modo === "fechado" ? Number(it.totalFechado) : Number(it.precoUnitario);
      if (!(preco > 0)) continue;
      const id = Number(it.produtoId);
      if (!porProduto.has(id)) porProduto.set(id, []);
      porProduto.get(id).push({ data: c.inicio, loja, preco, modo: it.modo });
    }
  }
  for (const lista of porProduto.values()) lista.sort((a, b) => String(b.data).localeCompare(String(a.data)));
  return porProduto;
}

function precoComUnidade(h) {
  return moeda(h.preco) + (h.modo === "peso" ? "/kg" : "");
}

async function painelProdutos() {
  const el = $("#menu-conteudo");
  el.innerHTML = `
    <input id="prod-busca" type="text" autocomplete="off" placeholder="Buscar produto ou código de barras">
    <div id="prod-lista" class="prod-lista"><p class="prod-vazio">Carregando o catálogo…</p></div>`;
  try {
    await garantirCatalogo();
  } catch (e) {
    // O usuário pode ter saído do painel enquanto carregava
    if ($("#prod-lista")) {
      $("#prod-lista").innerHTML = `<p class="prod-vazio">Não consegui falar com o Grocy: ${esc(e.message)}</p>`;
    }
    return;
  }
  if ($("#prod-lista")) desenharProdutos();
}

function desenharProdutos() {
  const alvo = semAcento($("#prod-busca")?.value || "").trim();
  const digitos = alvo.replace(/\D/g, "");
  const historico = historicoDePrecos();
  const lista = (catalogo || [])
    .filter((p) => !alvo
      || semAcento(p.nome).includes(alvo)
      || (digitos.length >= 3 && p.barcodes.some((b) => b.includes(digitos))))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  const el = $("#prod-lista");
  if (!catalogo?.length) {
    el.innerHTML = '<p class="prod-vazio">Nenhum produto salvo ainda. Eles entram no catálogo quando você finaliza uma compra ou marca "Salvar no catálogo".</p>';
    return;
  }
  if (!lista.length) {
    el.innerHTML = '<p class="prod-vazio">Nada encontrado.</p>';
    return;
  }

  const cabecalho = `<p class="prod-contagem">${lista.length} de ${catalogo.length} ${catalogo.length === 1 ? "produto" : "produtos"}</p>`;
  el.innerHTML = cabecalho + lista.map((p) => {
    const h = historico.get(p.id) || [];
    const ultimo = h[0];
    const linhasHist = h.slice(0, 8).map((x) => `
      <li><span>${new Date(x.data).toLocaleDateString("pt-BR")} · ${esc(x.loja)}</span><b>${precoComUnidade(x)}</b></li>`).join("");
    return `
      <details class="prod">
        <summary>
          <span class="prod-nome">${esc(p.nome)}</span>
          <span class="prod-preco">${ultimo ? precoComUnidade(ultimo) : ""}</span>
        </summary>
        <div class="prod-info">
          <div class="prod-rotulo">Código${p.barcodes.length === 1 ? "" : "s"} de barras</div>
          <div class="prod-codigos">${p.barcodes.length ? p.barcodes.map((b) => `<code>${esc(b)}</code>`).join(" ") : "<i>nenhum</i>"}</div>
          <div class="prod-rotulo">Preços pagos (compras deste app)</div>
          ${h.length ? `<ul class="prod-hist">${linhasHist}</ul>` : "<i>Ainda não comprado por este app.</i>"}
        </div>
      </details>`;
  }).join("");
}

function painelPreferencias() {
  $("#menu-conteudo").innerHTML = `
    <label class="check">
      <input id="op-preco-auto" type="checkbox">
      <span>Preencher o preço com a minha média
        <i>desligue se preferir sempre digitar o preço da prateleira</i>
      </span>
    </label>
    <div class="lookup">
      Endereço: <b id="h-endereco"></b><br>
      Scanner: <b id="h-scanner"></b>
    </div>`;
  $("#h-endereco").textContent = location.origin + "/compras/";
  $("#h-scanner").textContent = scanner.suportaNativo()
    ? "BarcodeDetector (nativo)" : "html5-qrcode (reserva)";
  $("#op-preco-auto").checked = preencherPrecoAutomatico();
}

function painelAjuda() {
  $("#menu-conteudo").innerHTML = `
    <div class="aviso" style="margin-bottom:14px">
      <b>Escanear</b> — aponte a câmera para o código. Funciona porque o app
      está sob HTTPS; em HTTP o Chrome bloqueia a câmera.<br><br>
      <b>Manual</b> — para o que não tem código (produto a granel, peça
      solta). Escolha entre unidades, peso em kg ou valor fechado.<br><br>
      <b>✓ Finalizar</b> — grava tudo no histórico do Grocy com a loja e o
      preço. A partir daí o app guarda a média e avisa quando um item estiver caro.
    </div>
    <div class="lookup">
      <b>O app lembra.</b> Enquanto você digita, ele sugere os nomes que você já
      usou para aquele código e os produtos que já estão no catálogo. Escolhendo
      um produto do catálogo, nome, <b>código de barras</b> e a sua média de
      preço vêm preenchidos — deixe marcado
      <i>Salvar no catálogo agora</i> para o produto entrar no Grocy no mesmo
      instante, e o escaneamento da próxima vez já resolve tudo sozinho.
    </div>`;
}

let toastTimer = null;
function toast(msg, tipo = "", ms = 2000) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast" + (tipo ? " " + tipo : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") fecharSheets();
});

// ---- service worker ----
// Sem registro não dá para instalar na tela inicial do Android, e sem
// instalação o app roda dentro do Chrome (com barra de endereço), o que
// derruba a câmera em vários aparelhos.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((e) => {
      console.warn("service worker não registrado:", e.message);
    });
  });
}

iniciar();
