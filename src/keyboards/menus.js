const { Markup } = require('telegraf');

const WD_METHODS = [
  { code: 'DANA', label: 'DANA' },
  { code: 'GOPAY', label: 'GoPay' },
  { code: 'OVO', label: 'OVO' },
  { code: 'SHOPEEPAY', label: 'ShopeePay' },
  { code: 'BCA', label: 'BCA' },
  { code: 'SEABANK', label: 'SeaBank' }
];

function contactKeyboard() {
  return Markup.keyboard([[Markup.button.contactRequest('📱 Kirim Kontak Asli (Wajib 1/2)')]]).oneTime().resize();
}

function locationKeyboard() {
  return Markup.keyboard([[Markup.button.locationRequest('📍 Kirim Lokasi Realtime (Wajib 2/2)')]]).oneTime().resize();
}

function userMainMenu(isOwner, brand = 'SHOPPAY') {
  const rows = [
    [Markup.button.callback('🧾 Buat QRIS', 'u:qris'), Markup.button.callback('💰 Profil & Saldo', 'u:profile')],
    [Markup.button.callback('🔑 API Key', 'u:api'), Markup.button.callback('💸 Withdraw', 'u:wd')],
    [Markup.button.callback('📜 Riwayat', 'u:history'), Markup.button.callback('❓ Bantuan', 'u:help')],
    [Markup.button.callback(`ℹ️ About ${brand}`, 'u:about'), Markup.button.callback('📖 Cara Pakai', 'u:guide')]
  ];
  if (isOwner) rows.push([Markup.button.callback('👑 Panel Owner', 'o:dash')]);
  return Markup.inlineKeyboard(rows);
}

function wdMethodKeyboard() {
  const rows = [];
  for (let i = 0; i < WD_METHODS.length; i += 2) {
    rows.push(
      WD_METHODS.slice(i, i + 2).map((m) =>
        Markup.button.callback(m.label, `wd_method:${m.code}`)
      )
    );
  }
  rows.push([Markup.button.callback('⬅️ Back', 'u:home')]);
  return Markup.inlineKeyboard(rows);
}

function wdAmountKeyboard(methodCode) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('Rp25.000', `wd_amt:${methodCode}:25000`),
      Markup.button.callback('Rp50.000', `wd_amt:${methodCode}:50000`)
    ],
    [
      Markup.button.callback('Rp100.000', `wd_amt:${methodCode}:100000`),
      Markup.button.callback('Rp250.000', `wd_amt:${methodCode}:250000`)
    ],
    [Markup.button.callback('✍️ Input Harga Manual', `wd_custom:${methodCode}`)],
    [Markup.button.callback('⬅️ Ganti Metode', 'u:wd')]
  ]);
}

function wdConfirmKeyboard(methodCode, amount) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('✅ Ajukan Penarikan', `wd_submit:${methodCode}:${amount}`)],
    [Markup.button.callback('⬅️ Ganti Nominal', `wd_method:${methodCode}`)]
  ]);
}

function qrisActionKeyboard(orderId) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Cek Status', `qris_check:${orderId}`)],
    [Markup.button.callback('❌ Batalkan Pembayaran', `qris_cancel:${orderId}`)]
  ]);
}

function ownerMenu() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📊 Stats', 'o:dash'), Markup.button.callback('💸 Antrean WD', 'o:wd')],
    [Markup.button.callback('⚠️ Needs Review', 'o:review'), Markup.button.callback('👥 Users', 'o:users')],
    [Markup.button.callback('⚙️ Fee & Limit', 'o:cfg'), Markup.button.callback('🛠️ Maintenance', 'o:maint')],
    [Markup.button.callback('🏠 Menu User', 'u:home')]
  ]);
}

module.exports = {
  WD_METHODS,
  contactKeyboard,
  locationKeyboard,
  userMainMenu,
  wdMethodKeyboard,
  wdAmountKeyboard,
  wdConfirmKeyboard,
  qrisActionKeyboard,
  ownerMenu
};
