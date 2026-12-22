const config = require('../config');
const { users, sanctions, settings } = require('./db');
const { cooldownFor, checkCooldownConfig } = require('./cooldowns');
const { isOwner, canUse } = require('./perms');
const { createContext } = require('./context');
const { getSenderId, humanSend, formatDuration, chatIdOf } = require('./utils');
const { findForbidden, warn, deleteForEveryone } = require('./moderation');
const { isActiveGroupMsg } = require('./groups');

const lastUse = new Map(); // "user:commande" -> timestamp
// Lu à chaque message pour suivre /bot reload
const isPrivateUser = (id) => (config.privateUsers || []).some((n) => String(n).replace(/\D/g, '') === id);

function createHandler(client, commands) {
    for (const p of checkCooldownConfig(commands)) console.log(`⚠️ config.js, cooldowns : ${p}`);
    // Recherche dans la liste à chaque fois : /bot reload peut la remplacer
    const byName = { get: (n) => commands.find((c) => c.name === n || c.aliases?.includes(n)) };

    return async function onMessage(msg) {
        let command = null;
        try {
            if (msg.from === 'status@broadcast' || msg.isStatus) return;
            const body = msg.body || '';
            const isCommand = body.startsWith(config.prefix);

            // Les messages envoyés depuis le compte du bot ne sont traités que s'ils sont des commandes
            if (msg.fromMe && !isCommand) return;

            const chatId = chatIdOf(msg);
            const isGroup = chatId.endsWith('@g.us');

            // Groupe inactif : le bot ignore tout, sauf les commandes qui l'autorisent (/group add)
            const inactive = isGroup && !(await isActiveGroupMsg(msg));
            if (inactive && !isCommand) return;

            const sender = await getSenderId(client, msg);

            // Messages privés (config.privateChats) : sinon, seuls les admins et config.privateUsers
            if (!isGroup && !config.privateChats && !isOwner(sender) && !isPrivateUser(sender)) return;

            // Bot désactivé (/bot disable) : il ignore tout, sauf /bot pour ceux qui y ont droit
            if (settings.isDisabled()) {
                const cmd = isCommand ? byName.get(body.slice(config.prefix.length).trim().split(/\s+/)[0].toLowerCase()) : null;
                if (cmd?.name !== 'bot' || !canUse(sender, cmd, isGroup ? chatId : undefined)) return;
            }

            if (inactive) {
                const cmd = byName.get(body.slice(config.prefix.length).trim().split(/\s+/)[0].toLowerCase());
                if (!cmd?.allowInactiveGroup || !canUse(sender, cmd, isGroup ? chatId : undefined)) return; // silencieux pour les autres
            }

            const contact = await msg.getContact().catch(() => null);
            const name = contact?.pushname || contact?.name || null;

            // Statistiques (pas dans un groupe inactif)
            if (!inactive) users.countMessage(sender, name, {
                words: body.trim() ? body.trim().split(/\s+/).length : 0,
                media: msg.hasMedia && msg.type !== 'sticker',
                sticker: msg.type === 'sticker',
                command: isCommand,
            });

            // Mute : on supprime tout ce que la personne écrit dans ce groupe
            if (isGroup && !isOwner(sender) && sanctions.findActive(sender, chatId, 'mute')) {
                await deleteForEveryone(msg);
                return;
            }

            // Anti contenu interdit
            if (isGroup && !isOwner(sender) && !msg.fromMe) { // les sanctions sont liées à un groupe
                const word = findForbidden(body);
                if (word) {
                    await deleteForEveryone(msg);
                    await warn(client, chatId, sender, `Contenu interdit ("${word}")`, 'bot');
                    return;
                }
            }

            if (!isCommand) return;

            const [rawName, ...args] = body.slice(config.prefix.length).trim().split(/\s+/);
            command = byName.get((rawName || '').toLowerCase());
            if (!command) return;

            const reply = (text) => humanSend(client, chatId, text, { quotedMessageId: msg.id._serialized });

            if (!canUse(sender, command, isGroup ? chatId : undefined)) {
                await reply('⛔ Tu n\'as pas la permission d\'utiliser cette commande.');
                return;
            }
            if (command.groupOnly && !isGroup) {
                await reply('Cette commande ne marche que dans un groupe.');
                return;
            }

            if (!isOwner(sender)) {
                const key = `${sender}:${command.name}`;
                const wait = cooldownFor(sender, command) * 1000 - (Date.now() - (lastUse.get(key) || 0));
                if (wait > 0) {
                    await reply(`⏳ Attends encore ${formatDuration(wait)} avant de réutiliser /${command.name}.`);
                    return;
                }
                lastUse.set(key, Date.now());
            }

            // Anti-ban : marque la discussion comme lue avant de répondre, comme une vraie personne
            if (!msg.fromMe && config.antiBan?.markAsRead !== false) await client.sendSeen(chatId).catch(() => {});

            const ctx = await createContext(client, msg, command.name, args, commands);
            await command.run(ctx);
        } catch (err) {
            const text = err.isUsage
                ? `Utilisation : ${config.prefix}${command.name} ${command.usage || ''}`.trim()
                : err.isUserError ? `❌ ${err.message}` : `❌ Erreur : ${err.message}`;
            if (!err.isUsage && !err.isUserError) console.error('Erreur pendant le traitement d\'un message :', err);
            try {
                await humanSend(client, chatIdOf(msg), text, { quotedMessageId: msg.id._serialized });
            } catch { /* rien */ }
        }
    };
}

module.exports = { createHandler };
