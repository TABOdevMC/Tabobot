const config = require('../../config');
const { getMode, isActiveGroup, setGroupActive } = require('../groups');
const { resolveUserId } = require('../utils');

// Groupe visé : l'identifiant donné en argument, sinon le groupe où la commande est tapée
async function targetGroup(ctx) {
    let id = ctx.args[1];
    if (id) {
        if (/^\d[\d-]*$/.test(id)) id += '@g.us';
        if (!id.endsWith('@g.us')) throw ctx.error('Identifiant de groupe invalide (ex. 120363012345678901@g.us).');
    } else if (ctx.isGroup) {
        id = ctx.chatId;
    } else {
        throw ctx.error(`En privé, précise l'identifiant du groupe : ${config.prefix}group ${ctx.args[0]} <identifiant>\n(${config.prefix}group list pour les voir)`);
    }
    const chat = await ctx.client.getChatById(id).catch(() => null);
    if (!chat?.isGroup) throw ctx.error('Le bot ne fait pas partie de ce groupe.');
    return chat;
}

module.exports = [
    {
        name: 'group', aliases: ['groupe'], category: 'groupes', admin: true,
        allowInactiveGroup: true, // marche aussi dans un groupe où le bot est désactivé
        usage: 'add [id] | delete [id] | list | getId',
        description: 'Active (add) ou désactive (delete) le bot dans un groupe, liste les groupes, ou donne l\'identifiant de la discussion (getId)',
        async run(ctx) {
            const sub = (ctx.args[0] || '').toLowerCase();

            // Identifiant du groupe, ou de la personne en message privé
            if (sub === 'getid') {
                if (ctx.isGroup) {
                    return ctx.reply(`🆔 *${ctx.chat.name}*\n${ctx.chat.id._serialized}\n\nÀ copier dans activeGroups de config.js, ou à utiliser avec ${config.prefix}group add <id>.`);
                }
                // En privé : l'autre personne de la discussion (si le compte du bot écrit, c'est le destinataire)
                const wid = ctx.chatId;
                const number = await resolveUserId(ctx.client, wid);
                const [ids] = await ctx.client.getContactLidAndPhone([wid]).catch(() => [null]);
                return ctx.reply([
                    '🆔 *Identifiant de la discussion privée*',
                    `Numéro : ${number} (à utiliser dans admins ou privateUsers de config.js)`,
                    `Id WhatsApp : ${ids?.pn || `${number}@c.us`}`,
                    ids?.lid ? `Id LID : ${ids.lid}` : null,
                ].filter(Boolean).join('\n'));
            }

            if (sub === 'list') {
                const groups = (await ctx.client.getChats()).filter((c) => c.isGroup)
                    .sort((a, b) => a.name.localeCompare(b.name));
                const lines = groups.map((g) => `${isActiveGroup(g.id._serialized, g.name) ? '✅' : '❌'} ${g.name}\n   ${g.id._serialized}`);
                return ctx.reply(`👥 *Groupes du bot* (mode ${getMode()})\n\n${lines.join('\n') || 'Aucun groupe.'}`);
            }

            if (sub !== 'add' && sub !== 'delete') throw ctx.usage();
            const chat = await targetGroup(ctx);
            const id = chat.id._serialized;
            const active = sub === 'add';

            if (isActiveGroup(id, chat.name) === active) {
                return ctx.reply(`Le bot est déjà ${active ? 'actif' : 'désactivé'} dans *${chat.name}*.`);
            }
            setGroupActive(id, active, chat.name, ctx.sender);
            await ctx.reply(active
                ? `✅ Le bot est maintenant actif dans *${chat.name}*.`
                : `❌ Le bot est désactivé dans *${chat.name}*. Il y ignorera tout, sauf ${config.prefix}group add.`);
        },
    },
];
