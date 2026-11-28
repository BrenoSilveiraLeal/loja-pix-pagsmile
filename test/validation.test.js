import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ValidationError, isValidCpf, parseCreatePayment } from '../src/validation.js';

test('isValidCpf aceita CPF válido, com ou sem máscara', () => {
  assert.equal(isValidCpf('11032341882'), true);
  assert.equal(isValidCpf('110.323.418-82'), true);
});

test('isValidCpf rejeita dígitos errados, repetidos e tamanho incorreto', () => {
  assert.equal(isValidCpf('11032341883'), false);
  assert.equal(isValidCpf('11111111111'), false);
  assert.equal(isValidCpf('123'), false);
  assert.equal(isValidCpf(''), false);
});

test('parseCreatePayment normaliza e retorna dados válidos', () => {
  const out = parseCreatePayment({
    productId: ' ebook-logica ',
    name: '  Maria   da Silva ',
    email: ' MARIA@Example.com ',
    cpf: '110.323.418-82',
  });
  assert.deepEqual(out, {
    productId: 'ebook-logica',
    name: 'Maria da Silva',
    email: 'maria@example.com',
    cpf: '11032341882',
  });
});

test('parseCreatePayment reporta todos os campos inválidos', () => {
  assert.throws(
    () => parseCreatePayment({ productId: '', name: 'a', email: 'x', cpf: '1' }),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.deepEqual(Object.keys(err.fields).sort(), ['cpf', 'email', 'name', 'productId']);
      return true;
    },
  );
});

test('parseCreatePayment lida com corpo nulo ou não-objeto', () => {
  assert.throws(() => parseCreatePayment(null), ValidationError);
  assert.throws(() => parseCreatePayment('texto'), ValidationError);
});
