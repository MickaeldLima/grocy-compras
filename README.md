# Compras — app de compras com scanner (Grocy + PWA)

Roda no seu PC. O celular acessa pela rede via Tailscale, com HTTPS de
certificado válido — necessário porque **câmera não funciona em HTTP**.

No celular: **https://kalis.tailfce40f.ts.net/compras/**

## Como usar

```bash
docker compose up -d      # sobe
docker compose logs -f    # acompanha
docker compose down       # para (dados ficam em ./data)
```

Precisa do Tailscale no Android, logado na mesma conta. Fora da sua conta o
endereço não existe. Primeiro acesso ao painel do Grocy: `/` — usuário `admin`.

Para instalar como aplicativo no Android: abra o endereço no Chrome e use
**Adicionar à tela inicial**. Sem o service worker a câmera não abre dentro do
app; dentro do Chrome ela funciona, mas fica a barra de endereço em cima.

## Arquitetura

```
Android ──https (Tailscale)──> Caddy :8080 ──┬── /compras/*  PWA (estático)
                                              └── /api/*  ──> Grocy :80
```

Decisões que não são óbvias, e o motivo de cada uma:

| Decisão | Motivo |
|---|---|
| TLS termina no **Tailscale**, não no Caddy | Conectar por IP não envia SNI (RFC 6066 proíbe), e sem SNI o Caddy aborta o handshake com `internal error`. Nome de domínio + certificado real resolve e ainda dispensa instalar CA no Android. |
| Caddy só em `127.0.0.1:8080` | Nada é exposto na rede local. O único caminho de entrada é o Tailscale. |
| Caddy injeta a chave da API | A PWA fala com `/api` sem nunca conhecer o segredo. |
| `Cache-Control: no-cache` nos assets | Sem isso o Chrome serve o JS antigo do cache HTTP mesmo depois do arquivo mudar — o app continuaria com o código da versão anterior sem nenhum aviso. `no-cache` revalida sempre; como o ETag continua valendo, custa um 304 em vez do arquivo. Os ícones ficam em cache de verdade (`max-age`). |
| Grocy serve em `:80`, não `:9283` | É a porta real da imagem `linuxserver/grocy` (só expõe 80 e 443). |
| Banco em `/config/data/grocy.db` | É onde a imagem guarda. `/data/grocy.db` nasce vazio e não é usado. |
| Service worker **nunca** cacheia `/api/` | Um preço velho vindo do cache é pior que não funcionar: o usuário veria "R$ 5,00" num item que hoje custa "R$ 9,90", que é o modo de falha mais perigoso — silenciosamente errado. |

O XAMPP (`c:\xampp\apache`) ocupa a **443** nesta máquina, então o projeto
não toca nele.

**Nunca importar símbolo novo entre arquivos que o navegador pode servir de
versões diferentes.** O navegador revalida cada arquivo por conta própria: pode
entregar `app.js` novo e `nfce.js` velho no mesmo carregamento. Aí o `import` de
uma função que só existe no novo falha no carregamento do módulo e **o app
inteiro não sobe** — tela em "Carregando…" sem botão nenhum. Aconteceu com
`pediuCodigoDeNovo`, e a única pista era abrir o console.

Por isso: função de uma linha fica no arquivo que usa, e o `index.html` tem um
aviso de rede de segurança que troca "Carregando…" por "Não consegui carregar"
com botão de Recarregar depois de 8s, **quando** o módulo não roda. O aviso é
do HTML de propósito, justamente por isso.

**Reiniciar o Caddy depois de editar arquivo estático** (ver abaixo).

## Armadilhas do Caddy (custaram tempo; estão todas aqui para não repetir)

**Depois de editar um arquivo, `docker restart caddy`.** O Caddy segura versão
antiga de arquivo estático em cache interno: o `ls` dentro do container mostra o
arquivo novo, e a resposta HTTP continua sendo a antiga. Diagnóstico: comparar
o tamanho descomprimido da resposta com o do arquivo
(`curl --compressed ... -o arq.txt; (Get-Item arq.txt).Length`). Restart resolve;
reload do container não.

**Proxy com destino em placeholder não aceita esquema.** `reverse_proxy
https://{host}` falha com "placeholders are not allowed when an upstream address
contains a scheme". A forma que funciona é `reverse_proxy {host}:443` com
`transport http { tls }`.

**Query com valor codificado é repartida.** Passar caminho e query num parâmetro
(`?p=%2Fpath%3Fx%3D1`) não funciona: o Caddy decodifica `%3F`, `%3D` e `%26` ao
montar o URI, e o valor é repartido entre caminho e query. Caminho e query têm
de ir no lugar onde já são caminho e query.

**Cookie de outra origem precisa perder o `Domain`.** `header_down
-Set-Cookie-Domain`, senão o navegador recusa guardar o cookie e a página que
depende dele volta quebrada.

## Armadilhas do Grocy (custaram tempo; estão todas aqui para não repetir)

