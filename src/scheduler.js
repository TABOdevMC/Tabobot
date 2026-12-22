const { sanctions } = require('./db');
const { humanSend } = require('./utils');
const { readd } = require('./moderation');

// Toutes les 30 s : fin des mutes et des exclusions temporaires
function startScheduler(client) {
    setInterval(async () => {
        for (const s of sanctions.expired()) {
            sanctions.deactivateId(s.id);
            try {
                if (s.type === 'tempban') {
                    const chat = await client.getChatById(s.chat);
                    const result = await readd(chat, s.user);
                    await humanSend(client, s.chat, `✅ L'exclusion de {@${s.user}} est terminée. ${result}`);
                } else if (s.type === 'mute') {
                    await humanSend(client, s.chat, `🔊 Le mute de {@${s.user}} est terminé.`);
                }
            } catch (err) {
                console.error(`Fin de sanction #${s.id} :`, err.message);
            }
        }
    }, 30_000);
}

module.exports = { startScheduler };
