// ---------- Outils ----------
const $ = (sel, root = document) => root.querySelector(sel);

// Gabarit HTML qui échappe toutes les valeurs (les noms WhatsApp ne sont pas fiables)
class Raw { constructor(s) { this.s = s; } }
const raw = (s) => new Raw(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = (strings, ...values) => raw(strings.reduce((out, s, i) => {
    if (i === 0) return s;
    const v = values[i - 1];
    const part = v instanceof Raw ? v.s : Array.isArray(v) ? v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('') : esc(v);
    return out + part + s;
}, ''));

const fmtDate = (ts) => (ts ? new Date(ts).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtNum = (n) => Number(n || 0).toLocaleString('fr-FR');
function fmtDuration(ms) {
    const parts = [];
    for (const [l, s] of [['j', 864e5], ['h', 36e5], ['min', 6e4]]) {
        const n = Math.floor(ms / s);
        if (n) { parts.push(n + l); ms -= n * s; }
    }
    return parts.slice(0, 2).join(' ') || '< 1 min';
}

async function api(method, url, body) {
    const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/login') { showLogin(); throw new Error('Session expirée'); }
    if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
    return data;
}

function toast(text, isError = false) {
    const t = $('#toast');
    t.textContent = text;
    t.className = `toast${isError ? ' err' : ''}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.add('hidden'), 3500);
}

// Exécute une action et affiche le résultat
async function run(fn, success) {
    try {
        const r = await fn();
        if (success) toast(typeof success === 'function' ? success(r) : success);
        return r;
    } catch (e) {
        toast(e.message, true);
        return null;
    }
}

const render = (el, content) => { el.innerHTML = content.s; };
const openModal = (content) => { render($('#modal-body'), content); $('#modal').classList.remove('hidden'); };
const closeModal = () => $('#modal').classList.add('hidden');

const TYPES = { warn: ['Avertissement', 'orange'], mute: ['Mute', 'orange'], tempban: ['Exclusion', 'red'] };
const STATES = { ready: 'Connecté', qr: 'En attente du QR code', code: 'En attente du code de connexion', starting: 'Démarrage…', disconnected: 'Déconnecté' };

function sanctionState(s) {
    if (s.type === 'warn') return html`<span class="badge">—</span>`;
    const active = s.active && (!s.expires || s.expires > Date.now());
    if (!active) return html`<span class="badge">Terminée</span>`;
    return html`<span class="badge green">Active${s.expires ? ` · ${fmtDuration(s.expires - Date.now())}` : ' · permanente'}</span>`;
}

// Cache des groupes et métadonnées
let meta = null;
let groups = null;
const groupName = (id) => groups?.find((g) => g.id === id)?.name || id || '—';
async function loadGroups() {
    groups = await api('GET', '/api/groups').catch(() => groups || []);
    return groups;
}
// Filtre par groupe partagé entre les pages (vide = tous les groupes)
let groupFilter = '';
const filterQuery = (first = '?') => (groupFilter ? `${first}chat=${encodeURIComponent(groupFilter)}` : '');
const groupFilterSelect = (id) => html`<label style="flex-direction:row;align-items:center;gap:8px;flex:0 1 320px">Groupe
    <select id="${id}"><option value="">Tous les groupes</option>${groupOptions(groupFilter)}</select></label>`;
const groupOptions = (selected) => (groups || []).map((g) => html`<option value="${g.id}" ${raw(g.id === selected ? 'selected' : '')}>${g.name}</option>`);

// Pastilles de permissions cliquables pour un utilisateur (ou '@default') dans un groupe (ou en privé si chat vide)
async function permsChips(container, user, chat) {
    const q = `user=${encodeURIComponent(user)}${chat ? `&chat=${encodeURIComponent(chat)}` : ''}`;
    const { perms: list } = await api('GET', `/api/perms?${q}`);
    const perms = new Set(list);
    render(container, html`<div class="chips">${meta.perms.map((p) => html`<span class="chip ${raw(perms.has(p) ? 'on' : '')}" data-perm="${p}">${p === '*' ? '* (tout)' : p}</span>`)}</div>`);
    container.onclick = async (e) => {
        const p = e.target.dataset.perm;
        if (!p) return;
        perms.has(p) ? perms.delete(p) : perms.add(p);
        const r = await run(() => api('PUT', '/api/perms', { user, chat: chat || null, perms: [...perms] }), 'Permissions mises à jour');
        if (r) e.target.classList.toggle('on', perms.has(p));
        else perms.has(p) ? perms.delete(p) : perms.add(p);
    };
}

// ---------- Pages ----------
const pages = {
    async dashboard(el) {
        const s = await api('GET', '/api/status');
        const t = s.totals;
        render(el, html`
            <div class="page-head"><div><h2>Tableau de bord</h2>
                <p class="muted">${s.me ? `Connecté en tant que ${s.me.name || ''} (+${s.me.id})` : STATES[s.status]}</p></div></div>
            ${s.qr ? html`<div class="card qr" style="margin-bottom:14px"><img src="${s.qr}" width="220" height="220" alt="QR code">
                <div><h3>Connecte le bot</h3><p class="muted">Dans WhatsApp : Paramètres → Appareils connectés → Connecter un appareil, puis scanne ce code.<br>La page se met à jour toute seule.</p></div></div>` : ''}
            ${s.pairingCode ? html`<div class="card qr" style="margin-bottom:14px"><div style="font-size:40px;font-weight:800;letter-spacing:6px;font-family:monospace">${s.pairingCode.length === 8 ? s.pairingCode.slice(0, 4) + '-' + s.pairingCode.slice(4) : s.pairingCode}</div>
                <div><h3>Connecte le bot avec ce code</h3><p class="muted">Sur le téléphone du bot : WhatsApp → Appareils connectés → Connecter un appareil → « Se connecter avec un numéro de téléphone à la place », puis tape ce code.<br>La page se met à jour toute seule.</p></div></div>` : ''}
            <div class="grid stats">
                <div class="card stat"><b>${fmtNum(t.users)}</b><span>membres connus</span></div>
                <div class="card stat"><b>${fmtNum(t.messages)}</b><span>messages comptés</span></div>
                <div class="card stat"><b>${fmtNum(t.commands)}</b><span>commandes utilisées</span></div>
                <div class="card stat"><b>${fmtNum(t.activeSanctions)}</b><span>mutes / exclusions actifs</span></div>
                <div class="card stat"><b>${fmtNum(t.reports)}</b><span>signalements</span></div>
                <div class="card stat"><b>${s.readyAt ? fmtDuration(Date.now() - s.readyAt) : '—'}</b><span>connecté depuis</span></div>
            </div>
            <div class="section"><h3>Top 5 des membres</h3>
                <div class="table-wrap">${s.top.length ? html`<table><tr><th>#</th><th>Membre</th><th>Messages</th><th>Dernier message</th></tr>
                    ${s.top.map((u, i) => html`<tr class="clickable" data-user="${u.id}"><td>${i + 1}</td><td>${u.name || ''} <span class="muted">+${u.id}</span></td><td>${fmtNum(u.messages)}</td><td>${fmtDate(u.last_seen)}</td></tr>`)}
                </table>` : html`<div class="empty">Aucun message compté pour l'instant.</div>`}</div></div>`);
    },

    async groupes(el) {
        render(el, html`<div class="page-head"><h2>Groupes</h2></div><div class="card muted">Chargement…</div>`);
        await loadGroups();
        render(el, html`
            <div class="page-head"><div><h2>Groupes</h2><p class="muted">Le bot doit être admin d'un groupe pour supprimer des messages et exclure des membres.<br>
                Mode <b>${meta.groupsMode}</b> (defaultGroupsMode dans config.js) : ${meta.groupsMode === 'ALL' ? 'tous les groupes sont actifs, sauf ceux désactivés.' : 'seuls les groupes de activeGroups et ceux activés ici sont actifs.'}<br>
                Clique sur un groupe pour le gérer.</p></div>
                <button class="btn primary" id="new-group">Créer un groupe</button></div>
            <div class="grid two">
                <div class="table-wrap" id="groups-table">${groups.length ? html`<table><tr><th>Nom</th><th>Membres</th><th>Actif</th><th>Bot admin</th></tr>
                    ${groups.map((g) => html`<tr><td><a href="#" data-group="${g.id}"><b>${g.name}</b></a><br><code class="muted" style="user-select:all;font-size:12px">${g.id}</code></td><td>${g.participants}</td>
                        <td><button class="btn small ${raw(g.active ? '' : 'primary')}" data-toggle="${g.id}" data-active="${g.active ? '0' : '1'}">${g.active ? 'Désactiver' : 'Activer'}</button>
                            ${g.active ? html`<span class="badge green">Actif</span>` : html`<span class="badge">Inactif</span>`}</td>
                        <td>${g.botAdmin ? html`<span class="badge green">Oui</span>` : html`<span class="badge red">Non</span>`}</td></tr>`)}
                </table>` : html`<div class="empty">Aucun groupe (ou bot non connecté).</div>`}</div>
                <form class="card form" id="send-form"><h3>Envoyer un message</h3>
                    <label>Groupe<select name="chat" required>${groupOptions()}</select></label>
                    <label>Message<textarea name="text" required placeholder="Le bot l'enverra avec ses délais habituels."></textarea></label>
                    <button class="btn primary">Envoyer</button>
                </form>
            </div>`);
        $('#new-group', el).onclick = () => createGroupModal(() => pages.groupes(el));
        $('#groups-table', el).onclick = async (e) => {
            const link = e.target.closest('[data-group]');
            if (link) { e.preventDefault(); return run(() => groupModal(link.dataset.group, () => pages.groupes(el))); }
            const id = e.target.dataset.toggle;
            if (!id) return;
            const active = e.target.dataset.active === '1';
            const ok = await run(() => api('POST', `/api/groups/${encodeURIComponent(id)}/active`, { active }), active ? 'Bot activé dans ce groupe' : 'Bot désactivé dans ce groupe');
            if (ok) pages.groupes(el);
        };
        $('#send-form', el).onsubmit = async (e) => {
            e.preventDefault();
            const f = new FormData(e.target);
            const ok = await run(() => api('POST', `/api/groups/${encodeURIComponent(f.get('chat'))}/message`, { text: f.get('text') }), 'Message envoyé');
            if (ok) e.target.reset();
        };
    },

    async membres(el) {
        render(el, html`
            <div class="page-head"><h2>Membres</h2>
                <input id="search" placeholder="Rechercher un nom ou un numéro…" style="max-width:320px"></div>
            <div id="list" class="table-wrap"></div>`);
        const list = $('#list', el);
        const load = async (q = '') => {
            const users = await api('GET', `/api/users?q=${encodeURIComponent(q)}`);
            render(list, users.length ? html`<table><tr><th>Membre</th><th>Messages</th><th>Médias</th><th>Permissions en privé</th><th>Dernier message</th></tr>
                ${users.map((u) => html`<tr class="clickable" data-user="${u.id}">
                    <td>${u.name || ''} <span class="muted">+${u.id}</span> ${u.owner ? html`<span class="badge green">admin</span>` : ''}</td>
                    <td>${fmtNum(u.messages)}</td><td>${fmtNum(u.medias)}</td>
                    <td>${JSON.parse(u.perms || '[]').join(', ') || html`<span class="muted">—</span>`}</td>
                    <td>${fmtDate(u.last_seen)}</td></tr>`)}</table>` : html`<div class="empty">Aucun membre trouvé.</div>`);
        };
        let timer;
        $('#search', el).oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => load(e.target.value.trim()), 250); };
        await load();
    },

    async sanctions(el) {
        await loadGroups();
        render(el, html`
            <div class="page-head"><h2>Sanctions</h2>
                <div class="row" style="flex:0"><button class="btn primary" id="new-sanction">Nouvelle sanction</button></div></div>
            <div class="row" style="margin-bottom:12px;align-items:center">${groupFilterSelect('s-group')}
                <label style="flex-direction:row;align-items:center;gap:8px;flex:0 0 auto">
                <input type="checkbox" id="only-active" style="width:auto"> Seulement les mutes / exclusions actifs</label></div>
            <div id="list" class="table-wrap"></div>`);
        const list = $('#list', el);
        const load = async () => {
            const rows = await api('GET', `/api/sanctions?active=${$('#only-active').checked ? '1' : '0'}${filterQuery('&')}`);
            render(list, rows.length ? html`<table><tr><th>#</th><th>Type</th><th>Membre</th><th>Raison</th><th>Groupe</th><th>Date</th><th>État</th><th></th></tr>
                ${rows.map((s) => html`<tr>
                    <td>${s.id}</td><td><span class="badge ${TYPES[s.type]?.[1] || ''}">${TYPES[s.type]?.[0] || s.type}</span></td>
                    <td><a href="#" data-user="${s.user}">+${s.user}</a></td><td>${s.reason}</td><td>${groupName(s.chat)}</td>
                    <td>${fmtDate(s.created)}<br><span class="muted">par ${s.by === 'panel' || s.by === 'bot' ? s.by : '+' + s.by}</span></td>
                    <td>${sanctionState(s)}</td>
                    <td class="row" style="flex-wrap:nowrap">
                        ${s.type !== 'warn' && s.active && (!s.expires || s.expires > Date.now()) ? html`<button class="btn small" data-end="${s.id}">Terminer</button>` : ''}
                        <button class="btn small danger" data-del="${s.id}">Supprimer</button></td></tr>`)}
                </table>` : html`<div class="empty">Aucune sanction.</div>`);
        };
        $('#only-active', el).onchange = load;
        $('#s-group', el).onchange = (e) => { groupFilter = e.target.value; load(); };
        list.onclick = async (e) => {
            const end = e.target.dataset.end, del = e.target.dataset.del;
            if (end) { await run(() => api('POST', `/api/sanctions/${end}/end`), (r) => r.message); load(); }
            if (del && confirm(`Supprimer définitivement la sanction #${del} de l'historique ?`)) {
                await run(() => api('DELETE', `/api/sanctions/${del}`), 'Sanction supprimée'); load();
            }
        };
        $('#new-sanction', el).onclick = () => sanctionModal(null, load);
        await load();
    },

    async signalements(el) {
        await loadGroups();
        render(el, html`<div class="page-head"><h2>Signalements</h2></div>
            <div class="row" style="margin-bottom:12px">${groupFilterSelect('r-group')}</div>
            <div id="list" class="table-wrap"></div>`);
        const list = $('#list', el);
        $('#r-group', el).onchange = (e) => { groupFilter = e.target.value; load(); };
        const load = async () => {
            const rows = await api('GET', `/api/reports${filterQuery()}`);
            render(list, rows.length ? html`<table><tr><th>#</th><th>Signalé</th><th>Par</th><th>Raison</th><th>Groupe</th><th>Date</th><th></th></tr>
                ${rows.map((r) => html`<tr><td>${r.id}</td><td><a href="#" data-user="${r.user}">+${r.user}</a></td><td><a href="#" data-user="${r.by}">+${r.by}</a></td>
                    <td>${r.reason}</td><td>${groupName(r.chat)}</td><td>${fmtDate(r.created)}</td>
                    <td><button class="btn small danger" data-del="${r.id}">Classer</button></td></tr>`)}</table>` : html`<div class="empty">Aucun signalement.</div>`);
        };
        list.onclick = async (e) => {
            if (e.target.dataset.del) { await run(() => api('DELETE', `/api/reports/${e.target.dataset.del}`), 'Signalement classé'); load(); }
        };
        await load();
    },

    async notifications(el) {
        await loadGroups();
        const LABELS = { mc: '⛏️ Serveur Minecraft', sanctions: '🛡️ Sanctions', reports: '🚨 Signalements', bot: '🤖 Bot' };
        const chatLabel = (id) => (id.endsWith('@g.us') ? groupName(id) : `Privé +${id.split('@')[0]}`);
        render(el, html`
            <div class="page-head"><div><h2>Notifications</h2>
                <p class="muted">Messages envoyés automatiquement dans une discussion. Aussi réglables avec ${meta.prefix}notif dans WhatsApp.</p></div></div>
            <div class="card section"><h3>Nouvelle notification</h3>
                <form class="row" id="n-form" style="align-items:flex-end">
                    <label>Envoyer dans<select name="chat" id="n-chat"><option value="">Groupe…</option>${groupOptions()}<option value="private">Discussion privée (numéro)…</option></select></label>
                    <label id="n-number-wrap" style="display:none">Numéro<input name="number" placeholder="33612345678"></label>
                    <label>Type<select name="type" id="n-type">${Object.entries(LABELS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
                    <label id="n-target-wrap">Cible<span id="n-target"></span></label>
                    <button class="btn primary">Ajouter</button>
                </form></div>
            <div id="list" class="table-wrap"></div>`);
        const form = $('#n-form', el);
        const targetField = () => {
            const type = $('#n-type', el).value;
            $('#n-target-wrap', el).style.display = type === 'bot' ? 'none' : '';
            render($('#n-target', el), type === 'mc'
                ? html`<input name="target" placeholder="play.exemple.com">`
                : html`<select name="target"><option value="">Tous les groupes</option>${groupOptions()}</select>`);
        };
        $('#n-type', el).onchange = targetField;
        $('#n-chat', el).onchange = (e) => { $('#n-number-wrap', el).style.display = e.target.value === 'private' ? '' : 'none'; };
        targetField();

        const list = $('#list', el);
        const load = async () => {
            const rows = await api('GET', '/api/notifs');
            render(list, rows.length ? html`<table><tr><th>#</th><th>Discussion</th><th>Type</th><th>Cible</th><th>Créée</th><th></th></tr>
                ${rows.map((n) => html`<tr><td>${n.id}</td><td>${chatLabel(n.chat)}</td><td>${LABELS[n.type] || n.type}</td>
                    <td>${n.type === 'bot' ? '—' : n.type === 'mc' ? n.target : n.target ? groupName(n.target) : 'Tous les groupes'}</td>
                    <td>${fmtDate(n.created)}<br><span class="muted">par ${n.by === 'panel' ? 'panel' : '+' + n.by}</span></td>
                    <td><button class="btn small danger" data-del="${n.id}">Supprimer</button></td></tr>`)}</table>`
                : html`<div class="empty">Aucune notification.</div>`);
        };
        form.onsubmit = async (e) => {
            e.preventDefault();
            const f = new FormData(form);
            const chat = f.get('chat') === 'private' ? f.get('number') : f.get('chat');
            const r = await run(() => api('POST', '/api/notifs', { chat, type: f.get('type'), target: f.get('target') || '' }), (x) => x.message);
            if (r) load();
        };
        list.onclick = async (e) => {
            const id = e.target.dataset.del;
            if (id && confirm(`Supprimer la notification #${id} ?`)) { await run(() => api('DELETE', `/api/notifs/${id}`), 'Notification supprimée'); load(); }
        };
        await load();
    },

    async commandes(el) {
        const cats = {};
        for (const c of meta.commands) (cats[c.category] ||= []).push(c);
        render(el, html`
            <div class="page-head"><div><h2>Commandes</h2><p class="muted">🔒 = demande une permission. 👑 = admins de config.js uniquement. Les admins de config.js ont toutes les permissions.</p></div></div>
            <div class="grid two">${Object.entries(cats).map(([cat, cmds]) => html`<div class="card"><h3 style="text-transform:capitalize">${cat}</h3>
                <table>${cmds.map((c) => html`<tr><td style="white-space:nowrap">${c.ownerOnly ? '👑 ' : c.admin ? '🔒 ' : ''}<b>${meta.prefix}${c.name}</b></td><td>${c.description}<br><span class="muted">${c.usage}</span></td></tr>`)}</table></div>`)}</div>
            <div class="grid two section">
                <div class="card"><h3>Admins (config.js)</h3><p>${meta.admins.map((a) => '+' + a).join(', ')}</p></div>
                <div class="card"><h3>Mots interdits (config.js)</h3><div class="chips">${meta.forbiddenWords.map((w) => html`<span class="chip">${w}</span>`)}</div></div>
            </div>`);
    },
};

