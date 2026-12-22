const config = require('../config');
const { groupOverrides } = require('./db');
const { chatIdOf } = require('./utils');

const normalize = (s) => String(s || '').trim().toLowerCase();
const names = new Map(); // id du groupe -> nom (cache)
let mode = 'NONE';
let wanted = [];
let overrides = new Map(); // groupes ajoutés (true) ou retirés (false) avec /group

// Relit config.js et la base (au démarrage et avec /bot reload)
function reloadGroups() {
    mode = String(config.defaultGroupsMode || 'NONE').toUpperCase() === 'ALL' ? 'ALL' : 'NONE';
    wanted = (config.activeGroups || []).map(normalize).filter(Boolean);
    overrides = new Map(groupOverrides.all().map((o) => [o.id, !!o.active]));
}
reloadGroups();
const getMode = () => mode;

// Le bot est-il actif dans ce groupe ?
//   1. /group add ou /group delete l'emportent
//   2. mode 'ALL' : tous les groupes
//   3. mode 'NONE' : seulement ceux de config.activeGroups
function isActiveGroup(id, name) {
    if (name) names.set(id, name);
    if (overrides.has(id)) return overrides.get(id);
    if (mode === 'ALL') return true;
    return wanted.includes(normalize(id)) || wanted.includes(normalize(names.get(id)));
}

// Même chose à partir d'un message (récupère le nom du groupe si besoin)
async function isActiveGroupMsg(msg) {
    const id = chatIdOf(msg);
    if (!overrides.has(id) && mode === 'NONE' && !names.has(id) && !wanted.includes(normalize(id))) {
        const chat = await msg.getChat().catch(() => null);
        if (chat) names.set(id, chat.name);
    }
    return isActiveGroup(id);
}

// /group add | /group delete
function setGroupActive(id, active, name, by) {
    groupOverrides.set(id, active, name, by);
    overrides.set(id, active);
    if (name) names.set(id, name);
}

// Affiche dans la console la liste des groupes et s'ils sont actifs
async function logGroups(client) {
    const groups = (await client.getChats()).filter((c) => c.isGroup);
    console.log(`Groupes (✔ = actif, mode ${mode}) :`);
    for (const g of groups) console.log(`  ${isActiveGroup(g.id._serialized, g.name) ? '✔' : '✘'} ${g.name}  →  ${g.id._serialized}`);

    const found = new Set(groups.flatMap((g) => [normalize(g.id._serialized), normalize(g.name)]));
    for (const w of wanted) if (!found.has(w)) console.log(`  ⚠️ "${w}" (dans activeGroups) ne correspond à aucun groupe du bot.`);
}

module.exports = { getMode, reloadGroups, isActiveGroup, isActiveGroupMsg, setGroupActive, logGroups };
