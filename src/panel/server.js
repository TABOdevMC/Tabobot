const crypto = require('crypto');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const config = require('../../config');
const state = require('../state');
const { users, sanctions, reports, trophies, cooldowns, notifs, DEFAULT_PERMS } = require('../db');
const { isOwner } = require('../perms');
const { humanSend, parseDuration, formatDuration, digits, sleep, mention } = require('../utils');
const { warn, readd } = require('../moderation');
const { isActiveGroup, setGroupActive, getMode: groupsMode } = require('../groups');
const { registerGroupRoutes } = require('./groups-api');

const SESSION_MS = 12 * 3600e3;

function startPanel(client, commands) {
    if (!config.panel?.enabled) return;

    const password = config.panel.password || crypto.randomBytes(9).toString('base64url');
    const sessions = new Map(); // token -> expiration
    const app = express();
    app.use(express.json({ limit: '10mb' })); // 10 Mo : photos de groupe

    // ---------- Authentification ----------
    const tokenOf = (req) => /(?:^|;\s*)panel_token=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    const isLogged = (req) => {
        const exp = sessions.get(tokenOf(req));
        return exp && exp > Date.now();
    };
    const safeEqual = (a, b) => {
        const x = Buffer.from(String(a)), y = Buffer.from(String(b));
        return x.length === y.length && crypto.timingSafeEqual(x, y);
    };

    app.post('/api/login', async (req, res) => {
        if (!safeEqual(req.body?.password || '', password)) {
            await sleep(1000); // ralentit les essais au hasard
            return res.status(401).json({ error: 'Mot de passe incorrect' });
        }
        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, Date.now() + SESSION_MS);
        res.setHeader('Set-Cookie', `panel_token=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
        res.json({ ok: true });
    });
    app.post('/api/logout', (req, res) => {
        sessions.delete(tokenOf(req));
        res.setHeader('Set-Cookie', 'panel_token=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
        res.json({ ok: true });
    });
    app.use('/api', (req, res, next) => (isLogged(req) ? next() : res.status(401).json({ error: 'Non connecté' })));

    const ready = () => state.status === 'ready';
    const needReady = (res) => {
        if (ready()) return false;
        res.status(409).json({ error: 'Le bot n\'est pas connecté à WhatsApp.' });
        return true;
    };

    // ---------- Infos générales ----------
    app.get('/api/status', async (req, res) => {
        res.json({
            status: state.status,
            qr: state.status === 'qr' && state.qr ? await QRCode.toDataURL(state.qr, { margin: 1, width: 280 }) : null,
            pairingCode: state.status === 'code' ? state.pairingCode : null,
            me: ready() ? { id: client.info.wid.user, name: client.info.pushname } : null,
            startedAt: state.startedAt,
            readyAt: state.readyAt,
            totals: { ...users.totals(), activeSanctions: sanctions.activeCount(), reports: reports.count() },
            top: users.top(5),
        });
    });

    app.get('/api/meta', (req, res) => {
        const admin = commands.filter((c) => c.admin && !c.ownerOnly);
        res.json({
            prefix: config.prefix,
            commands: commands.map((c) => ({ name: c.name, category: c.category, admin: !!c.admin, ownerOnly: !!c.ownerOnly, usage: c.usage, description: c.description })),
            perms: [...new Set(['*', ...admin.map((c) => c.category), ...admin.map((c) => c.name)])],
            forbiddenWords: config.forbiddenWords,
            groupsMode: groupsMode(),
            directAdd: !!config.antiBan?.directAdd,
            admins: ready() ? [...new Set([...config.admins, `${client.info.wid.user} (compte du bot)`])] : config.admins,
        });
    });

    // ---------- Groupes ----------
    let myLid = null;
    app.get('/api/groups', async (req, res) => {
        if (needReady(res)) return;
        const me = digits(client.info.wid.user);
        if (!myLid) myLid = (await mention(client, me)).id;
        const chats = (await client.getChats()).filter((c) => c.isGroup);
        res.json(chats.map((c) => ({
            id: c.id._serialized,
            name: c.name,
            participants: c.participants?.length || 0,
            active: isActiveGroup(c.id._serialized, c.name),
            botAdmin: !!c.participants?.some((p) => (p.id.user === me || p.id._serialized === myLid) && (p.isAdmin || p.isSuperAdmin)),
        })).sort((a, b) => a.name.localeCompare(b.name)));
    });

    // Active / désactive le bot dans un groupe (comme /group add et /group delete)
    app.post('/api/groups/:id/active', async (req, res) => {
        if (needReady(res)) return;
        const chat = await client.getChatById(req.params.id).catch(() => null);
        if (!chat?.isGroup) return res.status(404).json({ error: 'Groupe introuvable' });
        setGroupActive(chat.id._serialized, !!req.body?.active, chat.name, 'panel');
        res.json({ ok: true, active: !!req.body?.active });
    });

    app.post('/api/groups/:id/message', async (req, res) => {
        if (needReady(res)) return;
        const text = String(req.body?.text || '').trim();
        if (!text) return res.status(400).json({ error: 'Message vide' });
        await humanSend(client, req.params.id, text);
        res.json({ ok: true });
    });

    // Gestion des groupes (détails, modification, membres, invitations…)
    registerGroupRoutes(app, client, { needReady });

    // ---------- Utilisateurs ----------
    app.get('/api/users', (req, res) => {
        res.json(users.search(String(req.query.q || ''), 300).map((u) => ({ ...u, owner: isOwner(u.id) })));
    });

    // ?chat=<id du groupe> : seulement ce groupe (sinon tous les groupes)
    const chatFilter = (req) => (req.query.chat ? String(req.query.chat) : undefined);

    app.get('/api/users/:id', (req, res) => {
        const u = users.get(req.params.id);
        if (!u) return res.status(404).json({ error: 'Utilisateur inconnu' });
        const chat = chatFilter(req);
        res.json({
            user: { ...u, perms: users.getPerms(u.id), owner: isOwner(u.id), rank: users.rank(u.id) },
            sanctions: sanctions.list(u.id, chat),
            trophies: trophies.list(u.id, chat),
            reports: reports.list(100, u.id, chat),
            cooldowns: cooldowns.list(u.id),
        });
    });

    // Permissions : chat = id du groupe (sinon en privé) ; user = numéro, ou '@default' (tous les membres du groupe)
    const validPermSet = () => new Set(['*', ...commands.filter((c) => c.admin && !c.ownerOnly).flatMap((c) => [c.name, c.category])]);
    const permScope = (src) => {
        const user = String(src.user || '');
        const chat = src.chat ? String(src.chat) : undefined;
        if (chat && !chat.endsWith('@g.us')) return { error: 'Groupe invalide' };
        if (user === DEFAULT_PERMS ? !chat : !/^\d{6,20}$/.test(user)) return { error: 'Utilisateur invalide' };
        return { user, chat };
    };
    app.get('/api/perms', (req, res) => {
        const s = permScope(req.query);
        if (s.error) return res.status(400).json({ error: s.error });
        res.json({ perms: users.getPerms(s.user, s.chat), owner: isOwner(s.user) });
    });
    app.put('/api/perms', (req, res) => {
        const s = permScope(req.body || {});
        if (s.error) return res.status(400).json({ error: s.error });
        const valid = validPermSet();
        const perms = [...new Set((req.body?.perms || []).filter((p) => valid.has(p)))];
        users.setPerms(s.user, perms, 'panel', s.chat);
        res.json({ perms });
    });
    // Permissions données dans un groupe (par défaut et par membre)
    app.get('/api/groups/:id/perms', (req, res) => res.json(users.groupPerms(req.params.id)));

    app.post('/api/users/:id/trophies', async (req, res) => {
        const trophy = String(req.body?.trophy || '').trim();
        const chat = String(req.body?.chat || '');
        if (!trophy) return res.status(400).json({ error: 'Trophée vide' });
        if (!chat.endsWith('@g.us')) return res.status(400).json({ error: 'Choisis le groupe du trophée.' });
        trophies.add(req.params.id, trophy, 'panel', chat);
        if (req.body.announce && ready()) {
            await humanSend(client, chat, `🏆 {@${req.params.id}} a reçu le trophée « ${trophy} » !`).catch(() => {});
        }
        res.json({ ok: true });
    });
    app.delete('/api/trophies/:id', (req, res) => res.json({ ok: trophies.delete(Number(req.params.id)) }));

    app.post('/api/users/:id/cooldowns', (req, res) => {
        const command = String(req.body?.command || '');
        const seconds = Number(req.body?.seconds);
        if (!commands.some((c) => c.name === command) || !Number.isFinite(seconds) || seconds < 0) {
            return res.status(400).json({ error: 'Commande ou durée invalide' });
        }
        cooldowns.set(req.params.id, command, Math.round(seconds));
        res.json({ ok: true });
    });
    app.delete('/api/users/:id/cooldowns/:command', (req, res) => res.json({ ok: cooldowns.delete(req.params.id, req.params.command) }));

    // ---------- Sanctions ----------
    app.get('/api/sanctions', (req, res) => res.json(sanctions.all(300, req.query.active === '1', chatFilter(req))));

    // Crée une sanction : warn | mute | tempban dans un groupe
    app.post('/api/sanctions', async (req, res) => {
        if (needReady(res)) return;
        const { type, chat } = req.body || {};
        const user = digits(req.body?.user || '');
        const reason = String(req.body?.reason || '').trim();
        const duration = req.body?.duration ? parseDuration(req.body.duration) : null;

        if (!user || !chat || !reason || !['warn', 'mute', 'tempban'].includes(type)) return res.status(400).json({ error: 'Champs manquants' });
        if (isOwner(user)) return res.status(400).json({ error: 'Impossible de sanctionner un admin du bot.' });
        if (req.body?.duration && !duration) return res.status(400).json({ error: 'Durée invalide (ex. 30m, 2h, 3d)' });
        if (type === 'tempban' && !duration) return res.status(400).json({ error: 'Une exclusion temporaire demande une durée.' });

        if (type === 'warn') {
            await warn(client, chat, user, reason, 'panel');
        } else if (type === 'mute') {
            sanctions.deactivate(user, chat, 'mute', 'panel', false);
            const id = sanctions.add({ user, chat, type, reason, by: 'panel', expires: duration ? Date.now() + duration : null });
            await humanSend(client, chat, `🔇 {@${user}} est mute ${duration ? `pour ${formatDuration(duration)}` : 'sans limite de durée'} (#${id}).\nRaison : ${reason}`);
        } else {
            const group = await client.getChatById(chat);
            try {
                await group.removeParticipants([`${user}@c.us`]);
            } catch (e) {
                return res.status(400).json({ error: `Exclusion impossible (le bot doit être admin du groupe) : ${e.message}` });
            }
            const id = sanctions.add({ user, chat, type, reason, by: 'panel', expires: Date.now() + duration });
            await humanSend(client, chat, `⛔ {@${user}} est exclu du groupe pour ${formatDuration(duration)} (#${id}).\nRaison : ${reason}`);
        }
        res.json({ ok: true });
    });

    // Termine une sanction en cours (unmute / unban)
    app.post('/api/sanctions/:id/end', async (req, res) => {
        const s = sanctions.get(Number(req.params.id));
        if (!s) return res.status(404).json({ error: 'Sanction introuvable' });
        sanctions.deactivateId(s.id, 'panel');
        let message = 'Sanction terminée.';
        if (s.type === 'tempban' && ready() && s.chat) {
            message = await readd(await client.getChatById(s.chat), s.user).catch((e) => `Réajout impossible : ${e.message}`);
        }
        res.json({ ok: true, message });
    });
    app.delete('/api/sanctions/:id', (req, res) => res.json({ ok: sanctions.delete(Number(req.params.id), 'panel') }));

    // ---------- Signalements ----------
    app.get('/api/reports', (req, res) => res.json(reports.list(300, undefined, chatFilter(req))));
    app.delete('/api/reports/:id', (req, res) => res.json({ ok: reports.delete(Number(req.params.id), 'panel') }));

    // ---------- Notifications ----------
    const NOTIF_TYPES = ['mc', 'sanctions', 'reports', 'bot'];
    app.get('/api/notifs', (req, res) => res.json(notifs.list()));
    app.post('/api/notifs', (req, res) => {
        const type = String(req.body?.type || '');
        let chat = String(req.body?.chat || '').trim();
        let target = String(req.body?.target || '').trim().toLowerCase() || null;
        if (!NOTIF_TYPES.includes(type)) return res.status(400).json({ error: 'Type de notification invalide.' });
        // Discussion qui reçoit : un groupe (id) ou un numéro (discussion privée)
        if (!chat.endsWith('@g.us') && !chat.endsWith('@c.us')) {
            const n = chat.replace(/\D/g, '');
            if (n.length < 8) return res.status(400).json({ error: 'Choisis un groupe ou donne un numéro.' });
            chat = `${n}@c.us`;
        }
        if (type === 'mc') {
            target = target || config.minecraft.defaultServer;
            if (!/^[a-z0-9.\-:]+$/i.test(target || '')) return res.status(400).json({ error: 'Adresse du serveur invalide.' });
        } else if (type === 'bot') {
            target = null;
        } else if (target && !target.endsWith('@g.us')) {
            return res.status(400).json({ error: 'Groupe surveillé invalide.' });
        }
        const r = notifs.add(chat, type, target, 'panel');
        res.json({ ok: true, ...r, message: r.created ? 'Notification ajoutée' : 'Cette notification existe déjà' });
    });
    app.delete('/api/notifs/:id', (req, res) => res.json({ ok: notifs.delete(Number(req.params.id)) }));

    // ---------- Interface ----------
    app.use(express.static(path.join(__dirname, 'public')));

    app.use((err, req, res, next) => {
        console.error('Panel :', err);
        res.status(500).json({ error: err.message });
    });

    app.listen(config.panel.port, config.panel.host, () => {
        const shown = config.panel.host === '0.0.0.0' ? 'localhost' : config.panel.host;
        console.log(`Panel admin : http://${shown}:${config.panel.port}`);
        if (!config.panel.password) console.log(`Mot de passe du panel (change à chaque démarrage) : ${password}`);
        else if (config.panel.password.length < 8) console.log('⚠️ Le mot de passe du panel est court : mets-en un d\'au moins 8 caractères dans config.js.');
    });
}

module.exports = { startPanel };
