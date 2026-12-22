const { BufferJSON } = require('baileys');
const { db } = require('../db');

// Historique local des messages : Baileys ne sait pas relire les anciens messages d'une discussion.
// Sert à /clear, /export, aux messages cités et aux renvois demandés par WhatsApp.
// On garde les MAX_PER_CHAT derniers messages de chaque discussion.
const MAX_PER_CHAT = 3000;

db.exec(`CREATE TABLE IF NOT EXISTS wa_messages (
    chat TEXT NOT NULL,
    id TEXT NOT NULL,
    from_me INTEGER NOT NULL,
    ts INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (chat, id)
)`);
db.exec('CREATE INDEX IF NOT EXISTS wa_messages_chat_ts ON wa_messages (chat, ts)');

const insert = db.prepare(`INSERT INTO wa_messages (chat, id, from_me, ts, data) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(chat, id) DO UPDATE SET data = excluded.data`);
const byId = db.prepare('SELECT data FROM wa_messages WHERE id = ? ORDER BY ts DESC LIMIT 1');
const byChatId = db.prepare('SELECT data FROM wa_messages WHERE chat = ? AND id = ?');
const lastOf = db.prepare('SELECT data FROM wa_messages WHERE chat = ? ORDER BY ts DESC, rowid DESC LIMIT ?');
const prune = db.prepare(`DELETE FROM wa_messages WHERE chat = ? AND rowid NOT IN
    (SELECT rowid FROM wa_messages WHERE chat = ? ORDER BY ts DESC, rowid DESC LIMIT ${MAX_PER_CHAT})`);

const parse = (row) => (row ? JSON.parse(row.data, BufferJSON.reviver) : null);
const toNumber = (t) => (typeof t === 'object' && t !== null ? Number(t.low ?? t.toString()) : Number(t || 0));

let inserts = 0;
const touched = new Set();

function save(chat, waMsg) {
    if (!waMsg?.key?.id || !waMsg.message) return;
    insert.run(chat, waMsg.key.id, waMsg.key.fromMe ? 1 : 0, toNumber(waMsg.messageTimestamp) || Math.floor(Date.now() / 1000),
        JSON.stringify(waMsg, BufferJSON.replacer));
    touched.add(chat);
    // Nettoyage de temps en temps
    if (++inserts % 500 === 0) {
        for (const c of touched) prune.run(c, c);
        touched.clear();
    }
}

module.exports = {
    save,
    get: (id, chat) => parse(chat ? byChatId.get(chat, id) : byId.get(id)),
    // Derniers messages d'une discussion, du plus ancien au plus récent
    last: (chat, limit) => lastOf.all(chat, limit).map(parse).reverse(),
    toNumber,
};
