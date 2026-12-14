const express = require('express');
const https = require('https');
const http = require('http');
const store = require('../store');
const { authRequired } = require('../auth');
const { resolveLlm } = require('../bridge');
const router = express.Router();
router.use(authRequired);

function callLlm(messages, stream, onDelta) {
  return new Promise((resolve, reject) => {
    const cfg = resolveLlm();
    if (!cfg.api_key) return reject(new Error('未找到 DeepSeek Key：请在原 CodePal 填 llm.api_key 或在 server/config.json 的 codepalConfigPath 填原配置路径'));
    let u; try { u = new URL('/chat/completions', cfg.base_url.replace(/\/$/, '') + '/'); } catch (e) { return reject(new Error('base_url 错误')); }
    const body = JSON.stringify({ model: cfg.model, messages, stream, temperature: 0.7 });
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.api_key, 'Content-Length': Buffer.byteLength(body) } }, res => {
      let buf = '';
      res.setEncoding('utf8');
      if (stream) {
        let full = '';
        res.on('data', chunk => { buf += chunk; let i; while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const p = line.slice(5).trim(); if (p === '[DONE]') continue;
          try { const j = JSON.parse(p); const d = j.choices?.[0]?.delta?.content || ''; if (d) { full += d; onDelta && onDelta(d); } } catch (e) {}
        } });
        res.on('end', () => resolve(full));
      } else {
        res.on('data', c => buf += c);
        res.on('end', () => { try { const j = JSON.parse(buf); if (j.error) return reject(new Error(j.error.message)); resolve(j.choices?.[0]?.message?.content || ''); } catch (e) { reject(new Error('解析失败')); } });
      }
    });
    req.on('error', reject); req.write(body); req.end();
  });
}

// 手机网页版对话
router.post('/chat', async (req, res) => {
  const { sessionId, messages } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'messages 不能为空' });
  let sid = sessionId;
  if (!sid || !store.getSession(sid) || store.getSession(sid).userId !== req.user.id) sid = store.createSession(req.user.id).id;
  const last = [...messages].reverse().find(m => m.role === 'user');
  const history = store.getMessages(sid).map(m => ({ role: m.role, content: m.content }));
  const all = [{ role: 'system', content: '你是一个有帮助的 AI 助手，用中文简洁回答。' }].concat(history, messages);
  store.appendMessage(sid, { role: 'user', content: (last && last.content) || '' });
  let reply;
  try { reply = await callLlm(all, false); } catch (e) { reply = '【调用失败】' + e.message; }
  store.appendMessage(sid, { role: 'assistant', content: reply });
  res.json({ sessionId: sid, reply });
});

router.get('/sessions', (req, res) => res.json({ sessions: store.listSessions(req.user.id) }));
router.get('/sessions/:id/messages', (req, res) => {
  const s = store.getSession(req.params.id);
  if (!s || s.userId !== req.user.id) return res.status(404).json({ error: '会话不存在' });
  res.json({ messages: store.getMessages(req.params.id) });
});

// OpenAI 兼容流式（桌面端原程序/网页版）
router.post('/chat/completions', async (req, res) => {
  const { messages, stream } = req.body || {};
  if (!Array.isArray(messages)) return res.status(400).json({ error: 'messages 必须是数组' });
  if (!stream) {
    try { const reply = await callLlm(messages, false); res.json({ id: 'chatcmpl-' + Date.now(), object: 'chat.completion', created: Math.floor(Date.now() / 1000), choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }] }); }
    catch (e) { res.status(500).json({ error: e.message }); }
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('Cache-Control', 'no-cache');
  try {
    const id = 'chatcmpl-' + Date.now(), created = Math.floor(Date.now() / 1000), model = resolveLlm().model;
    await callLlm(messages, true, d => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { content: d }, finish_reason: null }] })}\n\n`));
    res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.write('data: [DONE]\n\n'); res.end();
  } catch (e) { res.write(`data: ${JSON.stringify({ error: e.message })}\n\n`); res.end(); }
});

module.exports = router;
