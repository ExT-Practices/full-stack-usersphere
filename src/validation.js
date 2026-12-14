export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function isValidPassword(password) {
  return typeof password === 'string' &&
    password.length >= 10 &&
    Buffer.byteLength(password, 'utf8') <= 72 &&
    /[A-Za-z]/.test(password) &&
    /\d/.test(password);
}

export function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  if (!Number.isInteger(maxLength) || maxLength < 0) return '';
  return value.trim().slice(0, maxLength);
}