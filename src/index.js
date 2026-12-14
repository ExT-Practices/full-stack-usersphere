import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import pool from './db.js';
import { sendResetEmail } from './mailer.js';
import { recordActivity, requireAdmin, requireAuth } from './middleware.js';
import { cleanText, isValidEmail, isValidPassword, normalizeEmail } from './validation.js';

const app = express();
const port = Number(process.env.PORT || 4000);
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
const uploadDirectory = path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'uploads');
fs.mkdirSync(uploadDirectory, { recursive: true });

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be configured with at least 32 characters.');
}

app.use(helmet());
app.use(cors({ origin: frontendUrl }));
app.use(express.json({ limit: '20kb' }));
app.use('/uploads', express.static(uploadDirectory, { fallthrough: false, maxAge: '1d' }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    profileImage: user.profile_image,
    role: user.role
  };
}

function createToken(user) {
  return jwt.sign({ sub: String(user.id), ver: user.token_version }, process.env.JWT_SECRET, { expiresIn: '8h' });
}

function validPhone(phone) {
  return phone === null || phone === '' || /^[+\d().\-\s]{7,30}$/.test(phone);
}

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, uploadDirectory),
  filename: (_req, file, callback) => {
    const extension = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif'
    }[file.mimetype];
    callback(null, `${crypto.randomUUID()}${extension}`);
  }
});
const imageUpload = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      return callback(new Error('Profile image must be a JPEG, PNG, WebP, or GIF file.'));
    }
    callback(null, true);
  }
});

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

async function registerAccount(req, res, next, role) {
  const email = normalizeEmail(req.body?.email);
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const name = cleanText(rawName, 100);
  const password = req.body?.password;
  if (!isValidEmail(email) || !name || rawName.length > 100 || !isValidPassword(password)) {
    return res.status(400).json({ error: 'Enter a valid name and email. Passwords must be 10–72 bytes and include a letter and a number.' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      'INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)',
      [email, name, await bcrypt.hash(password, 12), role]
    );
    await connection.execute('INSERT INTO account_settings (user_id) VALUES (?)', [result.insertId]);
    await connection.execute(
      'INSERT INTO user_activities (user_id, activity_type, details, ip_address) VALUES (?, ?, ?, ?)',
      [result.insertId, 'account_created', 'Account created', req.ip]
    );
    await connection.commit();
    const [users] = await pool.execute('SELECT * FROM users WHERE id = ?', [result.insertId]);
    res.status(201).json({ user: publicUser(users[0]), token: createToken(users[0]) });
  } catch (error) {
    if (connection) await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'An account with this email already exists.' });
    next(error);
  } finally {
    connection?.release();
  }
}

app.post('/api/auth/register', authLimiter, (req, res, next) => registerAccount(req, res, next, 'user'));

app.post('/api/auth/owner/register', authLimiter, (req, res, next) => {
  const expectedCode = process.env.OWNER_REGISTRATION_CODE;
  const providedCode = req.body?.setupCode;
  if (!expectedCode) return res.status(503).json({ error: 'Owner registration is not configured on the server.' });
  if (typeof providedCode !== 'string' || Buffer.byteLength(providedCode) !== Buffer.byteLength(expectedCode)
    || !crypto.timingSafeEqual(Buffer.from(providedCode), Buffer.from(expectedCode))) {
    return res.status(403).json({ error: 'The owner setup code is invalid.' });
  }
  return registerAccount(req, res, next, 'admin');
});

