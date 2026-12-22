const config = require('../../config');
const { notifs } = require('../db');
const { mcState } = require('../notify');

const LABELS = {
    mc: '⛏️ Serveur Minecraft',
    sanctions: '🛡️ Sanctions',
    reports: '🚨 Signalements',
    bot: '🤖 Bot (perms, groupes, état du bot…)',
};

// Groupe donné en argument : identifiant, nom exact du groupe, ou "all" / "tous" (= null)
async function parseGroup(ctx, arg) {
    if (!arg) return ctx.isGroup ? ctx.chatId : null; // par défaut : ce groupe, ou tous en privé
    if (['all', 'tous', '*'].includes(arg.toLowerCase())) return null;
    if (/^\d[\d-]*(@g\.us)?$/.test(arg)) return arg.endsWith('@g.us') ? arg : `${arg}@g.us`;
    const name = arg.toLowerCase();
    const chats = await ctx.client.getChats().catch(() => []);
    const grps = chats.filter((c) => c.isGroup);
    // Nom exact, sinon un seul groupe dont le nom contient le texte
    let group = grps.find((c) => (c.name || '').toLowerCase() === name);
    if (!group) {
        const matches = grps.filter((c) => (c.name || '').toLowerCase().includes(name));
        if (matches.length > 1) throw ctx.error(`Plusieurs groupes correspondent à « ${arg} » : ${matches.map((c) => c.name).join(', ')}. Sois plus précis.`);
        [group] = matches;
    }
    if (!group) throw ctx.error(`Groupe « ${arg} » introuvable. Donne son identifiant (${config.prefix}group list) ou « all ».`);
    return group.id._serialized;
}

async function describe(ctx, n) {
    if (n.type === 'mc') return `${LABELS.mc} : ${n.target}`;
    if (n.type === 'bot') return LABELS.bot;
    return `${LABELS[n.type]} : ${n.target ? await ctx.groupName(n.target) : 'tous les groupes'}`;
}

module.exports = [
    {
        name: 'notif', aliases: ['notifs'], category: 'notifs', admin: true,
        allowInactiveGroup: true, // ex. un groupe du staff où le bot est désactivé
        usage: 'mc <serveur> | sanctions [groupe|all] | reports [groupe|all] | bot | list | delete <id>',
        description: 'Reçoit des notifications dans cette discussion (statut Minecraft, sanctions, signalements, changements du bot)',
        async run(ctx) {
            const type = (ctx.args[0] || '').toLowerCase();
            const arg = ctx.args.slice(1).join(' ').trim();

            if (!type || type === 'list') {
                const list = notifs.list(ctx.chatId);
                if (!list.length) return ctx.reply(`🔕 Aucune notification dans cette discussion.\nExemple : ${config.prefix}notif sanctions`);
                const lines = [];
                for (const n of list) lines.push(`#${n.id} ${await describe(ctx, n)}`);
                return ctx.reply(`🔔 *Notifications de cette discussion* (${list.length})\n\n${lines.join('\n')}\n\nPour en retirer une : ${config.prefix}notif delete <id>`);
            }

            if (['delete', 'del', 'remove', 'off'].includes(type)) {
                const id = Number(arg.replace('#', ''));
                if (!id) throw ctx.usage();
                const n = notifs.get(id);
                if (!n || n.chat !== ctx.chatId) throw ctx.error(`Aucune notification #${id} dans cette discussion (${config.prefix}notif list).`);
                notifs.delete(id);
                return ctx.reply(`🔕 Notification #${id} retirée (${await describe(ctx, n)}).`);
            }

            let target = null;
            if (type === 'mc') {
                target = (arg || config.minecraft.defaultServer || '').toLowerCase();
                if (!/^[a-z0-9.\-:]+$/.test(target)) throw ctx.usage();
            } else if (type === 'sanctions' || type === 'reports') {
                target = await parseGroup(ctx, arg);
            } else if (type !== 'bot') {
                throw ctx.usage();
            }

            const { id, created } = notifs.add(ctx.chatId, type, target, ctx.sender);
            if (type === 'mc') mcState.delete(target); // le prochain passage mémorise l'état actuel
            const desc = await describe(ctx, { type, target });
            await ctx.reply(created
                ? `🔔 Notification #${id} activée dans cette discussion\n${desc}${type === 'mc' ? `\n(vérifié toutes les ${Math.max(30, Number(config.minecraft.notifIntervalSeconds) || 60)} s)` : ''}`
                : `Cette notification existe déjà (#${id}) : ${desc}`);
        },
    },
];
