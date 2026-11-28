import { loadConfig } from './config.js';
import { openDatabase, createRepository } from './db.js';
import { createGateway } from './gateway/index.js';
import { createApp } from './app.js';

const config = loadConfig();
const repo = createRepository(openDatabase(config.databasePath));
const gateway = createGateway(config);
const app = createApp({ config, repo, gateway });

app.listen(config.port, () => {
  console.log(`Loja Pix rodando em http://localhost:${config.port} (gateway: ${gateway.name})`);
});
