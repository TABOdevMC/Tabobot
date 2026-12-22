const config = require('../config');
const { sanctions } = require('./db');
const { humanSend, normalizeText } = require('./utils');

let forbidden = [];
// Relit les mots interdits de config.js (au démarrage et avec /bot reload)
function reloadForbidden() {
    forbidden = (config.forbiddenWords || []).map(normalizeText).filter(Boolean);
}
reloadForbidden();

// Renvoie le mot/la phrase interdite trouvée dans le texte, ou null
function findForbidden(text) {
    const t = ` ${normalizeText(text).replace(/[^\p{L}\p{N} ]/gu, ' ')} `;
    return forbidden.find((w) => t.includes(` ${w} `) || (w.includes(' ') && t.includes(w))) || null;
}

async function warn(client, chatId, user, reason, by) {
    const id = sanctions.add({ user, chat: chatId, type: 'warn', reason, by });
    const total = sanctions.list(user, chatId).filter((s) => s.type === 'warn').length;
    await humanSend(client, chatId,
        `⚠️ {@${user}} a reçu un avertissement (#${id}).\nRaison : ${reason}\nTotal dans ce groupe : ${total} avertissement(s).`);
    return id;
}

// Le bot doit être admin du groupe pour supprimer les messages des autres
async function deleteForEveryone(msg) {
    try {
        await msg.delete(true);
        return true;
    } catch {
        return false;
    }
}

// Envoie le lien d'invitation du groupe en privé (anti-ban : plus sûr qu'un ajout direct)
async function sendInvite(chat, user) {
    let code;
    try {
        code = await chat.getInviteCode();
    } catch (e) {
        return `Impossible d'obtenir le lien d'invitation (le bot doit être admin du groupe) : ${e.message}`;
    }
    await humanSend(chat.client, `${user}@c.us`,
        `👋 Tu peux revenir dans le groupe *${chat.name || 'du bot'}* avec ce lien :\nhttps://chat.whatsapp.com/${code}`);
    return 'Le lien d\'invitation lui a été envoyé en privé.';
}

// Réajoute quelqu'un au groupe : lien d'invitation en privé par défaut,
// ajout direct seulement si antiBan.directAdd est à true dans config.js
async function readd(chat, user) {
    if (!config.antiBan?.directAdd) return sendInvite(chat, user);
    const res = await chat.addParticipants([`${user}@c.us`], { autoSendInviteV4: true });
    if (typeof res === 'string') return `Impossible de le réajouter : ${res}`;
    const r = Object.values(res || {})[0];
    if (r?.code === 200) return 'Il a été réajouté au groupe.';
    if (r?.isInviteV4Sent) return 'Une invitation lui a été envoyée.';
    return `Impossible de le réajouter (${r?.message || 'erreur inconnue'}).`;
}

module.exports = { findForbidden, reloadForbidden, warn, deleteForEveryone, readd, sendInvite };