| Comportamento real | O que fazer |
|---|---|
| `GET /stock/products/by-barcode/{código}` devolve `{product: {...}, last_price, avg_price, ...}` | Ler `body.id` dá `undefined` e o app acha que o produto não existe. O campo é `body.product.id`. |
| Código de barras **desconhecido devolve 400**, não 404 | `ProductDetailsByBarcode` engole a exceção no `GenericErrorResponse`. Tratar só 404 estoura exceção no caso mais comum do mercado: produto fora do catálogo. |
| Os campos de preço são `last_price`, `avg_price`, `current_price`, `oldest_price` | **Não existe** `average_price`. Ler esse nome dá `undefined` silenciosamente e a referência de preço nunca aparece. |
| `POST /objects/products` responde `{created_object_id: "6"}` — string | O PHP do Grocy tem tipagem estrita: reenviar essa string em `/stock/products/{id}/add` falha com `Argument #1 ($productId) must be of type int`. Converter com `Number()` é obrigatório. |
| `products.location_id` é `NOT NULL` | Sem uma location cadastrada, **todo** POST de produto é rejeitado e a compra não entra no histórico. A instalação padrão só traz "Fridge", que é o lugar errado para arroz e detergente. |
| `DELETE /objects/products/{id}` responde **204** | Checar por 200 dá falso negativo em teste. |
| `stock_log.amount` é `DECIMAL(15,2)` | Só 2 casas: 1,256 kg é gravado como 1,26. O app mostra 3 casas no peso, mas o histórico do Grocy arredonda. |
| A API do Grocy **não tem** rota de lista de compras dedicada | Lê e escreve por `GET/POST /objects/shopping_list`. |
| `product_barcodes` fica na **raiz** da resposta de by-barcode | Dentro de `body.product` vem `null`. |
| `GET /objects/products?query=...` devolve **500** | Não existe busca por nome na API. E `GET /stock/products` volta **vazio** mesmo com produtos cadastrados. A própria interface do Grocy baixa a lista inteira e filtra no navegador — foi o que o app passou a fazer. |
| `GET /objects/products` **não traz** os códigos de barras | Nem `product_barcodes` embutido. Quem precisar dos dois tem de chamar `GET /objects/product_barcodes` à parte — uma requisição pequena, uma linha por código. É o que o autocomplete usa para preencher o código sozinho. |
| `GET /stock` não traz o preço unitário | Traz `value` (valor total da entrada). O preço unitário sai de `value / amount`, mas a resposta embute o objeto `product` inteiro em cada linha — ~900 bytes por entrada. Cara demais para carregar o catálogo todo; por isso o preço do item escolhido vem de `GET /stock/products/{id}`. |

## O que o app lembra

A comparação de preço contra o mercado não é **grátis** no Brasil — e vale
saber por quê, porque é o que define a arquitetura.

O dado existe e é vendido: a Data Market (Cnova Tech, 250+ lojas, 150k EAN),
a LNData/Zé do Precinho e a LCA/ABRAS vendem preço de varejo por EAN, com
histórico diário e menor/maior/mediana. A Data Market dá 14 dias com 50
requisições para testar. São todas **pagas** fora do teste, e os preços são de
**e-commerce e delivery** — não do balcão da sua loja.

O que falta é a versão gratuita, e ela não existe por um motivo específico, não
por descaso. Testado em 2026-10, fonte por fonte:

| Fonte grátis | O que acontece |
|---|---|
| Open Food Facts | 36.665 produtos com `countries_tags_en=brazil` e **nenhum preço** |
| Open Prices | API existe e é gratuita — 323 mil preços no total, mas o **Brasil tem 19 lojas com 1 a 22 preços cada**. Top 5 do mundo: Auchan, L'Éléfàn, Intermarché, Monoprix, Naturalia (todas França). Varri os 300 locais com mais preço: **zero no Brasil** |
| Carrefour (HTML das coleções) | o preço aparece (`R$ 5,39`…), o **EAN não** |
| Carrefour API (VTEX) | 503 / 403 |
| Atacadão, busca por EAN | 404, busca renderizada por JS |
| Assaí, busca por EAN | 200, mas zero EAN e zero preço no HTML |
| Pão de Açúcar | não resolve por DNS |
| Mercado Livre (API e HTML) | 403 / bloqueio anti-tráfego |
| Magalu | 403 |
| Menor Preço Hoje | API pública funciona e é grátis, mas: os **18 mercados são todos de Santa Catarina** (cidade fixa Lages/SC — `city=Recife` é ignorado), a fonte é `fonte_tipo: "PDF"` (**encarte**, não preço de caixa) e a oferta **não tem campo de EAN** |
| PreçoMelhor | o domínio não resolve — não existe do jeito que foi descrito |
| SI5 Global | existe (`api.si5.com.br`), mas é catálogo (EAN, marca, NCM, CEST), **não preço** |

O bloqueio por IP é só parte: mesmo onde o preço vem, **o código de barras não
vem junto**. Sem EAN não há como juntar aquele preço ao item escaneado, e sobra
casar por nome — pior que a memória local que o app já tem, e sem garantia.

### DotCompany: o nome do produto pelo código de barras, grátis

A busca por preço acabou em fonte nenhuma gratuita. A busca por **nome** ficou.
Ela já estava no app via Open Food Facts, que é a fonte mais fraca da lista: para
supermercado brasileiro ela volta quase sempre vazia. Testada em 2026-10, a
DotCompany (`api.dotcompany.com.br`) responde:

