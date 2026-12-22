const config = require('../config');
const { users } = require('./db');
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

// /reload : relit la liste des admins
function reloadOwners() {
    owners = new Set(config.admins.map(digits));
    if (botNumber) owners.add(botNumber);
}

// Une permission peut être le nom d'une commande (ex. "warn"), d'une catégorie (ex. "sanctions") ou "*" (tout)
function hasPerm(id, command) {
    if (isOwner(id)) return true;
    const perms = users.getPerms(id);
    return perms.includes('*') || perms.includes(command.name) || perms.includes(command.category);
}

function canUse(id, command) {
    if (command.ownerOnly) return isOwner(id); // ne peut pas être donnée avec /setperms
    return !command.admin || hasPerm(id, command);
}

module.exports = { isOwner, addOwner, reloadOwners, hasPerm, canUse };
