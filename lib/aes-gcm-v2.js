const crypto = require('node:crypto');

const VERSION = 2;
const ALGORITHM = 'aes-256-gcm';

function isEnvelopeV2(envelope) {
  return envelope?.version === VERSION && envelope.algorithm === ALGORITHM;
}

function encryptEnvelope(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    version: VERSION,
    algorithm: ALGORITHM,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: body.toString('base64'),
  };
}

function decryptEnvelope(envelope, key) {
  if (!isEnvelopeV2(envelope)) throw new Error('Unsupported encrypted envelope format.');
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(envelope.iv, 'base64'),
    { authTagLength: 16 }
  );
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.data, 'base64')),
    decipher.final(),
  ]);
}

module.exports = { decryptEnvelope, encryptEnvelope, isEnvelopeV2 };