| Medida | Valor |
|---|---|
| Produtos no catálogo | **1.905.847** |
| Marcas | 15.996 |
| Verticais | **7** — inclui supermercado, açougue, bebidas, hortifrúti, limpeza e higiene |
| Acertos em códigos de supermercado | **5 de 5** (Coca-Cola 2L, refri 700ml, leite, óleo, pão) |
| Preço | **nenhum** — é catálogo, não é preço |

Traz nome, marca, NCM, CEST, IBPTax, peso e foto — que é mais do que o app
precisa para preencher o produto. E tem o detalhe que resolve a cota:

> "A demo aberta da API de catálogo: **25 consultas grátis por dia por IP, sem
> cadastro** (o limite reseta à meia-noite)"
> — `www.dotcompany.com.br/api.html`

A API documentada (`/api/v1/catalogo/produtos/gtin/{gtin}`, chave `dc_test_` ou
`dc_live_`) custa **R$ 0,04 por consulta** e exige cadastro. O que é gratuito é o
caminho que a própria página de teste usa:

```
GET https://erp.dotcompany.com.br/api/catalogo/public/buscar?q=<ean>&tipo=codigo
```

Host diferente (`erp.`, não `api.`), sem cabeçalho de autenticação, e devolve
`consultas_restantes` no corpo. **O `tipo=codigo` é obrigatório**: sem ele o
servidor interpreta a query como busca por nome e devolve 404 para qualquer EAN,
mesmo que exista — foi assim que a primeira tentativa "não achou" nada.

Como 25 por dia é pouco e a cota é do IP da casa (o tráfego passa pelo Caddy, não
do celular), `api.nomePorCodigo` guarda em `localStorage`: 30 dias para o que
existe, 7 dias para o "não existe". Sem o cache negativo o app queimaria o dia
inte repetindo códigos fora da base — que é o caso comum, já que cupom de
supermercado traz código de limpeza e hortifrúti que a base não cobre. O Open
Food Facts continua como segunda opção: cada um tem cota própria, então perder um
não impede o outro.

### Carrinho & Supermercado: compra começa escolhendo a loja

O fluxo antigo deixava a pessoa adicionar itens direto, e o supermercado era
opcional (um `select` no final). Isso gerava duas dores:

1. **Itens "órfãos"** — se a pessoa esquecesse de escolher a loja, a compra entrava
   no histórico sem saber de onde veio, e a comparação de preço por loja quebrava.
2. **Mudança de loja no meio** — não tinha como separar uma compra no Atacadão de
   uma no Pão de Açúcar na mesma sessão.

Agora o app **exige** o supermercado **antes** do primeiro item:

1. Ao abrir sem carrinho ativo, abre a sheet **"Nova compra"**.
2. Grid com 9 redes nacionais pré-cadastradas (Atacadão, Assaí, Carrefour, Pão de
   Açúcar, Extra, Mateus, Makro, Minas, + botão "Outro…").
3. Botão "Criar carrinho" → cria a sessão com `lojaId` fixo.
4. Cabeçalho mostra o nome do supermercado; botões Escanear/Manual/Cupom só
   funcionam com carrinho ativo.
5. Ao **Finalizar**, a loja já vai no `shopping_location_id` do Grocy — o
   histórico por loja passa a funcionar de verdade.

Os pré-definidos têm IDs fixos (`sm_atacadao`, `sm_carrefour`, …) para não
duplicar ao reinstalar. "Outro…" cria entrada customizada no `localStorage`
(`compras:supermercados`). O módulo é `js/supermercados.js` (19 KB, sem deps).

### Menor Preço Brasil: o alvo certo, sem porta de entrada

O serviço oficial da SEFAZ/PROCERGS é exatamente o que o app quer:

> "Pesquise atualizações de preço em tempo real nas Notas Fiscais Eletrônicas
> (NF-e) e Notas Fiscais de Consumidor Eletrônicas (NFC-e)… pesquisa por
> descrição, marca **ou código de barras**… mais de 300 mil estabelecimentos"
> — página de serviço do RS.GOV.BR

Preço **real de venda**, por código de barras, oficial, gratuito, e Pernambuco
está na lista de estados participantes. É a mesma matéria-prima da Fase 2.

O bloqueio é que **não existe API pública documentada**: a página do serviço não
menciona API e cinco hosts candidatos (`api.menorprecobrasil.rs.gov.br`,
`menorprecobrasil.procergs.rs.gov.br`, `api.procergs.rs.gov.br`, `mpbr.rs.gov.br`)
não resolvem por DNS. O acesso é pelo app Android/iOS. A tentativa que vale a
pena é pedir o acesso ao backend à PROCERGS ou à SEFAZ-PE.

### O caminho escolhido: criar o dado em vez de consumi-lo

O Brasil está vazio em todas as fontes abertas. A saída não é esperar alguém
publicar, é **ser a fonte**:

1. O app já grava EAN + preço + loja + data a cada compra (Grocy).
2. A Fase 2 confirma isso com o preço **real** do cupom.
3. E o app pode **doar** para o Open Prices — a API de escrita existe
   (`POST /api/v1/prices` responde `403 Authentication credentials were not
   provided`, ou seja, o endpoint existe e só quer um token de conta gratuita).

