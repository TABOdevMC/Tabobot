// Client WhatsApp basé sur Baileys (sans navigateur).
// Il imite la petite partie de whatsapp-web.js utilisée par le bot (client, discussions, messages),
// pour que les commandes, le panel et la modération restent inchangés.
//
// Identifiants côté bot : "numéro@c.us" pour une personne (ou "xxx@lid" si le numéro est inconnu),
// "xxx@g.us" pour un groupe. Côté WhatsApp (Baileys), une personne est "numéro@s.whatsapp.net".

const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { execFile } = require('child_process');
const pino = require('pino');
const {
    default: makeWASocket, useMultiFileAuthState, makeCacheableSignalKeyStore, DisconnectReason,
    downloadMediaMessage, normalizeMessageContent, getContentType, jidNormalizedUser, jidDecode,
    isLidUser, isJidGroup, fetchLatestBaileysVersion,
} = require('baileys');
const { MessageMedia } = require('./media');
const store = require('./store');

const logger = pino({ level: process.env.BAILEYS_LOG || 'silent' });

// ---------- Identifiants ----------
const toJid = (id) => String(id).replace(/@c\.us$/, '@s.whatsapp.net');
const fromJid = (jid) => (jid ? jidNormalizedUser(jid).replace(/@s\.whatsapp\.net$/, '@c.us') : jid);
const userOf = (id) => String(id).split('@')[0].split(':')[0];

// Types de messages sans contenu à traiter (accusés, réactions, modifications…)
const IGNORED = new Set(['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage', 'pollUpdateMessage',
    'messageContextInfo', 'keepInChatMessage', 'encReactionMessage', 'pinInChatMessage']);
const TYPES = {
    conversation: 'chat', extendedTextMessage: 'chat', imageMessage: 'image', videoMessage: 'video',
    stickerMessage: 'sticker', documentMessage: 'document', locationMessage: 'location', contactMessage: 'vcard',
};
const MEDIA = new Set(['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']);

// ---------- ffmpeg (stickers animés) ----------
function ffmpeg(ffmpegPath, input, inExt, outExt, args) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wabot-'));
    const inFile = path.join(dir, `in.${inExt}`);
    const outFile = path.join(dir, `out.${outExt}`);
    fs.writeFileSync(inFile, input);
    return new Promise((resolve, reject) => {
        execFile(ffmpegPath || 'ffmpeg', ['-y', '-i', inFile, ...args, outFile], (err) => {
            try {
                if (err) return reject(err.code === 'ENOENT' ? new Error('ffmpeg introuvable') : err);
                resolve(fs.readFileSync(outFile));
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });
    });
}

// Image, gif ou vidéo → sticker WebP 512×512
async function toSticker(buf, mimetype, ffmpegPath) {
    if (/^image\//.test(mimetype) && mimetype !== 'image/gif') {
        const sharp = require('sharp');
        const animated = ((await sharp(buf, { animated: true }).metadata()).pages || 1) > 1;
        const webp = await sharp(buf, { animated })
            .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 80 }).toBuffer();
        return { sticker: webp, isAnimated: animated };
    }
    const ext = mimetype === 'image/gif' ? 'gif' : (mimetype.split('/')[1] || 'mp4').split(';')[0];
    const webp = await ffmpeg(ffmpegPath, buf, ext, 'webp', [
        '-vcodec', 'libwebp', '-vf',
        'scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:-1:-1:color=0x00000000',
        '-loop', '0', '-t', '6', '-an', '-fps_mode', 'passthrough', '-q:v', '50',
    ]);
    return { sticker: webp, isAnimated: true };
}

class WAClient extends EventEmitter {
    constructor({ authFolder = '.baileys_auth', ffmpegPath = 'ffmpeg', pairingNumber = '' } = {}) {
        super();
        this.authFolder = path.resolve(authFolder);
        this.ffmpegPath = ffmpegPath;
        this.pairingNumber = String(pairingNumber || '').replace(/\D/g, '');
        this.sock = null;
        this.info = null;
        this.destroyed = false;
        this.readyOnce = false;
        this.retries = 0;
        this.groupCache = new Map(); // jid -> { meta, at }
        this.chatsCache = null;      // { list, at }
        this.names = new Map();      // numéro -> nom affiché (pushName)
        this.lastIncoming = new Map(); // discussion -> clé du dernier message reçu (pour "lu")
        this.sentIds = new Set();    // messages envoyés par le bot (ignorés à la réception)
    }

