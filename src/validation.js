export class ValidationError extends Error {
  constructor(fields) {
    super('Dados inválidos');
    this.fields = fields;
  }
}

export function onlyDigits(value) {
  return String(value ?? '').replace(/\D/g, '');
}

export function isValidCpf(input) {
  const cpf = onlyDigits(input);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;

  const check = (length) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) {
      sum += Number(cpf[i]) * (length + 1 - i);
    }
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };

  return check(9) === Number(cpf[9]) && check(10) === Number(cpf[10]);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Valida e normaliza o corpo de POST /api/payments.
 * Lança ValidationError com um mapa campo -> mensagem.
 */
export function parseCreatePayment(body) {
  const errors = {};
  const data = body && typeof body === 'object' ? body : {};

  const productId = typeof data.productId === 'string' ? data.productId.trim() : '';
  if (!productId) errors.productId = 'Selecione um produto.';

  const name = typeof data.name === 'string' ? data.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 3 || name.length > 80) {
    errors.name = 'Informe seu nome completo (3 a 80 caracteres).';
  }

  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 120) {
    errors.email = 'Informe um e-mail válido.';
  }

  const cpf = onlyDigits(data.cpf);
  if (!isValidCpf(cpf)) errors.cpf = 'CPF inválido.';

  if (Object.keys(errors).length > 0) throw new ValidationError(errors);

  return { productId, name, email, cpf };
}