// ---------- Fiche membre ----------
async function userModal(id) {
    if (!groups) await loadGroups();
    const d = await api('GET', `/api/users/${id}${filterQuery()}`);
    const u = d.user;

    openModal(html`
        <h2>${u.name || 'Sans nom'} ${u.owner ? html`<span class="badge green">admin</span>` : ''}</h2>
        <p class="muted">+${u.id} · rang #${u.rank} · vu pour la 1re fois le ${fmtDate(u.first_seen)}</p>
        <div class="kv section">
            <div><b>${fmtNum(u.messages)}</b><span>messages</span></div><div><b>${fmtNum(u.words)}</b><span>mots</span></div>
            <div><b>${fmtNum(u.medias)}</b><span>médias</span></div><div><b>${fmtNum(u.stickers)}</b><span>stickers</span></div>
            <div><b>${fmtNum(u.commands)}</b><span>commandes</span></div><div><b>${fmtDate(u.last_seen)}</b><span>dernier message</span></div>
        </div>

        <div class="section"><h3>Sanctionner</h3>
            ${u.owner ? html`<p class="muted">Les admins de config.js ne peuvent pas être sanctionnés.</p>` : html`<button class="btn" id="u-sanction">Nouvelle sanction…</button>`}</div>

        <div class="section"><h3>Permissions</h3>
            ${u.owner ? html`<p class="muted">Admin dans config.js : toutes les permissions, partout.</p>` : html`
            <label style="flex-direction:row;align-items:center;gap:8px;max-width:420px;margin-bottom:10px">Où
                <select id="u-perms-scope"><option value="">En privé</option>${groupOptions(groupFilter)}</select></label>
            <div id="u-perms"></div>
            <p class="muted" style="margin-top:8px">Clique pour activer ou retirer. Une catégorie (ex. sanctions) donne toutes ses commandes.
                Dans un groupe, le membre a aussi les permissions par défaut du groupe (fiche du groupe).</p>`}</div>

        <div class="section row" style="align-items:center">${groupFilterSelect('u-group')}
            <p class="muted" style="flex:1">Sanctions, trophées et signalements ${groupFilter ? 'de ce groupe' : 'de tous les groupes'}.</p></div>

        <div class="section"><h3>Sanctions (${d.sanctions.length})</h3>
            ${d.sanctions.length ? html`<div class="table-wrap"><table>${d.sanctions.map((s) => html`<tr><td>#${s.id}</td><td><span class="badge ${TYPES[s.type]?.[1] || ''}">${TYPES[s.type]?.[0] || s.type}</span></td><td>${s.reason}</td><td>${groupName(s.chat)}</td><td>${fmtDate(s.created)}</td><td>${sanctionState(s)}</td></tr>`)}</table></div>` : html`<p class="muted">Aucune.</p>`}</div>

        <div class="section"><h3>Trophées (${d.trophies.length})</h3>
            <div class="chips" id="u-trophies">${d.trophies.map((t) => html`<span class="chip on" title="Cliquer pour retirer" data-trophy="${t.id}">🏆 ${t.trophy} · ${t.chat ? groupName(t.chat) : 'sans groupe'} ×</span>`)}</div>
            <form class="row" id="u-trophy-form" style="margin-top:10px">
                <input name="trophy" placeholder="Nouveau trophée" required>
                <select name="chat" required><option value="">Groupe du trophée…</option>${groupOptions(groupFilter)}</select>
                <label style="flex-direction:row;align-items:center;gap:6px;flex:0 0 auto"><input type="checkbox" name="announce" style="width:auto"> Annoncer</label>
                <button class="btn">Donner</button></form></div>

        <div class="section"><h3>Cooldowns personnalisés</h3>
            <div class="chips" id="u-cooldowns">${d.cooldowns.map((c) => html`<span class="chip on" title="Cliquer pour retirer" data-cd="${c.command}">${meta.prefix}${c.command} : ${c.seconds} s ×</span>`)}</div>
            <form class="row" id="u-cd-form" style="margin-top:10px">
                <select name="command">${meta.commands.map((c) => html`<option>${c.name}</option>`)}</select>
                <input name="seconds" type="number" min="0" placeholder="Secondes" required>
                <button class="btn">Définir</button></form></div>

        ${d.reports.length ? html`<div class="section"><h3>Signalements reçus (${d.reports.length})</h3>
            <div class="table-wrap"><table>${d.reports.map((r) => html`<tr><td>#${r.id}</td><td>${r.reason}</td><td>par +${r.by}</td><td>${groupName(r.chat)}</td><td>${fmtDate(r.created)}</td></tr>`)}</table></div></div>` : ''}`);

    const body = $('#modal-body');
    const reload = () => userModal(id);
    $('#u-group', body).onchange = (e) => { groupFilter = e.target.value; reload(); };
    $('#u-sanction', body)?.addEventListener('click', () => sanctionModal(id, null));
    if (!u.owner) {
        const scope = $('#u-perms-scope', body);
        const show = () => permsChips($('#u-perms', body), id, scope.value);
        scope.onchange = show;
        show();
    }
    $('#u-trophies', body).onclick = async (e) => {
        const t = e.target.dataset.trophy;
        if (t && confirm('Retirer ce trophée ?')) { await run(() => api('DELETE', `/api/trophies/${t}`), 'Trophée retiré'); reload(); }
    };
    $('#u-trophy-form', body).onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        await run(() => api('POST', `/api/users/${id}/trophies`, { trophy: f.get('trophy'), chat: f.get('chat'), announce: f.get('announce') === 'on' }), 'Trophée donné');
        reload();
    };
    $('#u-cooldowns', body).onclick = async (e) => {
        const c = e.target.dataset.cd;
        if (c) { await run(() => api('DELETE', `/api/users/${id}/cooldowns/${c}`), 'Cooldown retiré'); reload(); }
    };
    $('#u-cd-form', body).onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        await run(() => api('POST', `/api/users/${id}/cooldowns`, { command: f.get('command'), seconds: Number(f.get('seconds')) }), 'Cooldown défini');
        reload();
    };
}

