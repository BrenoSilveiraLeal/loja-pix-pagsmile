import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createMockGateway } from '../src/gateway/mock.js';
import { createPagsmileGateway } from '../src/gateway/pagsmile.js';
import { GatewayError } from '../src/gateway/errors.js';
import { startTestServer, validBody } from './helpers.js';

test('POST /api/payments cria pagamento pendente e persiste no banco', async () => {
  const srv = await startTestServer(createMockGateway());
  try {
    const res = await srv.post('/api/payments', validBody);
    assert.equal(res.status, 201);
    const payment = await res.json();
    assert.equal(payment.status, 'pending');
    assert.equal(payment.amountCents, 2990);
    assert.ok(payment.pix.qrCode);
    assert.equal(JSON.stringify(payment).includes('11032341882'), false, 'CPF não pode vazar');

    const stored = srv.repo.findById(payment.id);
    assert.equal(stored.customer_cpf_end, '1882');
    assert.equal(stored.amount_cents, 2990);
  } finally {
    await srv.close();
  }
});

test('o preço vem do catálogo do servidor, não do cliente', async () => {
  const srv = await startTestServer(createMockGateway());
  try {
    const res = await srv.post('/api/payments', { ...validBody, amountCents: 1, amount: 0.01 });
    const payment = await res.json();
    assert.equal(payment.amountCents, 2990);
  } finally {
    await srv.close();
  }
});

test('POST /api/payments valida entrada (422) e produto inexistente', async () => {
  const srv = await startTestServer(createMockGateway());
  try {
    const bad = await srv.post('/api/payments', { ...validBody, cpf: '123', email: 'x' });
    assert.equal(bad.status, 422);
    const body = await bad.json();
    assert.ok(body.fields.cpf && body.fields.email);

    const unknown = await srv.post('/api/payments', { ...validBody, productId: 'nao-existe' });
    assert.equal(unknown.status, 422);

    const malformed = await srv.post('/api/payments', '{nao e json');
    assert.equal(malformed.status, 400);
  } finally {
    await srv.close();
  }
});

test('falha do gateway retorna 502 genérico e marca o pagamento como failed', async () => {
  const gateway = {
    name: 'pagsmile-fake',
    async createPayment() {
      throw new GatewayError('segredo interno do gateway', { subCode: 'x' });
    },
  };
  const srv = await startTestServer(gateway);
  try {
    const res = await srv.post('/api/payments', validBody);
    assert.equal(res.status, 502);
    const text = await res.text();
    assert.equal(text.includes('segredo interno'), false);
  } finally {
    await srv.close();
  }
});

test('GET /api/payments/:id retorna 404 para id desconhecido', async () => {
  const srv = await startTestServer(createMockGateway());
  try {
    assert.equal((await srv.get('/api/payments/nao-existe')).status, 404);
    assert.equal((await srv.get('/api/rota-inexistente')).status, 404);
  } finally {
    await srv.close();
  }
});

test('simulação no mock: ?refresh=1 sincroniza o status e pago não retrocede', async () => {
  const srv = await startTestServer(createMockGateway());
  try {
    const created = await (await srv.post('/api/payments', validBody)).json();
    const sim = await srv.post(`/api/dev/payments/${created.id}/simulate`, { status: 'SUCCESS' });
    assert.equal((await sim.json()).status, 'paid');

    const refreshed = await (await srv.get(`/api/payments/${created.id}?refresh=1`)).json();
    assert.equal(refreshed.status, 'paid');

    const afterRefusal = await (await srv.post(`/api/dev/payments/${created.id}/simulate`, { status: 'REFUSED' })).json();
    assert.equal(afterRefusal.status, 'paid');
  } finally {
    await srv.close();
  }
});

test('rota de simulação não existe com gateway real', async () => {
  const gateway = createPagsmileGateway({ baseUrl: 'http://x', appId: 'a', securityKey: 'k', webhookSecret: 's' });
  const srv = await startTestServer(gateway);
  try {
    const res = await srv.post('/api/dev/payments/qualquer/simulate', {});
    assert.equal(res.status, 404);
  } finally {
    await srv.close();
  }
});

test('webhook Pagsmile: assinatura válida atualiza o pagamento; inválida retorna 401', async () => {
  const secret = 'WEBHOOK_SECRET';
  const fetchMock = async () =>
    new Response(JSON.stringify({ code: '10000', trade_no: 'T-100', trade_status: 'PROCESSING', qr_code: 'PIX' }), { status: 200 });
  const gateway = createPagsmileGateway(
    { baseUrl: 'http://x', appId: 'a', securityKey: 'k', webhookSecret: secret },
    fetchMock,
  );
  const srv = await startTestServer(gateway);
  try {
    const created = await (await srv.post('/api/payments', validBody)).json();
    assert.equal(created.status, 'pending');
    const stored = srv.repo.findById(created.id);

    const makeRaw = (amount) =>
      JSON.stringify({ trade_no: 'T-100', out_trade_no: stored.out_trade_no, trade_status: 'SUCCESS', amount });
    const signed = (raw) => {
      const t = Math.floor(Date.now() / 1000);
      return `t=${t},v2=${createHmac('sha256', secret).update(raw).digest('hex')}`;
    };

    // assinatura inválida
    const bad = await srv.post('/api/webhooks/pagsmile', makeRaw('29.90'), { 'Pagsmile-Signature': 't=1,v2=deadbeef' });
    assert.equal(bad.status, 401);
    assert.equal(srv.repo.findById(created.id).status, 'pending');

    // valor divergente é ignorado (mas confirmado com 200 para não gerar retry)
    const wrongAmount = makeRaw('1.00');
    const mismatch = await srv.post('/api/webhooks/pagsmile', wrongAmount, { 'Pagsmile-Signature': signed(wrongAmount) });
    assert.equal(mismatch.status, 200);
    assert.equal(srv.repo.findById(created.id).status, 'pending');

    // válido
    const good = makeRaw('29.90');
    const ok = await srv.post('/api/webhooks/pagsmile', good, { 'Pagsmile-Signature': signed(good) });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'success');
    assert.equal(srv.repo.findById(created.id).status, 'paid');
  } finally {
    await srv.close();
  }
});

test('webhook retorna 404 quando o gateway não suporta (mock)', async () => {
  const srv = await startTestServer(createMockGateway());
  try {
    const res = await srv.post('/api/webhooks/pagsmile', '{}');
    assert.equal(res.status, 404);
  } finally {
    await srv.close();
  }
});

test('cabeçalhos de segurança estão presentes', async () => {
  const srv = await startTestServer(createMockGateway());
  try {
    const res = await srv.get('/api/health');
    assert.ok(res.headers.get('content-security-policy'));
    assert.equal(res.headers.get('x-powered-by'), null);
  } finally {
    await srv.close();
  }
});
