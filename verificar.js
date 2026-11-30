// Verifica o stack inteiro. Roda em HTTP contra o localhost:8080 porque
// o TLS agora e responsabilidade do `tailscale serve` (ver README).
const fs = require("fs");
const http = require("http");

const env = fs.readFileSync(__dirname + "/.env", "utf8");
const g = (k) => (env.match(new RegExp("^" + k + "=(.+)$", "m")) || [])[1]?.trim();

function req(pathname) {
  return new Promise((resolve) => {
    const r = http.request(
      { host: "127.0.0.1", port: 8080, path: pathname, method: "GET", timeout: 25000 },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }
    );
    r.on("error", (e) => resolve({ error: e.message }));
    r.on("timeout", () => { r.destroy(); resolve({ error: "timeout" }); });
    r.end();
  });
}

(async () => {
  const out = {};

  const pwa = await req("/compras/");
  out["1) PWA estatica"] = pwa.error ? "ERRO: " + pwa.error
    : `HTTP ${pwa.status} · ${pwa.body.length}b · index servido: ${pwa.body.includes("Fase 0 OK")}`;

  const spa = await req("/compras/rota/profunda");
  out["2) fallback SPA"] = spa.error ? "ERRO: " + spa.error
    : `HTTP ${spa.status} · index no fallback: ${spa.body.includes("Fase 0 OK")}`;

  const api = await req("/api/system/info");
  out["3) API Grocy (chave injetada pelo Caddy)"] = api.error ? "ERRO: " + api.error
    : `HTTP ${api.status} · ${api.body.slice(0, 160)}`;

  const grocy = await req("/");
  out["4) painel Grocy"] = grocy.error ? "ERRO: " + grocy.error
    : `HTTP ${grocy.status} (302 = manda pro login)`;

  const semChave = await req("/api/stock/products");
  out["5) mesma rota /api protegida"] = semChave.error ? "ERRO: " + semChave.error
    : `HTTP ${semChave.status} · ${semChave.body.slice(0, 90)}`;

  const chaveVaza = pwa.body && pwa.body.includes(g("GROCY_API_KEY"));
  out["6) chave da API vazando pro cliente"] = chaveVaza ? "!!! VAZOU !!!" : "nao (correto)";

  console.log(JSON.stringify(out, null, 1));
})();