Um ano de compras de uma pessoa é uma base de preço brasileiro que hoje não
existe em lugar nenhum.

Duas memórias, de propósito separadas:

| Onde | O que guarda | Por quê |
|---|---|---|
| **Grocy** (definitivo) | produto, código de barras, média de preço por loja | sobrevive a trocar de celular, e alimenta o histórico |
| **Memória local** (`localStorage`, `js/memoria.js`) | apelidos por código de barras e por nome, último preço | a compra abandonada nunca chega ao "Finalizar" — sem isso o nome é digitado de novo toda vez |

O fluxo de primeira compra:

1. Código novo é escaneado ou **digitado** — os dois caminhos fazem a mesma
   busca: Grocy, depois memória, depois Open Food Facts.
2. O app mostra *“você já chamou isso de…”* com os apelidos guardados e um
   botão para reaproveitar o preço da última vez.
3. Nome digitado também sugere produtos do catálogo, para não criar
   “Leite Italac” três vezes como produtos diferentes.
4. `Salvar no catálogo agora` (marcado por omissão) cria o produto **no mesmo
   instante** — da próxima vez o escaneamento já traz nome e preço do Grocy.
5. O mesmo código duas vezes na compra soma na linha existente em vez de
   duplicar.

O código de barras também é pesquisável por nome, porque o mesmo produto muda
de código quando a embalagem muda: escolher o produto pelo nome marca o código
como pendente, e o `Finalizar` liga os dois para o próximo escaneamento
encontrar direto.

### Sugestão enquanto digita

A partir de duas letras, o app lista o que já existe no catálogo (busca local,
sem requisição por tecla — a lista inteira do Grocy é baixada uma vez, junto com
os códigos de barras). Escolhendo um produto, **nome, código de barras e a sua
média de preço** vêm preenchidos de uma vez; o selo `CÓDIGO` na linha avisa
quais produtos têm código guardado.

O código é preenchido junto porque é ele que faz a próxima compra funcionar sem
digitar nada. Os 13 dígitos são o trabalho que o app existe para eliminar.

### Sobre o preço preenchido

O app põe a sua média no campo de preço como ponto de partida, e **sempre marca
a tela** com “Preenchido com sua média — confira o preço da prateleira e ajuste
se mudou”. A nota some no primeiro toque no campo.

Isso é deliberado. O perigo do preenchimento automático não é o app mostrar um
número velho: é ninguém notar, deixar como está, e a compra ser gravada com um
preço que nunca foi pago. Aí o histórico mente em silêncio — que é o pior tipo
de bug num app de comparar preço.

Dá para desligar em **menu ☰ → “Preencher o preço com a minha média”**. A
referência (`Sua média para este item R$ …`) continua aparecendo desligada:
o campo é o que se vai conferir e corrigir, a referência é o número com que o
app compara no fim. Desligar um não pode desligar o outro, senão o histórico
perde a única comparação que ele tem.

## Preparar os dados base

Uma vez por banco novo (é idempotente, pode rodar de novo):

```powershell
Get-Content .\preparar-base.php -Raw | docker compose exec -T grocy sh -c "cat > /tmp/p.php && php /tmp/p.php"
```

Cria a location **Despensa** (obrigatória, ver tabela acima), a loja
**Supermercado** e os grupos de produto.

## Chave da API

Registrada direto no SQLite, porque o Grocy valida com
`WHERE expires > now() AND key_type = 'default'` — `expires` não pode ser
`NULL` (comparação com NULL é falsa) e `key_type` só aceita `default` ou
`special-purpose-calendar-ical`.

```bash
python configurar-chave-api.py   # roda depois de qualquer recriação do banco
```

## Verificação

```bash
node verificar-tudo.js
```

362 checagens: sintaxe de todos os módulos, se todo `id` usado pelo JS existe
no HTML, coerência do manifest com os ícones em disco, lógica de dinheiro,
memória local, leitura de cupom, stack de pé, o catálogo DotCompany e o ciclo
real de escrita no Grocy (criar produto → lançar compra → conferir preço médio →
apagar).

Existe porque cada bug apareceu por um buraco diferente: `await` fora de
função `async` só apareceu no navegador, o `letCallback` só quando a página
carregou de verdade, e o id-string do Grocy só ao finalizar uma compra.
Checar arquivo por arquivo não cobre nenhum desses.

Dá para rodar as partes isoladas:

```bash
node testar-logica.mjs    # dinheiro, peso, subtotal, memória local
node testar-cupom.mjs     # leitura de cupom e casamento com o catálogo
node testar-nfce.mjs      # leitura da NFC-e por XML
node testar-dotcompany.mjs # cache e cota do catálogo por código de barras
node testar-escrita.js    # escreve no Grocy de verdade (limpa depois)
```

`testar-cupom.mjs`, `testar-nfce.mjs` e `testar-dotcompany.mjs` rodam inteiros sem Grocy no ar e
sem internet: o parsing de cupom é lógica pura, com o texto do cupom escrito à
mão, e o `fetch` da DotCompany é trocado por uma resposta falsa. Foi por isso que
eles são separados — o resto do app só se descobre rodando no celular, e a cota de
25 consultas por dia não pode ser gasta em teste.

