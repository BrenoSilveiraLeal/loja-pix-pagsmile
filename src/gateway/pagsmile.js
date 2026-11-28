import { createHmac, timingSafeEqual } from 'node:crypto';
import { GatewayError, InvalidSignatureError } from './errors.js';

/** yyyy-MM-dd HH:mm:ss (formato exigido pela Pagsmile) */
export function formatTimestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ` +
    `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`
  );
}

export function centsToAmount(cents) {
  return (cents / 100).toFixed(2);
}

export function createPagsmileGateway({ baseUrl, appId, securityKey, webhookSecret }, fetchImpl = fetch) {
  const authorization = `Basic ${Buffer.from(`${appId}:${securityKey}`).toString('base64')}`;

  async function post(path, body) {
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization },
        body: JSON.stringify({ app_id: appId, timestamp: formatTimestamp(), ...body }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new GatewayError(`Falha de rede ao chamar a Pagsmile: ${err.message}`);
    }

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new GatewayError('Resposta inválida da Pagsmile', { status: response.status });
    }

    // Sucesso = HTTP 200 e code "10000" (docs Pagsmile)
    if (!response.ok || String(json.code) !== '10000') {
      throw new GatewayError(json.sub_msg || json.msg || 'Erro no gateway', {
        status: response.status,
        code: json.code,
        subCode: json.sub_code,
        subMsg: json.sub_msg,
      });
    }
    return json;
  }

  return {
    name: 'pagsmile',

    async createPayment({ outTradeNo, amountCents, subject, buyerId, customer, notifyUrl }) {
      const json = await post('/trade/pay', {
        method: 'PIX',
        out_trade_no: outTradeNo,
        order_amount: centsToAmount(amountCents),
        order_currency: 'BRL',
        subject: subject.slice(0, 128),
        notify_url: notifyUrl,
        buyer_id: buyerId,
        customer: {
          name: customer.name,
          email: customer.email,
          identify: { type: 'CPF', number: customer.cpf },
        },
      });
      return {
        tradeNo: json.trade_no,
        gatewayStatus: json.trade_status,
        qrCode: json.qr_code,
        qrCodeImg: json.qr_code_img,
        payUrl: json.pay_url,
      };
    },

    async queryPayment({ outTradeNo, tradeNo }) {
      const json = await post('/trade/query', {
        ...(tradeNo ? { trade_no: tradeNo } : { out_trade_no: outTradeNo }),
      });
      return {
        tradeNo: json.trade_no,
        gatewayStatus: json.trade_status,
        amountCents: json.order_amount != null ? Math.round(Number(json.order_amount) * 100) : null,
      };
    },

    /**
     * Valida o header `Pagsmile-Signature: t=<unix>,v2=<hmac-sha256>`.
     * O HMAC é calculado sobre o corpo bruto (sem re-serializar o JSON).
     * Retorna o payload já parseado.
     */
    verifyWebhook(rawBody, headers, { toleranceSeconds = 900, nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
      const header = headers['pagsmile-signature'];
      if (!header || typeof header !== 'string') throw new InvalidSignatureError('Header de assinatura ausente');

      const parts = Object.fromEntries(
        header.split(',').map((kv) => {
          const i = kv.indexOf('=');
          return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
        }),
      );
      if (!parts.t || !parts.v2) throw new InvalidSignatureError('Assinatura malformada');

      const expected = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const a = Buffer.from(expected);
      const b = Buffer.from(parts.v2);
      if (a.length !== b.length || !timingSafeEqual(a, b)) throw new InvalidSignatureError();

      const age = Math.abs(nowSeconds - Number(parts.t));
      if (!Number.isFinite(age) || age > toleranceSeconds) {
        throw new InvalidSignatureError('Timestamp da assinatura fora da tolerância');
      }

      try {
        return JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new InvalidSignatureError('Corpo do webhook não é JSON');
      }
    },

    /** Extrai os campos que usamos de um payload de webhook já verificado. */
    parseWebhook(payload) {
      return {
        tradeNo: payload.trade_no,
        outTradeNo: payload.out_trade_no,
        gatewayStatus: payload.trade_status,
        amountCents: payload.amount != null ? Math.round(Number(payload.amount) * 100) : null,
      };
    },
  };
}
