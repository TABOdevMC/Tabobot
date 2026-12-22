const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { events } = require('./db');
const { sleep, pendingSends } = require('./utils');

// Codes de sortie lus par start.bat
const EXIT_STOP = 10;    // /bot stop    : start.bat s'arrête
const EXIT_RESTART = 11; // /bot restart : start.bat relance tout de suite
// (tout autre code = plantage : start.bat relance après 5 s)

const ROOT = path.join(__dirname, '..');

// Éteint (stop) ou redémarre (restart) le bot proprement
async function shutdown(client, mode, by) {
    events.emit('bot', { action: mode, by });

    // Laisse partir les derniers messages (réponse à la commande, notifs) : 30 s max
    const end = Date.now() + 30_000;
    await sleep(300);
    while (pendingSends() > 0 && Date.now() < end) await sleep(300);

    console.log(mode === 'stop' ? 'Arrêt demandé avec /bot stop.' : 'Redémarrage demandé avec /bot restart.');
    // Ferme WhatsApp Web proprement (la session reste enregistrée)
    await Promise.race([client.destroy().catch(() => {}), sleep(15_000)]);

    // Lancé sans start.bat : on relance nous-mêmes, dans une nouvelle fenêtre
    if (mode === 'restart' && !process.env.BOT_LAUNCHER) {
        const bat = path.join(ROOT, 'start.bat');
        const args = fs.existsSync(bat)
            ? ['/c', 'start', 'Bot WhatsApp', bat]
            : ['/c', 'start', 'Bot WhatsApp', process.execPath, path.join(ROOT, 'index.js')];
        spawn('cmd.exe', args, { cwd: ROOT, detached: true, stdio: 'ignore' }).unref();
    }
    process.exit(mode === 'stop' ? EXIT_STOP : EXIT_RESTART);
}

module.exports = { shutdown, EXIT_STOP, EXIT_RESTART };
