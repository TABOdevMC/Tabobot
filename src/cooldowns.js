const config = require('../config');
const { cooldowns } = require('./db');

// Cooldowns des commandes, en secondes. Ordre de priorité :
//   1. cooldown personnalisé d'un membre (/cooldown ou panel)
//   2. config.cooldowns.<commande> (nom ou alias, avec ou sans le préfixe, majuscules ignorées)
//   3. cooldown prévu dans le fichier de la commande
//   4. config.cooldowns.default
const clean = (k) => String(k).trim().toLowerCase().replace(/^[/!.#]/, '');
const seconds = (v) => (v !== '' && v !== null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : undefined);

function fromConfig(command) {
    const cd = config.cooldowns || {};
    const names = [command.name, ...(command.aliases || [])].map(clean);
    for (const [k, v] of Object.entries(cd)) {
        if (k !== 'default' && names.includes(clean(k))) return seconds(v);
    }
    return undefined;
}

function cooldownFor(user, command) {
    const custom = cooldowns.get(user, command.name);
    if (custom !== undefined) return custom;
    return fromConfig(command) ?? seconds(command.cooldown) ?? seconds(config.cooldowns?.default) ?? 0;
}

// Erreurs dans config.cooldowns (commande inconnue, valeur invalide) : affichées au démarrage et par /bot reload
function checkCooldownConfig(commands) {
    const problems = [];
    for (const [k, v] of Object.entries(config.cooldowns || {})) {
        if (k !== 'default' && !commands.some((c) => [c.name, ...(c.aliases || [])].map(clean).includes(clean(k)))) {
            problems.push(`« ${k} » n'est pas une commande`);
        } else if (seconds(v) === undefined) {
            problems.push(`« ${k} » : ${JSON.stringify(v)} n'est pas un nombre de secondes valide`);
        }
    }
    return problems;
}

module.exports = { cooldownFor, checkCooldownConfig };
