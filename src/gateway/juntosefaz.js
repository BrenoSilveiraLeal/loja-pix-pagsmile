import QRCode from 'qrcode';
import { GatewayError } from './errors.js';

/**
 * Adaptador do gateway da Juntos Se Faz (ambiente staging).
 * Docs: https://www.juntosefaz.com.br/gateway/docs
 *
 * Particularidades do staging, conforme a documentação:
 *  - operações simuladas e SEM persistência: consultar (GET) não devolve o que foi criado;
 *  - o status inicial pode ser escolhido na criação (pending | approved | declined | failed);
 *  - o pix_code retornado não pode ser pago de verdade.
 * Por isso a aplicação guarda o estado do pedido no banco local.
 */
export function createJuntosSeFazGateway({ baseUrl, token }, fetchImpl = fetch) {
  async function request(method, path, body) {
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new GatewayError(`Falha de rede ao chamar a Juntos Se Faz: ${err.message}`);
    }

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new GatewayError('Resposta inválida da Juntos Se Faz', { status: response.status });
    }
    if (!response.ok) {
      throw new GatewayError(json.error || json.message || 'Erro no gateway', {
        status: response.status,
        code: response.status,
        subCode: json.error,
      });
    }
    return json;
  }

  return {
    name: 'juntosefaz',
    // O pix_code do staging não é pagável: o botão "simular pagamento" altera só o banco local.
    simulationEnabled: true,

    async createPayment({ outTradeNo, amountCents, subject, customer, outcome = 'pending' }) {
      const json = await request('POST', '/payments', {
        amount: Number((amountCents / 100).toFixed(2)),
        currency: 'BRL',
        method: 'pix',
        reference: outTradeNo,
        description: subject.slice(0, 128),
        status: outcome,
        name: customer.name,
        email: customer.email,
        metadata: { source: 'loja-pix' },
      });

      const qrCode = json.pix_code ?? json.data?.pix_code ?? null;
      return {
        tradeNo: json.id,
        gatewayStatus: json.status ?? 'pending',
        qrCode,
        qrCodeImg: qrCode ? await QRCode.toDataURL(qrCode, { margin: 1, width: 240 }) : null,
        payUrl: null,
      };
    },

    /**
     * O staging não persiste pagamentos, então não há status remoto confiável:
     * devolvemos sem status para a aplicação manter o do banco local.
     */
    async queryPayment({ tradeNo }) {
      return { tradeNo, gatewayStatus: null, amountCents: null };
    },

    simulate() {
      /* nada a fazer no gateway: o estado vive no banco local */
    },
  };
}
