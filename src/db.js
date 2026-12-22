const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dataDir = process.env.BOT_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'bot.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,           -- numéro de téléphone (chiffres uniquement)
    name TEXT,
    messages INTEGER DEFAULT 0,
    words INTEGER DEFAULT 0,
    medias INTEGER DEFAULT 0,
    stickers INTEGER DEFAULT 0,
    commands INTEGER DEFAULT 0,
    first_seen INTEGER,
    last_seen INTEGER,
    perms TEXT DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS sanctions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    chat TEXT,
    type TEXT NOT NULL,            -- warn | mute | tempban
    reason TEXT,
    by TEXT,
    created INTEGER NOT NULL,
    expires INTEGER,               -- null = permanent
    active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    by TEXT NOT NULL,
    chat TEXT,
    reason TEXT,
    created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trophies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    trophy TEXT NOT NULL,
    by TEXT,
    created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_overrides (
    id TEXT PRIMARY KEY,           -- identifiant du groupe
    active INTEGER NOT NULL,       -- 1 = /group add, 0 = /group delete
    name TEXT,
    by TEXT,
    updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cooldowns (
    user TEXT NOT NULL,
    command TEXT NOT NULL,
    seconds INTEGER NOT NULL,
    PRIMARY KEY (user, command)
);
`);

// Mise à jour des anciennes bases : les trophées sont maintenant liés à un groupe
if (!db.prepare('PRAGMA table_info(trophies)').all().some((c) => c.name === 'chat')) {
    db.exec('ALTER TABLE trophies ADD COLUMN chat TEXT');
}

const now = () => Date.now();

// Filtre optionnel par groupe : chat = undefined → tous les groupes
const inChat = (chat) => (chat === undefined ? ['', []] : [' AND chat = ?', [chat]]);

const users = {
    get: (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id),
    ensure(id, name) {
        db.prepare(`INSERT INTO users (id, name, first_seen, last_seen) VALUES (?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET name = COALESCE(excluded.name, users.name)`)
            .run(id, name || null, now(), now());
        return users.get(id);
    },
    countMessage(id, name, { words = 0, media = false, sticker = false, command = false }) {
        users.ensure(id, name);
        db.prepare(`UPDATE users SET messages = messages + 1, words = words + ?, medias = medias + ?,
                    stickers = stickers + ?, commands = commands + ?, last_seen = ? WHERE id = ?`)
            .run(words, media ? 1 : 0, sticker ? 1 : 0, command ? 1 : 0, now(), id);
    },
    top: (limit) => db.prepare('SELECT * FROM users ORDER BY messages DESC LIMIT ?').all(limit),
    search: (q, limit = 200) => db.prepare('SELECT * FROM users WHERE id LIKE ? OR name LIKE ? ORDER BY messages DESC LIMIT ?')
        .all(`%${q}%`, `%${q}%`, limit),
    totals: () => db.prepare('SELECT COUNT(*) AS users, COALESCE(SUM(messages), 0) AS messages, COALESCE(SUM(commands), 0) AS commands FROM users').get(),
    rank: (id) => db.prepare('SELECT COUNT(*) + 1 AS rank FROM users WHERE messages > (SELECT messages FROM users WHERE id = ?)').get(id)?.rank,
    getPerms: (id) => JSON.parse(users.get(id)?.perms || '[]'),
    setPerms(id, perms) {
        users.ensure(id);
        db.prepare('UPDATE users SET perms = ? WHERE id = ?').run(JSON.stringify(perms), id);
    },
};

const sanctions = {
    add: ({ user, chat, type, reason, by, expires = null }) =>
        Number(db.prepare('INSERT INTO sanctions (user, chat, type, reason, by, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(user, chat, type, reason, by, now(), expires).lastInsertRowid),
    list: (user, chat) => {
        const [sql, args] = inChat(chat);
        return db.prepare(`SELECT * FROM sanctions WHERE user = ?${sql} ORDER BY created DESC`).all(user, ...args);
    },
    get: (id) => db.prepare('SELECT * FROM sanctions WHERE id = ?').get(id),
    delete: (id) => db.prepare('DELETE FROM sanctions WHERE id = ?').run(id).changes > 0,
    findActive: (user, chat, type) =>
        db.prepare('SELECT * FROM sanctions WHERE user = ? AND chat = ? AND type = ? AND active = 1 AND (expires IS NULL OR expires > ?) ORDER BY created DESC')
            .get(user, chat, type, now()),
    deactivate: (user, chat, type) =>
        db.prepare('UPDATE sanctions SET active = 0 WHERE user = ? AND chat = ? AND type = ? AND active = 1').run(user, chat, type).changes,
    expired: () => db.prepare('SELECT * FROM sanctions WHERE active = 1 AND expires IS NOT NULL AND expires <= ?').all(now()),
    deactivateId: (id) => db.prepare('UPDATE sanctions SET active = 0 WHERE id = ?').run(id),
    count: (user, chat) => {
        const [sql, args] = inChat(chat);
        return db.prepare(`SELECT type, COUNT(*) AS n FROM sanctions WHERE user = ?${sql} GROUP BY type`).all(user, ...args);
    },
    all: (limit, activeOnly, chat) => {
        const [sql, args] = inChat(chat);
        return activeOnly
            ? db.prepare(`SELECT * FROM sanctions WHERE active = 1 AND type != 'warn' AND (expires IS NULL OR expires > ?)${sql} ORDER BY created DESC LIMIT ?`).all(now(), ...args, limit)
            : db.prepare(`SELECT * FROM sanctions WHERE 1 = 1${sql} ORDER BY created DESC LIMIT ?`).all(...args, limit);
    },
    activeCount: () => db.prepare('SELECT COUNT(*) AS n FROM sanctions WHERE active = 1 AND type != \'warn\' AND (expires IS NULL OR expires > ?)').get(now()).n,
};

const reports = {
    add: ({ user, by, chat, reason }) =>
        Number(db.prepare('INSERT INTO reports (user, by, chat, reason, created) VALUES (?, ?, ?, ?, ?)').run(user, by, chat, reason, now()).lastInsertRowid),
    list: (limit, user, chat) => {
        const [sql, args] = inChat(chat);
        return user
            ? db.prepare(`SELECT * FROM reports WHERE user = ?${sql} ORDER BY created DESC LIMIT ?`).all(user, ...args, limit)
            : db.prepare(`SELECT * FROM reports WHERE 1 = 1${sql} ORDER BY created DESC LIMIT ?`).all(...args, limit);
    },
    countAgainst: (user, chat) => {
        const [sql, args] = inChat(chat);
        return db.prepare(`SELECT COUNT(*) AS n FROM reports WHERE user = ?${sql}`).get(user, ...args).n;
    },
    delete: (id) => db.prepare('DELETE FROM reports WHERE id = ?').run(id).changes > 0,
    count: () => db.prepare('SELECT COUNT(*) AS n FROM reports').get().n,
};

const trophies = {
    add: (user, trophy, by, chat) => db.prepare('INSERT INTO trophies (user, trophy, by, created, chat) VALUES (?, ?, ?, ?, ?)').run(user, trophy, by, now(), chat || null),
    list: (user, chat) => {
        const [sql, args] = inChat(chat);
        return db.prepare(`SELECT * FROM trophies WHERE user = ?${sql} ORDER BY created`).all(user, ...args);
    },
    delete: (id) => db.prepare('DELETE FROM trophies WHERE id = ?').run(id).changes > 0,
};

const cooldowns = {
    get: (user, command) => db.prepare('SELECT seconds FROM cooldowns WHERE user = ? AND command = ?').get(user, command)?.seconds,
    set: (user, command, seconds) =>
        db.prepare('INSERT INTO cooldowns (user, command, seconds) VALUES (?, ?, ?) ON CONFLICT(user, command) DO UPDATE SET seconds = excluded.seconds')
            .run(user, command, seconds),
    list: (user) => db.prepare('SELECT command, seconds FROM cooldowns WHERE user = ? ORDER BY command').all(user),
    delete: (user, command) => db.prepare('DELETE FROM cooldowns WHERE user = ? AND command = ?').run(user, command).changes > 0,
};

// Groupes activés / désactivés avec /group (gardés par /data clearAll)
const groupOverrides = {
    all: () => db.prepare('SELECT * FROM group_overrides').all(),
    set: (id, active, name, by) =>
        db.prepare(`INSERT INTO group_overrides (id, active, name, by, updated) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET active = excluded.active, name = COALESCE(excluded.name, group_overrides.name), by = excluded.by, updated = excluded.updated`)
            .run(id, active ? 1 : 0, name || null, by || null, now()),
};

// Copie complète de la base dans data/backups/, renvoie le chemin du fichier
function backup() {
    const dir = path.join(dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `bot-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    return file;
}

// Efface toutes les données (membres, stats, sanctions, signalements, trophées).
// Les réglages sont gardés : permissions (/setperms) et cooldowns personnalisés (/cooldown).
// config.js n'est jamais modifié.
function clearAll() {
    const count = (sql) => db.prepare(sql).get().n;
    const counts = {
        users: count('SELECT COUNT(*) AS n FROM users'),
        sanctions: count('SELECT COUNT(*) AS n FROM sanctions'),
        reports: count('SELECT COUNT(*) AS n FROM reports'),
        trophies: count('SELECT COUNT(*) AS n FROM trophies'),
        keptPerms: count("SELECT COUNT(*) AS n FROM users WHERE perms != '[]'"),
        keptCooldowns: count('SELECT COUNT(*) AS n FROM cooldowns'),
    };
    db.exec('BEGIN');
    try {
        db.exec('DELETE FROM sanctions');
        db.exec('DELETE FROM reports');
        db.exec('DELETE FROM trophies');
        // Membres : on supprime ceux sans permission, et on remet à zéro les stats des autres
        db.exec("DELETE FROM users WHERE perms = '[]' OR perms IS NULL");
        db.prepare('UPDATE users SET messages = 0, words = 0, medias = 0, stickers = 0, commands = 0, first_seen = ?, last_seen = ?')
            .run(now(), now());
        db.exec("DELETE FROM sqlite_sequence WHERE name IN ('sanctions', 'reports', 'trophies')"); // les #id repartent de 1
        db.exec('COMMIT');
    } catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    return counts;
}

module.exports = { db, users, sanctions, reports, trophies, cooldowns, groupOverrides, backup, clearAll };
