const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { MessageMedia } = require('../wa/media');
const config = require('../../config');

const { sleep, formatDuration } = require('../utils');

const category = 'medias';
const partTimes = []; // heures d'envoi des parties de /dl multiple (limite par heure)

// Média visé : celui du message cité, sinon celui du message lui-même (légende "/sticker")
async function sourceMedia(ctx, types) {
    const quoted = await ctx.quoted();
    const m = quoted?.hasMedia ? quoted : ctx.msg.hasMedia ? ctx.msg : null;
    if (!m || (types && !types.includes(m.type))) return null;
    const media = await m.downloadMedia();
    if (!media?.data) throw ctx.error('Impossible de télécharger ce média (il a peut-être expiré).');
    return { message: m, media };
}

// Lance ffmpeg sur des fichiers temporaires
function ffmpeg(inputBuf, inExt, outExt, args) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wabot-'));
    const input = path.join(dir, `in.${inExt}`);
    const output = path.join(dir, `out.${outExt}`);
    fs.writeFileSync(input, inputBuf);
    return new Promise((resolve, reject) => {
        execFile(config.ffmpegPath, ['-y', '-i', input, ...args, output], (err) => {
            try {
                if (err) return reject(err.code === 'ENOENT' ? new Error('ffmpeg introuvable') : err);
                resolve(fs.readFileSync(output));
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });
    });
}

