const nodemailer = require('nodemailer');
const env = require('../config/env');
const { Notification, User } = require('../models');

const transport = env.smtp.host && !env.isTest
  ? nodemailer.createTransport({
    host: env.smtp.host, port: env.smtp.port, secure: env.smtp.port === 465,
    ...(env.smtp.user && { auth: { user: env.smtp.user, pass: env.smtp.pass } }),
  })
  : null;
const testOutbox = [];

/** Email failure is logged and never breaks the business operation. */
async function sendEmail(to, subject, text) {
  if (env.isTest) return void testOutbox.push({ to, subject, text });
  if (!transport) {
    // The text can contain reset links, so it is only printed in development.
    if (env.isProd) console.warn(`SMTP is not configured; email "${subject}" was not sent`);
    else console.log(`\n--- EMAIL to ${to}\n${subject}\n${text}\n---\n`);
    return;
  }
  try {
    await transport.sendMail({ from: env.mailFrom, to, subject, text });
  } catch (err) {
    console.error(`Email "${subject}" failed:`, err.message);
  }
}

/** Creates an in-app notification and emails the customer. */
async function notify(userId, { type, title, message, resourceType, resourceId }) {
  try {
    await Notification.create({ user: userId, type, title, message, resourceType, resourceId });
    const user = await User.findById(userId).select('email');
    if (user) sendEmail(user.email, title, message || title);
  } catch (err) {
    console.error('Notification failed:', err.message);
  }
}

module.exports = { sendEmail, notify, testOutbox };
