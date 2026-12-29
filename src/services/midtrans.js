const crypto = require('crypto');

function hasMidtransKey(serverKey) {
  return Boolean(serverKey && !String(serverKey).includes('XXXX'));
}

function getBaseUrl(isSandbox) {
  return isSandbox ? 'https://api.sandbox.midtrans.com' : 'https://api.midtrans.com';
}

function getAuthHeader(serverKey) {
  return `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
}

async function chargeQris({ serverKey, isSandbox, orderId, amount, customerName, email }) {
  if (!hasMidtransKey(serverKey)) {
    return { ok: false, status: 400, data: { status_message: 'Midtrans SERVER_KEY belum diatur.' } };
  }
  const res = await fetch(`${getBaseUrl(isSandbox)}/v2/charge`, {
    method: 'POST',
    headers: {
      Authorization: getAuthHeader(serverKey),
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      payment_type: 'qris',
      transaction_details: { order_id: orderId, gross_amount: amount },
      customer_details: { first_name: customerName || 'User', email: email || 'customer@shoppay.local' }
    })
  });
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

async function getTransactionStatus({ serverKey, isSandbox, orderId }) {
  if (!hasMidtransKey(serverKey)) {
    return { ok: false, status: 400, data: { transaction_status: 'unconfigured' } };
  }
  const res = await fetch(`${getBaseUrl(isSandbox)}/v2/${encodeURIComponent(orderId)}/status`, {
    headers: { Authorization: getAuthHeader(serverKey), Accept: 'application/json' }
  });
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

async function cancelTransaction({ serverKey, isSandbox, orderId }) {
  if (!hasMidtransKey(serverKey)) {
    return { ok: false, status: 400, data: {} };
  }
  const res = await fetch(`${getBaseUrl(isSandbox)}/v2/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    headers: { Authorization: getAuthHeader(serverKey), Accept: 'application/json' }
  });
  let data = {};
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data };
}

function verifySignature(payload, serverKey) {
  if (!hasMidtransKey(serverKey)) return false;
  const { order_id, status_code, gross_amount, signature_key } = payload || {};
  if (!order_id || !status_code || !gross_amount || !signature_key) return false;
  const expected = crypto
    .createHash('sha512')
    .update(`${order_id}${status_code}${gross_amount}${serverKey}`)
    .digest('hex');
  return expected === signature_key;
}

module.exports = { chargeQris, getTransactionStatus, cancelTransaction, verifySignature };
