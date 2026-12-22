const config = require('../../config');

module.exports = [
    {
        name: 'reload', category: 'utilitaires', admin: true,
        usage: '',
        description: 'Recharge config.js, les commandes et les données en mémoire, sans redémarrer',
        async run(ctx) {
            const { reloadAll } = require('../reload');
            let r;
            try {
                r = reloadAll(ctx.commands);
            } catch (e) {
                throw ctx.error(e.message);
            }
            await ctx.reply([
                '🔄 *Rechargé*',
                '• config.js (admins, mots interdits, groupes, cooldowns, IA, Minecraft…)',
                `• ${r.commands} commandes`,
                '• groupes activés avec /group',
                r.needRestart.length
                    ? `\n⚠️ Modifié mais pris en compte seulement au prochain redémarrage : ${r.needRestart.join(', ')}.`
                    : null,
                config.prefix !== '/' ? `\nPréfixe actuel : ${config.prefix}` : null,
            ].filter(Boolean).join('\n'));
        },
    },
];
