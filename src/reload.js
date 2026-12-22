const fs = require('fs');
const path = require('path');
const config = require('../config');
const { reloadOwners } = require('./perms');
const { reloadForbidden } = require('./moderation');
const { reloadGroups } = require('./groups');
const { checkCooldownConfig } = require('./cooldowns');

const CONFIG_PATH = require.resolve('../config');
const COMMANDS_DIR = path.join(__dirname, 'commands');

// Réglages lus une seule fois au démarrage : les changer demande un redémarrage
const NEED_RESTART = ['panel', 'connectionMode', 'botNumber', 'ffmpegPath'];

function loadCommands() {
    return fs.readdirSync(COMMANDS_DIR)
        .filter((f) => f.endsWith('.js'))
        .flatMap((f) => require(path.join(COMMANDS_DIR, f)));
}

// Relit config.js en gardant le même objet : tous les fichiers qui l'utilisent voient les nouvelles valeurs
function reloadConfig() {
    const oldEntry = require.cache[CONFIG_PATH];
    const before = JSON.stringify(NEED_RESTART.map((k) => config[k]));
    delete require.cache[CONFIG_PATH];
    let fresh;
    try {
        fresh = require(CONFIG_PATH);
    } catch (e) {
        require.cache[CONFIG_PATH] = oldEntry; // on garde l'ancienne config
        throw new Error(`config.js contient une erreur, l'ancienne config est gardée :\n${e.message.split('\n')[0]}`);
    }
    for (const key of Object.keys(config)) delete config[key];
    Object.assign(config, fresh);
    require.cache[CONFIG_PATH].exports = config;

    const changed = NEED_RESTART.filter((k, i) => JSON.stringify(config[k]) !== JSON.stringify(JSON.parse(before)[i]));
    return changed;
}

// Recharge les fichiers de commandes ; en cas d'erreur, les anciennes commandes restent
function reloadCommands(commands) {
    const files = fs.readdirSync(COMMANDS_DIR).filter((f) => f.endsWith('.js')).map((f) => path.join(COMMANDS_DIR, f));
    const saved = files.map((f) => [f, require.cache[f]]);
    for (const f of files) delete require.cache[f];
    try {
        const fresh = loadCommands();
        commands.splice(0, commands.length, ...fresh);
        return fresh.length;
    } catch (e) {
        for (const [f, entry] of saved) if (entry) require.cache[f] = entry;
        throw new Error(`Une commande contient une erreur, les anciennes sont gardées :\n${e.message.split('\n')[0]}`);
    }
}

// /reload : config.js, commandes, admins, mots interdits, groupes actifs
function reloadAll(commands) {
    const needRestart = reloadConfig();
    const count = reloadCommands(commands);
    reloadOwners();
    reloadForbidden();
    reloadGroups();
    return { commands: count, needRestart, cooldownProblems: checkCooldownConfig(commands) };
}

module.exports = { loadCommands, reloadAll };
