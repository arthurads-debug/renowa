import { defineConfig } from '@playwright/test';

// E2E sem credenciais: valida o comportamento "Aguardando credenciais",
// os bloqueios de rota e os cabeçalhos de segurança do build de produção.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  use: { baseURL: 'http://127.0.0.1:5310' },
  webServer: {
    command: 'npm run start -w @nutra/web -- -p 5310 -H 127.0.0.1',
    url: 'http://127.0.0.1:5310/nutra/aguardando-credenciais',
    reuseExistingServer: false,
    timeout: 60_000,
    env: { NUTRA_SUPABASE_URL: '', NUTRA_SUPABASE_ANON_KEY: '', DATABASE_URL: '' },
  },
});
