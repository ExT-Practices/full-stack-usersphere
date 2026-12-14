import nodemailer from 'nodemailer';

export function getSmtpOptions(env = process.env) {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  let password = env.SMTP_PASSWORD?.trim();

  if (!host || !user || !password) {
    throw new Error('SMTP settings are not configured.');
  }

  if (host.toLowerCase() === 'smtp.gmail.com') {
    password = password.replace(/\s/g, '');
    if (password.length !== 16) {
      throw new Error('Gmail SMTP requires a 16-character Google App Password, not a normal account password.');
    }
  }

  const port = Number(env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_PORT must be a valid port number.');
  }

  return {
    host,
    port,
    secure: env.SMTP_SECURE?.trim() === 'true',
    auth: { user, pass: password }
  };
}

export async function sendResetEmail(email, token, frontendUrl, env = process.env) {
  const link = `${frontendUrl}/?resetToken=${encodeURIComponent(token)}`;
  const mode = env.SMTP_MODE?.trim().toLowerCase() || 'smtp';

  if (mode === 'console') {
    if (env.NODE_ENV !== 'development') {
      throw new Error('Console email capture is only available in development.');
    }

    console.info(`[UserSphere test email]\nTo: ${email}\nSubject: Reset your UserSphere password\nReset link: ${link}`);
    return;
  }

  if (mode !== 'smtp') {
    throw new Error('SMTP_MODE must be either "smtp" or "console".');
  }

  const transporter = nodemailer.createTransport(getSmtpOptions(env));
  const info = await transporter.sendMail({
    from: env.SMTP_FROM?.trim() || env.SMTP_USER.trim(),
    to: email,
    subject: 'Reset your UserSphere password',
    text: `Use this link to reset your password. It expires in 30 minutes: ${link}`,
    html: `<p>Use the link below to reset your password. It expires in 30 minutes.</p><p><a href="${link}">Reset password</a></p>`
  });

  const recipientAccepted = info.accepted.some(
    (recipient) => String(recipient).toLowerCase() === email.toLowerCase()
  );
  if (!recipientAccepted) {
    throw new Error('The SMTP server did not accept the reset email recipient.');
  }
}
