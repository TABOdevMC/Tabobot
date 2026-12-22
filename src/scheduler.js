const { sanctions, settings } = require('./db');
const { humanSend } = require('./utils');
const { readd } = require('./moderation');

let timer = null;

// Toutes les 30 s : fin des mutes et des exclusions temporaires
// (en pause quand le bot est désactivé : elles sont traitées dès sa réactivation)
function startScheduler(client) {
    if (timer) return; // déjà lancé (l'événement "ready" peut revenir après une reconnexion)
    timer = setInterval(async () => {
        if (settings.isDisabled()) return;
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

function stopScheduler() {
    clearInterval(timer);
    timer = null;
}

module.exports = { startScheduler, stopScheduler };
