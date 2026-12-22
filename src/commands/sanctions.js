const config = require('../../config');
const { sanctions, reports } = require('../db');
const { isOwner } = require('../perms');
const { parseDuration, formatDuration, formatDate, sleep, resolveUserId } = require('../utils');
const { warn, readd } = require('../moderation');

const category = 'sanctions';
const TYPES = { warn: '⚠️ Avertissement', mute: '🔇 Mute', tempban: '⛔ Exclusion' };

function formatSanction(s) {
    const status = s.type === 'warn' ? ''
        : s.active && (!s.expires || s.expires > Date.now())
            ? (s.expires ? ` (actif, fin dans ${formatDuration(s.expires - Date.now())})` : ' (actif, permanent)')
            : ' (terminé)';
    return `#${s.id} ${TYPES[s.type] || s.type} — ${formatDate(s.created)}${status}\n   ${s.reason || 'Sans raison'}`;
}

// En groupe : liste simple. En privé (tous les groupes) : on indique le groupe de chaque ligne.
async function formatList(ctx, list, format) {
    const lines = [];
    for (const item of list) {
        lines.push(ctx.scope ? format(item) : `${format(item)}\n   👥 ${await ctx.groupName(item.chat)}`);
    }
    return lines.join('\n');
}

const where = (ctx) => (ctx.scope ? 'dans ce groupe' : 'dans tous les groupes');

// Vérifie qu'on ne sanctionne pas un admin de la config
function checkTarget(ctx, user) {
    if (!user) throw ctx.usage();
    if (isOwner(user)) throw ctx.error('Impossible de sanctionner un admin du bot.');
}

