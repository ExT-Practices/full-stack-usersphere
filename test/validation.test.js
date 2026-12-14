import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, isValidEmail, isValidPassword, normalizeEmail } from '../src/validation.js';
import { getSmtpOptions, sendResetEmail } from '../src/mailer.js';

test('email normalization trims and lowercases addresses', () => {
  assert.equal(normalizeEmail('  Person@Example.com '), 'person@example.com');
  assert.equal(isValidEmail(normalizeEmail('Person@example.com')), true);
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(isValidEmail(null), false);
  assert.equal(isValidEmail(`${'a'.repeat(250)}@x.co`), false);
});

test('password policy requires length, letters, and digits', () => {
  assert.equal(isValidPassword('correct horse7'), true);
  assert.equal(isValidPassword('short7'), false);
  assert.equal(isValidPassword('allletterswithoutdigits'), false);
  assert.equal(isValidPassword('1234567890'), false);
  assert.equal(isValidPassword(`${'a'.repeat(72)}1`), false);
  assert.equal(isValidPassword(`${'😀'.repeat(19)}a1`), false);
});

test('cleanText trims and enforces the requested storage limit', () => {
  assert.equal(cleanText('  hello  ', 10), 'hello');
  assert.equal(cleanText('0123456789', 4), '0123');
  assert.equal(cleanText(null, 10), '');
  assert.equal(cleanText('hello', -1), '');
});

test('Gmail SMTP requires an App Password and removes display spaces', () => {
  assert.throws(
    () => getSmtpOptions({ SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'sender@example.com', SMTP_PASSWORD: 'normal-password' }),
    /16-character Google App Password/
  );

  const options = getSmtpOptions({
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: '587',
    SMTP_SECURE: 'false',
    SMTP_USER: ' sender@example.com ',
    SMTP_PASSWORD: 'abcd efgh ijkl mnop'
  });
  assert.equal(options.auth.pass, 'abcdefghijklmnop');
  assert.equal(options.auth.user, 'sender@example.com');
});

test('console email mode previews reset links without SMTP credentials in development', async () => {
  const originalInfo = console.info;
  let preview = '';
  console.info = (message) => { preview = message; };

  try {
    await sendResetEmail('test@example.invalid', 'a'.repeat(64), 'http://localhost:5173', {
      NODE_ENV: 'development',
      SMTP_MODE: 'console'
    });
  } finally {
    console.info = originalInfo;
  }

  assert.match(preview, /To: test@example\.invalid/);
  assert.match(preview, /resetToken=a{64}/);
});

test('console email mode is rejected outside development', async () => {
  await assert.rejects(
    sendResetEmail('test@example.invalid', 'a'.repeat(64), 'http://localhost:5173', {
      NODE_ENV: 'production',
      SMTP_MODE: 'console'
    }),
    /only available in development/
  );
});
