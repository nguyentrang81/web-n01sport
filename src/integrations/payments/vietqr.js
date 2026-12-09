const QRCode = require('qrcode');
const env = require('../../config/env');

const BANKS = [
  { code: 'MB', bin: '970422', shortName: 'MBBank', aliases: ['MBBANK', 'QUANDOI'] },
  { code: 'VCB', bin: '970436', shortName: 'Vietcombank', aliases: ['VIETCOMBANK'] },
  { code: 'ICB', bin: '970415', shortName: 'VietinBank', aliases: ['CTG', 'VIETINBANK'] },
  { code: 'BIDV', bin: '970418', shortName: 'BIDV', aliases: [] },
  { code: 'ACB', bin: '970416', shortName: 'ACB', aliases: ['ACHAU'] },
  { code: 'TCB', bin: '970407', shortName: 'Techcombank', aliases: ['TECHCOMBANK'] },
  { code: 'TPB', bin: '970423', shortName: 'TPBank', aliases: ['TPBANK', 'TIENPHONG'] },
  { code: 'VPB', bin: '970432', shortName: 'VPBank', aliases: ['VPBANK'] },
  { code: 'STB', bin: '970403', shortName: 'Sacombank', aliases: ['SACOMBANK'] },
  { code: 'VBA', bin: '970405', shortName: 'Agribank', aliases: ['AGRIBANK'] },
  { code: 'OCB', bin: '970448', shortName: 'OCB', aliases: ['PHUONGDONG'] },
  { code: 'MSB', bin: '970426', shortName: 'MSB', aliases: ['MARITIME'] },
  { code: 'VIB', bin: '970441', shortName: 'VIB', aliases: [] },
  { code: 'SHB', bin: '970443', shortName: 'SHB', aliases: [] },
  { code: 'HDB', bin: '970437', shortName: 'HDBank', aliases: ['HDBANK'] },
  { code: 'LPB', bin: '970449', shortName: 'LPBank', aliases: ['LPBANK', 'LIENVIET'] },
  { code: 'KLB', bin: '970452', shortName: 'KienlongBank', aliases: ['KIENLONGBANK'] }
];

function toAsciiUpper(value, allowSpaces = true) {
  const raw = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase();
  const cleaned = allowSpaces
    ? raw.replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
    : raw.replace(/[^A-Z0-9]+/g, '');
  return cleaned;
}

function resolveBank(input) {
  const raw = toAsciiUpper(input, false);
  if (!raw) return null;
  if (/^\d{6}$/.test(raw)) {
    const matched = BANKS.find((b) => b.bin === raw);
    return matched
      ? { code: matched.code, bin: matched.bin, shortName: matched.shortName }
      : { code: raw, bin: raw, shortName: `BIN ${raw}` };
  }
  const stripped = raw.endsWith('BANK') && raw.length > 4 ? raw.slice(0, -4) : raw;
  const matched = BANKS.find(
    (b) => b.code === raw || b.code === stripped || b.aliases.includes(raw)
  );
  return matched ? { code: matched.code, bin: matched.bin, shortName: matched.shortName } : null;
}

function tlv(id, value) {
  const str = String(value);
  return `${id}${String(str.length).padStart(2, '0')}${str}`;
}

function crc16Ccitt(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildVietQrPayload({ bank, accountNo, accountName = '', amount = 0, message = '' }) {
  const resolved = typeof bank === 'object' && bank?.bin ? bank : resolveBank(bank);
  const cleanAccount = String(accountNo || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 19);
  if (!resolved || !cleanAccount) {
    throw new Error('Thông tin ngân hàng hoặc số tài khoản VietQR không hợp lệ.');
  }

  const numericAmount = Math.round(Number(amount || 0));
  const cleanName = toAsciiUpper(accountName, true).slice(0, 25);
  const cleanMessage = toAsciiUpper(message, true).slice(0, 25);

  const beneficiary = tlv('00', resolved.bin) + tlv('01', cleanAccount);
  const napasAccount =
    tlv('00', 'A000000727') +
    tlv('01', beneficiary) +
    tlv('02', 'QRIBFTTA');

  let body =
    tlv('00', '01') +
    tlv('01', numericAmount > 0 ? '12' : '11') +
    tlv('38', napasAccount) +
    tlv('53', '704');

  if (numericAmount > 0) {
    body += tlv('54', String(numericAmount));
  }
  body += tlv('58', 'VN');
  if (cleanName) {
    body += tlv('59', cleanName);
  }
  if (cleanMessage) {
    body += tlv('62', tlv('08', cleanMessage));
  }

  const withCrcTag = `${body}6304`;
  return `${withCrcTag}${crc16Ccitt(withCrcTag)}`;
}

function bookingTransferCode(paymentId) {
  return `N01BK${Number(paymentId)}`;
}

function saleTransferCode(orderId) {
  return `N01SL${Number(orderId)}`;
}

function parseTransferCode(text) {
  const match = /N01(BK|SL)0*([1-9]\d*)/i.exec(String(text || ''));
  if (!match) return null;
  const kind = match[1].toUpperCase() === 'BK' ? 'BOOKING' : 'SALE';
  const targetId = Number(match[2]);
  if (!Number.isSafeInteger(targetId) || targetId < 1) return null;
  return {
    kind,
    id: targetId,
    code: `N01${match[1].toUpperCase()}${targetId}`
  };
}

function getBankInfo(config = env.vietqr) {
  if (!config || !config.accountNo || !config.bank) return null;
  const resolved = resolveBank(config.bank);
  const accountNo = String(config.accountNo).replace(/[^A-Za-z0-9]/g, '').slice(0, 19);
  if (!resolved || !accountNo) return null;
  return {
    ...resolved,
    accountNo,
    accountName: toAsciiUpper(config.accountName || '', true).slice(0, 25)
  };
}

function isConfigured(config = env.vietqr) {
  return Boolean(getBankInfo(config));
}

async function buildQrDetails({ amount, message, config = env.vietqr }) {
  const bank = getBankInfo(config);
  if (!bank) return null;
  const cleanMsg = toAsciiUpper(message, true).slice(0, 25);
  const payload = buildVietQrPayload({
    bank,
    accountNo: bank.accountNo,
    accountName: bank.accountName,
    amount,
    message: cleanMsg
  });
  const qrDataUrl = await QRCode.toDataURL(payload, { width: 280, margin: 2 });
  return {
    payload,
    qrDataUrl,
    bank,
    amount: Math.round(Number(amount || 0)),
    message: cleanMsg
  };
}

module.exports = {
  BANKS,
  toAsciiUpper,
  resolveBank,
  crc16Ccitt,
  buildVietQrPayload,
  bookingTransferCode,
  saleTransferCode,
  parseTransferCode,
  getBankInfo,
  isConfigured,
  buildQrDetails
};
