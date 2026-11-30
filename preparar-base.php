<?php
/**
 * Cria (ou reaproveita) os dados de referência que a PWA precisa.
 *
 * Idempotente: pode rodar quantas vezes quiser.
 *
 * Por que isso precisa existir:
 *
 *  - `products.location_id` é NOT NULL. Sem uma location cadastrada, TODO
 *    POST de produto falha e a compra não entra no histórico — o app
 *    "funciona" e não guarda nada.
 *
 *  - A instalação padrão do Grocy só traz "Fridge" (gela), que é o lugar
 *    errado para arroz e detergente. Grocery precisa de uma despensa.
 *
 *  - `shopping_locations` (as lojas) vem vazio. Sem loja, o preço perde a
 *    origem e não dá pra comparar o mesmo produto entre supermercados.
 *
 * Como rodar (PowerShell, na raiz do projeto):
 *   Get-Content .\preparar-base.php -Raw | docker compose exec -T grocy sh -c "cat > /tmp/p.php && php /tmp/p.php"
 */

$db = new PDO("sqlite:/config/data/grocy.db");
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

function garantir($tabela, array $colunas, string $where = null, array $whereArgs = []): int
{
    global $db;
    $cols = array_keys($colunas);
    $sql = "SELECT id FROM $tabela" . ($where ? " WHERE $where" : "") . " LIMIT 1";
    $st = $db->prepare($sql);
    $st->execute($whereArgs);
    $existente = $st->fetchColumn();
    if ($existente !== false) {
        echo "  ja existe: $tabela #{$existente}\n";
        return (int) $existente;
    }

    $ph = implode(", ", array_map(fn($c) => ":$c", $cols));
    $sql = "INSERT INTO $tabela (" . implode(", ", $cols) . ") VALUES ($ph)";
    $st = $db->prepare($sql);
    foreach ($colunas as $k => $v) { $st->bindValue(":$k", $v); }
    $st->execute();
    $id = (int) $db->lastInsertId();
    echo "  criada: $tabela #$id -> " . $colunas['name'] . "\n";
    return $id;
}

echo "Locations (onde o produto fica guardado):\n";
$despensa = garantir("locations", ["name" => "Despensa"], "name = ?", ["Despensa"]);
$localGrocery = garantir("locations", ["name" => "Grocery"], "name = ?", ["Grocery"]);

echo "\nShopping locations (as lojas, origem do preco):\n";
$loja = garantir("shopping_locations", ["name" => "Supermercado"], "name = ?", ["Supermercado"]);

echo "\nGrupos de produto (para o app organizar a despensa):\n";
foreach (["Mercearia", "Bebidas", "Limpeza", "Higiene", "Congelados", "Padaria"] as $nome) {
    // Só o nome: `product_groups` não tem coluna de ordenação neste schema,
    // e grupo não é necessário para a Fase 1 funcionar.
    garantir("product_groups", ["name" => $nome], "name = ?", [$nome]);
}

echo "\n--- resumo para a PWA ---\n";
echo "location_id padrao ....... $despensa\n";
echo "location_id avulso ........ $localGrocery\n";
echo "shopping_location padrao .. $loja\n";
echo "\npronto.\n";