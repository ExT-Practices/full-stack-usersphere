import jwt from 'jsonwebtoken';
import pool from './db.js';

export async function requireAuth(req, res, next) {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Authentication required.' });

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const [rows] = await pool.execute(
      'SELECT id, email, name, role, account_active, token_version FROM users WHERE id = ?',
      [payload.sub]
    );
    const user = rows[0];
    if (!user || !user.account_active || user.token_version !== payload.ver) {
      return res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.' });
    }
    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
    }
    next(error);
  }
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Administrator access required.' });
  next();
}

export async function recordActivity(userId, type, details, ipAddress = null) {
  await pool.execute(
    'INSERT INTO user_activities (user_id, activity_type, details, ip_address) VALUES (?, ?, ?, ?)',
    [userId, type, details, ipAddress]
  );
}