## Arquivos

```
compras/               PWA (o app)
  index.html           casca; os sheets são gerados por JS
  css/app.css          tema escuro, alvos grandes (mão molhada)
  js/util.js           parsing de dinheiro e peso no padrão brasileiro
  js/state.js          sessão de compra + persistência em localStorage
  js/memoria.js        apelidos e último preço por código de barras (local)
  js/api.js            cliente do Grocy + normalização + DotCompany
  js/scan.js           scanner (BarcodeDetector nativo, html5-qrcode de reserva)
  js/cupom.js          Fase 2: lê cupom de texto e casa com o catálogo
  js/nfce.js           NFC-e pelo QR Code: baixa o XML da SEFAZ e lê os itens
  js/sync-grocy.js     espelho: supermércados, compras e consultas no Grocy
  js/supermercados.js  catálogo de redes + custom (localStorage)
  js/compras.js        histórico de compras (múltiplas, localStorage)
  js/catalogo.js       IndexedDB de produtos externos (nome, marca, NCM, imagem)
  js/app.js            interface
  sw.js                service worker (casca em cache, API nunca)
caddy/Caddyfile        roteamento, injeção da chave, cache
data/grocy/            banco e config do Grocy (não versionar)

preparar-base.php      cria location, loja e grupos (idempotente)
configurar-chave-api.py
gerar-icones.js        gera os PNGs do PWA sem dependência externa
verificar-tudo.js      verificação completa
verificar.js           só o stack (containers, rotas, chave)
testar-logica.mjs      dinheiro, peso, subtotal, agrupamento, memória
testar-cupom.mjs       leitura de cupom e casamento com o catálogo
testar-nfce.mjs        leitura de NFC-e por XML (mesmo formato do cupom de texto)
testar-compras.mjs     histórico de compras, reabrir após cupom, supermercados
checar-referencias.js  acha chamadas a funções que não existem
testar-dotcompany.mjs  cache e cota do catálogo DotCompany
testar-escrita.js      ciclo de escrita no Grocy
```

## Estado

**Pronto (Fase 1):** escanear, adicionar à mão por unidade/peso/valor fechado,
total correndo, gravar a compra com preço e loja, referência de preço médio e
aviso quando o item está caro. Entrada manual com memória de apelidos, busca
no catálogo e criação imediata do produto.

**Pronto — Carrinho & Supermercado:** o fluxo agora começa criando uma compra
("Nova compra"), escolhendo o supermercado (lista de redes famosas + criar o
seu), e **só depois** adicionando itens. O supermercado fica salvo na sessão e
vai para o Grocy como `shopping_location_id`. Ver "Carrinho & Supermercado",
abaixo.

**Pronto (Fase 2):** `js/nfce.js` lê a NFC-e pelo QR Code — baixa o XML da SEFAZ
pelo proxy do Caddy e casa os itens com o carrinho por código de barras e por
nome. `js/cupom.js` faz o mesmo com o texto do cupom (OCR), como segundo
caminho. A tela de conferência e "aplicar preços da nota" estão prontas. Ver
"Ler o cupom", abaixo.

**Pronto — Persistência no BD do Grocy:** carrinhos (histórico), supermercados
extras, compras finalizadas e consultas em APIs externas vão para o Grocy como
*user entities* (`userentities` + `userfields` + `userobjects`), em quatro
entidades: `app_compras_historico`, `app_compras_finalizadas_resumo`,
`app_supermercados_extra` e `app_external_consultas`. O localStorage continua
sendo a fonte da verdade; o espelho é sincronização em segundo plano e nunca
trava a interface.

**Pronto:** nome pelo código de barras, com catálogo brasileiro (DotCompany, 25
consultas grátis por dia, com cache de 30 dias). Ver "DotCompany", acima. Isso
também responde à pergunta do dia 1 — escanear código desconhecido já não exige
digitar o nome.

**Pronto — Página inicial = Lista de compras:** a tela principal é o
histórico (`js/compras.js`). Cada linha: supermercado, data, status (Em
andamento / Finalizado / Após o cupom), nº de itens, total. Tocar abre o
carrinho; "◀" volta à lista. "+ Nova compra" pede o supermercado (redes
prontas, remover qualquer uma com ✕, ou cadastrar uma nova) e detalhes
opcionais.

- Compra finalizada abre só para consulta; "Adicionar itens após o cupom"
  reabre **a mesma** compra, e os itens novos ganham a marca "após o cupom".
- Cada item guarda `enviadoEm` quando entra no estoque do Grocy. Finalizar de
  novo (ou "Tentar de novo" após falha parcial) só envia o que falta — o
  estoque nunca conta duas vezes.
- O supermercado do app vira `shopping_location` no Grocy pelo nome (criado
  na primeira vez). Não há mais seletor de loja na tela de finalizar.
- Menu ☰ (na lista e dentro do carrinho): **Produtos salvos** (catálogo do
  Grocy com busca por nome ou código; tocar mostra os códigos e os preços
  pagos, tirados das compras feitas pelo app), **Preferências** (preencher o
  preço com a média; endereço e scanner) e **Como usar**.
