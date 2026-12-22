const config = require('../config');
const { events, notifs, settings } = require('./db');
const { humanSend, formatDuration, digits } = require('./utils');

// Notifications configurées avec /notif ou le panel :
//   sanctions / reports : à chaque sanction ou signalement (d'un groupe, ou de tous)
//   bot                 : permissions, groupes activés, /bot (reload, enable, disable, stop, restart), /data clearAll, démarrage
//   mc                  : changement de statut ou de joueurs d'un serveur Minecraft

const TYPES = { warn: '⚠️ Avertissement', mute: '🔇 Mute', tempban: '⛔ Exclusion' };

let client = null;
let started = false;
let mcTimer = null;
const groupNames = new Map();

async function groupName(id) {
    if (!id) return 'tous les groupes';
    if (!groupNames.has(id)) {
        const chat = await client?.getChatById(id).catch(() => null);
        if (chat?.name) groupNames.set(id, chat.name);
        else return id;
    }
    return groupNames.get(id);
}

// Qui a fait l'action
function who(by) {
    if (!by) return 'automatique';
    if (by === 'panel') return 'le panel admin';
    if (by === 'bot') return 'le bot (automatique)';
    return `{@${digits(by)}}`;
}

// Envoie un texte à toutes les discussions abonnées (sauf "skipChat")
// force : envoyé même si le bot est désactivé (notifs sur l'état du bot lui-même)
async function deliver(subs, text, skipChat, force = false) {
    if (settings.isDisabled() && !force) return 0;
    const chats = [...new Set(subs.map((s) => s.chat))].filter((c) => c !== skipChat);
    for (const chat of chats) {
        await humanSend(client, chat, text).catch((e) => console.error(`Notif impossible vers ${chat} :`, e.message));
    }
    return chats.length;
}

// ---------- Sanctions ----------
async function onSanction({ action, sanction: s, by }) {
    if (!s) return;
    const subs = notifs.forEvent('sanctions', s.chat);
    if (!subs.length) return;
    const label = `${TYPES[s.type] || s.type} #${s.id}`;
    const group = await groupName(s.chat);
    let text;
    if (action === 'add') {
        text = [
            `🛡️ *Nouvelle sanction* — ${group}`,
            `${label} pour {@${s.user}}`,
            s.expires ? `Durée : ${formatDuration(s.expires - s.created)}` : s.type === 'mute' ? 'Durée : illimitée' : null,
            `Raison : ${s.reason || 'aucune'}`,
            `Par : ${who(by)}`,
        ].filter(Boolean).join('\n');
    } else if (action === 'end') {
        text = `✅ *Sanction levée* — ${group}\n${label} de {@${s.user}}\nPar : ${who(by)}`;
    } else if (action === 'expire') {
        text = `⌛ *Sanction terminée* — ${group}\n${label} de {@${s.user}} est arrivé(e) à son terme.`;
    } else if (action === 'delete') {
        text = `🗑️ *Sanction supprimée* — ${group}\n${label} de {@${s.user}}\nPar : ${who(by)}`;
    }
    // Pas de doublon dans le groupe où la sanction est déjà annoncée
    if (text) await deliver(subs, text, s.chat);
}

// ---------- Signalements ----------
async function onReport({ action, report: r, by }) {
    if (!r) return;
    const subs = notifs.forEvent('reports', r.chat);
    if (!subs.length) return;
    const group = await groupName(r.chat);
    const text = action === 'add'
        ? `🚨 *Nouveau signalement #${r.id}* — ${group}\n{@${r.user}} signalé par {@${r.by}}\nRaison : ${r.reason}`
        : `📁 *Signalement #${r.id} classé* — ${group}\n(contre {@${r.user}})\nPar : ${who(by)}`;
    await deliver(subs, text);
}

