import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJuntosSeFazGateway } from '../src/gateway/juntosefaz.js';
import { GatewayError } from '../src/gateway/errors.js';
import { mapGatewayStatus } from '../src/gateway/status.js';
import { loadConfig } from '../src/config.js';
import { startTestServer, validBody } from './helpers.js';

const creds = { baseUrl: 'https://www.juntosefaz.com.br/gateway/api/v1', token: 'TOKEN123' };
const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const args = {
  outTradeNo: 'ORD1', amountCents: 2990, subject: 'Produto',
  customer: { name: 'Maria', email: 'm@e.com', cpf: '11032341882' },
};

test('createPayment envia Bearer token e corpo no formato da documentação', async () => {
  let captured;
  const gw = createJuntosSeFazGateway(creds, async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({ id: 'payments_1', status: 'pending', pix_code: '000201PIXCODE' }, 201);
  });
  const res = await gw.createPayment(args);

  assert.equal(captured.url, 'https://www.juntosefaz.com.br/gateway/api/v1/payments');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers.Authorization, 'Bearer TOKEN123');
  assert.equal(captured.body.amount, 29.9);
  assert.equal(captured.body.currency, 'BRL');
  assert.equal(captured.body.method, 'pix');
  assert.equal(captured.body.reference, 'ORD1');
  assert.equal(captured.body.status, 'pending');
  assert.equal(JSON.stringify(captured.body).includes('11032341882'), false, 'CPF não é enviado');
  assert.equal(res.tradeNo, 'payments_1');
  assert.equal(res.gatewayStatus, 'pending');
  assert.equal(res.qrCode, '000201PIXCODE');
  assert.match(res.qrCodeImg, /^data:image\/png;base64,/);
});

test('createPayment converte 401 e 422 em GatewayError', async () => {
  const unauthorized = createJuntosSeFazGateway(creds, async () => jsonResponse({ error: 'unauthorized' }, 401));
  await assert.rejects(unauthorized.createPayment(args), (e) => e instanceof GatewayError && e.httpStatus === 401);

  const invalid = createJuntosSeFazGateway(creds, async () => jsonResponse({ error: 'invalid_amount' }, 422));
  await assert.rejects(invalid.createPayment(args), (e) => e instanceof GatewayError && e.subCode === 'invalid_amount');
});

test('createPayment trata falha de rede e resposta que não é JSON', async () => {
  await assert.rejects(
    createJuntosSeFazGateway(creds, async () => { throw new Error('boom'); }).createPayment(args),
    GatewayError,
  );
  await assert.rejects(
    createJuntosSeFazGateway(creds, async () => new Response('<html>', { status: 502 })).createPayment(args),
    GatewayError,
  );
});

test('status da Juntos Se Faz são mapeados para os status internos', () => {
  assert.equal(mapGatewayStatus('approved'), 'paid');
  assert.equal(mapGatewayStatus('pending'), 'pending');
  assert.equal(mapGatewayStatus('declined'), 'failed');
  assert.equal(mapGatewayStatus('failed'), 'failed');
});

test('fluxo completo na API com o adaptador da Juntos Se Faz', async () => {
  const fetchMock = async () => jsonResponse({ id: 'payments_9', status: 'pending', pix_code: '000201ABC' }, 201);
  const srv = await startTestServer(createJuntosSeFazGateway(creds, fetchMock));
  try {
    const created = await (await srv.post('/api/payments', validBody)).json();
    assert.equal(created.status, 'pending');
    assert.equal(created.pix.qrCode, '000201ABC');
    assert.equal(srv.repo.findById(created.id).gateway, 'juntosefaz');

    // consultar com refresh mantém o status local (staging não persiste)
    const same = await (await srv.get(`/api/payments/${created.id}?refresh=1`)).json();
    assert.equal(same.status, 'pending');

    const paid = await (await srv.post(`/api/dev/payments/${created.id}/simulate`, { status: 'SUCCESS' })).json();
    assert.equal(paid.status, 'paid');
  } finally {
    await srv.close();
  }
});

test('config exige JUNTOSEFAZ_TOKEN quando GATEWAY=juntosefaz', () => {
  assert.throws(() => loadConfig({ GATEWAY: 'juntosefaz' }), /JUNTOSEFAZ_TOKEN/);
  const cfg = loadConfig({ GATEWAY: 'juntosefaz', JUNTOSEFAZ_TOKEN: 'abc' });
  assert.equal(cfg.juntosefaz.token, 'abc');
  assert.equal(cfg.juntosefaz.baseUrl, 'https://www.juntosefaz.com.br/gateway/api/v1');
});