// ---------- Gestion d'un groupe ----------
async function groupModal(id, onChange) {
    const g = await api('GET', `/api/groups/${encodeURIComponent(id)}`);
    const base = `/api/groups/${encodeURIComponent(id)}`;
    const reload = () => { onChange?.(); return groupModal(id, onChange); };
    const check = (name, value, label) => html`<label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="${name}" style="width:auto" ${raw(value ? 'checked' : '')}> ${label}</label>`;

    openModal(html`
        <div class="row" style="align-items:center;flex-wrap:nowrap">
            ${g.picture ? html`<img class="avatar" src="${g.picture}" width="64" height="64" style="border-radius:50%;object-fit:cover">` : html`<div class="avatar-ph">👥</div>`}
            <div style="flex:1"><h2>${g.name}</h2><p class="muted"><code style="user-select:all">${g.id}</code> · ${g.participants.length} membres${g.createdAt ? ` · créé le ${fmtDate(g.createdAt)}` : ''}</p></div>
        </div>
        <div class="badges section">
            ${g.active ? html`<span class="badge green">Bot actif</span>` : html`<span class="badge">Bot inactif</span>`}
            ${g.botAdmin ? html`<span class="badge green">Bot admin du groupe</span>` : html`<span class="badge red">Bot pas admin du groupe</span>`}
        </div>
        ${g.botAdmin ? '' : html`<p class="muted">⚠️ Le bot n'est pas admin de ce groupe : la plupart des modifications seront refusées par WhatsApp. Nomme-le admin depuis un téléphone.</p>`}

        <form class="form section" id="g-info"><h3>Infos et réglages</h3>
            <label>Nom<input name="name" value="${g.name}" maxlength="100" required></label>
            <label>Description<textarea name="description">${g.description}</textarea></label>
            ${check('messagesAdminsOnly', g.messagesAdminsOnly, 'Seuls les admins peuvent envoyer des messages')}
            ${check('infoAdminsOnly', g.infoAdminsOnly, 'Seuls les admins peuvent modifier les infos du groupe')}
            ${check('addMembersAdminsOnly', g.addMembersAdminsOnly, 'Seuls les admins peuvent ajouter des membres')}
            <div><button class="btn primary">Enregistrer</button></div>
        </form>

        <div class="section"><h3>Permissions par défaut</h3>
            <p class="muted" style="margin-bottom:8px">Données à tous les membres de ce groupe. Les commandes cochées s'affichent sans 🔒 dans ${meta.prefix}help ici.</p>
            <div id="g-perms"></div>
            <div id="g-perms-users" style="margin-top:10px"></div></div>

        <div class="section"><h3>Photo</h3>
            <div class="row" style="flex:0"><input type="file" id="g-photo" accept="image/jpeg,image/png,image/webp">
                <button class="btn" id="g-photo-del">Supprimer la photo</button></div></div>

        <div class="section"><h3>Lien d'invitation</h3>
            <div class="row"><input id="g-link" readonly placeholder="Clique sur Afficher" style="flex:3">
                <button class="btn" id="g-link-show">Afficher</button>
                <button class="btn danger" id="g-link-revoke">Réinitialiser</button></div></div>

        <div class="section"><h3>Demandes pour rejoindre</h3><div id="g-requests"><button class="btn" id="g-req-load">Voir les demandes</button></div></div>

        <div class="section"><h3>Membres (${g.participants.length})</h3>
            <form class="row" id="g-add" style="margin-bottom:10px">
                <input name="numbers" placeholder="Numéros à ${meta.directAdd ? 'ajouter' : 'inviter (lien envoyé en privé)'}, séparés par des virgules (ex. 33612345678)" required style="flex:3">
                <button class="btn">${meta.directAdd ? 'Ajouter' : 'Inviter'}</button></form>
            <div class="table-wrap"><table id="g-members"><tr><th>Membre</th><th>Rôle</th><th>Messages</th><th></th></tr>
            ${g.participants.map((p) => html`<tr>
                <td>${p.name || ''} <span class="muted">+${p.number}</span> ${p.isBot ? html`<span class="badge green">bot</span>` : ''} ${p.isOwner && !p.isBot ? html`<span class="badge green">admin du bot</span>` : ''}</td>
                <td>${p.isSuperAdmin ? 'Créateur' : p.isAdmin ? 'Admin' : 'Membre'}</td><td>${fmtNum(p.messages)}</td>
                <td class="row" style="flex-wrap:nowrap">${p.isBot ? '' : html`
                    ${p.isAdmin ? html`<button class="btn small" data-act="demote" data-wid="${p.wid}">Retirer admin</button>` : html`<button class="btn small" data-act="promote" data-wid="${p.wid}">Nommer admin</button>`}
                    <button class="btn small danger" data-act="remove" data-wid="${p.wid}" data-label="+${p.number}">Retirer</button>`}</td></tr>`)}
            </table></div></div>

        <div class="section"><h3>Zone sensible</h3>
            <button class="btn danger" id="g-leave">Faire quitter le groupe au bot</button></div>`);

    const body = $('#modal-body');
    permsChips($('#g-perms', body), '@default', id);
    api('GET', `${base}/perms`).then((rows) => {
        const own = rows.filter((r) => r.user !== '@default');
        render($('#g-perms-users', body), own.length
            ? html`<p class="muted">Membres avec des permissions en plus ici (modifiables depuis leur fiche) :</p>
                <ul>${own.map((r) => html`<li><a href="#" data-user="${r.user}">+${r.user}</a> : ${r.perms.join(', ')}</li>`)}</ul>`
            : html`<p class="muted">Aucun membre n'a de permission en plus dans ce groupe.</p>`);
    }).catch(() => {});
    $('#g-info', body).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        const r = await run(() => api('PUT', base, {
            name: f.name.value, description: f.description.value,
            messagesAdminsOnly: f.messagesAdminsOnly.checked, infoAdminsOnly: f.infoAdminsOnly.checked, addMembersAdminsOnly: f.addMembersAdminsOnly.checked,
        }), (x) => x.message);
        if (r) reload();
    };
    $('#g-photo', body).onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) return toast('Image trop lourde (5 Mo max).', true);
        const reader = new FileReader();
        reader.onload = async () => { if (await run(() => api('POST', `${base}/picture`, { dataUrl: reader.result }), 'Photo modifiée')) reload(); };
        reader.readAsDataURL(file);
    };
    $('#g-photo-del', body).onclick = async () => {
        if (confirm('Supprimer la photo du groupe ?') && await run(() => api('DELETE', `${base}/picture`), 'Photo supprimée')) reload();
    };
    $('#g-link-show', body).onclick = async () => {
        const r = await run(() => api('GET', `${base}/invite`));
        if (r) { $('#g-link', body).value = r.link; $('#g-link', body).select(); }
    };
    $('#g-link-revoke', body).onclick = async () => {
        if (!confirm('Réinitialiser le lien ? L\'ancien lien ne marchera plus.')) return;
        const r = await run(() => api('POST', `${base}/invite/revoke`), 'Nouveau lien créé, l\'ancien ne marche plus');
        if (r?.link) $('#g-link', body).value = r.link;
    };
    $('#g-req-load', body).onclick = async () => {
        const list = await run(() => api('GET', `${base}/requests`));
        if (!list) return;
        const box = $('#g-requests', body);
        render(box, list.length ? html`<div class="table-wrap"><table>${list.map((r) => html`<tr><td>+${r.number}</td><td>${fmtDate(r.at)}</td>
            <td class="row" style="flex-wrap:nowrap"><button class="btn small primary" data-req="approve" data-wid="${r.wid}">Accepter</button>
            <button class="btn small danger" data-req="reject" data-wid="${r.wid}">Refuser</button></td></tr>`)}</table></div>` : html`<p class="muted">Aucune demande en attente.</p>`);
        box.onclick = async (e) => {
            const { req, wid } = e.target.dataset;
            if (req && await run(() => api('POST', `${base}/requests/${req}`, { wids: [wid] }), (x) => x.message)) $('#g-req-load', body)?.click() || e.target.closest('tr').remove();
        };
    };
    $('#g-add', body).onsubmit = async (e) => {
        e.preventDefault();
        if (await run(() => api('POST', `${base}/participants`, { numbers: e.target.numbers.value }), (x) => x.message)) reload();
    };
    $('#g-members', body).onclick = async (e) => {
        const { act, wid, label } = e.target.dataset;
        if (!act) return;
        if (act === 'remove' && !confirm(`Retirer ${label} du groupe ?`)) return;
        if (await run(() => api('POST', `${base}/participants/${encodeURIComponent(wid)}/${act}`), (x) => x.message)) reload();
    };
    $('#g-leave', body).onclick = async () => {
        if (!confirm(`Le bot va quitter « ${g.name} ». Pour qu'il revienne, il faudra le réajouter depuis un téléphone. Continuer ?`)) return;
        if (await run(() => api('POST', `${base}/leave`), 'Le bot a quitté le groupe')) { closeModal(); onChange?.(); }
    };
}

