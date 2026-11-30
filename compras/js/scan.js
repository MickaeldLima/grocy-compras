/**
 * Scanner de código de barras.
 *
 * Estratégia em duas camadas, porque não dá pra contar com uma só:
 *
 *  1) BarcodeDetector nativo — existe no Chrome do Android, é o mais rápido
 *     e não baixa nada. Tem limite: não existe em iOS/Safari nem em
 *     navegadores desktop antigos.
 *  2) html5-qrcode (ZXing em WASM) carregado sob demanda do CDN, só quando
 *     a camada 1 não existe. É mais lento, mas cobre o resto.
 *
 * A câmera é o motivo de o app inteiro rodar sob HTTPS: em http:// o Chrome
 * bloqueia getUserMedia e não existe plano B.
 */

const FORMATOS = ["ean_13", "ean_8", "upc_a", "upc_e", "itf", "code_128", "qr_code"];

let detector = null;
let stream = null;
let loop = null;
let viaFallback = false;

export function suportaNativo() {
  return typeof window !== "undefined" && "BarcodeDetector" in window;
}

export async function iniciar({ video, aoLer, modoFallbackEl, dicaEl, dica, quadrado }) {
  parar();
  modoFallbackEl.hidden = true;
  dicaEl.classList.remove("erro");
  dicaEl.textContent = dica || "Centralize o código de barras";

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (e) {
    dicaEl.classList.add("erro");
    dicaEl.textContent =
      e.name === "NotAllowedError"
        ? "Permita o acesso à câmera nas permissões do site"
        : `Câmera indisponível: ${e.name}`;
    throw e;
  }

  video.srcObject = stream;
  video.setAttribute("playsinline", "");
  video.muted = true;
  try { await video.play(); } catch { /* alguns Android só tocam no play() manual */ }

  if (suportaNativo()) {
    await iniciarNativo(video, aoLer, dicaEl);
  } else {
    await iniciarFallback(video, aoLer, dicaEl, modoFallbackEl, opcoes);
  }
}

async function iniciarNativo(video, aoLer, dicaEl) {
  try {
    detector = new window.BarcodeDetector({ formats: FORMATOS });
  } catch {
    // formatos não suportados nesse aparelho: pede todos
    detector = new window.BarcodeDetector();
  }

  let ultimo = "";
  let ultimoT = 0;

  const tick = async () => {
    if (!stream) return;
    try {
      const achados = await detector.detect(video);
      if (achados && achados.length) {
        const bruto = achados[0].rawValue || "";
        // evita repetir a mesma leitura em rajada (o detector dispara
        // ~30x por segundo enquanto a câmera aponta pro código)
        const agora = Date.now();
        if (bruto && !(bruto === ultimo && agora - ultimoT < 1800)) {
          ultimo = bruto;
          ultimoT = agora;
          bip(880);
          aoLer(bruto);
          return;
        }
      }
    } catch {
      // frame inválido é comum logo após abrir; ignora
    }
    loop = requestAnimationFrame(tick);
  };
  loop = requestAnimationFrame(tick);
  dicaEl.textContent = "Centralize o código de barras";
}

async function iniciarFallback(video, aoLer, dicaEl, modoFallbackEl, opcoes = {}) {
  viaFallback = true;
  dicaEl.textContent = "Carregando o leitor…";

  // Carregado sob demanda: só quem não tem Barcode nativo paga esse download.
  const mod = await carregarHtml5QrCode();
  const caixa = modoFallbackEl.querySelector("#scan-alvo");

  const modulos = mod.Html5QrcodeSupportedFormats || {};
  const formatos = [
    modulos.EAN_13, modulos.EAN_8, modulos.UPC_A, modulos.UPC_E,
    modulos.ITF, modulos.CODE_128, modulos.QR_CODE,
  ].filter(Boolean);

  const leitor = new mod.Html5Qrcode("scan-alvo", { formatsToSupport: formatos });
  window.__leitor = leitor; // precisa sobreviver ao stop()

  // A caixa do recorte acompanha o que está sendo lido. Código de barras é
  // uma faixa; QR Code é um quadrado e não cabe bem numa faixa baixa — o
  // ZXing recebe só um pedaço dos "finder patterns" e não decodifica.
  const quadrado = Boolean(opcoes.quadrado);
  await leitor.start(
    { facingMode: "environment" },
    { fps: 10, qrbox: quadrado ? { width: 300, height: 300 } : { width: 280, height: 280 }, aspectRatio: 1 },
    (texto) => {
      if (!texto) return;
      bip(880);
      aoLer(texto);
    },
    () => { /* sem código no frame: normal */ }
  );
  dicaEl.textContent = "Centralize o código de barras";
}

let libCarregada = null;
function carregarHtml5QrCode() {
  if (libCarregada) return libCarregada;
  const CDN = "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js";
  libCarregada = new Promise((resolve, reject) => {
    if (window.Html5Qrcode) return resolve(window);
    const s = document.createElement("script");
    s.src = CDN;
    s.onload = () => resolve(window);
    s.onerror = () => reject(new Error("não consegui baixar o leitor"));
    document.head.appendChild(s);
  });
  return libCarregada;
}

/** Vibração + bipe: confirmação tátil, sem olhar a tela. */
function bip(freq) {
  try { navigator.vibrate?.(45); } catch { /* alguns aparelhos bloqueiam */ }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = freq;
    g.gain.value = 0.05;
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.07);
    setTimeout(() => ctx.close(), 200);
  } catch { /* áudio bloqueado antes do primeiro toque: irrelevante */ }
}

export function parar() {
  if (loop) { cancelAnimationFrame(loop); loop = null; }
  detector = null;
  try { window.__leitor?.stop(); } catch { /* já parado */ }
  try { window.__leitor?.clear(); } catch { /* já limpo */ }
  window.__leitor = null;
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
}

export function usandoFallback() {
  return viaFallback;
}
