const nodemailer = require('nodemailer');

// Gmail SMTP — requires an App Password (not your regular Gmail password).
// How to generate one:
//   Google Account → Security → 2-Step Verification → App passwords
//   Choose app: Mail, device: Other, name it "AXON".
//   Paste the 16-char code into EMAIL_PASS in .env.
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

module.exports = transporter;