function createGroupModal(onDone) {
    openModal(html`
        <h2>Créer un groupe</h2>
        <form class="form section" id="cg-form">
            <label>Nom<input name="name" maxlength="100" required></label>
            <label>Membres (au moins un)<input name="numbers" placeholder="33612345678, 33698765432" required></label>
            <p class="muted">Le bot sera le créateur et l'admin du groupe.</p>
            <button class="btn primary">Créer</button>
        </form>`);
    $('#cg-form').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        if (await run(() => api('POST', '/api/groups', { name: f.name.value, numbers: f.numbers.value }), (x) => x.message)) { closeModal(); onDone?.(); }
    };
}

// ---------- Nouvelle sanction ----------
async function sanctionModal(userId, onDone) {
    if (!groups) await loadGroups();
    openModal(html`
        <h2>Nouvelle sanction</h2>
        <form class="form section" id="s-form">
            <div class="row">
                <label>Numéro du membre<input name="user" value="${userId || ''}" placeholder="33612345678" required></label>
                <label>Type<select name="type"><option value="warn">Avertissement</option><option value="mute">Mute</option><option value="tempban">Exclusion temporaire</option></select></label>
            </div>
            <div class="row">
                <label>Groupe<select name="chat" required>${groupOptions()}</select></label>
                <label>Durée<input name="duration" placeholder="30m, 2h, 3d, 1w (vide = permanent pour un mute)"></label>
            </div>
            <label>Raison<input name="reason" required></label>
            <p class="muted">Le bot annonce la sanction dans le groupe, comme avec les commandes.</p>
            <button class="btn primary">Appliquer</button>
        </form>`);
    $('#s-form').onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.target));
        const ok = await run(() => api('POST', '/api/sanctions', body), 'Sanction appliquée');
        if (ok) { closeModal(); onDone?.(); }
    };
}

