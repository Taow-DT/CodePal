// 语音输入接口：接收浏览器解码好的 16k 单声道 WAV，返回识别文字
const express = require('express');
const fs = require('fs');
const asr = require('../asr');

const router = express.Router();

router.get('/status', (req, res) => res.json(asr.status()));

router.post('/', async (req, res) => {
  const body = req.body || {};
  let file = '';
  try {
    file = asr.saveAudio(body.audio, body.ext || '.wav');
    const text = await asr.transcribe(file, body.timeout);
    res.json({ ok: true, text: text || '' });
  } catch (e) {
    res.status(503).json({ ok: false, error: e.message || '识别失败' });
  } finally {
    try { if (file) fs.unlinkSync(file); } catch (err) { /* 交给识别进程清理 */ }
  }
});

module.exports = router;
