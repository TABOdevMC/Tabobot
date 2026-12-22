const config = require('../config');
const { users, DEFAULT_PERMS } = require('./db');
const { digits } = require('./utils');

let owners = new Set(config.admins.map(digits));
let botNumber = null;

// Admin de la config (ou compte du bot) : toutes les permissions
const isOwner = (id) => owners.has(id);

// Appelé quand le bot est connecté : son propre numéro devient owner
const addOwner = (id) => {
    botNumber = digits(id);
    owners.add(botNumber);
};

// /bot reload : relit la liste des admins
function reloadOwners() {
    owners = new Set(config.admins.map(digits));
    if (botNumber) owners.add(botNumber);
}

// Une permission peut être le nom d'une commande (ex. "warn"), d'une catégorie (ex. "sanctions") ou "*" (tout).
// chat = id du groupe : permissions du membre dans ce groupe + permissions par défaut du groupe.
// chat absent (message privé) : permissions configurées pour la personne en privé.
const grants = (perms, command) => perms.includes('*') || perms.includes(command.name) || perms.includes(command.category);

function permsOf(id, chat) {
    if (!chat) return users.getPerms(id);
    return [...new Set([...users.getPerms(DEFAULT_PERMS, chat), ...users.getPerms(id, chat)])];
}

function hasPerm(id, command, chat) {
    if (isOwner(id)) return true;
    return grants(permsOf(id, chat), command);
}

function canUse(id, command, chat) {
    if (command.ownerOnly) return isOwner(id); // ne peut pas être donnée avec /setperms
    return !command.admin || hasPerm(id, command, chat);
}

// Commande utilisable par tout le monde dans cette discussion (publique, ou donnée par défaut dans le groupe)
function isOpenTo(command, chat) {
    if (command.ownerOnly) return false;
    return !command.admin || (!!chat && grants(users.getPerms(DEFAULT_PERMS, chat), command));
}

module.exports = { isOwner, addOwner, reloadOwners, hasPerm, canUse, permsOf, isOpenTo };
