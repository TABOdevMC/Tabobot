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

db.exec(`CREATE TABLE IF NOT EXISTS notifs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat TEXT NOT NULL,     -- discussion qui reçoit les notifs
    type TEXT NOT NULL,     -- mc | sanctions | reports | bot
    target TEXT,            -- serveur (mc), groupe surveillé (sanctions/reports) ou NULL
    by TEXT,
    created INTEGER NOT NULL
)`);

db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)');

// Permissions par groupe (user = '@default' : permissions par défaut de tous les membres du groupe)
// Les permissions en privé restent dans users.perms.
db.exec(`CREATE TABLE IF NOT EXISTS group_perms (
    chat TEXT NOT NULL,
    user TEXT NOT NULL,
    perms TEXT NOT NULL,
    PRIMARY KEY (chat, user)
)`);
const DEFAULT_PERMS = '@default';

// Réglages gardés entre deux démarrages (ex. bot désactivé avec /bot disable)
const settings = {
    get: (key) => {
        const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
        return row ? JSON.parse(row.value) : undefined;
    },
    set: (key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, JSON.stringify(value)),
    isDisabled: () => settings.get('disabled') === true,
};

// Événements (sanctions, signalements, changements du bot) : écoutés par src/notify.js
const events = new (require('events'))();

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
    // Permissions : chat = id d'un groupe → permissions dans ce groupe ; sans chat → permissions en privé.
    // id = DEFAULT_PERMS ('@default') avec un groupe → permissions par défaut de tous les membres du groupe.
    getPerms(id, chat) {
        if (!chat) return JSON.parse(users.get(id)?.perms || '[]');
        return JSON.parse(db.prepare('SELECT perms FROM group_perms WHERE chat = ? AND user = ?').get(chat, id)?.perms || '[]');
    },
    setPerms(id, perms, by = null, chat = undefined) {
        const before = users.getPerms(id, chat);
        if (!chat) {
            users.ensure(id);
            db.prepare('UPDATE users SET perms = ? WHERE id = ?').run(JSON.stringify(perms), id);
        } else if (perms.length) {
            db.prepare('INSERT INTO group_perms (chat, user, perms) VALUES (?, ?, ?) ON CONFLICT(chat, user) DO UPDATE SET perms = excluded.perms')
                .run(chat, id, JSON.stringify(perms));
        } else {
            db.prepare('DELETE FROM group_perms WHERE chat = ? AND user = ?').run(chat, id);
        }
        const added = perms.filter((p) => !before.includes(p));
        const removed = before.filter((p) => !perms.includes(p));
        if (added.length || removed.length) events.emit('bot', { action: 'perms', user: id, chat, added, removed, by });
    },
    // Toutes les permissions d'un groupe : [{ user, perms }]
    groupPerms: (chat) => db.prepare('SELECT user, perms FROM group_perms WHERE chat = ? ORDER BY user').all(chat)
        .map((r) => ({ user: r.user, perms: JSON.parse(r.perms) })),
    // Groupes où un membre a des permissions : [{ chat, perms }]
    permsByGroup: (id) => db.prepare('SELECT chat, perms FROM group_perms WHERE user = ?').all(id)
        .map((r) => ({ chat: r.chat, perms: JSON.parse(r.perms) })),
};

