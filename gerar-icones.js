/**
 * Gera os ícones PNG do PWA sem nenhuma dependência externa.
 *
 * Escreve o PNG na mão (IHDR + IDAT com zlib + IEND) porque não há
 * biblioteca de imagem disponível aqui, e baixar uma só pra desenhar
 * dois quadrados seria exagero. O desenho é uma faixa de código de barras
 * sobre o verde do app.
 *
 * Uso: node gerar-icones.js
 */

const zlib = require("zlib");
const fs = require("fs");
const path = require("path");

// ---------- PNG ----------
const TABELA_CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = TABELA_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(tipo, dados) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(dados.length, 0);
  const corpo = Buffer.concat([Buffer.from(tipo, "ascii"), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo), 0);
  return Buffer.concat([len, corpo, crc]);
}

/** rgba: Uint8Array de tamanho w*h*4 */
function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  ihdr[10] = 0;  // deflate
  ihdr[11] = 0;  // filtro adaptativo
  ihdr[12] = 0;  // sem interlace

  // cada linha do PNG começa com um byte de filtro; 0 = nenhum
  const bruto = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    bruto[y * (w * 4 + 1)] = 0;
    rgba.copy
      ? rgba.copy(bruto, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
      : Buffer.from(rgba.subarray(y * w * 4, (y + 1) * w * 4)).copy(bruto, y * (w * 4 + 1) + 1);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(bruto, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- desenho ----------
const FUNDO = [0x0d, 0x11, 0x17];
const VERDE = [0x2e, 0xa0, 0x43];
const CLARO = [0x7e, 0xe7, 0x87];

/** Larguras relativas das barras — só precisa parecer código de barras. */
const BARRAS = [1, 2, 1, 3, 1, 1, 2, 4, 1, 2, 1, 1, 3, 1, 2];

function desenha(tam) {
  const px = Buffer.alloc(tam * tam * 4);
  const put = (x, y, [r, g, b], a = 255) => {
    if (x < 0 || y < 0 || x >= tam || y >= tam) return;
    const o = (y * tam + x) * 4;
    px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a;
  };

  // fundo
  for (let y = 0; y < tam; y++) for (let x = 0; x < tam; x++) put(x, y, FUNDO);

  // disco verde com borda (cantos arredondados via distância)
  const raio = tam * 0.22;
  const cx = tam / 2, cy = tam / 2;
  const rExterno = tam * 0.44;
  for (let y = 0; y < tam; y++) {
    for (let x = 0; x < tam; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= rExterno - 1) put(x, y, VERDE);
      else if (d <= rExterno + 1) {
        // borda: mistura com o fundo pra parecer antialias
        const t = (rExterno + 1 - d) / 2;
        const cor = FUNDO.map((c, i) => Math.round(c + (VERDE[i] - c) * t));
        put(x, y, cor, 255);
      }
    }
  }

  // barras do código de barras, centralizadas
  const larguraTotal = BARRAS.reduce((a, b) => a + b, 0) + BARRAS.length;
  const escala = (tam * 0.56) / larguraTotal;
  const alturaBarra = tam * 0.30;
  const y0 = Math.round(cy - alturaBarra / 2 - tam * 0.03);

  let cursor = Math.round(cx - (larguraTotal * escala) / 2);
  BARRAS.forEach((largura, i) => {
    const w = Math.max(1, Math.round(largura * escala));
    const cor = i % 2 === 0 ? CLARO : [0xff, 0xff, 0xff];
    for (let y = y0; y < y0 + alturaBarra; y++) {
      for (let x = cursor; x < cursor + w; x++) put(x, y, cor);
    }
    cursor += w + Math.max(1, Math.round(escala));
  });

  // "check" de compra logo abaixo das barras
  const cy2 = y0 + alturaBarra + tam * 0.075;
  const espess = Math.max(2, Math.round(tam * 0.045));
  const travar = (x, y) => put(x, y, [0xff, 0xff, 0xff]);
  const x0 = Math.round(cx - tam * 0.16), yTop = Math.round(cy2 - tam * 0.02);
  for (let i = 0; i < espess * 1.6; i++) {
    for (let j = 0; j < espess; j++) {
      // perna curta
      const yy = yTop + i;
      const xx = Math.round(x0 + i * 1.1);
      for (let k = 0; k < espess; k++) travar(xx + k, yy);
    }
  }

  return px;
}

const destino = path.join(__dirname, "compras", "icones");
fs.mkdirSync(destino, { recursive: true });

for (const tam of [192, 512]) {
  const arquivo = path.join(destino, `icone-${tam}.png`);
  fs.writeFileSync(arquivo, png(tam, tam, desenha(tam)));
  console.log("gerado", arquivo, fs.statSync(arquivo).size, "bytes");
}