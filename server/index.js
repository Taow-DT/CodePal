const express = require('express');
const path = require('path');
const config = require('./config.json');
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.get('/api/llm-status', (req, res) => {
  const l = require('./bridge').resolveLlm();
  res.json({ ready: !!l.api_key, model: l.model, base_url: l.base_url, source: l.source, keyMasked: l.api_key ? l.api_key.slice(0, 6) + '***' + l.api_key.slice(-4) : '' });
});
app.get('/api/netinfo', (req, res) => {
  const net = require('./netbase');
  const d = net.detectLanIp();
  res.json({ baseUrl: net.getBase(), lanIp: d.ip, iface: d.iface, candidates: d.candidates, port: net.port() });
});
app.use('/api/asr', require('./routes/asr'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api', require('./routes/chat'));
app.use('/v1', require('./routes/chat'));
app.get('/confirm.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'confirm.html')));
app.get('/m.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'm.html')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'chat.html')));
app.get('/chat.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'chat.html')));
app.get('/health', (req, res) => res.json({ ok: true, devMode: config.devMode, ts: Date.now() }));
const PORT = process.env.PORT || config.port || 3000;
const netlib = require('./netbase');
app.listen(PORT, config.host || '0.0.0.0', () => {
  const d = netlib.detectLanIp();
  console.log(`[CodePal Auth] http://0.0.0.0:${PORT} devMode=${config.devMode}`);
  console.log(`[CodePal Auth] 网卡 ${d.iface || '未知'} / ${d.ip}`);
});

// 手机入口额外开一个 80 端口：微信内置浏览器对 http://IP:3000 这类非常规端口比较敏感
const MPORT = netlib.mobilePort();
if (MPORT && MPORT !== Number(PORT)) {
  const http = require('http');
  const mobileServer = http.createServer(app);
  mobileServer.on('error', e => {
    netlib.setMobileReady(false);
    console.log(`[CodePal Auth] 手机入口 ${MPORT} 端口不可用(${e.code})，二维码回退到 ${PORT} 端口`);
  });
  mobileServer.listen(MPORT, config.host || '0.0.0.0', () => {
    netlib.setMobileReady(true);
    console.log(`[CodePal Auth] 手机入口 http://${netlib.detectLanIp().ip}${MPORT === 80 ? '' : ':' + MPORT}/`);
  });
}

// 语音识别：后台延迟预热，第一次点麦克风就不用等模型加载
if (config.asr && config.asr.warmup !== false) {
  const timer = setTimeout(() => require('./asr').warmup(), 8000);
  if (timer.unref) timer.unref();
}