// ---------- Navigation ----------
const routes = { '': 'dashboard', groupes: 'groupes', membres: 'membres', sanctions: 'sanctions', signalements: 'signalements', notifications: 'notifications', commandes: 'commandes' };

async function route() {
    const name = routes[location.hash.replace(/^#\/?/, '')] || 'dashboard';
    document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === name));
    const el = $('#page');
    try {
        await pages[name](el);
    } catch (e) {
        render(el, html`<div class="card error">${e.message}</div>`);
    }
}

async function refreshState() {
    try {
        const s = await api('GET', '/api/status');
        const el = $('#bot-state');
        el.className = `state ${s.status}`;
        el.textContent = STATES[s.status] || s.status;
        // Sur le tableau de bord, on rafraîchit tant que le QR code est affiché ou que l'état change
        if ((routes[location.hash.replace(/^#\/?/, '')] || 'dashboard') === 'dashboard'
            && ((refreshState.last !== undefined && s.status !== refreshState.last) || s.status === 'qr' || s.status === 'code')) route();
        refreshState.last = s.status;
    } catch { /* déconnecté */ }
}

function showLogin() {
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    $('#login-password').focus();
}

async function start() {
    meta = await api('GET', '/api/meta');
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    route();
    refreshState();
    clearInterval(start.timer);
    start.timer = setInterval(refreshState, 5000);
}

$('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
        await api('POST', '/api/login', { password: $('#login-password').value });
        $('#login-password').value = '';
        start();
    } catch (err) {
        $('#login-error').textContent = err.message;
    }
};
$('#logout').onclick = async () => { await api('POST', '/api/logout').catch(() => {}); showLogin(); };
$('#modal').onclick = (e) => { if (e.target.id === 'modal' || e.target.dataset.close !== undefined) closeModal(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

// Clic sur un membre n'importe où : ouvre sa fiche
document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-user]');
    if (!target || target.closest('#modal')) return;
    e.preventDefault();
    run(() => userModal(target.dataset.user));
});

window.addEventListener('hashchange', route);
start().catch(showLogin);
