const { MessageMedia } = require('whatsapp-web.js');
const config = require('../../config');
const { rcon } = require('../rcon');

const category = 'minecraft';

// Retire les codes couleur Minecraft (§a, §l...)
const stripColors = (s) => String(s || '').replace(/§./g, '');

module.exports = [
    {
        name: 'status', aliases: ['mcstatus'], category,
        usage: '[ip du serveur]',
        description: 'Statut d\'un serveur Minecraft',
        async run(ctx) {
            const ip = ctx.args[0] || config.minecraft.defaultServer;
            if (!/^[a-z0-9.\-:]+$/i.test(ip)) throw ctx.usage();

            const res = await fetch(`https://api.mcstatus.io/v2/status/java/${encodeURIComponent(ip)}`);
            if (!res.ok) throw ctx.error(`Le service mcstatus.io ne répond pas (${res.status}).`);
            const s = await res.json();

            if (!s.online) return ctx.reply(`🔴 *${ip}* est hors ligne.`);

            const players = s.players?.list?.map((p) => p.name_clean) || [];
            const text = [
                `🟢 *${ip}* est en ligne`,
                '',
                `👥 Joueurs : ${s.players?.online ?? '?'}/${s.players?.max ?? '?'}`,
                players.length ? `   ${players.slice(0, 20).join(', ')}${players.length > 20 ? '…' : ''}` : null,
                `🧩 Version : ${stripColors(s.version?.name_clean || s.version?.name_raw) || '?'}`,
                `📝 MOTD : ${(s.motd?.clean || '').trim() || '—'}`,
                s.software ? `⚙️ Logiciel : ${s.software}` : null,
            ].filter((l) => l !== null).join('\n');

            if (s.icon?.startsWith('data:image/png;base64,')) {
                const media = new MessageMedia('image/png', s.icon.split(',')[1], 'icon.png');
                return ctx.reply(media, { caption: text });
            }
            await ctx.reply(text);
        },
    },
    {
        name: 'rcon', category, admin: true,
        usage: '<commande>',
        description: 'Envoie une commande RCON au serveur configuré',
        async run(ctx) {
            const command = ctx.args.join(' ').replace(/^\//, '');
            if (!command) throw ctx.usage();
            if (!config.minecraft.rcon.password) throw ctx.error('Le mot de passe RCON n\'est pas configuré dans config.js.');
            try {
                const out = stripColors(await rcon(config.minecraft.rcon, command)).trim();
                await ctx.reply(`🖥️ \`/${command}\`\n\n${out || '(pas de réponse)'}`);
            } catch (e) {
                throw ctx.error(`RCON : ${e.message}`);
            }
        },
    },
];
