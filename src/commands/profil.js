const { MessageMedia } = require('whatsapp-web.js');
const { users, sanctions, trophies, reports } = require('../db');
const { isOwner } = require('../perms');
const { formatDate, mention } = require('../utils');

const category = 'profil';

async function profilePic(client, userId) {
    try {
        const { id } = await mention(client, userId);
        const url = await client.getProfilePicUrl(id);
        if (!url) return null;
        const res = await fetch(url);
        if (!res.ok) return null;
        return `data:image/jpeg;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
    } catch {
        return null;
    }
}

// scope : id du groupe (sanctions et trophées de ce groupe) ou undefined (tous les groupes)
function stats(userId, scope) {
    const u = users.get(userId) || users.ensure(userId);
    const counts = Object.fromEntries(sanctions.count(userId, scope).map((r) => [r.type, r.n]));
    return {
        u,
        rank: users.rank(userId),
        warns: counts.warn || 0,
        mutes: counts.mute || 0,
        bans: counts.tempban || 0,
        trophies: trophies.list(userId, scope),
        days: Math.max(1, Math.ceil((Date.now() - u.first_seen) / 86400e3)),
    };
}

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function cardHtml(s, pic) {
    const { u } = s;
    const initial = escapeHtml((u.name || '?').trim()[0]?.toUpperCase() || '?');
    const tile = (label, value) => `<div class="tile"><b>${escapeHtml(value)}</b><span>${label}</span></div>`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: 800px; height: 450px; font-family: 'Segoe UI', sans-serif; color: #eef2f0;
           background: linear-gradient(135deg, #0b3d2e, #128c7e 60%, #25d366); padding: 36px; }
    .card { height: 100%; background: rgba(0,0,0,.35); border-radius: 24px; padding: 32px; display: flex; flex-direction: column; gap: 24px; }
    .head { display: flex; align-items: center; gap: 24px; }
    .avatar { width: 120px; height: 120px; border-radius: 50%; border: 4px solid #25d366; object-fit: cover;
              display: flex; align-items: center; justify-content: center; font-size: 56px; font-weight: 700; background: #075e54; }
    h1 { font-size: 38px; } .sub { opacity: .75; font-size: 18px; margin-top: 4px; }
    .rank { margin-left: auto; font-size: 44px; font-weight: 800; color: #25d366; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
    .tile { background: rgba(255,255,255,.08); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; }
    .tile b { font-size: 28px; } .tile span { opacity: .7; font-size: 15px; }
    .trophies { font-size: 16px; opacity: .85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    </style></head><body><div class="card">
      <div class="head">
        ${pic ? `<img class="avatar" src="${pic}">` : `<div class="avatar">${initial}</div>`}
        <div><h1>${escapeHtml(u.name || u.id)}</h1><div class="sub">+${escapeHtml(u.id)} · depuis le ${escapeHtml(formatDate(u.first_seen).split(' ')[0])}</div></div>
        <div class="rank">#${s.rank}</div>
      </div>
      <div class="grid">
        ${tile('messages', u.messages)}${tile('mots', u.words)}${tile('médias', u.medias)}${tile('stickers', u.stickers)}
        ${tile('msg / jour', Math.round(u.messages / s.days))}${tile('commandes', u.commands)}${tile('trophées', s.trophies.length)}${tile('avertissements', s.warns)}
      </div>
      <div class="trophies">🏆 ${s.trophies.length ? escapeHtml(s.trophies.map((t) => t.trophy).join(' · ')) : 'Aucun trophée pour l\'instant'}</div>
    </div></body></html>`;
}

module.exports = [
    {
        name: 'profil', aliases: ['profile'], category,
        usage: '[user]',
        description: 'Affiche un profil et ses statistiques',
        async run(ctx) {
            const user = (await ctx.target()) || ctx.sender;
            const s = stats(user, ctx.scope);
            const { u } = s;
            await ctx.reply([
                `👤 *Profil de {@${user}}*${isOwner(user) ? ' (admin)' : ''}`,
                '',
                `🏅 Rang : #${s.rank}`,
                `💬 Messages : ${u.messages} (${Math.round(u.messages / s.days)}/jour)`,
                `📝 Mots : ${u.words} (${u.messages ? (u.words / u.messages).toFixed(1) : 0}/message)`,
                `🖼️ Médias : ${u.medias}   😀 Stickers : ${u.stickers}`,
                `⌨️ Commandes : ${u.commands}`,
                '',
                `_${ctx.scope ? 'Dans ce groupe' : 'Dans tous les groupes'} :_`,
                `🏆 Trophées : ${s.trophies.length}`,
                `⚠️ Avertissements : ${s.warns}   🔇 Mutes : ${s.mutes}   ⛔ Exclusions : ${s.bans}`,
                '',
                `📅 Premier message : ${formatDate(u.first_seen)}`,
                `🕒 Dernier message : ${formatDate(u.last_seen)}`,
            ].join('\n'));
        },
    },
    {
        name: 'card', category,
        usage: '[user]',
        description: 'Profil sous forme de carte (image)',
        async run(ctx) {
            const user = (await ctx.target()) || ctx.sender;
            const s = stats(user, ctx.scope);
            const pic = await profilePic(ctx.client, user);
            const page = await ctx.client.pupBrowser.newPage();
            try {
                await page.setViewport({ width: 800, height: 450, deviceScaleFactor: 2 });
                await page.setContent(cardHtml(s, pic), { waitUntil: 'load' });
                const jpg = await page.screenshot({ type: 'jpeg', quality: 92 });
                const media = new MessageMedia('image/jpeg', Buffer.from(jpg).toString('base64'), `carte-${user}.jpg`);
                await ctx.reply(media);
            } finally {
                await page.close().catch(() => {});
            }
        },
    },
    {
        name: 'trophy', aliases: ['trophees', 'trophies'], category,
        usage: '',
        description: 'Liste tes trophées',
        async run(ctx) {
            const list = trophies.list(ctx.sender, ctx.scope);
            const where = ctx.scope ? 'dans ce groupe' : 'dans tous les groupes';
            const lines = [];
            for (const t of list) {
                lines.push(`• ${t.trophy} — ${formatDate(t.created).split(' ')[0]}${ctx.scope ? '' : ` (${await ctx.groupName(t.chat)})`}`);
            }
            await ctx.reply(list.length
                ? `🏆 Tes trophées ${where} (${list.length}) :\n${lines.join('\n')}`
                : `Tu n'as pas encore de trophée ${where}.`);
        },
    },
    {
        name: 'givetrophy', category, admin: true, groupOnly: true,
        usage: '<user> <trophée>',
        description: 'Donne un trophée (valable dans ce groupe)',
        async run(ctx) {
            const user = await ctx.target();
            const trophy = ctx.args.join(' ');
            if (!user || !trophy) throw ctx.usage();
            trophies.add(user, trophy, ctx.sender, ctx.chatId);
            await ctx.send(`🏆 {@${user}} a reçu le trophée « ${trophy} » !`);
        },
    },
    {
        name: 'top', category,
        usage: '[nb]',
        description: 'Classement des membres avec le plus de messages',
        async run(ctx) {
            const nb = Math.min(Math.max(Number(ctx.args[0]) || 10, 1), 50);
            const list = users.top(nb);
            const medals = ['🥇', '🥈', '🥉'];
            const lines = list.map((u, i) => `${medals[i] || `${i + 1}.`} ${u.name || `+${u.id}`} — ${u.messages} messages`);
            await ctx.reply(`📊 *Top ${list.length}*\n\n${lines.join('\n')}`);
        },
    },
    {
        name: 'whois', category, admin: true,
        usage: '<user>',
        description: 'Infos détaillées sur quelqu\'un',
        async run(ctx) {
            const user = await ctx.target();
            if (!user) throw ctx.usage();
            const s = stats(user, ctx.scope);
            const { id } = await mention(ctx.client, user);
            const contact = await ctx.client.getContactById(`${user}@c.us`).catch(() => null);
            const about = await contact?.getAbout().catch(() => null);
            const common = await contact?.getCommonGroups().catch(() => []) || [];
            const pic = await ctx.client.getProfilePicUrl(id).catch(() => null);
            const perms = users.getPerms(user);

            await ctx.reply([
                `🔎 *Whois {@${user}}*`,
                '',
                `📞 Numéro : +${user}`,
                `🆔 Identifiant : ${id}`,
                `🏷️ Nom : ${contact?.pushname || s.u.name || 'inconnu'}${contact?.name ? ` (enregistré : ${contact.name})` : ''}`,
                `💼 Compte pro : ${contact?.isBusiness ? 'oui' : 'non'}`,
                `ℹ️ Infos : ${about || 'aucune / masquées'}`,
                `🖼️ Photo de profil : ${pic ? 'oui' : 'non / masquée'}`,
                `👥 Groupes en commun avec le bot : ${common.length}`,
                `🛡️ Admin du bot : ${isOwner(user) ? 'oui' : 'non'}`,
                `🔑 Permissions : ${perms.length ? perms.join(', ') : 'aucune'}`,
                `💬 Messages : ${s.u.messages} (rang #${s.rank})`,
                `⚠️ Sanctions (${ctx.scope ? 'ce groupe' : 'tous les groupes'}) : ${s.warns} warn, ${s.mutes} mute, ${s.bans} exclusion`,
                `🚨 Signalements reçus (${ctx.scope ? 'ce groupe' : 'tous les groupes'}) : ${reports.countAgainst(user, ctx.scope)}`,
                `🏆 Trophées (${ctx.scope ? 'ce groupe' : 'tous les groupes'}) : ${s.trophies.length}`,
                `📅 Vu pour la 1re fois : ${formatDate(s.u.first_seen)}`,
                `🕒 Dernier message : ${formatDate(s.u.last_seen)}`,
            ].join('\n'));
        },
    },
];
