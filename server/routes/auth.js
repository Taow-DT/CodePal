const express = require('express');
const https = require('https');
const config = require('../config.json');
const store = require('../store');
const { signToken, verifyToken } = require('../auth');
const { getBase } = require('../netbase');
const router = express.Router();

function code2session(code) {
  return new Promise((resolve, reject) => {
    const { appId, appSecret } = config.wechat || {};
    if (!appId || !appSecret) return reject(new Error('未配置 appId/appSecret'));
    const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${appId}&secret=${appSecret}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
    https.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => {
      try { const j = JSON.parse(d); if (j.errcode) return reject(new Error(j.errmsg || '微信错误 ' + j.errcode)); resolve(j); }
      catch (e) { reject(e); }
    }); }).on('error', reject);
  });
}

router.post('/wxlogin', async (req, res) => {
  try {
    if (!req.body.code) return res.status(400).json({ error: '缺少 code' });
    const { openid } = await code2session(req.body.code);
    const u = store.getOrCreateUser(openid, req.body);
    res.json({ token: signToken(u.id), user: { id: u.id, nickname: u.nickname }, mode: 'wx' });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.post('/devlogin', (req, res) => {
  if (!config.devMode) return res.status(403).json({ error: '开发模式未开启' });
  const nickname = req.body.nickname || '体验用户';
  const u = store.getOrCreateUser('dev_' + nickname, { nickname });
  res.json({ token: signToken(u.id), user: { id: u.id, nickname: u.nickname }, mode: 'dev' });
});

router.post('/ticket', (req, res) => {
  const t = store.createTicket();
  const base = getBase();
  res.json({ ticket: t.id, qrUrl: `${base}/m.html?ticket=${encodeURIComponent(t.id)}`, baseUrl: base, expiresIn: 300 });
});

router.get('/qrcode', async (req, res) => {
  const id = req.query.ticket;
  if (!id) return res.status(400).json({ error: '缺少 ticket' });
  const base = getBase();
  try {
    const QRCode = require('qrcode');
    const dataUrl = await QRCode.toDataURL(`${base}/m.html?ticket=${encodeURIComponent(id)}`, { width: 260, margin: 1 });
    res.json({ dataUrl, url: `${base}/m.html?ticket=${encodeURIComponent(id)}` });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/ticket/:id', (req, res) => {
  const t = store.getTicket(req.params.id);
  if (!t) return res.status(404).json({ error: '票据不存在' });
  if (t.status === 'confirmed') {
    const u = store.getUser(t.userId);
    return res.json({ status: 'confirmed', token: t.token, user: u ? { id: u.id, nickname: u.nickname } : null });
  }
  res.json({ status: t.status });
});

router.post('/confirm', (req, res) => {
  const userId = verifyToken(req.body.token);
  const t = store.getTicket(req.body.ticket);
  if (!t) return res.status(404).json({ error: '票据不存在' });
  if (!userId) return res.status(401).json({ error: '请先登录' });
  store.confirmTicket(req.body.ticket, userId, req.body.token);
  const u = store.getUser(userId);
  res.json({ ok: true, nickname: u ? u.nickname : '' });
});

module.exports = router;
