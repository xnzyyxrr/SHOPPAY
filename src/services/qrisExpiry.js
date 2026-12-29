const { cancelTransaction, getTransactionStatus } = require('./midtrans');

function formatRemaining(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

class QrisExpiryManager {
  constructor({ bot, store, config, durationMs = 5 * 60 * 1000, tickMs = 30 * 1000 }) {
    this.bot = bot;
    this.store = store;
    this.config = config;
    this.durationMs = durationMs;
    this.tickMs = tickMs;
    this.timers = new Map();
  }

  buildCaption(tx, remainingMs) {
    return [
      `🧾 TAGIHAN QRIS • ${this.config.WATERMARK}`,
      `Order ID: <code>${tx.orderId}</code>`,
      `Nominal: Rp${Number(tx.amount).toLocaleString('id-ID')}`,
      `Fee: Rp${Number(tx.fee).toLocaleString('id-ID')} • Masuk: Rp${Number(tx.netAmount).toLocaleString('id-ID')}`,
      `Sisa Waktu: <b>${formatRemaining(remainingMs)}</b>`,
      `Status: Menunggu Pembayaran`
    ].join('\n');
  }

  schedule(tx, messageMeta = null) {
    this.clear(tx.orderId);
    const expiresAt = tx.expiresAt || (Date.parse(tx.createdAt || new Date().toISOString()) + this.durationMs);
    const meta = messageMeta || tx.messageMeta || null;

    const tick = async () => {
      const current = this.store.getTransaction(tx.orderId);
      if (!current || current.status !== 'pending') {
        this.clear(tx.orderId);
        return;
      }

      const leftMs = expiresAt - Date.now();
      if (leftMs <= 0) {
        this.clear(tx.orderId);
        await this.expireOrder(current);
        return;
      }

      if (meta?.chatId && meta?.messageId) {
        const caption = this.buildCaption(current, leftMs);
        const kb = {
          inline_keyboard: [
            [{ text: '🔄 Cek Status', callback_data: `qris_check:${current.orderId}` }],
            [{ text: '❌ Batalkan Pembayaran', callback_data: `qris_cancel:${current.orderId}` }]
          ]
        };
        if (meta.hasPhoto) {
          await this.bot.telegram.editMessageCaption(meta.chatId, meta.messageId, undefined, caption, {
            parse_mode: 'HTML',
            reply_markup: kb
          }).catch(() => {});
        } else {
          await this.bot.telegram.editMessageText(meta.chatId, meta.messageId, undefined, caption, {
            parse_mode: 'HTML',
            reply_markup: kb
          }).catch(() => {});
        }
      }
    };

    const timer = setInterval(tick, this.tickMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.timers.set(tx.orderId, timer);

    const delayToExpire = Math.max(0, expiresAt - Date.now());
    const finalTimer = setTimeout(() => tick(), delayToExpire + 250);
    if (typeof finalTimer.unref === 'function') finalTimer.unref();
    this.timers.set(`${tx.orderId}:final`, finalTimer);
  }

  async expireOrder(tx) {
    const statusRes = await getTransactionStatus({
      serverKey: this.config.MIDTRANS.SERVER_KEY,
      isSandbox: this.config.MIDTRANS.IS_SANDBOX,
      orderId: tx.orderId
    }).catch(() => null);

    const mtStatus = statusRes?.data?.transaction_status;
    if (mtStatus === 'settlement' || (mtStatus === 'capture' && statusRes?.data?.fraud_status === 'accept')) {
      return; // Biarkan webhook/rekonsiliasi memproses pembayaran yang sudah masuk
    }

    await cancelTransaction({
      serverKey: this.config.MIDTRANS.SERVER_KEY,
      isSandbox: this.config.MIDTRANS.IS_SANDBOX,
      orderId: tx.orderId
    }).catch(() => {});

    const changed = await this.store.transitionStatusIf(tx.orderId, 'pending', 'expired', {
      expiredAt: new Date().toISOString()
    });
    if (!changed) return;

    const meta = tx.messageMeta;
    const doneText = `⌛ <b>QRIS KEDALUWARSA (5 MENIT)</b> • <i>${this.config.WATERMARK}</i>\nOrder: <code>${tx.orderId}</code>`;
    if (meta?.chatId && meta?.messageId) {
      if (meta.hasPhoto) {
        await this.bot.telegram.editMessageCaption(meta.chatId, meta.messageId, undefined, doneText, { parse_mode: 'HTML' }).catch(() => {});
      } else {
        await this.bot.telegram.editMessageText(meta.chatId, meta.messageId, undefined, doneText, { parse_mode: 'HTML' }).catch(() => {});
      }
    }
    await this.bot.telegram.sendMessage(tx.userId, doneText, { parse_mode: 'HTML' }).catch(() => {});
  }

  clear(orderId) {
    const t1 = this.timers.get(orderId);
    if (t1) clearInterval(t1);
    const t2 = this.timers.get(`${orderId}:final`);
    if (t2) clearTimeout(t2);
    this.timers.delete(orderId);
    this.timers.delete(`${orderId}:final`);
  }

  async resumePending() {
    const pending = this.store.listTransactions().filter((t) => t.status === 'pending');
    for (const tx of pending) {
      const expiresAt = tx.expiresAt || (Date.parse(tx.createdAt || new Date().toISOString()) + this.durationMs);
      if (expiresAt <= Date.now()) {
        await this.expireOrder(tx);
      } else {
        this.schedule({ ...tx, expiresAt });
      }
    }
  }
}

module.exports = { QrisExpiryManager, formatRemaining };
