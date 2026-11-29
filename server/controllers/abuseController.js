const crypto = require('crypto');
const pool   = require('../db');
const logger = require('../utils/logger');
const transporter = require('../config/mailer');

const VALID_CATEGORIES = [
  'csam', 'terrorism', 'drugs', 'extremism', 'doxxing',
  'harassment', 'copyright', 'legal_request', 'other',
];

// Generate a human-readable ticket id (AXN-yymmdd-XXXXXX) so the
// reporter can quote it in follow-up correspondence and operators
// can search for it without remembering numeric DB ids.
function generateTicketId() {
  const now = new Date();
  const yy  = String(now.getFullYear()).slice(2);
  const mm  = String(now.getMonth() + 1).padStart(2, '0');
  const dd  = String(now.getDate()).padStart(2, '0');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `AXN-${yy}${mm}${dd}-${rnd}`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/abuse  — public, rate-limited at the route layer.
 *
 * Captures the report, persists it with the requester's IP/UA for
 * abuse prevention, fires an acknowledgement email if SMTP is
 * configured, and returns the ticket id so the reporter can quote it.
 */
const submitAbuseReport = async (req, res) => {
  const {
    reporter_email,
    reporter_name,
    reporter_organization,
    category,
    target_url,
    description,
    evidence_url,
  } = req.body || {};

  if (!reporter_email || !EMAIL_RE.test(String(reporter_email).trim())) {
    return res.status(400).json({ success: false, error: 'Valid email required' });
  }
  if (!category || !VALID_CATEGORIES.includes(category)) {
    return res.status(400).json({ success: false, error: `category must be one of: ${VALID_CATEGORIES.join(', ')}` });
  }
  if (!description || description.trim().length < 10) {
    return res.status(400).json({ success: false, error: 'description must be at least 10 characters' });
  }
  // Trivial length caps at the boundary — rejecting obvious denial-of-
  // service-via-massive-payload attempts before they hit the DB.
  if (description.length > 10_000) {
    return res.status(400).json({ success: false, error: 'description too long' });
  }

  const ticketId = generateTicketId();
  const ip       = req.ip || null;
  const ua       = req.get('user-agent') || null;

  try {
    const { rows } = await pool.query(
      `INSERT INTO abuse_reports
         (ticket_id, reporter_email, reporter_name, reporter_organization,
          category, target_url, description, evidence_url, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, ticket_id, created_at`,
      [
        ticketId,
        String(reporter_email).trim().toLowerCase(),
        reporter_name?.trim()         || null,
        reporter_organization?.trim() || null,
        category,
        target_url?.trim()            || null,
        description.trim(),
        evidence_url?.trim()          || null,
        ip,
        ua,
      ]
    );

    // Fire-and-forget acknowledgement. SMTP failures must not block
    // the response — the report is already saved, the user has the
    // ticket id, and we'd rather log an email failure than leave
    // them staring at a spinner because mailgun is down.
    if (process.env.SMTP_HOST) {
      const ackText = [
        `Abuse report received — ticket ${ticketId}.`,
        '',
        'Your submission has been recorded and routed to the moderation team.',
        'Acknowledgement targets: 24 hours; resolution targets vary by category',
        '(CSAM / terrorism: <12h; drugs / extremism: <24h; other: <72h).',
        '',
        'For follow-up, reply to this email and quote the ticket id above.',
        '',
        '— MAX Trust & Safety',
      ].join('\n');
      transporter.sendMail({
        from: process.env.SMTP_FROM || `"MAX Trust & Safety" <abuse@${(process.env.CLIENT_URL || '').replace(/^https?:\/\//, '').split('/')[0] || 'axon.example.test'}>`,
        to: rows[0] && reporter_email,
        subject: `Abuse report ${ticketId} received`,
        text: ackText,
      }).catch((err) => logger.warn({ err: err.message, ticketId }, 'abuse ack email failed'));
    }

    logger.info({ ticketId, category, ip }, 'abuse report received');
    return res.status(201).json({
      success: true,
      data: { ticket_id: rows[0].ticket_id, created_at: rows[0].created_at },
    });
  } catch (err) {
    logger.error({ err: err.message }, 'submitAbuseReport error');
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { submitAbuseReport };
