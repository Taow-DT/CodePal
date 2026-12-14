// 供 启动.bat 调用：探测登录服务是否就绪，输出 200 或 0
const http = require('http');
const req = http.get('http://127.0.0.1:3000/health', (res) => {
  console.log(res.statusCode === 200 ? 200 : 0);
  res.resume();
  process.exit(0);
});
req.on('error', () => { console.log(0); process.exit(0); });
req.setTimeout(1500, () => { try { req.destroy(); } catch (e) {} console.log(0); process.exit(0); });
