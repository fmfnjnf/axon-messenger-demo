const geoip = require('geoip-lite');

function detectLanguage(req, res) {
  const ip = req.ip || req.socket?.remoteAddress || '';

  // Normalize IPv4-mapped IPv6 loopback
  const normalized = ip.replace('::ffff:', '');

  if (!normalized || normalized === '127.0.0.1' || normalized === '::1') {
    return res.json({ success: true, data: { lang: 'ru' } });
  }

  const geo = geoip.lookup(normalized);
  const lang = geo?.country === 'RU' ? 'ru' : 'en';
  res.json({ success: true, data: { lang } });
}

module.exports = { detectLanguage };
