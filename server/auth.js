const crypto = require('crypto');
const config = require('./config.json');
const SECRET = config.jwtSecret || 'codepal-local-secret';
const b64 = b => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

function signToken(userId) {
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64(JSON.stringify({ sub: userId, exp: Date.now() + 30 * 86400000 }));
  const d = h + '.' + p;
  return d + '.' + b64(crypto.createHmac('sha256', SECRET).update(d).digest());
}
function verifyToken(token) {
  try {
    const parts = (token || '').split('.');
    if (parts.length !== 3) return null;
    const d = parts[0] + '.' + parts[1];
    if (b64(crypto.createHmac('sha256', SECRET).update(d).digest()) !== parts[2]) return null;
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    return p.exp < Date.now() ? null : p.sub;
  } catch (e) { return null; }
}
function authRequired(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() || req.query.token || '';
  const userId = verifyToken(token);
  const user = userId && require('./store').getUser(userId);
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  req.user = user; req.token = token; next();
}
module.exports = { signToken, verifyToken, authRequired };
