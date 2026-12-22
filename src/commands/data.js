const path = require('path');
const config = require('../../config');
const { backup, clearAll } = require('../db');

const CONFIRM_MS = 60_000;
const pending = new Map(); // numéro -> expiration de la demande de confirmation

module.exports = [
    {
        name: 'data', category: 'utilitaires', admin: true, ownerOnly: true,
        usage: 'clearAll',
        description: 'Efface toutes les données du bot (stats, sanctions, signalements, trophées). Les réglages sont gardés.',
        async run(ctx) {
            const [sub, confirm] = ctx.args.map((a) => a.toLowerCase());
            if (sub !== 'clearall') throw ctx.usage();

            if (confirm !== 'confirm') {
                pending.set(ctx.sender, Date.now() + CONFIRM_MS);
                return ctx.reply([
                    '⚠️ *Effacement de toutes les données*',
                    '',
                    'Seront effacés : membres et statistiques, sanctions (mutes et exclusions en cours compris), signalements, trophées.',
                    'Seront gardés : config.js, les permissions (/setperms), les cooldowns personnalisés (/cooldown) et la session WhatsApp.',
                    'Une sauvegarde est faite avant l\'effacement.',
                    '',
                    `Pour confirmer, tape *${config.prefix}data clearAll confirm* dans les 60 secondes.`,
                ].join('\n'));
            }

            const expires = pending.get(ctx.sender);
            pending.delete(ctx.sender);
            if (!expires || expires < Date.now()) {
                throw ctx.error(`Aucune demande en attente (ou délai dépassé). Tape d'abord ${config.prefix}data clearAll.`);
            }

            const file = backup();
            const c = clearAll();
            require('../db').events.emit('bot', { action: 'clearAll', by: ctx.sender });
            await ctx.reply([
                '🗑️ *Données effacées*',
                '',
                `Membres : ${c.users} · Sanctions : ${c.sanctions} · Signalements : ${c.reports} · Trophées : ${c.trophies}`,
                `Gardés : permissions de ${c.keptPerms} membre(s), ${c.keptCooldowns} cooldown(s) personnalisé(s).`,
                '',
                `💾 Sauvegarde : data/backups/${path.basename(file)}`,
            ].join('\n'));
        },
    },
];
