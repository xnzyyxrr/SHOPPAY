const crypto = require('crypto');
const { verifySignature, chargeQris } = require('../services/midtrans');

async function forwardToUserWebhook(user, payload) {
  const url = user?.api?.webhookUrl;
  if (!url) return;
  const body = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', user.api.key || 'shoppay').update(body).digest('hex');
  await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SHOPPAY-Signature': sig }, body }).catch(() => {});
}

function registerRoutes(app, { bot, store, config, notifier, qrisExpiry }) {
  app.get('/health', (_req, res) => res.json({ ok: true, brand: config.WATERMARK, uptimeSec: Math.floor(process.uptime()) }));

  app.post('/webhook/midtrans', async (req, res) => {
    const payload = req.body || {};
    const orderId = payload.order_id;
    const txStatus = payload.transaction_status;
    const fraudStatus = payload.fraud_status;

    if (!verifySignature(payload, config.MIDTRANS.SERVER_KEY)) {
      return res.status(403).json({ ok: false, message: 'Invalid signature' });
    }

    const tx = await store.getTransaction(orderId);
    if (!tx) return res.status(200).json({ ok: true, message: 'Ignored' });

    const isPaid = txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus === 'accept');
    if (isPaid) {
      const settled = await store.transitionStatusIf(orderId, 'pending', 'settled', { settledAt: new Date().toISOString() });
      if (settled) {
        qrisExpiry?.clear(orderId);
        await store.creditBalance(tx.userId, tx.netAmount, { orderId, type: tx.source === 'api' ? 'api_qris' : 'topup_qris', note: `QRIS ${orderId}` });
        const u = store.getUser(tx.userId);
        notifier?.notifyPaymentSuccess({ orderId, displayName: u?.firstName || u?.username || 'Pengguna', amount: tx.amount, netAmount: tx.netAmount, source: tx.source || 'bot' });
        await bot.telegram.sendChatAction(tx.userId, 'typing').catch(() => {});
        await bot.telegram.sendMessage(tx.userId, `✅ <b>PEMBAYARAN BERHASIL</b> • <i>${config.WATERMARK}</i>\nOrder: <code>${orderId}</code>\nMasuk: <b>Rp${Number(tx.netAmount).toLocaleString('id-ID')}</b>`, { parse_mode: 'HTML' }).catch(() => {});
        await forwardToUserWebhook(u, { event: 'payment.settled', orderId, amount: tx.amount, netAmount: tx.netAmount });
        return res.status(200).json({ ok: true });
      }
      if (tx.status === 'cancelled' || tx.status === 'expired') {
        await store.transitionStatusIf(orderId, tx.status, 'needs_review', { reviewReason: `settlement_after_${tx.status}`, flaggedAt: new Date().toISOString() });
        for (const oid of config.OWNER_IDS || []) {
          await bot.telegram.sendMessage(oid, `⚠️ <b>NEEDS REVIEW</b> • <i>${config.WATERMARK}</i>\nOrder: <code>${orderId}</code>`, { parse_mode: 'HTML' }).catch(() => {});
        }
      }
      return res.status(200).json({ ok: true });
    }

    if (['expire', 'cancel', 'deny'].includes(txStatus)) {
      const nextStatus = txStatus === 'expire' ? 'expired' : 'cancelled';
      const changed = await store.transitionStatusIf(orderId, 'pending', nextStatus, { closedAt: new Date().toISOString() });
      if (changed) {
        qrisExpiry?.clear(orderId);
        await bot.telegram.sendMessage(tx.userId, `ℹ️ Tagihan <code>${orderId}</code> berstatus <b>${nextStatus}</b>.`, { parse_mode: 'HTML' }).catch(() => {});
      }
    }
    return res.status(200).json({ ok: true });
  });

  app.post('/api/v1/qris/create', async (req, res) => {
    const apiKey = req.headers['x-api-key'];
    const user = store.findUserByApiKey(apiKey);
    if (!user || user.frozen) return res.status(401).json({ ok: false, message: 'Unauthorized' });
    const amount = Number(req.body?.amount || 0);
    const settings = store.getSettings();
    if (amount < settings.MIN_TOPUP || amount > settings.MAX_TOPUP) return res.status(400).json({ ok: false, message: 'Nominal di luar batas' });

    const orderId = `SP-API-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const fee = Math.round(settings.TOPUP_FEE_FLAT + (amount * settings.TOPUP_FEE_PERCENT) / 100);
    const netAmount = Math.max(0, amount - fee);
    const r = await chargeQris({ serverKey: config.MIDTRANS.SERVER_KEY, isSandbox: config.MIDTRANS.IS_SANDBOX, orderId, amount, customerName: user.firstName || 'APIUser', email: config.MIDTRANS.DEFAULT_EMAIL });
    if (!r.ok) return res.status(502).json({ ok: false, message: 'Midtrans error', detail: r.data });

    const qrAction = (r.data.actions || []).find((a) => a.name === 'generate-qr-code');
    const nowIso = new Date().toISOString();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    await store.createTransaction({ orderId, userId: user.id, source: 'api', amount, fee, netAmount, status: 'pending', qrUrl: qrAction?.url || null, createdAt: nowIso, expiresAt });
    return res.json({ ok: true, orderId, amount, fee, netAmount, expiresAt, qrUrl: qrAction?.url || null });
  });
}

module.exports = { registerRoutes };
