import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { centsToAmount, createPagsmileGateway, formatTimestamp } from '../src/gateway/pagsmile.js';
import { GatewayError, InvalidSignatureError } from '../src/gateway/errors.js';

const creds = {
  baseUrl: 'https://gateway-test.pagsmile.com',
  appId: 'APP123',
  securityKey: 'KEY456',
  webhookSecret: 'WEBHOOK_SECRET',
};

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('formatTimestamp usa yyyy-MM-dd HH:mm:ss', () => {
  assert.equal(formatTimestamp(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02 03:04:05');
});

test('centsToAmount formata com duas casas', () => {
  assert.equal(centsToAmount(2990), '29.90');
  assert.equal(centsToAmount(10), '0.10');
});

test('createPayment envia o payload e o Basic auth corretos e mapeia a resposta', async () => {
  let captured;
  const fetchMock = async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({
      code: '10000', msg: 'Success', trade_no: 'T1', trade_status: 'PROCESSING',
      qr_code: 'PIXCODE', qr_code_img: 'data:image/png;base64,AAA', pay_url: 'https://pay',
    });
  };
  const gw = createPagsmileGateway(creds, fetchMock);
  const result = await gw.createPayment({
    outTradeNo: 'ORD1', amountCents: 2990, subject: 'Produto', buyerId: 'buyer1',
    customer: { name: 'Maria', email: 'm@e.com', cpf: '11032341882' },
    notifyUrl: 'https://loja/api/webhooks/pagsmile',
  });

  assert.equal(captured.url, 'https://gateway-test.pagsmile.com/trade/pay');
  assert.equal(
    captured.init.headers.Authorization,
    `Basic ${Buffer.from('APP123:KEY456').toString('base64')}`,
  );
  assert.equal(captured.body.method, 'PIX');
  assert.equal(captured.body.order_amount, '29.90');
  assert.equal(captured.body.order_currency, 'BRL');
  assert.equal(captured.body.out_trade_no, 'ORD1');
  assert.equal(captured.body.app_id, 'APP123');
  assert.deepEqual(captured.body.customer.identify, { type: 'CPF', number: '11032341882' });
  assert.match(captured.body.timestamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.deepEqual(result, {
    tradeNo: 'T1', gatewayStatus: 'PROCESSING', qrCode: 'PIXCODE',
    qrCodeImg: 'data:image/png;base64,AAA', payUrl: 'https://pay',
  });
});

test('createPayment converte erro do gateway em GatewayError', async () => {
  const gw = createPagsmileGateway(creds, async () =>
    jsonResponse({ code: '40002', msg: 'Business Failed', sub_code: 'duplicate-out_trade_no', sub_msg: 'out_trade_no is duplicate' }, 400),
  );
  await assert.rejects(
    gw.createPayment({ outTradeNo: 'X', amountCents: 100, subject: 's', buyerId: 'b', customer: { name: 'n', email: 'e', cpf: '1' }, notifyUrl: 'u' }),
    (err) => err instanceof GatewayError && err.subCode === 'duplicate-out_trade_no',
  );
});

test('createPayment trata falha de rede e resposta não-JSON', async () => {
  const args = { outTradeNo: 'X', amountCents: 100, subject: 's', buyerId: 'b', customer: { name: 'n', email: 'e', cpf: '1' }, notifyUrl: 'u' };
  await assert.rejects(
    createPagsmileGateway(creds, async () => { throw new Error('boom'); }).createPayment(args),
    GatewayError,
  );
  await assert.rejects(
    createPagsmileGateway(creds, async () => new Response('<html>', { status: 502 })).createPayment(args),
    GatewayError,
  );
});

test('queryPayment usa trade_no quando disponível', async () => {
  let body;
  const gw = createPagsmileGateway(creds, async (_u, init) => {
    body = JSON.parse(init.body);
    return jsonResponse({ code: '10000', trade_no: 'T1', trade_status: 'SUCCESS', order_amount: '29.90' });
  });
  const res = await gw.queryPayment({ outTradeNo: 'ORD1', tradeNo: 'T1' });
  assert.equal(body.trade_no, 'T1');
  assert.equal(body.out_trade_no, undefined);
  assert.deepEqual(res, { tradeNo: 'T1', gatewayStatus: 'SUCCESS', amountCents: 2990 });
});

function sign(body, secret, t) {
  return `t=${t},v2=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

test('verifyWebhook aceita assinatura válida', () => {
  const gw = createPagsmileGateway(creds, fetch);
  const raw = Buffer.from(JSON.stringify({ trade_no: 'T1', out_trade_no: 'O1', trade_status: 'SUCCESS' }));
  const now = 1_800_000_000;
  const payload = gw.verifyWebhook(raw, { 'pagsmile-signature': sign(raw, 'WEBHOOK_SECRET', now) }, { nowSeconds: now + 5 });
  assert.equal(payload.trade_status, 'SUCCESS');
});

test('verifyWebhook rejeita corpo adulterado, chave errada, header ausente e timestamp antigo', () => {
  const gw = createPagsmileGateway(creds, fetch);
  const raw = Buffer.from('{"trade_status":"SUCCESS"}');
  const now = 1_800_000_000;
  const ok = sign(raw, 'WEBHOOK_SECRET', now);
  const opts = { nowSeconds: now };

  assert.throws(() => gw.verifyWebhook(Buffer.from('{"trade_status":"SUCCESS "}'), { 'pagsmile-signature': ok }, opts), InvalidSignatureError);
  assert.throws(() => gw.verifyWebhook(raw, { 'pagsmile-signature': sign(raw, 'outra', now) }, opts), InvalidSignatureError);
  assert.throws(() => gw.verifyWebhook(raw, {}, opts), InvalidSignatureError);
  assert.throws(() => gw.verifyWebhook(raw, { 'pagsmile-signature': 'lixo' }, opts), InvalidSignatureError);
  assert.throws(
    () => gw.verifyWebhook(raw, { 'pagsmile-signature': ok }, { nowSeconds: now + 10_000, toleranceSeconds: 900 }),
    InvalidSignatureError,
  );
});
