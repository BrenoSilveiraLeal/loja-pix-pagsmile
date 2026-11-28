import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { PRODUCTS, findProduct } from './products.js';
import { ValidationError, parseCreatePayment } from './validation.js';
import { GatewayError, InvalidSignatureError } from './gateway/errors.js';
import { canTransition, mapGatewayStatus } from './gateway/status.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Representação pública: nunca expõe CPF completo nem dados internos do gateway. */
export function serializePayment(p) {
  return {
    id: p.id,
    status: p.status,
    gatewayStatus: p.gateway_status,
    product: { id: p.product_id, name: p.product_name },
    amountCents: p.amount_cents,
    currency: p.currency,
    customer: { name: p.customer_name, email: p.customer_email },
    pix: { qrCode: p.qr_code, qrCodeImg: p.qr_code_img, payUrl: p.pay_url },
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  };
}

export function createApp({ config, repo, gateway }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );

  /** Aplica um status vindo do gateway respeitando as transições permitidas. */
  function applyGatewayStatus(payment, gatewayStatus) {
    const next = mapGatewayStatus(gatewayStatus);
    if (!canTransition(payment.status, next)) {
      return payment.gateway_status === gatewayStatus
        ? payment
        : repo.saveStatus(payment.id, payment.status, gatewayStatus);
    }
    return repo.saveStatus(payment.id, next, gatewayStatus);
  }

  // --- Webhook: precisa do corpo BRUTO para validar a assinatura HMAC ---
  app.post(
    '/api/webhooks/pagsmile',
    express.raw({ type: '*/*', limit: '100kb' }),
    (req, res) => {
      if (typeof gateway.verifyWebhook !== 'function') {
        return res.status(404).json({ error: 'not_found' });
      }
      let payload;
      try {
        payload = gateway.verifyWebhook(req.body, req.headers, {
          toleranceSeconds: config.webhookToleranceSeconds,
        });
      } catch (err) {
        if (err instanceof InvalidSignatureError) {
          console.warn(`[webhook] rejeitado: ${err.message}`);
          return res.status(401).json({ error: 'invalid_signature' });
        }
        throw err;
      }

      const event = gateway.parseWebhook(payload);
      const payment = event.outTradeNo ? repo.findByOutTradeNo(event.outTradeNo) : null;
      let processed = false;

      if (payment && event.gatewayStatus) {
        const amountOk = event.amountCents == null || event.amountCents === payment.amount_cents;
        if (amountOk) {
          applyGatewayStatus(payment, event.gatewayStatus);
          processed = true;
        } else {
          console.error(`[webhook] valor divergente para ${payment.id}; ignorado`);
        }
      }

      repo.logWebhook({
        tradeNo: event.tradeNo,
        outTradeNo: event.outTradeNo,
        payload: req.body.toString('utf8'),
        processed,
      });
      // A Pagsmile reenvia se não receber "success" rapidamente.
      return res.status(200).type('text/plain').send('success');
    },
  );

  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.get('/api/config', (_req, res) =>
    res.json({ gateway: gateway.name, simulationEnabled: Boolean(gateway.simulationEnabled) }),
  );

  app.get('/api/products', (_req, res) => res.json(PRODUCTS));

  const createLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'rate_limited', message: 'Muitas tentativas. Aguarde um minuto.' },
  });

  app.post(
    '/api/payments',
    createLimiter,
    wrap(async (req, res) => {
      const input = parseCreatePayment(req.body);
      const product = findProduct(input.productId);
      if (!product) throw new ValidationError({ productId: 'Produto não encontrado.' });

      const id = randomUUID();
      const outTradeNo = id.replace(/-/g, '');
      const payment = repo.create({
        id,
        outTradeNo,
        gateway: gateway.name,
        product,
        customer: input,
      });

      try {
        const result = await gateway.createPayment({
          outTradeNo,
          amountCents: product.priceCents,
          subject: product.name,
          buyerId: createHash('sha256').update(input.email).digest('hex').slice(0, 24),
          customer: input,
          notifyUrl: `${config.publicBaseUrl}/api/webhooks/pagsmile`,
        });
        const saved = repo.saveGatewayData(payment.id, {
          tradeNo: result.tradeNo,
          status: mapGatewayStatus(result.gatewayStatus),
          gatewayStatus: result.gatewayStatus,
          qrCode: result.qrCode,
          qrCodeImg: result.qrCodeImg,
          payUrl: result.payUrl,
        });
        return res.status(201).json(serializePayment(saved));
      } catch (err) {
        if (err instanceof GatewayError) {
          repo.saveStatus(payment.id, 'failed', 'GATEWAY_ERROR');
          console.error(`[gateway] falha ao criar pagamento ${payment.id}:`, err.message, err.subCode ?? '');
          return res.status(502).json({
            error: 'gateway_error',
            message: 'Não foi possível gerar o Pix agora. Tente novamente em instantes.',
          });
        }
        throw err;
      }
    }),
  );

  app.get(
    '/api/payments/:id',
    wrap(async (req, res) => {
      let payment = repo.findById(req.params.id);
      if (!payment) return res.status(404).json({ error: 'not_found', message: 'Pagamento não encontrado.' });

      // ?refresh=1 consulta o gateway (útil quando o webhook não chega, ex.: ambiente local)
      if (req.query.refresh === '1' && payment.status === 'pending' && payment.gateway_trade_no) {
        try {
          const remote = await gateway.queryPayment({
            outTradeNo: payment.out_trade_no,
            tradeNo: payment.gateway_trade_no,
          });
          if (remote.gatewayStatus) payment = applyGatewayStatus(payment, remote.gatewayStatus);
        } catch (err) {
          if (!(err instanceof GatewayError)) throw err;
          console.warn(`[gateway] consulta falhou para ${payment.id}: ${err.message}`);
        }
      }
      return res.json(serializePayment(payment));
    }),
  );

  // Somente no gateway simulado: permite demonstrar o fluxo sem pagar de verdade.
  app.post('/api/dev/payments/:id/simulate', (req, res) => {
    if (!gateway.simulationEnabled) return res.status(404).json({ error: 'not_found' });
    const payment = repo.findById(req.params.id);
    if (!payment) return res.status(404).json({ error: 'not_found' });
    const status = req.body?.status === 'REFUSED' ? 'REFUSED' : 'SUCCESS';
    gateway.simulate(payment.gateway_trade_no, status);
    return res.json(serializePayment(applyGatewayStatus(payment, status)));
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use(express.static(PUBLIC_DIR));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof ValidationError) {
      return res.status(422).json({ error: 'validation_error', message: err.message, fields: err.fields });
    }
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
      return res.status(400).json({ error: 'bad_request', message: 'Corpo da requisição inválido.' });
    }
    console.error('[erro]', err);
    return res.status(500).json({ error: 'internal_error', message: 'Erro interno. Tente novamente.' });
  });

  return app;
}
