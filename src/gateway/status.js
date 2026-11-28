// Status interno da aplicação: pending | paid | failed | expired | refunded
// Mapeia os status da Pagsmile (https://docs.pagsmile.com/reference/payin/data/payin-status).
const MAP = {
  // Juntos Se Faz (staging)
  PENDING: 'pending',
  APPROVED: 'paid',
  DECLINED: 'failed',
  FAILED: 'failed',
  // Pagsmile
  INITIAL: 'pending',
  PROCESSING: 'pending',
  AUTHORIZED: 'pending',
  SUCCESS: 'paid',
  EXPIRED: 'expired',
  CANCEL: 'failed',
  REFUSED: 'failed',
  REFUSE_FAILED: 'failed',
  REFUND_VERIFYING: 'refunded',
  REFUND_PROCESSING: 'refunded',
  REFUNDED: 'refunded',
};

export function mapGatewayStatus(gatewayStatus) {
  return MAP[String(gatewayStatus).toUpperCase()] ?? 'pending';
}

const FINAL = new Set(['paid', 'failed', 'expired', 'refunded']);

/** Um pagamento aprovado só pode evoluir para reembolsado; estados finais não retrocedem. */
export function canTransition(from, to) {
  if (from === to) return false;
  if (from === 'paid') return to === 'refunded';
  if (FINAL.has(from)) return false;
  return true;
}
