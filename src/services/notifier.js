const crypto = require('crypto');

function maskDisplayName(name) {
  const clean = String(name || 'Pengguna').trim();
  if (!clean) return 'Peng***';
  const first = clean.split(/\s+/)[0];
  return `${first.slice(0, Math.min(3, first.length))}***`;
}

function maskPhone(phone) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (digits.length < 6) return '***';
  return `${digits.slice(0, 4)}****${digits.slice(-2)}`;
}

function maskDestination(dest) {
  const s = String(dest || '').trim();
  if (!s) return '***';
  return s.replace(/(\d{2})\d+(\d{2})/g, '$1****$2');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class TelegramNotifier {
  constructor(bot, config) {
    this.bot = bot;
    this.config = config;
    this.queue = [];
    this.processing = false;
    this.lastGlobalAt = 0;
    this.lastChatAt = new Map();
    this.recentDedup = new Map();
    this.botUsername = '';
    this.botPhotoFileId = config.FALLBACK_THUMBNAIL_URL || null;
  }

  async initBotProfile() {
    try {
      const me = await this.bot.telegram.getMe();
      this.botUsername = me.username || '';
      if (!this.config.FALLBACK_THUMBNAIL_URL) {
        const photos = await this.bot.telegram.getUserProfilePhotos(me.id, 0, 1);
        const sizes = photos?.photos?.[0];
        if (sizes && sizes.length) this.botPhotoFileId = sizes[sizes.length - 1].file_id;
      }
    } catch {}
  }

  buildPlayBotKeyboard(payload = 'start') {
    if (!this.botUsername) return undefined;
    return {
      inline_keyboard: [[{ text: '▶️ Play Bot', url: `https://t.me/${this.botUsername}?start=${encodeURIComponent(payload)}` }]]
    };
  }

  _isDuplicate(dedupKey, windowMs) {
    if (!dedupKey) return false;
    const now = Date.now();
    for (const [k, ts] of this.recentDedup.entries()) {
      if (now - ts > windowMs) this.recentDedup.delete(k);
    }
    if (this.recentDedup.has(dedupKey)) return true;
    this.recentDedup.set(dedupKey, now);
    return false;
  }

  enqueue({ chatId, text, photo = null, replyMarkup = null, parseMode = 'HTML', dedupKey = null, priority = 'normal' }) {
    if (!chatId || !text) return false;
    const rl = this.config.RATE_LIMIT || {};
    if (this._isDuplicate(dedupKey, rl.DEDUP_WINDOW_MS || 30000)) return false;

    const maxSize = rl.QUEUE_MAX_SIZE || 1000;
    if (this.queue.length >= maxSize) this.queue.shift();

    const item = { chatId: String(chatId), text, photo, replyMarkup, parseMode, attempts: 0 };
    if (priority === 'high') this.queue.unshift(item);
    else this.queue.push(item);

    this._drain();
    return true;
  }

  async _sendItem(item) {
    const extra = {
      parse_mode: item.parseMode,
      ...(item.replyMarkup ? { reply_markup: item.replyMarkup } : {})
    };
    if (item.photo) {
      try {
        return await this.bot.telegram.sendPhoto(item.chatId, item.photo, { caption: item.text, ...extra });
      } catch {}
    }
    return this.bot.telegram.sendMessage(item.chatId, item.text, { ...extra, disable_web_page_preview: true });
  }

  async _drain() {
    if (this.processing) return;
    this.processing = true;

    const rl = this.config.RATE_LIMIT || {};
    const minGap = rl.MIN_GAP_MS || 1200;
    const globalGap = rl.GLOBAL_GAP_MS || 120;
    const maxRetries = rl.MAX_RETRIES || 3;

    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift();
        const now = Date.now();
        const waitMs = Math.max(
          Math.max(0, this.lastGlobalAt + globalGap - now),
          Math.max(0, (this.lastChatAt.get(item.chatId) || 0) + minGap - now)
        );
        if (waitMs > 0) await sleep(waitMs);

        try {
          await this._sendItem(item);
          this.lastGlobalAt = Date.now();
          this.lastChatAt.set(item.chatId, Date.now());
        } catch (err) {
          const retryAfter = err?.response?.parameters?.retry_after || err?.parameters?.retry_after || null;
          if (retryAfter && item.attempts < maxRetries) {
            item.attempts += 1;
            const backoffMs = (Number(retryAfter) + 1) * 1000;
            this.lastGlobalAt = Date.now() + backoffMs;
            this.lastChatAt.set(item.chatId, Date.now() + backoffMs);
            this.queue.unshift(item);
          }
        }
      }
    } finally {
      this.processing = false;
    }
  }

  notifyPaymentSuccess({ orderId, displayName, amount, netAmount, source = 'bot' }) {
    const ch = this.config.CHANNELS || {};
    if (!ch.ENABLED || !ch.PAYMENT_SUCCESS_CHANNEL_ID) return;
    const text = [
      `✅ <b>Pembayaran Berhasil</b> • <i>${this.config.WATERMARK}</i>`,
      `Pengguna: <code>${maskDisplayName(displayName)}</code>`,
      `Jalur: <code>${String(source).toUpperCase()}</code>`,
      `Referensi: <code>...${String(orderId || '').slice(-8)}</code>`,
      `Nominal: <b>Rp${Number(amount || 0).toLocaleString('id-ID')}</b>`,
      `Saldo Masuk: <b>Rp${Number(netAmount || 0).toLocaleString('id-ID')}</b>`
    ].join('\n');
    const dedupKey = crypto.createHash('sha1').update(`pay:${orderId}`).digest('hex');
    this.enqueue({ chatId: ch.PAYMENT_SUCCESS_CHANNEL_ID, text, photo: this.botPhotoFileId, replyMarkup: this.buildPlayBotKeyboard('pay'), dedupKey });
  }

  notifyRegisterSuccess({ userId, displayName, phone }) {
    const ch = this.config.CHANNELS || {};
    if (!ch.ENABLED || !ch.REGISTER_SUCCESS_CHANNEL_ID) return;
    const text = [
      `🆕 <b>Registrasi Berhasil</b> • <i>${this.config.WATERMARK}</i>`,
      `Pengguna: <code>${maskDisplayName(displayName)}</code>`,
      `Kontak: <code>${maskPhone(phone)}</code>`,
      `Status: <b>Terverifikasi</b>`
    ].join('\n');
    const dedupKey = crypto.createHash('sha1').update(`reg:${userId}:${phone}`).digest('hex');
    this.enqueue({ chatId: ch.REGISTER_SUCCESS_CHANNEL_ID, text, photo: this.botPhotoFileId, replyMarkup: this.buildPlayBotKeyboard('reg'), dedupKey });
  }

  notifyWithdrawSuccess({ wdId, displayName, amount, destination }) {
    const ch = this.config.CHANNELS || {};
    if (!ch.ENABLED || !ch.WITHDRAW_SUCCESS_CHANNEL_ID) return;
    const text = [
      `💸 <b>Penarikan Berhasil</b> • <i>${this.config.WATERMARK}</i>`,
      `Pengguna: <code>${maskDisplayName(displayName)}</code>`,
      `Tujuan: <code>${maskDestination(destination)}</code>`,
      `Referensi: <code>...${String(wdId || '').slice(-8)}</code>`,
      `Nominal: <b>Rp${Number(amount || 0).toLocaleString('id-ID')}</b>`
    ].join('\n');
    const dedupKey = crypto.createHash('sha1').update(`wd:${wdId}`).digest('hex');
    this.enqueue({ chatId: ch.WITHDRAW_SUCCESS_CHANNEL_ID, text, photo: this.botPhotoFileId, replyMarkup: this.buildPlayBotKeyboard('wd'), dedupKey });
  }
}

module.exports = { TelegramNotifier };
