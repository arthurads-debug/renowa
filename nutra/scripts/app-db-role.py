#!/usr/bin/env python3
"""Cria a credencial do usuário de banco `nutra_app` SEM expor a senha.
  gen  -> gera senha aleatória, grava DATABASE_URL (pendente) em .nutra-db-secret e imprime só o
          verificador SCRAM-SHA-256 (hash) para o comando ALTER ROLE.
  test -> testa os poolers de São Paulo e grava DATABASE_URL em apps/web/.env.local.
A senha nunca é impressa."""
import base64, hashlib, hmac, os, secrets, subprocess, sys, urllib.parse
REF = 'jxbcnwozlquawgiprsvs'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SECRET = os.path.join(ROOT, 'apps/web/.nutra-db-secret')
ENV = os.path.join(ROOT, 'apps/web/.env.local')
b64 = lambda b: base64.b64encode(b).decode()

if sys.argv[1] == 'gen':
    pw = secrets.token_urlsafe(32)
    salt = secrets.token_bytes(16)
    salted = hashlib.pbkdf2_hmac('sha256', pw.encode(), salt, 4096)
    ck = hmac.new(salted, b'Client Key', 'sha256').digest()
    sk = hmac.new(salted, b'Server Key', 'sha256').digest()
    with open(os.open(SECRET, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f: f.write(pw)
    print(f"SCRAM-SHA-256$4096:{b64(salt)}${b64(hashlib.sha256(ck).digest())}:{b64(sk)}")
elif sys.argv[1] == 'test':
    pw = open(SECRET).read().strip()
    enc = urllib.parse.quote(pw, safe='')
    for host in ('aws-0-sa-east-1.pooler.supabase.com', 'aws-1-sa-east-1.pooler.supabase.com'):
        url = f'postgresql://nutra_app.{REF}:{enc}@{host}:6543/postgres'
        r = subprocess.run(['psql', url, '-Atc', 'select current_user'], capture_output=True, text=True, env={**os.environ, 'PATH': '/opt/homebrew/bin:' + os.environ['PATH']})
        if r.returncode == 0:
            lines = [l for l in open(ENV).read().splitlines() if not l.startswith('DATABASE_URL=')]
            lines.append('DATABASE_URL=' + url)
            with open(os.open(ENV, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f: f.write('\n'.join(lines) + '\n')
            os.remove(SECRET)
            print(f'OK via {host}: usuário {r.stdout.strip()}')
            sys.exit(0)
        print(f'{host}: falhou ({r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "?"})'.replace(pw, '***').replace(enc, '***'))
    sys.exit(1)
