const qrcode = require('qrcode-terminal');
const config = require('./config');
const { WAClient } = require('./src/wa/client');
const { createHandler } = require('./src/handler');
const { startScheduler } = require('./src/scheduler');
const { startNotify } = require('./src/notify');
const { startPanel } = require('./src/panel/server');
const state = require('./src/state');
const { addOwner } = require('./src/perms');
const { logGroups } = require('./src/groups');

// Charge toutes les commandes du dossier src/commands
// (cette liste est mise à jour sur place par /bot reload)
const commands = require('./src/reload').loadCommands();

// Mode de connexion : QRCODE (scanner un QR code) ou CODE ("Se connecter avec un numéro de téléphone")
const mode = String(config.connectionMode || 'QRCODE').toUpperCase();
const botNumber = String(config.botNumber || '').replace(/\D/g, '');
if (mode === 'CODE' && !botNumber) {
    console.log('⚠️ connectionMode est sur CODE mais botNumber est vide dans config.js : connexion par QR code à la place.');
}

const client = new WAClient({
    authFolder: '.baileys_auth', // garde la session WhatsApp
    ffmpegPath: config.ffmpegPath,
    pairingNumber: mode === 'CODE' ? botNumber : '',
});

client.on('qr', (qr) => {
    state.status = 'qr';
    state.qr = qr;
    console.log('Scanne ce QR code avec WhatsApp (Appareils connectés), ou ouvre le panel admin :');
    qrcode.generate(qr, { small: true });
});

client.on('code', (code) => {
    state.status = 'code';
    state.pairingCode = code;
    const pretty = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
    console.log(`\nCode de connexion : ${pretty}`);
    console.log('Sur le téléphone du bot : WhatsApp → Appareils connectés → Connecter un appareil');
    console.log('→ « Se connecter avec un numéro de téléphone à la place », puis tape ce code.\n');
});

client.on('ready', () => {
    state.status = 'ready';
    state.qr = null;
    state.pairingCode = null;
    state.readyAt = Date.now();
    addOwner(client.info.wid.user); // le compte du bot a toutes les permissions
    console.log(`Bot connecté et prêt ! ${commands.length} commandes chargées.`);
    startScheduler(client);
    startNotify(client);
    logGroups(client).catch(() => {});
});

client.on('disconnected', (reason) => {
    state.status = 'disconnected';
    console.log('Déconnecté :', reason, '— la session a été effacée, il faudra se reconnecter.');
    process.exit(1); // start.bat relance le bot
});

client.on('message_create', createHandler(client, commands));

startPanel(client, commands);
client.initialize().catch((e) => {
    console.error('Démarrage impossible :', e);
    process.exit(1);
});
