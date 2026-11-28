import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS payments (
      id               TEXT PRIMARY KEY,
      out_trade_no     TEXT NOT NULL UNIQUE,
      gateway          TEXT NOT NULL,
      gateway_trade_no TEXT,
      product_id       TEXT NOT NULL,
      product_name     TEXT NOT NULL,
      amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
      currency         TEXT NOT NULL DEFAULT 'BRL',
      status           TEXT NOT NULL,
      gateway_status   TEXT,
      customer_name    TEXT NOT NULL,
      customer_email   TEXT NOT NULL,
      customer_cpf_end TEXT NOT NULL,
      qr_code          TEXT,
      qr_code_img      TEXT,
      pay_url          TEXT,
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      trade_no    TEXT,
      out_trade_no TEXT,
      payload     TEXT NOT NULL,
      processed   INTEGER NOT NULL DEFAULT 0,
      received_at TEXT NOT NULL
    );
  `);
  return db;
}

const now = () => new Date().toISOString();

export function createRepository(db) {
  const insertPayment = db.prepare(`
    INSERT INTO payments (id, out_trade_no, gateway, product_id, product_name, amount_cents,
      currency, status, customer_name, customer_email, customer_cpf_end, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'BRL', 'pending', ?, ?, ?, ?, ?)
  `);
  const selectById = db.prepare('SELECT * FROM payments WHERE id = ?');
  const selectByOutTradeNo = db.prepare('SELECT * FROM payments WHERE out_trade_no = ?');
  const updateGatewayData = db.prepare(`
    UPDATE payments SET gateway_trade_no = ?, status = ?, gateway_status = ?, qr_code = ?,
      qr_code_img = ?, pay_url = ?, updated_at = ? WHERE id = ?
  `);
  const updateStatus = db.prepare(
    'UPDATE payments SET status = ?, gateway_status = ?, updated_at = ? WHERE id = ?',
  );
  const insertEvent = db.prepare(
    'INSERT INTO webhook_events (trade_no, out_trade_no, payload, processed, received_at) VALUES (?, ?, ?, ?, ?)',
  );

  return {
    create({ id, outTradeNo, gateway, product, customer }) {
      const ts = now();
      insertPayment.run(
        id, outTradeNo, gateway, product.id, product.name, product.priceCents,
        customer.name, customer.email, customer.cpf.slice(-4), ts, ts,
      );
      return selectById.get(id);
    },
    findById: (id) => selectById.get(id) ?? null,
    findByOutTradeNo: (outTradeNo) => selectByOutTradeNo.get(outTradeNo) ?? null,
    saveGatewayData(id, { tradeNo, status, gatewayStatus, qrCode, qrCodeImg, payUrl }) {
      updateGatewayData.run(
        tradeNo ?? null, status, gatewayStatus ?? null, qrCode ?? null,
        qrCodeImg ?? null, payUrl ?? null, now(), id,
      );
      return selectById.get(id);
    },
    saveStatus(id, status, gatewayStatus) {
      updateStatus.run(status, gatewayStatus ?? null, now(), id);
      return selectById.get(id);
    },
    logWebhook({ tradeNo, outTradeNo, payload, processed }) {
      insertEvent.run(tradeNo ?? null, outTradeNo ?? null, payload, processed ? 1 : 0, now());
    },
  };
}