- `checar-referencias.js` (no `verificar-tudo.js`) reprova chamada a função
  inexistente — `node --check` não pega isso, e foi o que quebrou esta tela.

**Falta na Fase 2:** transformar a foto em texto (OCR), e a tela de conferência.
O motivo está escrito adiante.

## Ler o cupom (Fase 2)

### O plano original: dois caminhos, um deles funciona

**Caminho 1 — o QR Code "de autenticação" (versão 2.0).** Esse realmente não
serve. Leva só cinco campos:

```
https://<sefaz>/?p=<chave 44 dígitos>|<versão>|<ambiente>|<CSC id>|<hash>
```

O `hash` é assinado com o **CSC**, que só a SEFAZ e o emissor conhecem. Serve
para *autenticar* o cupom, não para carregar o conteúdo. Quando esse é o QR
impresso, sobram três dados legíveis dentro da chave: loja (CNPJ), data e
total — mas não o preço de cada item.

```
26 01 05 12345678000195 65 001 000000123 1 23456789 0
UF  AAMM     CNPJ      mod série    número  forma aleatório DV
```

**Caminho 2 — o QR Code de consulta da SEFAZ.** A NFC-e brasileira tem um
segundo QR, e este é o que serve. A URL da consulta é:

```
https://<sefaz>/nfce/qrcode?p=<chave>|<versão>|<tpAmb>|<cIdToken>&n=<nNF>&v=<vNF>
```

Um GET nesse endereço devolve o **XML da nota inteira**, com `cEAN` (o mesmo
código de barras que se escaneia na prateleira), `xProd`, `qCom`, `vUnCom` e
`vProd` por item. Não é API documentada, é a mesma página que o consumidor usa
no celular para consultar a nota — mas é GET, sem formulário e sem CAPTCHA.

O que trava o browser direto é o **CORS**: a SEFAZ não manda o cabeçalho, e o
`fetch` morre com `TypeError: Failed to fetch` antes de sair. Resolvido com um
proxy no Caddy. O host vem do próprio QR, porque a URL muda por estado, e o
proxy só aceita `*.gov.br` — sem isso seria um proxy aberto.

O destino é montado como `/nfce/<host>/<caminho>?<query>`, e as duas formas
óbvias de passar a URL para o Caddy **não funcionam** — ambas testadas:

| Tentativa | O que acontece |
|---|---|
| `?u=<url inteira>` | `dial https:: unknown network https:` — o `reverse_proxy` lê a query do destino como parte do endereço |
| `?h=<host>&p=<caminho>` | o Caddy decodifica `%3F`/`%3D`/`%26` ao montar o URI e reparte o valor de `p` entre caminho e query; o destino chega truncado |

Só com caminho e query no lugar de origem — que é o que o app faz — o
destino chega inteiro na SEFAZ. O `|` que separa os campos da chave é
percent-codificado à mão, porque `encodeURI` não o codifica.

**Estado da verificação (09/10/2026):** o proxy está confirmado ponta a ponta —
chega na SEFAZ e traz de volta a resposta dela, seja XML ou a página de erro.
O que **não** foi confirmado é uma nota real: a chave de accesso usada no teste
é sintética, e a SEFAZ responde `500` para ela. Ou seja, o caminho do código
está certo, mas o formato exato do `p` para uma nota que existe ainda não foi
lido de volta por uma SEFAZ de verdade. Isso aparece no próximo teste com a NF
real na mão — e a tela mostra o conteúdo lido junto com o erro, justamente
para isso.

### O que também ficou pronto: ler o texto do cupom

Ler o **texto** do cupom (de OCR da foto) continua valendo como segundo
caminho, para quem tem o cupom impresso e não quer apontar a câmera. O parser
(`analisarCupom`) e o casamento (`reconciliar`) têm 141 casos em
`testar-cupom.mjs`; o XML tem 30 em `testar-nfce.mjs` e produz exatamente o
mesmo formato, então a tela de conferência é a mesma nos dois caminhos.

### Verificar a nota dentro do app (o caminho do RN/PE/SC)

Onde a SEFAZ **não** devolve XML, o app não tenta burlar: ele mostra a página
oficial da consulta dentro de um iframe, e a pessoa resolve o código
anti-robô. É o que o código anti-robô é para.

| Estado | Consulta | Anti-robô? | O app lê os itens? |
|---|---|---|---|
| PR, SP, … | `/nfce/qrcode?p=…` | não | **sim**, do XML |
| **RN** | `/consultarNFCe.aspx?p=…` → 302 → `mDadosNFCe.aspx` | **sim** (`txt_cod_antirobo`) | não — abre a nota oficial |
| PE, SC | página de consulta com formulário | sim | não — abre a nota oficial |

Verificado em 09/10/2026 no RN, com uma nota real: `consultarNFCe.aspx`
responde 302 para `mDadosNFCe.aspx`, ASP.NET com `__VIEWSTATE`,
`__EVENTVALIDATION`, `Token` e o campo `txt_cod_antirobo`. POST com código
errado volta página de erro — por isso o proxy do Caddy não resolve, e
qualquer tentativa de automatizar isso quebraria sem avisar.

