import { createApp } from '../src/app.js';
import { createRepository, openDatabase } from '../src/db.js';

export async function startTestServer(gateway, configOverrides = {}) {
  const config = {
    port: 0,
    publicBaseUrl: 'http://localhost:3000',
    webhookToleranceSeconds: 900,
    trustProxy: 0,
    ...configOverrides,
  };
  const repo = createRepository(openDatabase(':memory:'));
  const app = createApp({ config, repo, gateway });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    repo,
    close: () => new Promise((resolve) => server.close(resolve)),
    post: (path, body, headers = {}) =>
      fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    get: (path) => fetch(base + path),
  };
}

export const validBody = {
  productId: 'ebook-logica',
  name: 'Maria da Silva',
  email: 'maria@example.com',
  cpf: '110.323.418-82',
};
