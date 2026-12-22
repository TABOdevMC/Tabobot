const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const config = require('./config');
const { createHandler } = require('./src/handler');
const { startScheduler } = require('./src/scheduler');
const { startPanel } = require('./src/panel/server');
const state = require('./src/state');
const { addOwner } = require('./src/perms');
const { logGroups } = require('./src/groups');

// Charge toutes les commandes du dossier src/commands
// (cette liste est mise à jour sur place par /reload)
const commands = require('./src/reload').loadCommands();

const client = new Client({
    authStrategy: new LocalAuth(), // garde la session dans .wwebjs_auth/
    ffmpegPath: config.ffmpegPath,
    authTimeoutMs: 120_000, // WhatsApp Web peut être long à charger avec une session existante
    puppeteer: {
        // Utilise Microsoft Edge (déjà installé sur Windows) au lieu du Chrome de puppeteer
        executablePath: config.browserPath,
    },
});

client.on('qr', (qr) => {
    state.status = 'qr';
    state.qr = qr;
    console.log('Scanne ce QR code avec WhatsApp (Appareils connectés), ou ouvre le panel admin :');
    qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
    state.status = 'ready';
    state.qr = null;
    state.readyAt = Date.now();
    addOwner(client.info.wid.user); // le compte du bot a toutes les permissions
    console.log(`Bot connecté et prêt ! ${commands.length} commandes chargées.`);
    startScheduler(client);
    logGroups(client).catch(() => {});
});

client.on('disconnected', (reason) => {
    state.status = 'disconnected';
    console.log('Déconnecté :', reason);
    process.exit(1); // start.bat relance le bot
});

// message_create capte aussi les messages envoyés depuis le compte du bot
client.on('message_create', createHandler(client, commands));

startPanel(client, commands);
client.initialize();
