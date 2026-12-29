const crypto = require('crypto');

function maskDisplayName(name) {
  const clean = String(name || 'Pengguna').trim();
  const first = clean.split(/\s+/)[0] || 'Peng';
  return `${first.slice(0, Math.min(3, first.length))}***`;
}
function maskPhone(phone) {
  const d = String(phone || '').replace(/[^\d]/g, '');
  return d.length < 6 ? '***' : `${d.slice(0, 4)}****${d.slice(-2)}`;
}
function maskDestination(dest) {
  const s = String(dest || '').trim();
  return s ? s.replace(/(\d{2})\d+(\d{2})/g, '$1****$2') : '***';
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

class TelegramNotifier {
  constructor(bot, config) {
    this.bot = bot; this.config = config;
    this.queue = []; this.processing = false;
    this.lastGlobalAt = 0; this.lastChatAt = new Map(); this.recentDedup = new Map();
    this.botUsername = ''; this.thumbnailUrl = config.THUMBNAIL_URL || null;
  }

  async initBotProfile() {
    try { const me = await this.bot.telegram.getMe(); this.botUsername = me.username || ''; } catch {}
  }

  buildPlayBotKeyboard(payload = 'start') {
    if (!this.botUsername) return undefined;
    return { inline_keyboard: [[{ text: '▶️ Play Bot', url: `https://t.me/${this.botUsername}?start=${encodeURIComponent(payload)}` }]] };
  }

  enqueue({ chatId, text, photo = null, replyMarkup = null, dedupKey = null }) {
    if (!chatId || !text) return false;
    const now = Date.now();
    if (dedupKey) {
      if (this.recentDedup.has(dedupKey) && now - this.recentDedup.get(dedupKey) < 30000) return false;
      this.recentDedup.set(dedupKey, now);
    }
    this.queue.push({ chatId: String(chatId), text, photo, replyMarkup, attempts: 0 });
    this._drain();
    return true;
  }

  async _drain() {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length) {
        const item = this.queue.shift();
        const waitMs = Math.max(0, this.lastGlobalAt + 120 - Date.now(), (this.lastChatAt.get(item.chatId) || 0) + 1200 - Date.now());
        if (waitMs > 0) await sleep(waitMs);
        try {
          const extra = { parse_mode: 'HTML', ...(item.replyMarkup ? { reply_markup: item.replyMarkup } : {}) };
          if (item.photo) await this.bot.telegram.sendPhoto(item.chatId, item.photo, { caption: item.text, ...extra }).catch(() => this.bot.telegram.sendMessage(item.chatId, item.text, { ...extra, disable_web_page_preview: true }));
          else await this.bot.telegram.sendMessage(item.chatId, item.text, { ...extra, disable_web_page_preview: true });
          this.lastGlobalAt = Date.now();
          this.lastChatAt.set(item.chatId, Date.now());
        } catch (err) {
          const retryAfter = err?.response?.parameters?.retry_after;
          if (retryAfter && item.attempts < 3) { item.attempts += 1; this.queue.unshift(item); await sleep((Number(retryAfter) + 1) * 1000); }
        }
      }
    } finally { this.processing = false; }
  }

  notifyPaymentSuccess({ orderId, displayName, amount, netAmount, source = 'bot' }) {
    const ch = this.config.CHANNELS || {};
    if (!ch.ENABLED || !ch.PAYMENT_SUCCESS_CHANNEL_ID) return;
    const text = `✅ <b>Pembayaran Berhasil</b> • <i>${this.config.WATERMARK}</i>\nPengguna: <code>${maskDisplayName(displayName)}</code>\nJalur: <code>${String(source).toUpperCase()}</code>\nRef: <code>...${String(orderId).slice(-8)}</code>\nNominal: <b>Rp${Number(amount).toLocaleString('id-ID')}</b>\nMasuk: <b>Rp${Number(netAmount).toLocaleString('id-ID')}</b>`;
    this.enqueue({ chatId: ch.PAYMENT_SUCCESS_CHANNEL_ID, text, photo: this.thumbnailUrl, replyMarkup: this.buildPlayBotKeyboard('pay'), dedupKey: crypto.createHash('sha1').update(`pay:${orderId}`).digest('hex') });
  }

  notifyRegisterSuccess({ userId, displayName, phone }) {
    const ch = this.config.CHANNELS || {};
    if (!ch.ENABLED || !ch.REGISTER_SUCCESS_CHANNEL_ID) return;
    const text = `🆕 <b>Registrasi Berhasil</b> • <i>${this.config.WATERMARK}</i>\nPengguna: <code>${maskDisplayName(displayName)}</code>\nKontak: <code>${maskPhone(phone)}</code>`;
    this.enqueue({ chatId: ch.REGISTER_SUCCESS_CHANNEL_ID, text, photo: this.thumbnailUrl, replyMarkup: this.buildPlayBotKeyboard('reg'), dedupKey: crypto.createHash('sha1').update(`reg:${userId}`).digest('hex') });
  }

  notifyWithdrawSuccess({ wdId, displayName, amount, destination }) {
    const ch = this.config.CHANNELS || {};
    if (!ch.ENABLED || !ch.WITHDRAW_SUCCESS_CHANNEL_ID) return;
    const text = `💸 <b>Penarikan Berhasil</b> • <i>${this.config.WATERMARK}</i>\nPengguna: <code>${maskDisplayName(displayName)}</code>\nTujuan: <code>${maskDestination(destination)}</code>\nNominal: <b>Rp${Number(amount).toLocaleString('id-ID')}</b>`;
    this.enqueue({ chatId: ch.WITHDRAW_SUCCESS_CHANNEL_ID, text, photo: this.thumbnailUrl, replyMarkup: this.buildPlayBotKeyboard('wd'), dedupKey: crypto.createHash('sha1').update(`wd:${wdId}`).digest('hex') });
  }
}

module.exports = { TelegramNotifier };
