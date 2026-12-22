const config = require('../config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = ([min, max]) => Math.floor(min + Math.random() * (max - min));
const digits = (s) => String(s).replace(/\D/g, '');

// Minuscules, sans accents ni ponctuation superflue : sert à comparer les mots interdits
const normalizeText = (s) => String(s)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

// ---------- Identifiants ----------
// La clé d'un utilisateur est toujours son numéro de téléphone (chiffres uniquement).
// WhatsApp utilise souvent des ids "@lid" en groupe : on les convertit en numéro.
const lidToPn = new Map();
const pnToLid = new Map();

async function lookup(client, wid) {
    try {
        const [res] = await client.getContactLidAndPhone([wid]);
        if (res?.pn && res?.lid) {
            lidToPn.set(res.lid, digits(res.pn.split('@')[0]));
            pnToLid.set(digits(res.pn.split('@')[0]), res.lid);
        }
        return res;
    } catch {
        return null;
    }
}

async function resolveUserId(client, wid) {
    if (!wid) return null;
    if (!wid.endsWith('@lid')) return digits(wid.split('@')[0]);
    if (lidToPn.has(wid)) return lidToPn.get(wid);
    const res = await lookup(client, wid);
    return res?.pn ? digits(res.pn.split('@')[0]) : digits(wid.split('@')[0]);
}

// Discussion du message : si le compte du bot écrit, "from" est son propre numéro et la discussion est dans "to"
const chatIdOf = (msg) => (msg.fromMe ? msg.to : msg.from);

async function getSenderId(client, msg) {
    if (msg.fromMe) return digits(client.info.wid.user);
    return resolveUserId(client, msg.author || msg.from);
}

// Renvoie { text: "@xxx", id } pour mentionner quelqu'un dans un message
async function mention(client, userId) {
    let lid = pnToLid.get(userId);
    if (!lid) lid = (await lookup(client, `${userId}@c.us`))?.lid;
    const id = lid || `${userId}@c.us`;
    return { text: `@${id.split('@')[0]}`, id };
}

// Construit un texte avec des mentions : mentions`Bonjour ${userId}` n'est pas pratique,
// donc on remplace les marqueurs {@numéro} par de vraies mentions.
async function withMentions(client, text) {
    const ids = [];
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(/\{@(\d+)\}/g)) {
        const men = await mention(client, m[1]);
        parts.push(text.slice(last, m.index), men.text);
        ids.push(men.id);
        last = m.index + m[0].length;
    }
    parts.push(text.slice(last));
    return { text: parts.join(''), mentions: [...new Set(ids)] };
}

// ---------- Envoi "humain" ----------
// 1. attente 1,5-2,5 s  2. "en train d'écrire" 1-3 s  3. envoi
// ---------- File d'envoi (anti-ban) ----------
// Tous les messages du bot passent par une seule file : un message à la fois,
// et au plus antiBan.maxMessagesPerMinute messages par minute (les autres attendent leur tour).
let sendQueue = Promise.resolve();
const sentTimes = []; // heures d'envoi de la dernière minute
const SEND_TIMEOUT = 5 * 60e3; // un envoi bloqué ne bloque pas la file plus de 5 min

function enqueue(task) {
    const run = sendQueue.then(task, task);
    // La file passe au suivant quand l'envoi est fini (ou après SEND_TIMEOUT)
    sendQueue = Promise.race([run, sleep(SEND_TIMEOUT)]).catch(() => {});
    return run;
}

async function waitRateLimit() {
    const max = Number(config.antiBan?.maxMessagesPerMinute) || 0;
    if (max <= 0) return; // 0 = pas de limite
    for (;;) {
        const now = Date.now();
        while (sentTimes.length && sentTimes[0] <= now - 60e3) sentTimes.shift();
        if (sentTimes.length < max) return;
        await sleep(sentTimes[0] + 60e3 - now + 50);
    }
}

// Nombre de messages en attente dans la file (affiché dans la console si ça s'accumule)
let waiting = 0;

function humanSend(client, chatId, content, options = {}) {
    waiting++;
    if (waiting > 10 && waiting % 10 === 1) console.log(`⏳ ${waiting} messages en attente d'envoi (limite anti-ban).`);
    return enqueue(async () => {
        try {
            await waitRateLimit();
            await sleep(rand(config.humanDelay.wait));
            const chat = await client.getChatById(chatId).catch(() => null);
            if (chat) {
                await chat.sendStateTyping().catch(() => {});
                await sleep(rand(config.humanDelay.typing));
                await chat.clearState().catch(() => {});
            }
            if (typeof content === 'string' && /\{@\d+\}/.test(content)) {
                const res = await withMentions(client, content);
                content = res.text;
                options.mentions = [...(options.mentions || []), ...res.mentions];
            }
            const sent = await client.sendMessage(chatId, content, options);
            sentTimes.push(Date.now());
            return sent;
        } finally {
            waiting--;
        }
    });
}

// ---------- Durées ----------
const UNITS = { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3, j: 86400e3, w: 604800e3, sem: 604800e3 };

function parseDuration(str) {
    const m = /^(\d+)(s|m|h|d|j|w|sem)$/i.exec(String(str || ''));
    return m ? Number(m[1]) * UNITS[m[2].toLowerCase()] : null;
}

function formatDuration(ms) {
    const parts = [];
    for (const [label, size] of [['j', 86400e3], ['h', 3600e3], ['min', 60e3], ['s', 1e3]]) {
        const n = Math.floor(ms / size);
        if (n) { parts.push(`${n}${label}`); ms -= n * size; }
    }
    return parts.slice(0, 2).join(' ') || '0s';
}

const formatDate = (ts) => new Date(ts).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

module.exports = {
    chatIdOf, pendingSends: () => waiting,
    sleep, rand, digits, normalizeText,
    resolveUserId, getSenderId, mention, withMentions, humanSend,
    parseDuration, formatDuration, formatDate,
};
