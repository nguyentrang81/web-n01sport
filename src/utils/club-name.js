const CLUB_NAMES = {
  'DN_HAICHAU:Cầu lông': 'Sân Cầu Lông Sông Hàn Pro',
  'DN_HAICHAU:Pickleball': 'Hàn River Pickleball Club',
  'DN_HAICHAU_PK:Pickleball': 'Hàn River Pickleball Club',
  'DN_THANHKHE:Pickleball': 'Apex Pickleball Đà Nẵng',
  'DN_THANHKHE:Bóng đá mini 5 người': 'Sân Bóng Đá Mini Thanh Khê Arena',
  'DN_THANHKHE_BD:Bóng đá mini 5 người': 'Sân Bóng Đá Mini Thanh Khê Arena',
  'DN_SONTRA:Tennis': 'Mỹ Khê Tennis Club'
};

function resolveClubName(facilityCode, sportName, fallback = '') {
  const key = `${facilityCode || ''}:${sportName || ''}`;
  return CLUB_NAMES[key] || fallback || '';
}

module.exports = { CLUB_NAMES, resolveClubName };