module.exports = [
    {
        name: 'warn', category, admin: true, groupOnly: true,
        usage: '<user> <raison>',
        description: 'Envoie un avertissement',
        async run(ctx) {
            const user = await ctx.target();
            checkTarget(ctx, user);
            const reason = ctx.args.join(' ');
            if (!reason) throw ctx.usage();
            await warn(ctx.client, ctx.chatId, user, reason, ctx.sender);
        },
    },
    {
        name: 'tempban', category, admin: true, groupOnly: true,
        usage: '<user> <durée> <raison>   (durée : 30m, 2h, 3d, 1w...)',
        description: 'Exclut temporairement du groupe',
        async run(ctx) {
            const user = await ctx.target();
            checkTarget(ctx, user);
            const duration = parseDuration(ctx.args.shift());
            const reason = ctx.args.join(' ');
            if (!duration || !reason) throw ctx.usage();

            try {
                await ctx.chat.removeParticipants([`${user}@c.us`]);
            } catch (e) {
                throw ctx.error(`Impossible de l'exclure (le bot doit être admin du groupe) : ${e.message}`);
            }
            const id = sanctions.add({ user, chat: ctx.chatId, type: 'tempban', reason, by: ctx.sender, expires: Date.now() + duration });
            await ctx.send(`⛔ {@${user}} est exclu du groupe pour ${formatDuration(duration)} (#${id}).\nRaison : ${reason}`);
        },
    },
    {
        name: 'unban', category, admin: true, groupOnly: true,
        usage: '<user>',
        description: 'Débannit l\'utilisateur',
        async run(ctx) {
            const user = await ctx.target();
            if (!user) throw ctx.usage();
            const n = sanctions.deactivate(user, ctx.chatId, 'tempban', ctx.sender);
            const result = await readd(ctx.chat, user).catch((e) => `Impossible de le réajouter : ${e.message}`);
            await ctx.reply(`✅ {@${user}} est débanni${n ? '' : ' (il n\'avait pas d\'exclusion active)'}.\n${result}`);
        },
    },
    {
        name: 'mute', category, admin: true, groupOnly: true,
        usage: '<user> [durée] <raison>',
        description: 'Mute l\'utilisateur (ses messages sont supprimés)',
        async run(ctx) {
            const user = await ctx.target();
            checkTarget(ctx, user);
            const duration = parseDuration(ctx.args[0]);
            if (duration) ctx.args.shift();
            const reason = ctx.args.join(' ');
            if (!reason) throw ctx.usage();

            sanctions.deactivate(user, ctx.chatId, 'mute', ctx.sender, false); // remplacé par le nouveau mute
            const id = sanctions.add({ user, chat: ctx.chatId, type: 'mute', reason, by: ctx.sender, expires: duration ? Date.now() + duration : null });
            await ctx.send(`🔇 {@${user}} est mute ${duration ? `pour ${formatDuration(duration)}` : 'sans limite de durée'} (#${id}).\nRaison : ${reason}`);
        },
    },
    {
        name: 'unmute', category, admin: true, groupOnly: true,
        usage: '<user>',
        description: 'Enlève le mute de l\'utilisateur',
        async run(ctx) {
            const user = await ctx.target();
            if (!user) throw ctx.usage();
            const n = sanctions.deactivate(user, ctx.chatId, 'mute', ctx.sender);
            await ctx.reply(n ? `🔊 {@${user}} n'est plus mute.` : `{@${user}} n'était pas mute.`);
        },
    },
    {
        name: 'sanctions', category, admin: true,
        usage: '<user>',
        description: 'Liste les sanctions de l\'utilisateur',
        async run(ctx) {
            const user = await ctx.target();
            if (!user) throw ctx.usage();
            const list = sanctions.list(user, ctx.scope);
            await ctx.reply(list.length
                ? `📋 Sanctions de {@${user}} ${where(ctx)} (${list.length}) :\n\n${await formatList(ctx, list, formatSanction)}`
                : `{@${user}} n'a aucune sanction ${where(ctx)}.`);
        },
    },
    {
        name: 'delwarn', category, admin: true,
        usage: '<user> <id>',
        description: 'Supprime un avertissement',
        async run(ctx) {
            const user = await ctx.target();
            const id = Number(String(ctx.args[0] || '').replace('#', ''));
            if (!user || !id) throw ctx.usage();
            const s = sanctions.get(id);
            if (!s || s.user !== user || s.type !== 'warn') throw ctx.error(`Aucun avertissement #${id} pour cet utilisateur.`);
            if (ctx.scope && s.chat !== ctx.scope) throw ctx.error(`L'avertissement #${id} a été donné dans un autre groupe.`);
            sanctions.delete(id, ctx.sender);
            await ctx.reply(`🗑️ Avertissement #${id} de {@${user}} supprimé.`);
        },
    },
    {
        name: 'clear', category, admin: true,
        usage: '<nb> [@users] [me/all]   (all par défaut : supprime pour tout le monde)',
        description: 'Supprime les derniers messages',
        async run(ctx) {
            const nb = Number(ctx.args[0]);
            if (!Number.isInteger(nb) || nb < 1 || nb > 200) throw ctx.usage();
            const scope = ['me', 'all'].includes(ctx.args.at(-1)) ? ctx.args.at(-1) : 'all';

            const targets = new Set();
            for (const wid of ctx.msg.mentionedIds) targets.add(await resolveUserId(ctx.client, wid));

            // On charge plus de messages si on filtre par utilisateur
            const fetched = await ctx.chat.fetchMessages({ limit: targets.size ? Math.min(nb * 10, 1000) : nb + 1 });
            const candidates = [];
            for (const m of fetched.reverse()) {
                if (m.id._serialized === ctx.msg.id._serialized) continue;
                if (targets.size && !targets.has(await ctx.authorOf(m))) continue;
                candidates.push(m);
                if (candidates.length >= nb) break;
            }

            let deleted = 0;
            for (const m of candidates) {
                try {
                    await m.delete(scope === 'all');
                    deleted++;
                } catch { /* message non supprimable */ }
                await sleep(300);
            }
            await ctx.msg.delete(scope === 'all').catch(() => {});
            await ctx.send(`🧹 ${deleted}/${candidates.length} message(s) supprimé(s)${scope === 'me' ? ' (pour le bot uniquement)' : ''}.`);
        },
    },
    {
        name: 'history', category,
        usage: '',
        description: 'Liste tes sanctions',
        async run(ctx) {
            const list = sanctions.list(ctx.sender, ctx.scope);
            await ctx.reply(list.length
                ? `📋 Tes sanctions ${where(ctx)} (${list.length}) :\n\n${await formatList(ctx, list, formatSanction)}`
                : `Tu n'as aucune sanction ${where(ctx)}. 👌`);
        },
    },
    {
        name: 'report', category, groupOnly: true,
        usage: '<user> <raison>',
        description: 'Signale un utilisateur aux admins',
        cooldown: 60,
        async run(ctx) {
            const user = await ctx.target();
            const reason = ctx.args.join(' ');
            if (!user || !reason) throw ctx.usage();
            const id = reports.add({ user, by: ctx.sender, chat: ctx.chatId, reason });
            await ctx.reply(`📨 Signalement #${id} envoyé aux admins. Merci !`);
            for (const admin of config.admins) {
                await ctx.dm(String(admin).replace(/\D/g, ''),
                    `🚨 Signalement #${id}\nDe : {@${ctx.sender}}\nContre : {@${user}}\nDiscussion : ${ctx.chat.name || ctx.chatId}\nRaison : ${reason}`)
                    .catch(() => {});
            }
        },
    },
    {
        name: 'reports', category, admin: true,
        usage: '[nb] [user]',
        description: 'Liste les signalements',
        async run(ctx) {
            let nb = 10;
            if (/^\d{1,3}$/.test(ctx.args[0] || '')) nb = Math.min(Number(ctx.args.shift()), 50);
            const user = await ctx.target({ fallbackToQuoted: false });
            const list = reports.list(nb, user, ctx.scope);
            if (!list.length) return ctx.reply(`Aucun signalement ${where(ctx)}.`);
            const lines = await formatList(ctx, list, (r) => `#${r.id} — ${formatDate(r.created)}\n   {@${r.user}} signalé par {@${r.by}}\n   ${r.reason}`);
            await ctx.reply(`🚨 ${list.length} signalement(s)${user ? ` contre {@${user}}` : ''} ${where(ctx)} :\n\n${lines}`);
        },
    },
];
