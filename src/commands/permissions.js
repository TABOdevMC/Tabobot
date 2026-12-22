const { users, DEFAULT_PERMS } = require('../db');
const { isOwner, permsOf } = require('../perms');
const config = require('../../config');

const category = 'permissions';

// Permissions valides : "*", les catégories qui ont des commandes admin, et les commandes admin
function validPerms(commands) {
    const admin = commands.filter((c) => c.admin && !c.ownerOnly);
    return [...new Set(['*', ...admin.map((c) => c.category), ...admin.map((c) => c.name)])];
}

const list = (perms) => (perms.length ? perms.join(', ') : 'aucune');

// Qui est visé : "default" (permissions par défaut du groupe) ou un utilisateur
async function who(ctx, { fallbackToSender = false } = {}) {
    if ((ctx.args[0] || '').toLowerCase() === 'default') {
        ctx.args.shift();
        if (!ctx.scope) throw ctx.error('Les permissions par défaut se règlent dans un groupe (elles s\'appliquent à tous ses membres).');
        return DEFAULT_PERMS;
    }
    return (await ctx.target()) || (fallbackToSender ? ctx.sender : null);
}

module.exports = [
    {
        name: 'perms', category, admin: true,
        usage: '[user | default]',
        description: 'Permissions d\'un utilisateur dans ce groupe (ou en privé), ou permissions par défaut du groupe',
        async run(ctx) {
            const user = await who(ctx, { fallbackToSender: true });

            if (user === DEFAULT_PERMS) {
                return ctx.reply(`🔑 *Permissions par défaut de ce groupe* (tous les membres) : ${list(users.getPerms(DEFAULT_PERMS, ctx.scope))}`);
            }
            if (isOwner(user)) return ctx.reply(`🔑 {@${user}} est admin du bot : il a toutes les permissions, partout.`);

            if (ctx.scope) {
                return ctx.reply([
                    `🔑 *Permissions de {@${user}} dans ce groupe*`,
                    `• Les siennes : ${list(users.getPerms(user, ctx.scope))}`,
                    `• Par défaut du groupe : ${list(users.getPerms(DEFAULT_PERMS, ctx.scope))}`,
                    `• Au total : ${list(permsOf(user, ctx.scope))}`,
                ].join('\n'));
            }

            // En privé : permissions en privé, puis celles de chaque groupe
            const lines = [`🔑 *Permissions de {@${user}}*`, `• En privé : ${list(users.getPerms(user))}`];
            for (const g of users.permsByGroup(user)) lines.push(`• ${await ctx.groupName(g.chat)} : ${list(g.perms)}`);
            await ctx.reply(lines.join('\n'));
        },
    },
    {
        name: 'setperms', category, admin: true,
        usage: '<user | default> <+perm | -perm | perm>   (perm : nom de commande, catégorie ou *)',
        description: 'Ajoute (+), retire (-) ou bascule une permission : dans ce groupe, ou en privé si la commande est tapée en privé. « default » = tous les membres du groupe',
        async run(ctx) {
            const user = await who(ctx);
            const raw = ctx.args[0];
            if (!user || !raw) throw ctx.usage();

            const valid = validPerms(ctx.commands);
            const mode = raw[0] === '+' || raw[0] === '-' ? raw[0] : null;
            const perm = (mode ? raw.slice(1) : raw).toLowerCase();
            if (!valid.includes(perm)) {
                throw ctx.error(`Permission inconnue : ${perm}\nValides : ${valid.join(', ')}`);
            }
            if (isOwner(user)) throw ctx.error('Cet utilisateur est admin dans config.js : il a déjà toutes les permissions.');

            const perms = new Set(users.getPerms(user, ctx.scope));
            const add = mode ? mode === '+' : !perms.has(perm);
            add ? perms.add(perm) : perms.delete(perm);
            users.setPerms(user, [...perms], ctx.sender, ctx.scope);

            const where = ctx.scope ? 'dans ce groupe' : 'en privé';
            const whom = user === DEFAULT_PERMS ? 'tous les membres (par défaut)' : `{@${user}}`;
            await ctx.reply([
                `🔑 Permission « ${perm} » ${add ? 'donnée à' : 'retirée à'} ${whom} ${where}.`,
                `Permissions : ${list([...perms])}`,
                user === DEFAULT_PERMS ? `\n${config.prefix}help affiche maintenant ces commandes sans 🔒 dans ce groupe.` : null,
            ].filter(Boolean).join('\n'));
        },
    },
];