const sanctions = {
    add({ user, chat, type, reason, by, expires = null }) {
        const id = Number(db.prepare('INSERT INTO sanctions (user, chat, type, reason, by, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(user, chat, type, reason, by, now(), expires).lastInsertRowid);
        events.emit('sanction', { action: 'add', sanction: sanctions.get(id), by });
        return id;
    },
    list: (user, chat) => {
        const [sql, args] = inChat(chat);
        return db.prepare(`SELECT * FROM sanctions WHERE user = ?${sql} ORDER BY created DESC`).all(user, ...args);
    },
    get: (id) => db.prepare('SELECT * FROM sanctions WHERE id = ?').get(id),
    delete(id, by = null) {
        const s = sanctions.get(id);
        const ok = db.prepare('DELETE FROM sanctions WHERE id = ?').run(id).changes > 0;
        if (ok) events.emit('sanction', { action: 'delete', sanction: s, by });
        return ok;
    },
    findActive: (user, chat, type) =>
        db.prepare('SELECT * FROM sanctions WHERE user = ? AND chat = ? AND type = ? AND active = 1 AND (expires IS NULL OR expires > ?) ORDER BY created DESC')
            .get(user, chat, type, now()),
    // notify = false : pas de notification (ex. un mute remplacé par un nouveau mute)
    deactivate(user, chat, type, by = null, notify = true) {
        const rows = db.prepare('SELECT * FROM sanctions WHERE user = ? AND chat = ? AND type = ? AND active = 1').all(user, chat, type);
        db.prepare('UPDATE sanctions SET active = 0 WHERE user = ? AND chat = ? AND type = ? AND active = 1').run(user, chat, type);
        if (notify) for (const s of rows) events.emit('sanction', { action: 'end', sanction: s, by });
        return rows.length;
    },
    expired: () => db.prepare('SELECT * FROM sanctions WHERE active = 1 AND expires IS NOT NULL AND expires <= ?').all(now()),
    deactivateId(id, by = null) {
        const s = sanctions.get(id);
        db.prepare('UPDATE sanctions SET active = 0 WHERE id = ?').run(id);
        if (s?.active) events.emit('sanction', { action: by ? 'end' : 'expire', sanction: s, by });
    },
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
    add({ user, by, chat, reason }) {
        const id = Number(db.prepare('INSERT INTO reports (user, by, chat, reason, created) VALUES (?, ?, ?, ?, ?)').run(user, by, chat, reason, now()).lastInsertRowid);
        events.emit('report', { action: 'add', report: reports.get(id), by });
        return id;
    },
    get: (id) => db.prepare('SELECT * FROM reports WHERE id = ?').get(id),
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
    delete(id, by = null) {
        const r = reports.get(id);
        const ok = db.prepare('DELETE FROM reports WHERE id = ?').run(id).changes > 0;
        if (ok) events.emit('report', { action: 'delete', report: r, by });
        return ok;
    },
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
    set(id, active, name, by) {
        db.prepare(`INSERT INTO group_overrides (id, active, name, by, updated) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET active = excluded.active, name = COALESCE(excluded.name, group_overrides.name), by = excluded.by, updated = excluded.updated`)
            .run(id, active ? 1 : 0, name || null, by || null, now());
        events.emit('bot', { action: 'group', group: id, name, active, by });
    },
};

// Abonnements aux notifications : une discussion (chat) reçoit les notifs d'un type
//   mc        : target = adresse du serveur Minecraft
//   sanctions : target = id du groupe surveillé, ou NULL = tous les groupes
//   reports   : pareil
//   bot       : target = NULL
const notifs = {
    add(chat, type, target, by) {
        const exists = db.prepare('SELECT id FROM notifs WHERE chat = ? AND type = ? AND target IS ?').get(chat, type, target || null);
        if (exists) return { id: exists.id, created: false };
        const id = Number(db.prepare('INSERT INTO notifs (chat, type, target, by, created) VALUES (?, ?, ?, ?, ?)')
            .run(chat, type, target || null, by || null, now()).lastInsertRowid);
        return { id, created: true };
    },
    get: (id) => db.prepare('SELECT * FROM notifs WHERE id = ?').get(id),
    list: (chat) => (chat
        ? db.prepare('SELECT * FROM notifs WHERE chat = ? ORDER BY id').all(chat)
        : db.prepare('SELECT * FROM notifs ORDER BY id').all()),
    // Abonnements concernés par un événement (target NULL = tous)
    forEvent: (type, target) => db.prepare('SELECT * FROM notifs WHERE type = ? AND (target IS NULL OR target = ?)').all(type, target ?? ''),
    mcServers: () => db.prepare('SELECT DISTINCT target FROM notifs WHERE type = \'mc\'').all().map((r) => r.target),
    delete: (id) => db.prepare('DELETE FROM notifs WHERE id = ?').run(id).changes > 0,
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

module.exports = { db, events, settings, DEFAULT_PERMS, users, sanctions, reports, trophies, cooldowns, groupOverrides, notifs, backup, clearAll };
