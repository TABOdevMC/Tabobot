const config = require('../../config');
const { settings, events } = require('../db');
const { formatDuration } = require('../utils');
const state = require('../state');

const pendingStop = new Map(); // utilisateur -> fin du délai de confirmation de /bot stop

module.exports = [
    {
        name: 'bot', category: 'utilitaires', admin: true,
        allowInactiveGroup: true, // marche aussi dans un groupe désactivé (et quand le bot est désactivé)
        usage: 'enable | disable | stop | reload | restart   (sans action : état du bot)',
        description: 'Active, désactive, éteint, recharge ou redémarre le bot',
        async run(ctx) {
            const action = (ctx.args[0] || '').toLowerCase();
            const disabled = settings.isDisabled();

            switch (action) {
                case '':
                case 'status':
                    return ctx.reply([
                        `🤖 *État du bot* : ${disabled ? '⏸️ désactivé' : '▶️ actif'}`,
                        state.readyAt ? `Connecté depuis ${formatDuration(Date.now() - state.readyAt)}` : null,
                        `${ctx.commands.length} commandes chargées`,
                        '',
                        `Actions : ${config.prefix}bot enable | disable | stop | reload | restart`,
                    ].filter((l) => l !== null).join('\n'));

                case 'enable':
                    if (!disabled) return ctx.reply('Le bot est déjà actif.');
                    settings.set('disabled', false);
                    events.emit('bot', { action: 'enable', by: ctx.sender });
                    return ctx.reply('▶️ Bot réactivé : il répond de nouveau aux commandes et modère les groupes.');

                case 'disable':
                    if (disabled) return ctx.reply(`Le bot est déjà désactivé (${config.prefix}bot enable pour le réactiver).`);
                    await ctx.reply(`⏸️ Bot désactivé : il reste connecté mais ignore tout (commandes, modération, notifs), sauf ${config.prefix}bot.\nPour le réactiver : ${config.prefix}bot enable`);
                    settings.set('disabled', true);
                    events.emit('bot', { action: 'disable', by: ctx.sender });
                    return;

                case 'reload': {
                    const { reloadAll } = require('../reload');
                    let r;
                    try {
                        r = reloadAll(ctx.commands);
                    } catch (e) {
                        throw ctx.error(e.message);
                    }
                    events.emit('bot', { action: 'reload', by: ctx.sender });
                    return ctx.reply([
                        '🔄 *Rechargé*',
                        '• config.js (admins, mots interdits, groupes, cooldowns, IA, Minecraft…)',
                        `• ${r.commands} commandes`,
                        '• groupes activés avec /group',
                        r.needRestart.length
                            ? `\n⚠️ Modifié mais pris en compte seulement au prochain redémarrage (${config.prefix}bot restart) : ${r.needRestart.join(', ')}.`
                            : null,
                        r.cooldownProblems?.length ? `\n⚠️ config.js, cooldowns : ${r.cooldownProblems.join(' · ')}.` : null,
                        config.prefix !== '/' ? `\nPréfixe actuel : ${config.prefix}` : null,
                    ].filter(Boolean).join('\n'));
                }

                case 'restart':
                    await ctx.reply('🔁 Redémarrage du bot… Il sera de retour dans environ une minute.');
                    return require('../lifecycle').shutdown(ctx.client, 'restart', ctx.sender);

                case 'stop': {
                    // Confirmation obligatoire : une fois éteint, il faut relancer start.bat sur le PC
                    if ((ctx.args[1] || '').toLowerCase() !== 'confirm') {
                        pendingStop.set(ctx.sender, Date.now() + 60_000);
                        return ctx.reply(`⚠️ Le bot va s'éteindre complètement : il faudra relancer start.bat sur le PC pour le rallumer.\nConfirme dans la minute avec : ${config.prefix}bot stop confirm`);
                    }
                    const until = pendingStop.get(ctx.sender);
                    pendingStop.delete(ctx.sender);
                    if (!until || until < Date.now()) throw ctx.error(`Aucune demande en attente (ou délai dépassé). Tape d'abord ${config.prefix}bot stop.`);
                    await ctx.reply('⏹️ Arrêt du bot. À bientôt !');
                    return require('../lifecycle').shutdown(ctx.client, 'stop', ctx.sender);
                }

                default:
                    throw ctx.usage();
            }
        },
    },
];