// ---------- Bot ----------
async function onBot(e) {
    const subs = notifs.forEvent('bot', null);
    if (!subs.length) return;
    let text;
    switch (e.action) {
        case 'perms':
            text = [
                `🔑 *Permissions modifiées* pour ${e.user === '@default' ? 'tous les membres (par défaut)' : `{@${e.user}}`} — ${e.chat ? await groupName(e.chat) : 'en privé'}`,
                e.added.length ? `➕ ${e.added.join(', ')}` : null,
                e.removed.length ? `➖ ${e.removed.join(', ')}` : null,
                `Par : ${who(e.by)}`,
            ].filter(Boolean).join('\n');
            break;
        case 'group':
            text = `👥 *Bot ${e.active ? 'activé' : 'désactivé'}* dans ${e.name || await groupName(e.group)}\nPar : ${who(e.by)}`;
            break;
        case 'reload':
            text = `🔄 *Config et commandes rechargées* (/bot reload)\nPar : ${who(e.by)}`;
            break;
        case 'clearAll':
            text = `🗑️ *Toutes les données ont été effacées* (/data clearAll)\nPar : ${who(e.by)}`;
            break;
        case 'ready':
            text = `🤖 *Bot démarré* et connecté à WhatsApp.${settings.isDisabled() ? `\n⚠️ Il est désactivé : ${config.prefix}bot enable pour le réactiver.` : ''}`;
            break;
        case 'enable':
            text = `▶️ *Bot réactivé*\nPar : ${who(e.by)}`;
            break;
        case 'disable':
            text = `⏸️ *Bot désactivé* (il ignore tout sauf ${config.prefix}bot)\nPar : ${who(e.by)}`;
            break;
        case 'stop':
            text = `⏹️ *Bot éteint*\nPar : ${who(e.by)}`;
            break;
        case 'restart':
            text = `🔁 *Bot en cours de redémarrage*\nPar : ${who(e.by)}`;
            break;
        default:
            return;
    }
    // Les notifs sur l'état du bot partent même s'il est désactivé
    await deliver(subs, text, null, ['ready', 'enable', 'disable', 'stop', 'restart'].includes(e.action));
}

// ---------- Minecraft ----------
const mcState = new Map(); // serveur -> { online, count, max, players: Set | null }

async function fetchStatus(server) {
    const res = await fetch(`https://api.mcstatus.io/v2/status/java/${encodeURIComponent(server)}`);
    if (!res.ok) throw new Error(`mcstatus.io : ${res.status}`);
    const s = await res.json();
    return {
        online: !!s.online,
        count: s.players?.online ?? 0,
        max: s.players?.max ?? 0,
        players: Array.isArray(s.players?.list) ? new Set(s.players.list.map((p) => p.name_clean)) : null,
    };
}

// Compare avec le dernier état connu et renvoie le texte de la notif (ou null)
function diffStatus(server, before, now) {
    if (!before) return null; // premier passage : on mémorise sans notifier
    if (before.online !== now.online) {
        return now.online
            ? `🟢 *${server}* est de nouveau en ligne (${now.count}/${now.max} joueurs).`
            : `🔴 *${server}* est hors ligne.`;
    }
    if (!now.online) return null;
    if (before.players && now.players) {
        const joined = [...now.players].filter((p) => !before.players.has(p));
        const left = [...before.players].filter((p) => !now.players.has(p));
        if (joined.length || left.length) {
            return [
                `⛏️ *${server}* — ${now.count}/${now.max} joueurs`,
                joined.length ? `➕ ${joined.join(', ')}` : null,
                left.length ? `➖ ${left.join(', ')}` : null,
            ].filter(Boolean).join('\n');
        }
        if (before.count === now.count) return null;
    }
    if (before.count !== now.count) return `⛏️ *${server}* — joueurs : ${before.count} → ${now.count}/${now.max}`;
    return null;
}

async function checkMinecraft() {
    if (settings.isDisabled()) return;
    const servers = notifs.mcServers();
    for (const server of [...mcState.keys()]) if (!servers.includes(server)) mcState.delete(server);
    for (const server of servers) {
        let now;
        try {
            now = await fetchStatus(server);
        } catch {
            continue; // service indisponible : on ne conclut rien
        }
        const text = diffStatus(server, mcState.get(server), now);
        mcState.set(server, now);
        if (text) await deliver(notifs.forEvent('mc', server), text);
    }
}

// ---------- Démarrage ----------
const safe = (fn) => (e) => fn(e).catch((err) => console.error('Erreur de notification :', err));

function startNotify(c) {
    client = c;
    if (!started) {
        started = true;
        events.on('sanction', safe(onSanction));
        events.on('report', safe(onReport));
        events.on('bot', safe(onBot));
        const every = Math.max(30, Number(config.minecraft?.notifIntervalSeconds) || 60) * 1000;
        mcTimer = setInterval(() => checkMinecraft().catch(() => {}), every);
        checkMinecraft().catch(() => {});
    }
    events.emit('bot', { action: 'ready' });
}

function stopNotify() {
    clearInterval(mcTimer);
}

module.exports = { startNotify, stopNotify, checkMinecraft, diffStatus, mcState };