**Por que o app conduz o formulário, em vez de abrir num iframe.** A resposta
de redirect da SEFAZ é caminho **absoluto** (`Location: /portalDFE/NFCe/…`).
Seguindo no navegador, a URL sai do prefixo `/nfce/<host>` e cai no painel do
Grocy — foi o que dava "a página não tem formulário" e a imagem quebrada. Com
o app conduzindo, cada salto é refeito com o prefixo de volta, e a sessão
inteira (imagem, POST, resposta) fica na nossa origem.

O proxy tira o `Domain` do cookie da SEFAZ (`header_down -Set-Cookie-Domain`),
senão o navegador recusa guardar um cookie de domínio alheio — e a imagem do
código, que só devolve JPEG **com o cookie de sessão**, voltaria como HTML.

Quatro bugs só apareceram rodando contra a nota real, e todos davam a mesma
sintoma (imagem 0×0, sem mensagem):

| Bug | Como estava |
|---|---|
| seletor de `<img>` pegava o brasão do órgão | `imagens/brasao…gif` casa com "image" |
| URL da imagem resolvida contra a `action` do form | perdia o nível `/portalDFE/` e dava 404 |
| `caminhoParaUrl` aplicado duas vezes | o segundo retorno era `null` e caía no fallback de raiz |
| redirect absoluto não re-prefixado | a segunda página caía no Grocy |

**O código é digitado pela pessoa.** O app abre a consulta que a SEFAZ mandou,
mostra a imagem que ela mandou e envia o formulário que ela mandou, com o
`__VIEWSTATE` e o `Token` que ela mandou. Ele não resolve o desafio, não lê a
imagem por OCR e não tenta de novo sozinho. Quem autoriza é a pessoa.

**O que não está resolvido:** o que a SEFAZ devolve **depois** de um código
válido. Nos testes, a resposta voltou a ser o formulário de código (o código
expira depois de um uso — por isso "Pedir outro código"). Nunca foi observada
uma resposta de sucesso, então **não se sabe se a nota vem como texto, XML ou
imagem**. A tela distingue os casos por onde o formulário volta, e diz o que
não conseguiu fazer em vez de fingir que leu.

### Os dois caminhos de leitura

O botão **Cupom** no carrinho tem **um campo só**, e o app descobre o que foi
colado:

- **URL do QR Code da nota** (`https://nfce.sefaz…`) — o app tenta ler a nota
  direto na SEFAZ. Onde a consulta é formulário com código de imagem (RN, PE,
  SC), a leitura por XML falha e o app oferece abrir a nota oficial, com o
  código para a pessoa resolver (abaixo).
- **Texto do cupom** (itens + total) — o app lê na hora, sem internet, e
  funciona em todo estado. O parser tem 141 casos em `testar-cupom.mjs`.

Há também **Escanear QR da NFC-e**, para quem prefere a câmera. Conforme se
cola, uma linha embaixo do campo diz o que o app entendeu.

A tela de conferência substitui o formulário quando aparece: o que a nota
cobrou, o preço de prateleira quando houve desconto, o que casou, e o que está
no carrinho mas não apareceu na nota. **Colar outro cupom** traz o formulário de
volta e apaga a conferência anterior — as duas na tela misturariam notas
diferentes, e o botão de aplicar continuaria valendo para a nota velha.

Os dois leitores produzem o mesmo formato, então a tela de conferência é a mesma.

**"Não casou" tem dois lados, e o app trata os dois diferente:**

- **No carrinho, mas não na nota** — o app **não mexe** e avisa
  ("No seu carrinho, sem aparecer na nota (N)"). Aqui a decisão é da pessoa: ou o
  caixa não cobrou (devolveu, cancelou), ou foi escaneado algo que não entrou
  na nota. Item já enviado ao Grocy fica quieto.
- **Na nota, mas não no carrinho** — quase sempre é algo escaneado com pressa.
  Como a nota é o que o caixa cobrou, e o app já sabe nome e preço, cada linha
  ganha **Adicionar ao carrinho**, e há um **Adicionar todos**. O item entra pelo
  preço real e a tela é redesenhada: ele passa a casar por nome exato e aparece
  como tal, em vez de sumir da lista. Item pesado entra como "peso" — 0,534 kg
  não são "0,534 unidades".

Depois de adicionar, **Aplicar preços** continua fazendo só o que é seguro:
casamento por código, ou por nome exatamente igual.

### Comparar nome: casar é fácil, autorizar preço é difícil

São duas regras diferentes, e confundi-las é o que faz o app "achar o produto e
depois não usar a resposta":

| | regra | quem usa |
|---|---|---|
| `nomeCombina` | assimétrica de propósito: sobra no **cupom** é evidência a favor, sobra no **catálogo** é perigosa | casar o item na tela |
| `mesmoNome` (`nomeExato`) | não pode sobrar palavra **de nenhum lado**, e cada token da nota casa com **um único** token do catálogo | autorizar a escrita de preço |

`nomeExato` existia como igualdade literal da lista de palavras, e a nota encurta
o nome — "LEITE ITALAC INT 1L" contra "Leite Italac Integral 1L" casava e mesmo
assim o preço não era corrigido. Agora tolera abreviação (`INT` ↔ `INTEGRAL`) e
medida colada (`75G` ↔ `75 G`), mas **não** tolera sobra: "COCA COLA ZERO" contra
"Coca Cola" casa, aparece na tela, e não corrige preço sozinho. Sem dicionário que
separe "francis" (marca, pode sobrar) de "zero" (qualificador, não pode), a
sobra impede a escrita automática.

