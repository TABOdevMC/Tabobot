const { humanSend, resolveUserId, getSenderId, digits, chatIdOf } = require('./utils');

const groupNames = new Map(); // cache id du groupe -> nom

// Objet passé à chaque commande : message, arguments et petites fonctions utiles
async function createContext(client, msg, commandName, args, commands) {
    const chat = await msg.getChat();
    const chatId = chatIdOf(msg); // discussion où répondre (le groupe, même si c'est le compte du bot qui écrit)
    const sender = await getSenderId(client, msg);
    const contact = await msg.getContact().catch(() => null);

    const ctx = {
        client, msg, chat, chatId, args, commands,
        command: commandName,
        sender,
        senderName: contact?.pushname || contact?.name || sender,
        isGroup: chat.isGroup,

        // Répond en citant le message de la commande (avec les délais "humains")
        reply: (content, options = {}) =>
            humanSend(client, chatId, content, { quotedMessageId: msg.id._serialized, ...options }),
        // Envoie dans la discussion sans citer
        send: (content, options = {}) => humanSend(client, chatId, content, options),
        // Envoie en privé à un utilisateur
        dm: (userId, content, options = {}) => humanSend(client, `${userId}@c.us`, content, options),

        // Auteur (numéro) d'un message
        authorOf: async (m) => (m.fromMe ? digits(client.info.wid.user) : resolveUserId(client, m.author || m.from)),

        // Sanctions, signalements et trophées : ceux du groupe en cours, ou de tous les groupes en privé
        scope: chat.isGroup ? chatId : undefined,
        // Nom d'un groupe à partir de son id (pour les listes en privé)
        async groupName(id) {
            if (!id) return 'sans groupe';
            if (!groupNames.has(id)) groupNames.set(id, (await client.getChatById(id).catch(() => null))?.name || id);
            return groupNames.get(id);
        },

        // throw ctx.usage() : répond avec la syntaxe de la commande
        usage: () => Object.assign(new Error('usage'), { isUsage: true }),
        // throw ctx.error('...') : répond avec un message d'erreur simple
        error: (message) => Object.assign(new Error(message), { isUserError: true }),

        // Message cité (ou null)
        quoted: async () => (msg.hasQuotedMsg ? msg.getQuotedMessage().catch(() => null) : null),

        // Lit l'utilisateur ciblé dans le 1er argument (@mention ou numéro), sinon le message cité.
        // Retire l'argument utilisé de ctx.args. Renvoie le numéro ou null.
        async target({ fallbackToQuoted = true } = {}) {
            const first = ctx.args[0];
            if (first && first.startsWith('@')) {
                const d = digits(first);
                const wid = msg.mentionedIds.find((id) => id.split('@')[0] === d) || msg.mentionedIds[0];
                ctx.args.shift();
                return wid ? resolveUserId(client, wid) : d;
            }
            if (first && /^\+?\d{8,15}$/.test(first)) {
                ctx.args.shift();
                return digits(first);
            }
            if (fallbackToQuoted && msg.hasQuotedMsg) {
                const q = await msg.getQuotedMessage().catch(() => null);
                if (q) return ctx.authorOf(q);
            }
            return null;
        },
    };
    return ctx;
}

module.exports = { createContext };
