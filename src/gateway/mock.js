import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { GatewayError } from './errors.js';

/**
 * Gateway simulado para desenvolvimento local sem credenciais.
 * Mantém os mesmos contratos do adaptador da Pagsmile.
 */
export function createMockGateway() {
  const states = new Map(); // tradeNo -> trade_status

  return {
    name: 'mock',
    simulationEnabled: true,

    async createPayment({ outTradeNo, amountCents }) {
      if (states.has(outTradeNo)) {
        throw new GatewayError('out_trade_no is duplicate', { subCode: 'duplicate-out_trade_no' });
      }
      const tradeNo = `MOCK${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`;
      states.set(tradeNo, 'PROCESSING');
      const qrCode = `00020126MOCK-PIX-${tradeNo}-${amountCents}6304ABCD`;
      return {
        tradeNo,
        gatewayStatus: 'PROCESSING',
        qrCode,
        qrCodeImg: await QRCode.toDataURL(qrCode, { margin: 1, width: 240 }),
        payUrl: null,
      };
    },

    async queryPayment({ tradeNo }) {
      return { tradeNo, gatewayStatus: states.get(tradeNo) ?? 'PROCESSING', amountCents: null };
    },

    /** Só existe no mock: força um status para demonstrar o fluxo completo. */
    simulate(tradeNo, gatewayStatus) {
      states.set(tradeNo, gatewayStatus);
    },
  };
}