module.exports = [
    {
        name: 'img', aliases: ['image'], category,
        usage: '(en réponse à un sticker)',
        description: 'Transforme un sticker en image, gif ou vidéo',
        async run(ctx) {
            const src = await sourceMedia(ctx, ['sticker']);
            if (!src) throw ctx.error('Réponds à un sticker avec cette commande.');
            const sharp = require('sharp');
            const buf = Buffer.from(src.media.data, 'base64');
            const animated = src.message._data?.isAnimated || ((await sharp(buf).metadata()).pages || 1) > 1;

            if (!animated) {
                const png = await sharp(buf).png().toBuffer();
                return ctx.reply(new MessageMedia('image/png', png.toString('base64'), 'sticker.png'));
            }

            const gif = await sharp(buf, { animated: true }).gif().toBuffer();
            try {
                const mp4 = await ffmpeg(gif, 'gif', 'mp4', ['-movflags', 'faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2']);
                await ctx.reply(new MessageMedia('video/mp4', mp4.toString('base64'), 'sticker.mp4'), { sendVideoAsGif: true });
            } catch {
                // Sans ffmpeg : on envoie le gif comme fichier
                await ctx.reply(new MessageMedia('image/gif', gif.toString('base64'), 'sticker.gif'), { sendMediaAsDocument: true });
            }
        },
    },
    {
        name: 'sticker', aliases: ['s'], category,
        usage: '(en réponse à une image, vidéo ou gif)',
        description: 'Transforme une image, vidéo ou gif en sticker',
        async run(ctx) {
            const src = await sourceMedia(ctx, ['image', 'video']);
            if (!src) throw ctx.error('Réponds à une image, une vidéo ou un gif avec cette commande.');
            try {
                await ctx.reply(src.media, { sendMediaAsSticker: true, stickerName: 'Bot', stickerAuthor: ctx.senderName });
            } catch (e) {
                if (src.message.type === 'video') throw ctx.error(`Conversion impossible (ffmpeg est nécessaire pour les vidéos) : ${e.message}`);
                throw e;
            }
        },
    },
    {
        name: 'dl', aliases: ['download'], category, admin: true,
        usage: '<lien> [multiple]   (multiple : découpe les gros fichiers en plusieurs parties)',
        description: 'Télécharge un fichier depuis un lien (types autorisés uniquement)',
        async run(ctx) {
            let url;
            try {
                url = new URL(ctx.args[0]);
            } catch {
                throw ctx.usage();
            }
            if (!['http:', 'https:'].includes(url.protocol)) throw ctx.error('Seuls les liens http et https sont acceptés.');
            const multiple = (ctx.args[1] || '').toLowerCase() === 'multiple';

            const MB = 1024 * 1024;
            const { maxMultipleSizeMB } = config.download;
            // Au-delà d'environ 70 Mo, l'onglet WhatsApp Web plante en recevant la pièce jointe : on plafonne à 60
            const maxSizeMB = Math.min(Number(config.download.maxSizeMB) || 50, 60);
            const partSizeMB = Math.min(Math.max(Number(config.download.partSizeMB) || 40, 1), 60);
            const limitMB = multiple ? maxMultipleSizeMB : maxSizeMB;
            const tooBig = () => ctx.error(multiple
                ? `Fichier trop gros (max ${maxMultipleSizeMB} Mo, même en plusieurs parties).`
                : `Fichier trop gros (max ${maxSizeMB} Mo). Utilise ${config.prefix}dl <lien> multiple pour le recevoir en plusieurs parties.`);

            const allowed = config.download.allowedExtensions.map((e) => e.toLowerCase());
            const res = await fetch(url, { redirect: 'follow' });
            if (!res.ok) throw ctx.error(`Le serveur a répondu ${res.status}.`);

            const mimetype = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
            const fromUrl = path.extname(new URL(res.url).pathname).slice(1).toLowerCase();
            const fromMime = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'application/pdf': 'pdf', 'text/plain': 'txt', 'application/zip': 'zip' }[mimetype];
            // Liste vide dans config.js = tous les types sont autorisés
            const allowAll = allowed.length === 0;
            const ext = allowAll
                ? (/^[a-z0-9]{1,10}$/.test(fromUrl) ? fromUrl : fromMime || 'bin')
                : allowed.includes(fromUrl) ? fromUrl : fromMime;
            if (!allowAll && (!ext || !allowed.includes(ext))) throw ctx.error(`Type de fichier non autorisé.\nAutorisés : ${allowed.join(', ')}`);
            const announced = Number(res.headers.get('content-length')) || 0;
            if (announced > limitMB * MB) throw tooBig();

            let filename;
            try {
                filename = decodeURIComponent(path.basename(new URL(res.url).pathname));
            } catch {
                filename = path.basename(new URL(res.url).pathname);
            }
            filename = (filename || 'fichier').replace(/[\\/:*?"<>|]/g, '_');
            if (!filename.includes('.')) filename += `.${ext}`;

            // Téléchargement en flux dans un fichier temporaire, en s'arrêtant si la limite est dépassée
            if (announced > 20 * MB) await ctx.reply(`⬇️ Téléchargement de ${(announced / MB).toFixed(1)} Mo en cours…`);
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wabot-dl-'));
            const file = path.join(dir, 'download');
            try {
                const out = fs.createWriteStream(file);
                let size = 0;
                try {
                    for await (const chunk of res.body) {
                        size += chunk.length;
                        if (size > limitMB * MB) throw tooBig();
                        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
                    }
                } finally {
                    await new Promise((r) => out.end(r));
                }

                // Un seul fichier si ça tient dans la limite
                if (size <= maxSizeMB * MB) {
                    const media = new MessageMedia(mimetype, fs.readFileSync(file).toString('base64'), filename);
                    return await ctx.reply(media, { sendMediaAsDocument: !/^(image|video|audio)\//.test(mimetype) });
                }
                if (!multiple) throw tooBig();

                // Découpage en parties nommées fichier.ext.001, .002… (lisibles par 7-Zip / WinRAR)
                const partBytes = partSizeMB * MB;
                const parts = Math.ceil(size / partBytes);
                if (parts > 999) throw ctx.error(`Il faudrait ${parts} parties (999 max) : augmente partSizeMB ou baisse maxMultipleSizeMB.`);

                // Anti-ban : nombre de parties limité par heure (tous les /dl confondus)
                const perHour = Number(config.download.maxPartsPerHour) || 0;
                if (perHour > 0) {
                    const now = Date.now();
                    while (partTimes.length && partTimes[0] <= now - 3600e3) partTimes.shift();
                    if (parts > perHour) {
                        throw ctx.error(`Il faudrait ${parts} parties, mais le bot en envoie ${perHour} max par heure (maxPartsPerHour). Augmente partSizeMB ou maxPartsPerHour.`);
                    }
                    if (partTimes.length + parts > perHour) {
                        const freeAt = partTimes[partTimes.length + parts - perHour - 1] + 3600e3;
                        throw ctx.error(`Limite de ${perHour} parties par heure atteinte (${partTimes.length} déjà envoyées). Réessaie dans ${formatDuration(freeAt - now)}.`);
                    }
                    for (let i = 0; i < parts; i++) partTimes.push(now); // réservées tout de suite
                }
                const [minDelay, maxDelay] = (config.download.partDelaySeconds || [15, 30]).map((s) => Number(s) * 1000);
                const names = Array.from({ length: parts }, (_, i) => `${filename}.${String(i + 1).padStart(3, '0')}`);
                const eta = parts > 1 ? ` (environ ${formatDuration((parts - 1) * (minDelay + maxDelay) / 2)}, une partie toutes les ${minDelay / 1000}-${maxDelay / 1000} s)` : '';
                await ctx.reply(`📦 Fichier de ${(size / MB).toFixed(1)} Mo : envoi en ${parts} parties de ${partSizeMB} Mo max${eta}.`);

                const fd = fs.openSync(file, 'r');
                try {
                    for (let i = 0; i < parts; i++) {
                        // Pause entre les parties : pas de rafale, et les autres messages du bot passent entre deux
                        if (i > 0) await sleep(minDelay + Math.random() * Math.max(0, maxDelay - minDelay));
                        const len = Math.min(partBytes, size - i * partBytes);
                        const buf = Buffer.alloc(len);
                        fs.readSync(fd, buf, 0, len, i * partBytes);
                        const media = new MessageMedia('application/octet-stream', buf.toString('base64'), names[i]);
                        await ctx.send(media, { sendMediaAsDocument: true, caption: `Partie ${i + 1}/${parts} — ${filename}` });
                    }
                } finally {
                    fs.closeSync(fd);
                }

                const join = parts <= 5
                    ? `copy /b ${names.map((n) => `"${n}"`).join('+')} "${filename}"`
                    : `copy /b "${filename}.???" "${filename}"`;
                await ctx.send([
                    `✅ ${parts} parties envoyées pour *${filename}*.`,
                    '',
                    '*Pour reconstituer le fichier (sur PC)* : télécharge toutes les parties dans le même dossier, puis :',
                    `• avec 7-Zip : clic droit sur ${names[0]} → 7-Zip → Extraire ici (pour un .zip, ça donne directement son contenu) ;`,
                    `• ou dans l'invite de commandes (cmd), dans ce dossier :\n${join}`,
                ].join('\n'));
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        },
    },
    {
        name: 'vueunique', aliases: ['viewonce'], category, admin: true,
        usage: '(en réponse à une image, vidéo ou gif)',
        description: 'Renvoie le média en vue unique et supprime l\'original',
        async run(ctx) {
            const src = await sourceMedia(ctx, ['image', 'video']);
            if (!src) throw ctx.error('Réponds à une image, une vidéo ou un gif avec cette commande.');
            await ctx.send(src.media, { isViewOnce: true });
            await src.message.delete(true).catch(() => {});
            await ctx.msg.delete(true).catch(() => {});
        },
    },
];
