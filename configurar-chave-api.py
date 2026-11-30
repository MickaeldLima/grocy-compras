"""
Registra a chave da API do Grocy no banco, lendo a mesma chave do .env do Caddy.
Assim a PWA fala com /api sem nunca conhecer o segredo.

Uso:  python configurar-chave-api.py
"""
import os
import sqlite3
import subprocess
import sys
import time

RAIZ = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(RAIZ, "data", "grocy", "config", "data", "grocy.db")
ENV = os.path.join(RAIZ, ".env")

# Grocy so aceita estes dois valores de key_type (ver services/ApiKeyService.php):
#   'default'  -> liberada para GET e POST (o que a PWA precisa)
#   'special-purpose-calendar-ical'
KEY_TYPE = "default"

# A validação no Grocy é:  WHERE expires > now() AND key_type = 'default'
# Se expires for NULL a comparação devolve NULL (falso) e a chave nunca vale.
# O proprio Grocy usa 2999 quando cria uma chave.
EXPIRES = "2999-12-31 23:59:59"


def chave_do_env():
    with open(ENV, encoding="utf-8") as f:
        for linha in f:
            if linha.startswith("GROCY_API_KEY="):
                return linha.split("=", 1)[1].strip()
    sys.exit("GROCY_API_KEY nao encontrado no .env")


def grocy_running():
    r = subprocess.run(
        ["docker", "inspect", "-f", "{{.State.Running}}", "grocy"],
        capture_output=True, text=True,
    )
    return r.stdout.strip() == "true"


def main():
    chave = chave_do_env()
    if not os.path.exists(DB):
        sys.exit(f"banco nao encontrado: {DB}")

    # SQLite nao gosta de escrita concorrente: para o Grocy antes.
    parar = grocy_running()
    if parar:
        print("parando o container grocy...")
        subprocess.run(["docker", "stop", "grocy"], capture_output=True)

    try:
        con = sqlite3.connect(DB)
        cur = con.cursor()

        user = cur.execute("SELECT id, username FROM users ORDER BY id LIMIT 1").fetchone()
        if not user:
            sys.exit("nenhum usuario no Grocy - faca o primeiro acesso pelo navegador")
        user_id, username = user
        print(f"usuario: {username} (id={user_id})")

        # Recria a chave de forma idempotente.
        cur.execute("DELETE FROM api_keys WHERE api_key = ?", (chave,))
        cur.execute(
            "INSERT INTO api_keys (api_key, user_id, expires, key_type, description, row_created_timestamp) "
            "VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))",
            (chave, user_id, EXPIRES, KEY_TYPE, "PWA de compras (injetada pelo Caddy)"),
        )
        con.commit()

        total = cur.execute("SELECT COUNT(*) FROM api_keys").fetchone()[0]
        con.close()
        print(f"chave registrada (type={KEY_TYPE}). total de chaves na base: {total}")
    finally:
        if parar:
            print("subindo o container grocy...")
            subprocess.run(["docker", "start", "grocy"], capture_output=True)
            time.sleep(8)

    print("ok")


if __name__ == "__main__":
    main()
