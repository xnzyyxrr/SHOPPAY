const CONFIG = {
  BRAND_NAME: 'SHOPPAY',
  WATERMARK: 'SHOPPAY',

  BOT_TOKEN: '9228853617:AAFflRAFJ6bbBub6ljN4vH14J4T2EPwgmvc',
  OWNER_IDS: ['6229818066'],

  PORT: 3000,
  BASE_URL: '',

  // Thumbnail utama dari URL konfig (dipakai di /start, menu, & notifikasi channel)
  THUMBNAIL_URL: 'https://i.imgur.com/8Km9t7W.png',

  DEFAULTS: {
    MAINTENANCE: false,
    MIN_TOPUP: 5000,
    MAX_TOPUP: 5000000,
    MIN_WD: 10000,
    TOPUP_FEE_FLAT: 0,
    TOPUP_FEE_PERCENT: 0,
    WD_FEE_FLAT: 2500,
    SUPPORT_CONTACT: '@admin_shoppay'
  },

  MIDTRANS: {
    IS_SANDBOX: true,
    SERVER_KEY: '',
    CLIENT_KEY: '',
    DEFAULT_EMAIL: 'customer@shoppay.local'
  },

  CHANNELS: {
    ENABLED: true,
    PAYMENT_SUCCESS_CHANNEL_ID: '',
    REGISTER_SUCCESS_CHANNEL_ID: '',
    WITHDRAW_SUCCESS_CHANNEL_ID: ''
  },

  RATE_LIMIT: {
    MIN_GAP_MS: 1200,
    GLOBAL_GAP_MS: 120,
    MAX_RETRIES: 3,
    QUEUE_MAX_SIZE: 1000,
    DEDUP_WINDOW_MS: 30000
  }
};

module.exports = CONFIG;
