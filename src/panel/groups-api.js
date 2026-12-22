const { MessageMedia } = require('../wa/media');
const { users } = require('../db');
const { isOwner } = require('../perms');
const { resolveUserId, digits } = require('../utils');
const { isActiveGroup } = require('../groups');
const { sendInvite } = require('../moderation');
const config = require('../../config');

// Routes du panel pour gérer les groupes WhatsApp du bot
function registerGroupRoutes(app, client, { needReady }) {
    const me = () => digits(client.info.wid.user);

    // Récupère un groupe ou répond 404
    async function getGroup(req, res) {
        if (needReady(res)) return null;
        const chat = await client.getChatById(req.params.id).catch(() => null);
        if (!chat?.isGroup) {
            res.status(404).json({ error: 'Groupe introuvable' });
            return null;
        }
        return chat;
    }

    // Exécute une action WhatsApp et renvoie une erreur lisible si le bot n'est pas admin
    async function act(res, fn, okMessage) {
        try {
            const r = await fn();
            if (r === false) return res.status(400).json({ error: 'WhatsApp a refusé (le bot doit être admin du groupe).' });
            res.json({ ok: true, message: okMessage, result: typeof r === 'object' ? r : undefined });
        } catch (e) {
            res.status(400).json({ error: `Action impossible (le bot doit être admin du groupe) : ${e.message || e}` });
        }
    }

    // Détails d'un groupe
    app.get('/api/groups/:id', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const meta = chat.groupMetadata || {};
        const participants = await Promise.all((chat.participants || []).map(async (p) => {
            const number = await resolveUserId(client, p.id._serialized);
            const u = users.get(number);
            return {
                wid: p.id._serialized,
                number,
                name: u?.name || null,
                isAdmin: !!(p.isAdmin || p.isSuperAdmin),
                isSuperAdmin: !!p.isSuperAdmin,
                isBot: number === me(),
                isOwner: isOwner(number),
                messages: u?.messages || 0,
            };
        }));
        participants.sort((a, b) => (b.isAdmin - a.isAdmin) || (b.messages - a.messages));
        const picture = await client.getProfilePicUrl(chat.id._serialized).catch(() => null);

        res.json({
            id: chat.id._serialized,
            name: chat.name,
            description: chat.description || '',
            createdAt: meta.creation ? meta.creation * 1000 : null,
            messagesAdminsOnly: !!meta.announce,
            infoAdminsOnly: !!meta.restrict,
            addMembersAdminsOnly: meta.memberAddMode === 'admin_add',
            active: isActiveGroup(chat.id._serialized, chat.name),
            botAdmin: participants.some((p) => p.isBot && p.isAdmin),
            picture,
            participants,
        });
    });

    // Modifier le nom, la description et les réglages
    app.put('/api/groups/:id', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const b = req.body || {};
        const done = [];
        try {
            if (typeof b.name === 'string' && b.name.trim() && b.name.trim() !== chat.name) {
                if (b.name.trim().length > 100) throw new Error('Nom trop long (100 caractères max).');
                if (await chat.setSubject(b.name.trim()) === false) throw new Error('nom refusé');
                done.push('nom');
            }
            if (typeof b.description === 'string' && b.description !== (chat.description || '')) {
                if (await chat.setDescription(b.description) === false) throw new Error('description refusée');
                done.push('description');
            }
            const meta = chat.groupMetadata || {};
            if (typeof b.messagesAdminsOnly === 'boolean' && b.messagesAdminsOnly !== !!meta.announce) {
                if (await chat.setMessagesAdminsOnly(b.messagesAdminsOnly) === false) throw new Error('réglage des messages refusé');
                done.push('envoi des messages');
            }
            if (typeof b.infoAdminsOnly === 'boolean' && b.infoAdminsOnly !== !!meta.restrict) {
                if (await chat.setInfoAdminsOnly(b.infoAdminsOnly) === false) throw new Error('réglage des infos refusé');
                done.push('modification des infos');
            }
            if (typeof b.addMembersAdminsOnly === 'boolean' && b.addMembersAdminsOnly !== (meta.memberAddMode === 'admin_add')) {
                if (await chat.setAddMembersAdminsOnly(b.addMembersAdminsOnly) === false) throw new Error('réglage des ajouts refusé');
                done.push('ajout de membres');
            }
        } catch (e) {
            return res.status(400).json({ error: `${done.length ? `Modifié : ${done.join(', ')}. ` : ''}Erreur : ${e.message} (le bot doit être admin du groupe).` });
        }
        res.json({ ok: true, message: done.length ? `Modifié : ${done.join(', ')}` : 'Aucun changement' });
    });

    // Photo du groupe
    app.post('/api/groups/:id/picture', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(req.body?.dataUrl || '');
        if (!m) return res.status(400).json({ error: 'Image invalide (jpg, png ou webp).' });
        await act(res, () => chat.setPicture(new MessageMedia(m[1], m[2], 'photo')), 'Photo modifiée');
    });
    app.delete('/api/groups/:id/picture', async (req, res) => {
        const chat = await getGroup(req, res);
        if (chat) await act(res, () => chat.deletePicture(), 'Photo supprimée');
    });

    // Membres : ajouter
    app.post('/api/groups/:id/participants', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const numbers = String(req.body?.numbers || '').split(/[\s,;]+/).map(digits).filter((n) => n.length >= 8);
        if (!numbers.length) return res.status(400).json({ error: 'Aucun numéro valide.' });
        // Anti-ban : par défaut, lien d'invitation envoyé en privé au lieu d'un ajout direct
        if (!config.antiBan?.directAdd) {
            const lines = [];
            for (const n of numbers) lines.push(`+${n} : ${await sendInvite(chat, n).catch((e) => `échec (${e.message})`)}`);
            return res.json({ ok: true, message: lines.join(' · ') });
        }
        try {
            const r = await chat.addParticipants(numbers.map((n) => `${n}@c.us`), { autoSendInviteV4: true });
            if (typeof r === 'string') return res.status(400).json({ error: r });
            const lines = Object.entries(r || {}).map(([id, v]) => `+${id.split('@')[0]} : ${v.code === 200 ? 'ajouté' : v.isInviteV4Sent ? 'invitation envoyée' : v.message}`);
            res.json({ ok: true, message: lines.join(' · ') || 'Fait' });
        } catch (e) {
            res.status(400).json({ error: `Ajout impossible : ${e.message}` });
        }
    });

    // Membres : nommer admin, retirer admin, exclure
    app.post('/api/groups/:id/participants/:wid/:action', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const { wid, action } = req.params;
        if ((await resolveUserId(client, wid)) === me()) return res.status(400).json({ error: 'Pour retirer le bot, utilise « Quitter le groupe ».' });
        const actions = {
            promote: [() => chat.promoteParticipants([wid]), 'Nommé admin du groupe'],
            demote: [() => chat.demoteParticipants([wid]), 'N\'est plus admin du groupe'],
            remove: [() => chat.removeParticipants([wid]), 'Retiré du groupe'],
        };
        if (!actions[action]) return res.status(400).json({ error: 'Action inconnue' });
        await act(res, actions[action][0], actions[action][1]);
    });

    // Lien d'invitation
    app.get('/api/groups/:id/invite', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const code = await chat.getInviteCode().catch(() => null);
        if (!code) return res.status(400).json({ error: 'Lien indisponible (le bot doit être admin du groupe).' });
        res.json({ link: `https://chat.whatsapp.com/${code}` });
    });
    app.post('/api/groups/:id/invite/revoke', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        try {
            const code = await chat.revokeInvite();
            res.json({ ok: true, link: code ? `https://chat.whatsapp.com/${code}` : null, message: 'Ancien lien désactivé' });
        } catch (e) {
            res.status(400).json({ error: `Impossible (le bot doit être admin du groupe) : ${e.message}` });
        }
    });

    // Demandes pour rejoindre
    app.get('/api/groups/:id/requests', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const list = await chat.getGroupMembershipRequests().catch(() => []);
        res.json(await Promise.all((list || []).map(async (r) => {
            const wid = r.id?._serialized || r.id;
            return { wid, number: await resolveUserId(client, wid), at: r.t ? r.t * 1000 : null };
        })));
    });
    app.post('/api/groups/:id/requests/:action', async (req, res) => {
        const chat = await getGroup(req, res);
        if (!chat) return;
        const requesterIds = [].concat(req.body?.wids || []);
        if (!requesterIds.length) return res.status(400).json({ error: 'Aucune demande choisie' });
        const fn = req.params.action === 'approve' ? 'approveGroupMembershipRequests' : 'rejectGroupMembershipRequests';
        await act(res, () => chat[fn]({ requesterIds }), req.params.action === 'approve' ? 'Demande acceptée' : 'Demande refusée');
    });

    // Quitter le groupe
    app.post('/api/groups/:id/leave', async (req, res) => {
        const chat = await getGroup(req, res);
        if (chat) await act(res, () => chat.leave(), 'Le bot a quitté le groupe');
    });

    // Créer un groupe
    app.post('/api/groups', async (req, res) => {
        if (needReady(res)) return;
        const name = String(req.body?.name || '').trim();
        const numbers = String(req.body?.numbers || '').split(/[\s,;]+/).map(digits).filter((n) => n.length >= 8);
        if (!name) return res.status(400).json({ error: 'Nom manquant' });
        if (!numbers.length) return res.status(400).json({ error: 'Ajoute au moins un membre (WhatsApp l\'exige).' });
        try {
            const r = await client.createGroup(name, numbers.map((n) => `${n}@c.us`));
            if (typeof r === 'string') return res.status(400).json({ error: r });
            res.json({ ok: true, id: r.gid?._serialized, message: `Groupe « ${name} » créé` });
        } catch (e) {
            res.status(400).json({ error: `Création impossible : ${e.message}` });
        }
    });
}

module.exports = { registerGroupRoutes };
