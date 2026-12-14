const fs = require('fs');
const path = require('path');
const DATA = path.join(__dirname, 'data', 'db.json');
const EMPTY = { users: {}, sessions: {}, messages: {}, tickets: {}, counters: { user: 0, session: 0 } };
let db;
try { db = JSON.parse(fs.readFileSync(DATA, 'utf8')); for (const k in EMPTY) if (!(k in db)) db[k] = EMPTY[k]; }
catch (e) { db = JSON.parse(JSON.stringify(EMPTY)); }
let t = null;
function save() { if (t) return; t = setTimeout(() => { t = null; try { fs.writeFileSync(DATA, JSON.stringify(db, null, 2)); } catch (e) {} }, 120); }
const uid = p => p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

function getOrCreateUser(openid, profile = {}) {
  for (const [id, u] of Object.entries(db.users)) if (u.openid === openid) return u;
  const id = 'u_' + (++db.counters.user);
  db.users[id] = { id, openid, nickname: profile.nickname || '微信用户', avatar: '', createdAt: Date.now() };
  save(); return db.users[id];
}
function getUser(id) { return db.users[id] || null; }
function createSession(userId) { const id = uid('s'); db.sessions[id] = { id, userId, title: '新对话', createdAt: Date.now(), updatedAt: Date.now() }; save(); return db.sessions[id]; }
function listSessions(userId) { return Object.values(db.sessions).filter(s => s.userId === userId).sort((a, b) => b.updatedAt - a.updatedAt); }
function getSession(id) { return db.sessions[id] || null; }
function getMessages(id) { return (db.messages[id] || []).slice(); }
function appendMessage(id, msg) { (db.messages[id] = db.messages[id] || []).push(Object.assign({ id: uid('m'), createdAt: Date.now() }, msg)); save(); }
function createTicket() { const id = uid('t'); db.tickets[id] = { id, status: 'pending', createdAt: Date.now() }; save(); return db.tickets[id]; }
function getTicket(id) { return db.tickets[id] || null; }
function confirmTicket(id, userId, token) { if (!db.tickets[id]) return null; Object.assign(db.tickets[id], { status: 'confirmed', userId, token, confirmedAt: Date.now() }); save(); return db.tickets[id]; }

module.exports = { getOrCreateUser, getUser, createSession, listSessions, getSession, getMessages, appendMessage, createTicket, getTicket, confirmTicket };
