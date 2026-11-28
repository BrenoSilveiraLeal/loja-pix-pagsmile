export class GatewayError extends Error {
  constructor(message, { status, code, subCode, subMsg } = {}) {
    super(message);
    this.name = 'GatewayError';
    this.httpStatus = status;
    this.code = code;
    this.subCode = subCode;
    this.subMsg = subMsg;
  }
}

export class InvalidSignatureError extends Error {
  constructor(message = 'Assinatura do webhook inválida') {
    super(message);
    this.name = 'InvalidSignatureError';
  }
}
