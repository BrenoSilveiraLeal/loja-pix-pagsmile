import 'dotenv/config';

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  }
  return value;
}

export function loadConfig(env = process.env) {
  const gateway = (env.GATEWAY || 'mock').toLowerCase();
  if (!['mock', 'pagsmile', 'juntosefaz'].includes(gateway)) {
    throw new Error('GATEWAY deve ser "mock", "pagsmile" ou "juntosefaz"');
  }

  const config = {
    port: Number(env.PORT || 3000),
    databasePath: env.DATABASE_PATH || './data/loja.db',
    publicBaseUrl: (env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, ''),
    gateway,
    webhookToleranceSeconds: Number(env.WEBHOOK_TOLERANCE_SECONDS || 900),
    // Defina TRUST_PROXY=1 atrás de proxy reverso para o rate limit ver o IP real
    trustProxy: env.TRUST_PROXY ? Number(env.TRUST_PROXY) : 0,
    pagsmile: null,
    juntosefaz: null,
  };

  if (gateway === 'juntosefaz') {
    config.juntosefaz = {
      baseUrl: (env.JUNTOSEFAZ_BASE_URL || 'https://www.juntosefaz.com.br/gateway/api/v1').replace(/\/$/, ''),
      token: env.JUNTOSEFAZ_TOKEN || required('JUNTOSEFAZ_TOKEN'),
    };
  }

  if (gateway === 'pagsmile') {
    const appId = env.PAGSMILE_APP_ID || required('PAGSMILE_APP_ID');
    const securityKey = env.PAGSMILE_SECURITY_KEY || required('PAGSMILE_SECURITY_KEY');
    config.pagsmile = {
      baseUrl: (env.PAGSMILE_BASE_URL || 'https://gateway-test.pagsmile.com').replace(/\/$/, ''),
      appId,
      securityKey,
      webhookSecret: env.PAGSMILE_WEBHOOK_SECRET || securityKey,
    };
  }

  return config;
}