app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  if (typeof password !== 'string' || password.length > 128) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  try {
    const [rows] = await pool.execute('SELECT * FROM users WHERE email = ?', [email]);
    const user = rows[0];
    if (!user || !user.account_active || !(await bcrypt.compare(password || '', user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    await recordActivity(user.id, 'login', 'Signed in', req.ip);
    res.json({ user: publicUser(user), token: createToken(user) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/forgot-password', authLimiter, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  try {
    const [rows] = await pool.execute('SELECT id, email FROM users WHERE email = ? AND account_active = TRUE', [email]);
    if (rows[0]) {
      const token = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await pool.execute('DELETE FROM password_reset_tokens WHERE user_id = ?', [rows[0].id]);
      await pool.execute(
        'INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 MINUTE))',
        [tokenHash, rows[0].id]
      );
      try {
        await sendResetEmail(rows[0].email, token, frontendUrl);
      } catch (mailError) {
        console.error('Password reset email could not be sent:', {
          message: mailError.message,
          code: mailError.code,
          responseCode: mailError.responseCode,
          command: mailError.command
        });
        await pool.execute('DELETE FROM password_reset_tokens WHERE token_hash = ?', [tokenHash]);
        return res.status(502).json({ error: 'Password reset email could not be sent. Please try again later.' });
      }
    }
    res.status(202).json({ message: 'If an active account exists for that email, a password reset link will be sent.' });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/reset-password', authLimiter, async (req, res, next) => {
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !isValidPassword(password)) {
    return res.status(400).json({ error: 'The reset link or new password is invalid.' });
  }
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const [tokens] = await connection.execute(
      'SELECT user_id FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP() FOR UPDATE',
      [tokenHash]
    );
    if (!tokens[0]) {
      await connection.rollback();
      return res.status(400).json({ error: 'This password reset link is invalid or has expired.' });
    }
    const userId = tokens[0].user_id;
    await connection.execute('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [
      await bcrypt.hash(password, 12), userId
    ]);
    await connection.execute('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE user_id = ?', [userId]);
    await connection.execute(
      'INSERT INTO user_activities (user_id, activity_type, details, ip_address) VALUES (?, ?, ?, ?)',
      [userId, 'password_reset', 'Password reset', req.ip]
    );
    await connection.commit();
    res.json({ message: 'Password updated. Please sign in with your new password.' });
  } catch (error) {
    if (connection) await connection.rollback();
    next(error);
  } finally {
    connection?.release();
  }
});

app.get('/api/auth/me', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM users WHERE id = ?', [req.user.id]);
    res.json({ user: publicUser(rows[0]) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/logout', requireAuth, async (req, res, next) => {
  try {
    await recordActivity(req.user.id, 'logout', 'Signed out', req.ip);
    res.json({ message: 'Signed out.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/profile', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM users WHERE id = ?', [req.user.id]);
    res.json({ user: publicUser(rows[0]) });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/profile', requireAuth, async (req, res, next) => {
  const name = cleanText(req.body?.name, 100);
  const phone = cleanText(req.body?.phone, 30) || null;
  if (!name || !validPhone(phone)) return res.status(400).json({ error: 'Enter a valid name and phone number.' });
  try {
    await pool.execute('UPDATE users SET name = ?, phone = ? WHERE id = ?', [name, phone, req.user.id]);
    await recordActivity(req.user.id, 'profile_updated', 'Updated profile details', req.ip);
    const [rows] = await pool.execute('SELECT * FROM users WHERE id = ?', [req.user.id]);
    res.json({ user: publicUser(rows[0]) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/profile/image', requireAuth, imageUpload.single('image'), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: 'Choose an image to upload.' });
  try {
    const profileImage = `/uploads/${req.file.filename}`;
    await pool.execute('UPDATE users SET profile_image = ? WHERE id = ?', [profileImage, req.user.id]);
    await recordActivity(req.user.id, 'profile_image_updated', 'Updated profile image', req.ip);
    res.json({ profileImage });
  } catch (error) {
    next(error);
  }
});

app.get('/api/notifications', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, title, body, is_read AS isRead, created_at AS createdAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      [req.user.id]
    );
    res.json({ notifications: rows });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/notifications/:id/read', requireAuth, async (req, res, next) => {
  try {
    const [result] = await pool.execute('UPDATE notifications SET is_read = TRUE WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ message: 'Notification marked as read.' });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/notifications/:id', requireAuth, async (req, res, next) => {
  try {
    const [result] = await pool.execute('DELETE FROM notifications WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ message: 'Notification deleted.' });
  } catch (error) {
    next(error);
  }
});

app.post('/api/support', requireAuth, async (req, res, next) => {
  const rawSubject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
  const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const subject = cleanText(rawSubject, 160);
  const message = cleanText(rawMessage, 5000);
  if (subject.length < 3 || message.length < 10 || rawSubject.length > 160 || rawMessage.length > 5000) {
    return res.status(400).json({ error: 'Subject must be 3–160 characters and message 10–5000 characters.' });
  }
  try {
    const [result] = await pool.execute('INSERT INTO support_requests (user_id, subject, message) VALUES (?, ?, ?)', [req.user.id, subject, message]);
    await recordActivity(req.user.id, 'support_request_created', 'Submitted a support request', req.ip);
    res.status(201).json({ id: result.insertId, subject, message, status: 'open' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/support', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, subject, message, status, admin_notes AS adminNotes, created_at AS createdAt, updated_at AS updatedAt FROM support_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      [req.user.id]
    );
    res.json({ requests: rows });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/support', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT s.id, s.user_id AS userId, u.email, s.subject, s.message, s.status,
       s.admin_notes AS adminNotes, s.created_at AS createdAt
       FROM support_requests s JOIN users u ON u.id = s.user_id ORDER BY s.created_at DESC LIMIT 500`
    );
    res.json({ requests: rows });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/support/:id', requireAuth, requireAdmin, async (req, res, next) => {
  const status = req.body?.status;
  const adminNotes = req.body?.adminNotes === undefined ? null : cleanText(req.body.adminNotes, 1000);
  if (!['open', 'in_progress', 'resolved'].includes(status)) return res.status(400).json({ error: 'Invalid support status.' });
  try {
    const [result] = await pool.execute(
      'UPDATE support_requests SET status = ?, admin_notes = COALESCE(?, admin_notes) WHERE id = ?',
      [status, adminNotes, req.params.id]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Support request not found.' });
    res.json({ message: 'Support request updated.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/activities', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, activity_type AS type, details, created_at AS createdAt FROM user_activities WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      [req.user.id]
    );
    res.json({ activities: rows });
  } catch (error) {
    next(error);
  }
});

app.get('/api/settings', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT email_notifications AS emailNotifications, marketing_emails AS marketingEmails FROM account_settings WHERE user_id = ?',
      [req.user.id]
    );
    res.json({ settings: rows[0] });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/settings', requireAuth, async (req, res, next) => {
  const { emailNotifications, marketingEmails } = req.body || {};
  if (typeof emailNotifications !== 'boolean' || typeof marketingEmails !== 'boolean') {
    return res.status(400).json({ error: 'Both notification preferences must be true or false.' });
  }
  try {
    await pool.execute(
      'UPDATE account_settings SET email_notifications = ?, marketing_emails = ? WHERE user_id = ?',
      [emailNotifications, marketingEmails, req.user.id]
    );
    await recordActivity(req.user.id, 'settings_updated', 'Updated account preferences', req.ip);
    res.json({ settings: { emailNotifications, marketingEmails } });
  } catch (error) {
    next(error);
  }
});

app.post('/api/account/deactivate', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!(await bcrypt.compare(req.body?.password || '', rows[0].password_hash))) {
      return res.status(401).json({ error: 'Password confirmation failed.' });
    }
    await recordActivity(req.user.id, 'account_deactivated', 'Deactivated account', req.ip);
    await pool.execute('UPDATE users SET account_active = FALSE, token_version = token_version + 1 WHERE id = ?', [req.user.id]);
    res.json({ message: 'Account deactivated.' });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/account', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!(await bcrypt.compare(req.body?.password || '', rows[0].password_hash))) {
      return res.status(401).json({ error: 'Password confirmation failed.' });
    }
    await pool.execute('DELETE FROM users WHERE id = ?', [req.user.id]);
    res.json({ message: 'Account and associated data deleted.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/dashboard', requireAuth, async (req, res, next) => {
  try {
    const [users] = await pool.execute(
      'SELECT id, email, name, phone, profile_image AS profileImage, role, created_at AS createdAt FROM users WHERE id = ?',
      [req.user.id]
    );
    const [[activitySummary]] = await pool.execute(
      'SELECT COUNT(*) AS totalActivities FROM user_activities WHERE user_id = ?',
      [req.user.id]
    );
    const [[notificationSummary]] = await pool.execute(
      'SELECT COUNT(*) AS unreadNotifications FROM notifications WHERE user_id = ? AND is_read = FALSE',
      [req.user.id]
    );
    const [notifications] = await pool.execute(
      'SELECT id, title, body, is_read AS isRead, created_at AS createdAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 5',
      [req.user.id]
    );
    const [supportRequests] = await pool.execute(
      'SELECT id, subject, status, created_at AS createdAt FROM support_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 5',
      [req.user.id]
    );
    const [activities] = await pool.execute(
      'SELECT id, activity_type AS type, details, created_at AS createdAt FROM user_activities WHERE user_id = ? ORDER BY created_at DESC LIMIT 5',
      [req.user.id]
    );
    res.json({ user: users[0], activitySummary, notificationSummary, notifications, supportRequests, activities });
  } catch (error) {
    next(error);
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }));

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'Profile image must be 3 MB or smaller.' : 'Invalid profile image upload.'
    });
  }
  if (err.message?.startsWith('Profile image must be')) return res.status(400).json({ error: err.message });
  console.error('API error:', err);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

const server = app.listen(port, () => console.log(`UserSphere API listening on port ${port}`));

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);