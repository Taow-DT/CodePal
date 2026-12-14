// 复用原 CodePal 的 DeepSeek Key：读它的 config.json
const fs = require('fs');
const path = require('path');
const os = require('os');
const LOCAL = path.join(__dirname, 'config.json');
function norm(p) {
  const s = String(p || '');
  const m = s.match(/^\/([a-zA-Z])\/(.*)$/);
  if (m) return m[1].toUpperCase() + ':\\' + m[2].replace(/\//g, '\\');
  // 相对路径按「server 的上一层目录」（即 exe / config.json 所在目录）解析，避免依赖启动时的 cwd
  if (s && !path.isAbsolute(s)) return path.resolve(__dirname, '..', s);
  return s;
}
function read(p) { try { return JSON.parse(fs.readFileSync(norm(p), 'utf8')); } catch (e) { return null; } }
function resolveLlm() {
  const local = read(LOCAL) || {};
  // 依次找可用的 Key 配置：
  //   1) server/config.json 里显式指定的 codepalConfigPath
  //   2) 上一层目录的 config.json（便携版解压后就是它）
  //   3) 环境变量 CODEPAL_CONFIG
  const candidates = [];
  if (local.codepalConfigPath) candidates.push({ p: local.codepalConfigPath, from: '原 CodePal 配置' });
  candidates.push({ p: path.join(__dirname, '..', 'config.json'), from: '程序目录 config.json' });
  if (process.env.CODEPAL_CONFIG) candidates.push({ p: process.env.CODEPAL_CONFIG, from: '环境变量配置' });
  for (const c of candidates) {
    const cfg = read(c.p);
    if (cfg && cfg.llm && cfg.llm.api_key) return Object.assign({}, cfg.llm, { source: c.from });
  }
  return { base_url: 'https://api.deepseek.com/v1', api_key: local.deepseek?.api_key || '', model: local.deepseek?.model || 'deepseek-chat', source: '本地配置' };
}
module.exports = { resolveLlm };
