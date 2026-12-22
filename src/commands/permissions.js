const { users } = require('../db');
const { isOwner } = require('../perms');

const category = 'permissions';

// Permissions valides : "*", les catégories qui ont des commandes admin, et les commandes admin
function validPerms(commands) {
    const admin = commands.filter((c) => c.admin && !c.ownerOnly);
    return [...new Set(['*', ...admin.map((c) => c.category), ...admin.map((c) => c.name)])];
}

module.exports = [
    {
        name: 'perms', category, admin: true,
        usage: '<user>',
        description: 'Liste les permissions d\'un utilisateur',
        async run(ctx) {
            const user = (await ctx.target()) || ctx.sender;
            if (isOwner(user)) return ctx.reply(`🔑 {@${user}} est admin du bot : il a toutes les permissions.`);
            const perms = users.getPerms(user);
            await ctx.reply(perms.length
                ? `🔑 Permissions de {@${user}} : ${perms.join(', ')}`
                : `{@${user}} n'a aucune permission (commandes publiques uniquement).`);
        },
    },
    {
        name: 'setperms', category, admin: true,
        usage: '<user> <+perm | -perm | perm>   (perm : nom de commande, catégorie ou *)',
        description: 'Ajoute (+), retire (-) ou bascule une permission',
        async run(ctx) {
            const user = await ctx.target();
            const raw = ctx.args[0];
            if (!user || !raw) throw ctx.usage();

            const valid = validPerms(ctx.commands);
            const mode = raw[0] === '+' || raw[0] === '-' ? raw[0] : null;
            const perm = (mode ? raw.slice(1) : raw).toLowerCase();
            if (!valid.includes(perm)) {
                throw ctx.error(`Permission inconnue : ${perm}\nValides : ${valid.join(', ')}`);
            }
            if (isOwner(user)) throw ctx.error('Cet utilisateur est admin dans config.js : ses permissions ne se modifient pas ici.');

            const perms = new Set(users.getPerms(user));
            const add = mode ? mode === '+' : !perms.has(perm);
            add ? perms.add(perm) : perms.delete(perm);
            users.setPerms(user, [...perms]);
            await ctx.reply(`🔑 Permission « ${perm} » ${add ? 'ajoutée à' : 'retirée de'} {@${user}}.\nPermissions : ${[...perms].join(', ') || 'aucune'}`);
        },
    },
];
