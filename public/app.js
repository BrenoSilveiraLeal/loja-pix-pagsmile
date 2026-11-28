const $ = (sel) => document.querySelector(sel);

const STATUS_LABEL = {
  pending: 'Aguardando pagamento',
  paid: 'Pago',
  failed: 'Falhou',
  expired: 'Expirado',
  refunded: 'Reembolsado',
};

const HISTORY_KEY = 'loja-pix:payments';
const POLL_MS = 5000;

let products = [];
let selectedProductId = null;
let currentPaymentId = null;
let pollTimer = null;
let config = { gateway: '', simulationEnabled: false };

const brl = (cents) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || 'Erro inesperado. Tente novamente.');
    err.fields = data.fields;
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- histórico (localStorage guarda só os IDs) ----------
function getHistoryIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(ids) ? ids.filter((i) => typeof i === 'string') : [];
  } catch {
    return [];
  }
}

function rememberPayment(id) {
  const ids = [id, ...getHistoryIds().filter((i) => i !== id)].slice(0, 10);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(ids));
  } catch {
    /* armazenamento indisponível: segue sem histórico */
  }
}

async function renderHistory() {
  const list = $('#history');
  list.replaceChildren();
  const ids = getHistoryIds();
  $('#history-empty').hidden = ids.length > 0;

  const payments = await Promise.all(ids.map((id) => api(`/api/payments/${id}`).catch(() => null)));
  payments.filter(Boolean).forEach((p) => {
    const li = document.createElement('li');
    const info = document.createElement('span');
    info.textContent = `${p.product.name} — ${brl(p.amountCents)}`;
    const badge = document.createElement('span');
    badge.className = `badge ${p.status}`;
    badge.textContent = STATUS_LABEL[p.status] ?? p.status;
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Ver';
    open.addEventListener('click', () => showPayment(p));
    li.append(info, badge, open);
    list.append(li);
  });
}

// ---------- produtos ----------
function renderProducts() {
  const box = $('#products');
  box.replaceChildren();
  products.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'product';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(p.id === selectedProductId));

    const name = document.createElement('strong');
    name.textContent = p.name;
    const desc = document.createElement('span');
    desc.className = 'desc';
    desc.textContent = p.description;
    const price = document.createElement('span');
    price.className = 'price';
    price.textContent = ` ${brl(p.priceCents)}`;

    btn.append(name, desc, document.createElement('br'), price);
    btn.addEventListener('click', () => {
      selectedProductId = p.id;
      clearErrors();
      renderProducts();
    });
    box.append(btn);
  });
}

// ---------- formulário ----------
function maskCpf(value) {
  const d = value.replace(/\D/g, '').slice(0, 11);
  return d
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1-$2');
}

function clearErrors() {
  document.querySelectorAll('[data-error-for]').forEach((el) => { el.textContent = ''; });
  document.querySelectorAll('input').forEach((el) => el.removeAttribute('aria-invalid'));
  $('#form-error').hidden = true;
}

function showFieldErrors(fields = {}) {
  Object.entries(fields).forEach(([name, message]) => {
    const el = document.querySelector(`[data-error-for="${name}"]`);
    if (el) el.textContent = message;
    const input = document.querySelector(`[name="${name}"]`);
    if (input) input.setAttribute('aria-invalid', 'true');
  });
}

$('#checkout-form').elements.cpf.addEventListener('input', (e) => {
  e.target.value = maskCpf(e.target.value);
});

$('#checkout-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearErrors();
  const form = e.currentTarget;
  const button = $('#submit-btn');
  button.disabled = true;
  button.textContent = 'Gerando Pix…';

  try {
    const payment = await api('/api/payments', {
      method: 'POST',
      body: JSON.stringify({
        productId: selectedProductId,
        name: form.elements.name.value,
        email: form.elements.email.value,
        cpf: form.elements.cpf.value,
      }),
    });
    rememberPayment(payment.id);
    showPayment(payment);
    renderHistory();
  } catch (err) {
    if (err.fields) showFieldErrors(err.fields);
    else {
      const box = $('#form-error');
      box.textContent = err.message;
      box.hidden = false;
    }
  } finally {
    button.disabled = false;
    button.textContent = 'Gerar Pix';
  }
});

// ---------- pagamento ----------
function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function paintPayment(p) {
  $('#payment-card').hidden = false;
  const badge = $('#status-badge');
  badge.className = `badge ${p.status}`;
  badge.textContent = STATUS_LABEL[p.status] ?? p.status;
  $('#payment-summary').textContent = `${p.product.name} — ${brl(p.amountCents)}`;

  const pending = p.status === 'pending';
  $('#pix-box').hidden = !pending;
  $('#new-btn').hidden = pending;
  $('#simulate-btn').hidden = !(pending && config.simulationEnabled);

  const img = $('#qr-img');
  const src = p.pix.qrCodeImg || '';
  img.hidden = !src;
  if (src) img.src = src;
  $('#pix-code').value = p.pix.qrCode || '';
  const link = $('#pay-link');
  link.hidden = !p.pix.payUrl;
  if (p.pix.payUrl) link.href = p.pix.payUrl;

  const messages = {
    pending: 'Abra o app do seu banco, escolha Pix e pague com o QR Code ou o código copia e cola.',
    paid: 'Pagamento confirmado! Obrigado pela compra.',
    failed: 'O pagamento não foi concluído. Você pode fazer um novo pedido.',
    expired: 'O Pix expirou. Faça um novo pedido.',
    refunded: 'Este pagamento foi reembolsado.',
  };
  $('#payment-message').textContent = messages[p.status] ?? '';
}

function showPayment(p) {
  stopPolling();
  currentPaymentId = p.id;
  paintPayment(p);
  $('#payment-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  if (p.status === 'pending') {
    pollTimer = setInterval(async () => {
      try {
        const fresh = await api(`/api/payments/${currentPaymentId}?refresh=1`);
        paintPayment(fresh);
        if (fresh.status !== 'pending') {
          stopPolling();
          renderHistory();
        }
      } catch {
        $('#payment-message').textContent = 'Não foi possível atualizar o status. Tentando novamente…';
      }
    }, POLL_MS);
  }
}

$('#copy-btn').addEventListener('click', async () => {
  const code = $('#pix-code').value;
  try {
    await navigator.clipboard.writeText(code);
    $('#copy-btn').textContent = 'Copiado!';
  } catch {
    $('#pix-code').select();
    $('#copy-btn').textContent = 'Selecione e copie (Ctrl+C)';
  }
  setTimeout(() => { $('#copy-btn').textContent = 'Copiar código'; }, 2000);
});

$('#simulate-btn').addEventListener('click', async () => {
  try {
    const p = await api(`/api/dev/payments/${currentPaymentId}/simulate`, {
      method: 'POST',
      body: JSON.stringify({ status: 'SUCCESS' }),
    });
    showPayment(p);
    renderHistory();
  } catch (err) {
    $('#payment-message').textContent = err.message;
  }
});

$('#new-btn').addEventListener('click', () => {
  stopPolling();
  $('#payment-card').hidden = true;
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ---------- inicialização ----------
async function init() {
  try {
    [config, products] = await Promise.all([api('/api/config'), api('/api/products')]);
    const badge = $('#mode-badge');
    badge.hidden = false;
    badge.textContent = config.gateway === 'mock' ? 'Gateway simulado' : `Sandbox ${config.gateway}`;
    selectedProductId = products[0]?.id ?? null;
    renderProducts();
    renderHistory();
  } catch {
    const box = $('#form-error');
    box.textContent = 'Não foi possível carregar a loja. Recarregue a página.';
    box.hidden = false;
  }
}

init();
