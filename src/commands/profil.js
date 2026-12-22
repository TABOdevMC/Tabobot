const { MessageMedia } = require('../wa/media');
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

// Carte de profil dessinée en SVG puis convertie en JPEG par sharp (pas de navigateur)
const cut = (s, max) => (String(s).length > max ? `${String(s).slice(0, max - 1)}…` : String(s));

function cardSvg(s, pic) {
    const { u } = s;
    const initial = escapeHtml((u.name || '?').trim()[0]?.toUpperCase() || '?');
    const tiles = [
        ['messages', u.messages], ['mots', u.words], ['médias', u.medias], ['stickers', u.stickers],
        ['msg / jour', Math.round(u.messages / s.days)], ['commandes', u.commands], ['trophées', s.trophies.length], ['avertissements', s.warns],
    ];
    const tile = ([label, value], i) => {
        const x = 68 + (i % 4) * 166;
        const y = 206 + Math.floor(i / 4) * 84;
        return `<rect x="${x}" y="${y}" width="152" height="74" rx="14" fill="#ffffff" fill-opacity=".08"/>
            <text x="${x + 14}" y="${y + 36}" font-size="28" font-weight="700" fill="#eef2f0">${escapeHtml(cut(value, 9))}</text>
            <text x="${x + 14}" y="${y + 60}" font-size="15" fill="#eef2f0" fill-opacity=".7">${escapeHtml(label)}</text>`;
    };
    const trophies = s.trophies.length ? `Trophées : ${s.trophies.map((t) => t.trophy).join(' · ')}` : 'Aucun trophée pour l\'instant';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" font-family="Segoe UI, DejaVu Sans, Arial, sans-serif">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#0b3d2e"/><stop offset=".6" stop-color="#128c7e"/><stop offset="1" stop-color="#25d366"/>
        </linearGradient>
        <clipPath id="round"><circle cx="128" cy="128" r="56"/></clipPath>
      </defs>
      <rect width="800" height="450" fill="url(#bg)"/>
      <rect x="36" y="36" width="728" height="378" rx="24" fill="#000000" fill-opacity=".35"/>
      <circle cx="128" cy="128" r="60" fill="#075e54" stroke="#25d366" stroke-width="4"/>
      ${pic ? `<image href="${pic}" x="72" y="72" width="112" height="112" clip-path="url(#round)" preserveAspectRatio="xMidYMid slice"/>`
        : `<text x="128" y="148" font-size="56" font-weight="700" fill="#eef2f0" text-anchor="middle">${initial}</text>`}
      <text x="212" y="122" font-size="38" font-weight="700" fill="#eef2f0">${escapeHtml(cut(u.name || u.id, 22))}</text>
      <text x="212" y="154" font-size="18" fill="#eef2f0" fill-opacity=".75">+${escapeHtml(u.id)} · depuis le ${escapeHtml(formatDate(u.first_seen).split(' ')[0])}</text>
      <text x="732" y="142" font-size="44" font-weight="800" fill="#25d366" text-anchor="end">#${s.rank}</text>
      ${tiles.map(tile).join('')}
      <text x="68" y="396" font-size="16" fill="#eef2f0" fill-opacity=".85">${escapeHtml(cut(trophies, 80))}</text>
    </svg>`;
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
            const sharp = require('sharp');
            // density 144 = image 2× plus grande (1600×900) pour qu'elle soit nette
            const jpg = await sharp(Buffer.from(cardSvg(s, pic)), { density: 144 }).jpeg({ quality: 92 }).toBuffer();
            await ctx.reply(MessageMedia.fromBuffer(jpg, 'image/jpeg', `carte-${user}.jpg`));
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
            const perms = require('../perms').permsOf(user, ctx.scope);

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
