const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class MutexQueue {
  constructor() {
    this.chain = Promise.resolve();
  }
  run(fn) {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => {});
    return next;
  }
}

class Store {
  constructor(filePath, defaults = {}) {
    this.filePath = filePath;
    this.defaults = defaults;
    this.mutex = new MutexQueue();
    this.data = null;
  }

  init() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) {
      const initial = {
        settings: { ...this.defaults },
        users: {},
        transactions: {},
        withdrawals: {},
        auditLogs: []
      };
      this._writeAtomic(initial);
      this.data = initial;
    } else {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      this.data = JSON.parse(raw || '{}');
      this.data.settings = { ...this.defaults, ...(this.data.settings || {}) };
      this.data.users = this.data.users || {};
      this.data.transactions = this.data.transactions || {};
      this.data.withdrawals = this.data.withdrawals || {};
      this.data.auditLogs = this.data.auditLogs || [];
    }
  }

  _writeAtomic(obj) {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  _logAudit(actorId, action, meta = {}) {
    this.data.auditLogs.unshift({
      id: `AUD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      actorId: String(actorId),
      action,
      meta,
      at: new Date().toISOString()
    });
    if (this.data.auditLogs.length > 500) this.data.auditLogs.length = 500;
  }

  withLock(fn) {
    return this.mutex.run(async () => {
      const res = await fn(this.data);
      this._writeAtomic(this.data);
      return res;
    });
  }

  getSettings() {
    return { ...this.data.settings };
  }

  updateSettings(patch, actorId = 'OWNER') {
    return this.withLock((db) => {
      db.settings = { ...db.settings, ...patch };
      this._logAudit(actorId, 'UPDATE_SETTINGS', patch);
      return { ...db.settings };
    });
  }

  getOrCreateUser(userId, profile = {}) {
    const id = String(userId);
    return this.withLock((db) => {
      if (!db.users[id]) {
        db.users[id] = {
          id,
          username: profile.username || '',
          firstName: profile.firstName || '',
          balance: 0,
          lockedBalance: 0,
          frozen: false,
          settledCount: 0,
          createdAt: new Date().toISOString(),
          verification: { phone: null, phoneVerifiedAt: null, location: null },
          api: { key: null, webhookUrl: '', createdAt: null },
          mutations: []
        };
        this._logAudit(id, 'USER_REGISTER', {});
      } else {
        if (profile.username) db.users[id].username = profile.username;
        if (profile.firstName) db.users[id].firstName = profile.firstName;
      }
      return structuredClone(db.users[id]);
    });
  }

  getUser(userId) {
    const u = this.data.users[String(userId)];
    return u ? structuredClone(u) : null;
  }

  listUsers() {
    return Object.values(this.data.users).map((u) => structuredClone(u));
  }

  updateUserVerification(userId, patch) {
    const id = String(userId);
    return this.withLock((db) => {
      if (!db.users[id]) return null;
      const v = db.users[id].verification || {};
      if (patch.phone !== undefined) v.phone = patch.phone;
      if (patch.phoneVerifiedAt !== undefined) v.phoneVerifiedAt = patch.phoneVerifiedAt;
      if (patch.location !== undefined) v.location = { ...(v.location || {}), ...patch.location };
      db.users[id].verification = v;
      return structuredClone(db.users[id]);
    });
  }

  generateApiKey(userId) {
    const id = String(userId);
    const key = `sp_live_${crypto.randomBytes(16).toString('hex')}`;
    return this.withLock((db) => {
      const u = db.users[id];
      if (!u) return null;
      u.api = { ...(u.api || {}), key, createdAt: new Date().toISOString() };
      return key;
    });
  }

  revokeApiKey(userId) {
    const id = String(userId);
    return this.withLock((db) => {
      const u = db.users[id];
      if (!u) return null;
      u.api = { key: null, webhookUrl: u.api?.webhookUrl || '', createdAt: null };
      return true;
    });
  }

  setUserWebhook(userId, webhookUrl) {
    const id = String(userId);
    return this.withLock((db) => {
      const u = db.users[id];
      if (!u) return null;
      u.api = { ...(u.api || {}), webhookUrl };
      return true;
    });
  }

  findUserByApiKey(apiKey) {
    if (!apiKey) return null;
    return Object.values(this.data.users).find((u) => u.api && u.api.key === apiKey) || null;
  }

  createTransaction(tx) {
    return this.withLock((db) => {
      db.transactions[tx.orderId] = { ...tx };
      return structuredClone(db.transactions[tx.orderId]);
    });
  }

  updateTransaction(orderId, patch) {
    return this.withLock((db) => {
      const t = db.transactions[orderId];
      if (!t) return null;
      db.transactions[orderId] = { ...t, ...patch };
      return structuredClone(db.transactions[orderId]);
    });
  }

  getTransaction(orderId) {
    const t = this.data.transactions[orderId];
    return t ? structuredClone(t) : null;
  }

  listTransactions() {
    return Object.values(this.data.transactions).map((t) => structuredClone(t));
  }

  transitionStatusIf(orderId, expectedStatus, nextStatus, patch = {}) {
    return this.withLock((db) => {
      const t = db.transactions[orderId];
      if (!t || t.status !== expectedStatus) return false;
      db.transactions[orderId] = { ...t, ...patch, status: nextStatus };
      return true;
    });
  }

  creditBalance(userId, amount, meta = {}) {
    const id = String(userId);
    return this.withLock((db) => {
      const u = db.users[id];
      if (!u) return false;
      const amt = Number(amount || 0);
      u.balance = Number(u.balance || 0) + amt;
      u.settledCount = Number(u.settledCount || 0) + 1;
      u.mutations.unshift({
        type: meta.type || 'topup_qris',
        amount: amt,
        ref: meta.orderId || '',
        note: meta.note || 'Saldo masuk',
        at: new Date().toISOString()
      });
      if (u.mutations.length > 100) u.mutations.length = 100;
      return true;
    });
  }

  createWithdrawal(userId, amount, fee, destination) {
    const id = String(userId);
    const totalHold = Number(amount) + Number(fee);
    return this.withLock((db) => {
      const u = db.users[id];
      if (!u || u.frozen) return { error: 'Akun tidak aktif' };
      if (Number(u.balance || 0) < totalHold) return { error: 'Saldo tidak mencukupi' };

      u.balance = Number(u.balance) - totalHold;
      u.lockedBalance = Number(u.lockedBalance || 0) + totalHold;

      const wdId = `WD-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const wd = {
        wdId,
        userId: id,
        amount: Number(amount),
        fee: Number(fee),
        totalHold,
        destination,
        status: 'pending',
        createdAt: new Date().toISOString(),
        note: ''
      };
      db.withdrawals[wdId] = wd;
      u.mutations.unshift({
        type: 'wd_hold',
        amount: -totalHold,
        ref: wdId,
        note: `Withdraw ke ${destination}`,
        at: new Date().toISOString()
      });
      return { wd: structuredClone(wd) };
    });
  }

  listWithdrawals() {
    return Object.values(this.data.withdrawals).map((w) => structuredClone(w));
  }

  decideWithdrawal(wdId, decision, note, actorId) {
    return this.withLock((db) => {
      const wd = db.withdrawals[wdId];
      if (!wd || wd.status !== 'pending') return { error: 'WD tidak ditemukan / sudah diproses' };
      const u = db.users[wd.userId];
      if (!u) return { error: 'User tidak ditemukan' };

      u.lockedBalance = Math.max(0, Number(u.lockedBalance || 0) - Number(wd.totalHold));

      if (decision === 'approve') {
        wd.status = 'approved';
        wd.note = note || 'Selesai ditransfer';
        wd.processedAt = new Date().toISOString();
      } else {
        wd.status = 'rejected';
        wd.note = note || 'Ditolak Owner';
        wd.processedAt = new Date().toISOString();
        u.balance = Number(u.balance || 0) + Number(wd.totalHold);
        u.mutations.unshift({
          type: 'wd_refund',
          amount: Number(wd.totalHold),
          ref: wdId,
          note: `Refund WD ditolak: ${wd.note}`,
          at: new Date().toISOString()
        });
      }
      this._logAudit(actorId, `WD_${decision.toUpperCase()}`, { wdId, userId: wd.userId });
      return { wd: structuredClone(wd) };
    });
  }
}

module.exports = { Store };