    // ---------- Connexion ----------
    async initialize() {
        if (this.destroyed) return;
        const { state, saveCreds } = await useMultiFileAuthState(this.authFolder);
        let version;
        try {
            ({ version } = await Promise.race([fetchLatestBaileysVersion(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 8000))]));
        } catch { /* version intégrée à Baileys */ }

        const sock = makeWASocket({
            auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
            logger,
            ...(version ? { version } : {}),
            markOnlineOnConnect: false, // le téléphone continue de recevoir les notifications
            syncFullHistory: false,
            shouldSyncHistoryMessage: () => false,
            getMessage: async (key) => store.get(key.id)?.message || undefined,
            cachedGroupMetadata: async (jid) => this.groupCache.get(jid)?.meta,
        });
        this.sock = sock;
        let pairingAsked = false;

        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', async (u) => {
            if (u.qr) {
                // Connexion par code (sans QR) si un numéro est configuré
                if (this.pairingNumber && !state.creds.registered && !pairingAsked) {
                    pairingAsked = true;
                    try {
                        const code = await sock.requestPairingCode(this.pairingNumber);
                        this.emit('code', code);
                    } catch (e) {
                        console.error('Code d\'appairage impossible :', e.message);
                        this.emit('qr', u.qr);
                    }
                } else if (!this.pairingNumber) {
                    this.emit('qr', u.qr);
                }
            }
            if (u.connection === 'open') {
                this.retries = 0;
                const me = sock.user || {};
                const number = userOf(me.id || '');
                this.info = {
                    wid: { user: number, _serialized: `${number}@c.us` },
                    lid: me.lid ? jidNormalizedUser(me.lid) : null,
                    pushname: me.name || me.notify || null,
                };
                if (!this.readyOnce) {
                    this.readyOnce = true;
                    this.emit('ready');
                } else {
                    console.log('Reconnecté à WhatsApp.');
                }
            }
            if (u.connection === 'close') {
                const code = u.lastDisconnect?.error?.output?.statusCode;
                if (this.destroyed) return;
                if (code === DisconnectReason.loggedOut) {
                    // Déconnecté depuis le téléphone : on efface la session pour pouvoir rescanner
                    fs.rmSync(this.authFolder, { recursive: true, force: true });
                    this.emit('disconnected', 'LOGOUT');
                    return;
                }
                const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(60_000, 2000 * 2 ** this.retries++);
                if (code !== DisconnectReason.restartRequired) {
                    console.log(`Connexion WhatsApp perdue (${code || u.lastDisconnect?.error?.message || 'inconnue'}), nouvel essai dans ${Math.round(delay / 1000)} s…`);
                }
                setTimeout(() => this.initialize().catch((e) => console.error('Reconnexion impossible :', e.message)), delay);
            }
        });

        sock.ev.on('messages.upsert', ({ messages, type }) => {
            if (type !== 'notify' && type !== 'append') return;
            for (const m of messages) this._onMessage(m).catch((e) => console.error('Message illisible :', e.message));
        });

        const forget = (jid) => {
            this.groupCache.delete(jid);
            this.chatsCache = null;
        };
        sock.ev.on('groups.update', (list) => list.forEach((g) => g.id && forget(g.id)));
        sock.ev.on('group-participants.update', (e) => forget(e.id));
        sock.ev.on('groups.upsert', () => { this.chatsCache = null; });
    }

    async _onMessage(m) {
        if (!m?.message || !m.key?.remoteJid) return;
        const content = normalizeMessageContent(m.message);
        const type = getContentType(content);
        if (!type || IGNORED.has(type)) return;

        const msg = this._wrap(m);
        store.save(msg._chat, m);
        if (m.pushName && !m.key.fromMe) this.names.set(userOf(msg.author || msg.from), m.pushName);
        if (!m.key.fromMe) this.lastIncoming.set(msg._chat, m.key);
        if (this.sentIds.has(m.key.id)) return; // message envoyé par le bot lui-même
        this.emit('message_create', msg);
    }

    async destroy() {
        this.destroyed = true;
        try {
            await this.sock?.end(undefined);
        } catch { /* déjà fermé */ }
    }

    // ---------- Messages ----------
    _ownIds() {
        return new Set([this.info?.wid.user, this.info?.lid && userOf(this.info.lid)].filter(Boolean));
    }

    // WAMessage (Baileys) → objet qui ressemble à un Message de whatsapp-web.js
    _wrap(m) {
        const client = this;
        const key = m.key;
        const remote = key.remoteJid;
        const isGroup = isJidGroup(remote);
        const content = normalizeMessageContent(m.message) || {};
        const type = getContentType(content);
        const inner = content[type] || {};
        const ctxInfo = inner.contextInfo || null;

        // En privé, on préfère le numéro (remoteJidAlt) à l'identifiant @lid
        const chatJid = !isGroup && isLidUser(remote) && key.remoteJidAlt ? key.remoteJidAlt : remote;
        const chat = fromJid(chatJid);
        const own = this.info?.wid._serialized || null;
        let author = null;
        if (isGroup) {
            const p = key.participant && isLidUser(key.participant) && key.participantAlt ? key.participantAlt : key.participant;
            author = key.fromMe ? own : fromJid(p);
        }
        const raw = m.message || {};
        const isViewOnce = !!(raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension || inner.viewOnce);

        return {
            _raw: m,
            _chat: chat,
            _data: { isAnimated: !!inner.isAnimated, isViewOnce },
            id: { _serialized: `${!!key.fromMe}_${remote}_${key.id}`, id: key.id, fromMe: !!key.fromMe, remote },
            from: key.fromMe ? own : chat,
            to: key.fromMe ? chat : own,
            author,
            fromMe: !!key.fromMe,
            isStatus: remote === 'status@broadcast',
            body: content.conversation || content.extendedTextMessage?.text || inner.caption || '',
            type: type === 'audioMessage' ? (inner.ptt ? 'ptt' : 'audio') : (TYPES[type] || type),
            hasMedia: MEDIA.has(type),
            isViewOnce,
            timestamp: store.toNumber(m.messageTimestamp),
            mentionedIds: (ctxInfo?.mentionedJid || []).map(fromJid),
            hasQuotedMsg: !!ctxInfo?.quotedMessage,

            async getQuotedMessage() {
                if (!ctxInfo?.quotedMessage) return null;
                const saved = store.get(ctxInfo.stanzaId, chat) || store.get(ctxInfo.stanzaId);
                if (saved) return client._wrap(saved);
                // Pas dans l'historique : on reconstruit le message à partir de la citation
                const participant = ctxInfo.participant || undefined;
                return client._wrap({
                    key: { remoteJid: remote, id: ctxInfo.stanzaId, fromMe: !!participant && client._ownIds().has(userOf(participant)), participant },
                    message: ctxInfo.quotedMessage,
                    messageTimestamp: 0,
                });
            },
            getChat: () => client.getChatById(chat),
            async getContact() {
                const user = userOf(author || chat);
                return { pushname: m.pushName || client.names.get(user) || null, name: null, id: { user, _serialized: author || chat } };
            },
            async downloadMedia() {
                if (!MEDIA.has(type)) return null;
                const buf = await downloadMediaMessage({ key, message: content }, 'buffer', {},
                    { logger, reuploadRequest: client.sock.updateMediaMessage });
                return MessageMedia.fromBuffer(buf, (inner.mimetype || 'application/octet-stream').split(';')[0], inner.fileName || null);
            },
            // everyone = true : supprimé pour tout le monde (le bot doit être admin pour les messages des autres)
            async delete(everyone = false) {
                if (everyone) return client.sock.sendMessage(remote, { delete: key });
                return client.sock.chatModify({ deleteForMe: { deleteMedia: false, key, timestamp: store.toNumber(m.messageTimestamp) } }, remote);
            },
            reply(contentOut, options = {}) {
                return client.sendMessage(chat, contentOut, { ...options, quotedMessageId: this.id._serialized });
            },
        };
    }

    async _mediaContent(media, o) {
        const buf = media.toBuffer ? media.toBuffer() : Buffer.from(media.data, 'base64');
        const mimetype = (media.mimetype || 'application/octet-stream').split(';')[0];
        if (o.sendMediaAsSticker) return toSticker(buf, mimetype, this.ffmpegPath);
        const caption = o.caption || undefined;
        if (o.sendMediaAsDocument) return { document: buf, mimetype, fileName: media.filename || 'fichier', caption };
        if (mimetype.startsWith('image/') && mimetype !== 'image/gif') return { image: buf, caption, mimetype };
        if (mimetype.startsWith('video/')) return { video: buf, caption, mimetype, gifPlayback: !!o.sendVideoAsGif };
        if (mimetype.startsWith('audio/')) return { audio: buf, mimetype };
        return { document: buf, mimetype, fileName: media.filename || 'fichier', caption };
    }

    // Envoie un texte ou un MessageMedia. Options reprises de whatsapp-web.js :
    // quotedMessageId, mentions, caption, sendMediaAsDocument, sendMediaAsSticker, sendVideoAsGif, isViewOnce
    async sendMessage(chatId, content, options = {}) {
        if (!this.sock) throw new Error('WhatsApp n\'est pas connecté');
        const jid = toJid(chatId);
        const payload = typeof content === 'string' ? { text: content } : await this._mediaContent(content, options);
        if (options.mentions?.length) payload.mentions = options.mentions.map(toJid);
        if (options.isViewOnce) payload.viewOnce = true;

        let quoted;
        if (options.quotedMessageId) {
            const id = String(options.quotedMessageId).split('_')[2];
            quoted = store.get(id, fromJid(jid)) || store.get(id) || undefined;
        }
        const sent = await this.sock.sendMessage(jid, payload, quoted ? { quoted } : {});
        if (sent?.key?.id) {
            this.sentIds.add(sent.key.id);
            if (this.sentIds.size > 2000) this.sentIds.delete(this.sentIds.values().next().value);
            store.save(fromJid(jid), sent);
        }
        return sent ? this._wrap(sent) : null;
    }

    async sendSeen(chatId) {
        const key = this.lastIncoming.get(chatId);
        if (key) await this.sock.readMessages([key]);
    }

    // ---------- Groupes et discussions ----------
    async _groupMeta(jid, fresh = false) {
        const cached = this.groupCache.get(jid);
        if (!fresh && cached && Date.now() - cached.at < 5 * 60_000) return cached.meta;
        const meta = await this.sock.groupMetadata(jid);
        this.groupCache.set(jid, { meta, at: Date.now() });
        return meta;
    }

    _groupChat(meta) {
        const client = this;
        const jid = meta.id;
        const forget = () => { client.groupCache.delete(jid); client.chatsCache = null; };
        // Action sur des membres : erreur si WhatsApp refuse pour tout le monde
        const participantsAction = async (ids, action) => {
            const res = await client.sock.groupParticipantsUpdate(jid, ids.map(toJid), action);
            forget();
            const ok = res.filter((r) => String(r.status) === '200');
            if (!ok.length) throw new Error(`WhatsApp a refusé (code ${res.map((r) => r.status).join(', ')})`);
            return res;
        };

        return {
            client,
            id: { _serialized: jid, user: userOf(jid) },
            name: meta.subject || jid,
            isGroup: true,
            description: meta.desc || '',
            groupMetadata: {
                creation: meta.creation || null,
                announce: !!meta.announce,
                restrict: !!meta.restrict,
                memberAddMode: meta.memberAddMode ? 'all_member_add' : 'admin_add',
                owner: meta.owner || null,
            },
            participants: (meta.participants || []).map((p) => {
                const id = p.phoneNumber ? fromJid(p.phoneNumber) : fromJid(p.id);
                return {
                    id: { _serialized: id, user: userOf(id) },
                    lid: p.lid || (isLidUser(p.id) ? p.id : null),
                    isAdmin: p.admin === 'admin' || p.admin === 'superadmin' || !!p.isAdmin,
                    isSuperAdmin: p.admin === 'superadmin' || !!p.isSuperAdmin,
                };
            }),

            sendStateTyping: () => client.sock.sendPresenceUpdate('composing', jid),
            clearState: () => client.sock.sendPresenceUpdate('paused', jid),
            fetchMessages: async ({ limit = 50 } = {}) => store.last(jid, limit).map((m) => client._wrap(m)),

            async addParticipants(ids) {
                const res = await client.sock.groupParticipantsUpdate(jid, ids.map(toJid), 'add');
                forget();
                return Object.fromEntries(res.map((r) => [fromJid(r.jid || ''), {
                    code: Number(r.status),
                    message: String(r.status) === '200' ? 'ajouté' : String(r.status) === '403' ? 'refusé par ses réglages de confidentialité' : `refusé (code ${r.status})`,
                    isInviteV4Sent: false,
                }]));
            },
            removeParticipants: (ids) => participantsAction(ids, 'remove'),
            promoteParticipants: (ids) => participantsAction(ids, 'promote'),
            demoteParticipants: (ids) => participantsAction(ids, 'demote'),
            getInviteCode: () => client.sock.groupInviteCode(jid),
            revokeInvite: () => client.sock.groupRevokeInvite(jid),
            setSubject: async (s) => { await client.sock.groupUpdateSubject(jid, s); forget(); return true; },
            setDescription: async (d) => { await client.sock.groupUpdateDescription(jid, d); forget(); return true; },
            setMessagesAdminsOnly: async (b) => { await client.sock.groupSettingUpdate(jid, b ? 'announcement' : 'not_announcement'); forget(); return true; },
            setInfoAdminsOnly: async (b) => { await client.sock.groupSettingUpdate(jid, b ? 'locked' : 'unlocked'); forget(); return true; },
            setAddMembersAdminsOnly: async (b) => { await client.sock.groupMemberAddMode(jid, b ? 'admin_add' : 'all_member_add'); forget(); return true; },
            setPicture: async (media) => { await client.sock.updateProfilePicture(jid, media.toBuffer ? media.toBuffer() : Buffer.from(media.data, 'base64')); return true; },
            deletePicture: async () => { await client.sock.removeProfilePicture(jid); return true; },
            leave: async () => { await client.sock.groupLeave(jid); forget(); return true; },
            async getGroupMembershipRequests() {
                const list = await client.sock.groupRequestParticipantsList(jid);
                return (list || []).map((r) => ({
                    id: fromJid(r.phone_number || r.jid),
                    t: Number(r.request_time) || null,
                }));
            },
            approveGroupMembershipRequests: ({ requesterIds }) => client.sock.groupRequestParticipantsUpdate(jid, requesterIds.map(toJid), 'approve').finally(forget),
            rejectGroupMembershipRequests: ({ requesterIds }) => client.sock.groupRequestParticipantsUpdate(jid, requesterIds.map(toJid), 'reject'),
        };
    }

    _privateChat(id) {
        const client = this;
        const jid = toJid(id);
        const user = userOf(id);
        return {
            client,
            id: { _serialized: id, user },
            name: client.names.get(user) || `+${user}`,
            isGroup: false,
            sendStateTyping: () => client.sock.sendPresenceUpdate('composing', jid),
            clearState: () => client.sock.sendPresenceUpdate('paused', jid),
            fetchMessages: async ({ limit = 50 } = {}) => store.last(id, limit).map((m) => client._wrap(m)),
        };
    }

    async getChatById(id) {
        if (!this.sock) throw new Error('WhatsApp n\'est pas connecté');
        if (isJidGroup(id)) return this._groupChat(await this._groupMeta(id));
        return this._privateChat(fromJid(toJid(id)));
    }

    // Groupes du bot (les discussions privées ne sont pas listées par Baileys)
    async getChats() {
        if (this.chatsCache && Date.now() - this.chatsCache.at < 60_000) return this.chatsCache.list;
        const all = await this.sock.groupFetchAllParticipating();
        const now = Date.now();
        for (const meta of Object.values(all)) this.groupCache.set(meta.id, { meta, at: now });
        const list = Object.values(all).map((meta) => this._groupChat(meta));
        this.chatsCache = { list, at: now };
        return list;
    }

    async createGroup(name, participants) {
        const meta = await this.sock.groupCreate(name, participants.map(toJid));
        this.chatsCache = null;
        return { gid: { _serialized: meta.id } };
    }

    // ---------- Contacts ----------
    // [{ lid: "xxx@lid" | null, pn: "numéro@c.us" | null }]
    async getContactLidAndPhone(ids) {
        const repo = this.sock.signalRepository.lidMapping;
        return Promise.all(ids.map(async (id) => {
            const jid = toJid(id);
            try {
                if (isLidUser(jid)) {
                    const pn = await repo.getPNForLID(jid);
                    return { lid: jidNormalizedUser(jid), pn: pn ? fromJid(pn) : null };
                }
                const lid = await repo.getLIDForPN(jid);
                return { lid: lid ? jidNormalizedUser(lid) : null, pn: fromJid(jid) };
            } catch {
                return { lid: isLidUser(jid) ? jid : null, pn: isLidUser(jid) ? null : fromJid(jid) };
            }
        }));
    }

    async getContactById(id) {
        const client = this;
        const jid = toJid(id);
        const user = userOf(id);
        const business = await this.sock.getBusinessProfile(jid).catch(() => null);
        return {
            id: { _serialized: fromJid(jid), user },
            pushname: this.names.get(user) || null,
            name: null,
            isBusiness: !!business,
            async getAbout() {
                const res = await client.sock.fetchStatus(jid);
                const s = res?.[0]?.status;
                return (typeof s === 'string' ? s : s?.status) || null;
            },
            async getCommonGroups() {
                const chats = await client.getChats();
                return chats.filter((c) => c.participants.some((p) => p.id.user === user || (p.lid && userOf(p.lid) === user))).map((c) => c.id);
            },
        };
    }

    getProfilePicUrl(id) {
        return this.sock.profilePictureUrl(toJid(id), 'image');
    }
}

module.exports = { WAClient, MessageMedia, toJid, fromJid };