A aplicação do preço usa o **id do item**, não o nome: buscar pela string quebra
justamente nos nomes abreviados — e falhava em silêncio, sem aviso.

### Comparar valor: a diferença tem que ser classificada, não mostrada

A tela comparava os dois preços **da nota** e nunca o preço que estava no
carrinho. Agora cada linha carrega `precoNoCarrinho` e `diferenca`:

```
LEITE ITALAC INTEGRAL 1L
1 × R$ 4,79
você tinha R$ 5,49 · a nota cobrou menos R$ 0,70 (12,75%)      [nome exato]
```

`diferencaDePreco` classifica em **igual**, **arredondamento** ou
**divergência**. A tolerância não é chute: a nota arredonda o *total da linha*
para o centavo, então o erro por unidade é no máximo `0,005 / quantidade`.
Passar disso é preço diferente. Reescrever o histórico por causa de meio centavo
só suja a média.

**"Aplicar preços da nota no carrinho" só escreve o que casou por código de
barras ou por nome exatamente igual.** Casar por nome aproximado e sobrescrever o
preço é exatamente o estrago que a reconciliação existe para evitar. Item já
enviado ao Grocy fica quieto: reescrever preço de estoque pronto corromperia o
histórico.

Três decisões do parser que valem para quem mexer nele:

**O preço gravado é `total ÷ quantidade`, nunca o unitário impresso.** A nota
imprime `vUnCom` e `vProd`. Com desconto eles discordam, e o unitário é o preço
de prateleira:

```
OLEO SOYA 900ML  1 UN  9,99  7,29
```

O que saiu no cartão foi 7,29. O 9,99 fica guardado à parte, para comparação.
Gravar o 9,99 encheria o histórico do produto de um preço que ninguém pagou.

**Dinheiro é exatamente duas casas depois da vírgula.** `0,500 KG` é meio quilo
de pão, não R$ 0,50. Sem isso, todo item pesado entra no histórico como se
custasse cinquenta centavos — o regex casa `0,50` dentro de `0,500` se não
exigir que os dígitos acabem ali.

**Nome de cupom é abreviado, e o casamento é assimétrico de propósito.** A nota
imprime `LEITE ITALAC INT 1L` onde o catálogo diz `Leite Italac Integral 1L`.
Então o casamento aceita token por prefixo a partir de 3 letras, e olha
assimétrico o que sobra: palavra sobrando **no catálogo** é perigosa (pode ser a
marca que a nota não imprimiu), palavra sobrando **no cupom** é evidência a
favor.

Sem essa distinção, "LEITE INTEGRAL" casaria com "Leite Italac Integral 1L" —
porque está inteiro lá dentro — e também com "Leite Ninho Integral 1L". Casar
os dois grava o preço de um no histórico do outro, e **esse erro não aparece
depois**: ninguém vai conferir uma média que parece plausível. Por isso a
regra barra: sobra no catálogo tem que ser medida, não identidade. Já
"PAO FRANCIS FRANCES" contra o catálogo "Pao Frances" casa, porque a sobra é da
nota.

**O tamanho é produto, então são dois campos.** `OLEO DE SOJA LIZAMORA 900ML` e
`OLEO DE SOJA LIZAMORA 450ML` no mesmo cupom viram o mesmo nome se o "900ML" for
arrumado junto com o código e a quantidade — e aí o preço de um grava no
histórico do outro, na ordem em que as linhas apareceram. Por isso o item sai da
nota com `nome` (como veio impresso, tamanho incluso, é o que vira produto) e
`nomeComparacao` (sem o tamanho, é o que se compara). Os dois tamanhos então
casam com os dois tamanhos do catálogo, e quando o catálogo só tem um deles, o
outro fica sem par em vez de herdar o preço errado — ver o grupo [15] do
`testar-cupom.mjs`.

### A tela de conferência não é enfeite

Medido no cupom de teste, **sem código de barras impresso, 2 das 4 linhas não
casam sozinhas**:

| Linha do cupom | Casa? | Por quê |
|---|---|---|
| LEITE ITALAC INTEGRAL | sim, pelo nome | idêntico |
| PAO FRANCIS FRANCES | sim, pelo nome | sobra do lado da nota |
| ARROZ TIO JOAO | **não** | catálogo diz "Tipo 1", a nota não — e Tipo 1 contra Tipo 2 é produto diferente |
| OLEO SOYA 900ML | **não** | "SOYA" é marca, "SOJA" é produto, e o app não adivinha |

Quando a nota **imprime o código**, todas as linhas casam por código e o nome
nem entra. Onde não imprime, é a conferência que fecha. Por isso ela precisa
existir e precisa mostrar *como* cada linha casou (`certa`, `média`, `nenhuma`)
— casar por nome é razoável, e o usuário tem que poder ver isso.

Um item do histórico pode ser usado em **um** casamento só. Sem essa regra, duas
linhas de leite na mesma nota casariam com o mesmo produto e o preço dele
entraria duas vezes.
