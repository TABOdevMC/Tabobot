const { MessageMedia } = require('../wa/media');
const AdmZip = require('adm-zip');
const config = require('../../config');
const { cooldowns } = require('../db');
const { canUse, isOpenTo } = require('../perms');
const { formatDate } = require('../utils');

const category = 'utilitaires';

const CATEGORIES = {
    sanctions: '🛡️ Sanctions',
    profil: '👤 Profil',
    minecraft: '⛏️ Serveur Minecraft',
    utilitaires: '🧰 Utilitaires',
    medias: '🖼️ Médias',
    permissions: '🔑 Permissions',
    groupes: '👥 Groupes',
    notifs: '🔔 Notifications',
};

let ai = null;
let aiKey = null;
function gemini() {
    if (!config.gemini.apiKey) return null;
    if (!ai || aiKey !== config.gemini.apiKey) { // nouvelle clé après /bot reload
        aiKey = config.gemini.apiKey;
        const { GoogleGenAI } = require('@google/genai');
        ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });
    }
    return ai;
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'audio/ogg; codecs=opus': 'ogg', 'audio/mpeg': 'mp3', 'application/pdf': 'pdf' };

module.exports = [
    {
        name: 'help', aliases: ['aide'], category,
        usage: '[commande]',
        description: 'Aide du bot',
        async run(ctx) {
            const p = config.prefix;
            if (ctx.args[0]) {
                const name = ctx.args[0].replace(p, '').toLowerCase();
                const cmd = ctx.commands.find((c) => c.name === name || c.aliases?.includes(name));
                if (!cmd) throw ctx.error(`Commande inconnue : ${name}`);
                return ctx.reply([
                    `*${p}${cmd.name}* ${cmd.usage || ''}`,
                    cmd.description,
                    cmd.aliases?.length ? `Alias : ${cmd.aliases.map((a) => p + a).join(', ')}` : null,
                    cmd.ownerOnly ? '👑 Réservée aux admins de config.js'
                        : !cmd.admin ? null
                            : isOpenTo(cmd, ctx.scope) ? '✅ Ouverte à tous dans ce groupe (permissions par défaut)'
                                : '🔒 Demande la permission « ' + cmd.name + ' » ou « ' + cmd.category + ' »' + (ctx.scope ? ' dans ce groupe' : ''),
                ].filter(Boolean).join('\n'));
            }
            const sections = Object.entries(CATEGORIES).map(([key, title]) => {
                const cmds = ctx.commands.filter((c) => c.category === key && canUse(ctx.sender, c, ctx.scope));
                if (!cmds.length) return null;
                return `*${title}*\n${cmds.map((c) => `${c.ownerOnly ? '👑' : isOpenTo(c, ctx.scope) ? '•' : '🔒'} ${p}${c.name} ${c.usage || ''}`.trimEnd()).join('\n')}`;
            }).filter(Boolean);
            await ctx.reply(`🤖 *Commandes disponibles*\n\n${sections.join('\n\n')}\n\n${p}help <commande> pour plus de détails.`);
        },
    },
    {
        name: 'ping', category,
        usage: '',
        description: 'Ping le bot',
        async run(ctx) {
            const latency = Date.now() - ctx.msg.timestamp * 1000;
            await ctx.reply(`🏓 Pong ! (${Math.max(latency, 0)} ms de réception)`);
        },
    },
    {
        name: 'ia', aliases: ['ai'], category, admin: true,
        usage: '<question>',
        description: 'Pose une question à Gemini',
        async run(ctx) {
            const prompt = ctx.args.join(' ');
            if (!prompt) throw ctx.usage();
            const client = gemini();
            if (!client) throw ctx.error('La clé Gemini n\'est pas configurée dans config.js.');
            const res = await client.models.generateContent({
                model: config.gemini.model,
                contents: prompt,
                config: { systemInstruction: config.gemini.systemPrompt },
            });
            // WhatsApp utilise *gras* et non **gras**
            const text = (res.text || '(pas de réponse)').replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/^#+\s*/gm, '');
            await ctx.reply(`🤖 ${text}`.slice(0, 4000));
        },
    },
    {
        name: 'cooldown', category, admin: true,
        usage: '<user> <commande> <secondes>',
        description: 'Modifie le cooldown d\'un utilisateur pour une commande',
        async run(ctx) {
            const user = await ctx.target();
            const name = (ctx.args[0] || '').replace(config.prefix, '').toLowerCase();
            const seconds = Number(ctx.args[1]);
            if (!user || !name || !Number.isFinite(seconds) || seconds < 0) throw ctx.usage();
            const cmd = ctx.commands.find((c) => c.name === name || c.aliases?.includes(name));
            if (!cmd) throw ctx.error(`Commande inconnue : ${name}`);
            cooldowns.set(user, cmd.name, Math.round(seconds));
            await ctx.reply(`⏱️ Cooldown de {@${user}} sur ${config.prefix}${cmd.name} : ${Math.round(seconds)} s.`);
        },
    },
    {
        name: 'export', category, admin: true,
        usage: '[nb]',
        description: 'Exporte la discussion en .zip (texte + pièces jointes)',
        async run(ctx) {
            const nb = Math.min(Number(ctx.args[0]) || config.exportDefaultLimit, 5000);
            await ctx.reply(`📦 Export de ${nb} message(s) maximum en cours…`);

            const messages = await ctx.chat.fetchMessages({ limit: nb });
            const zip = new AdmZip();
            const lines = [];
            const names = new Map();
            let files = 0;

            for (const m of messages) {
                const author = await ctx.authorOf(m);
                if (!names.has(author)) {
                    const c = await m.getContact().catch(() => null);
                    names.set(author, c?.pushname || c?.name || `+${author}`);
                }
                let line = `[${formatDate(m.timestamp * 1000)}] ${names.get(author)} : ${m.body || ''}`;
                if (m.hasMedia) {
                    const media = await m.downloadMedia().catch(() => null);
                    if (media?.data) {
                        files++;
                        const ext = EXT[media.mimetype] || media.mimetype.split('/')[1]?.split(';')[0] || 'bin';
                        const file = `pieces-jointes/${String(files).padStart(4, '0')}${media.filename ? `-${media.filename.replace(/[\\/:*?"<>|]/g, '_')}` : `.${ext}`}`;
                        zip.addFile(file, Buffer.from(media.data, 'base64'));
                        line += ` <${file}>`;
                    } else {
                        line += ' <média non disponible>';
                    }
                }
                lines.push(line);
            }
            zip.addFile('discussion.txt', Buffer.from(lines.join('\n'), 'utf8'));

            const name = `export-${(ctx.chat.name || 'discussion').replace(/[^\w-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.zip`;
            const media = new MessageMedia('application/zip', zip.toBuffer().toString('base64'), name);
            await ctx.reply(media, { sendMediaAsDocument: true, caption: `📦 ${messages.length} messages, ${files} pièce(s) jointe(s).` });
        },
    },
];
