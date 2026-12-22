module.exports = {
    // Préfixe des commandes
    prefix: '/',

    // Panel admin web : http://localhost:3000
    panel: {
        enabled: true,
        host: '127.0.0.1', // accessible uniquement depuis ce PC ('0.0.0.0' pour le réseau local)
        port: 3000,

        // Mot de passe du panel admin.
        // Exemple : password: 'MonSuperMotDePasse42',
        // Laisse vide ('') pour qu'un mot de passe aléatoire soit créé et affiché dans la console à chaque démarrage.
        password: '',
    },

    // Groupes où le bot est actif (commandes, modération, statistiques) :
    //   'NONE' = seulement les groupes de activeGroups et ceux ajoutés avec /group add
    //   'ALL'  = tous les groupes, sauf ceux retirés avec /group delete
    defaultGroupsMode: 'NONE',

    // Groupes actifs en mode 'NONE' : identifiant (ex. '120363012345678901@g.us') ou nom exact.
    // Les identifiants sont affichés dans la console au démarrage, dans le panel (page Groupes) et avec /group list.
    // /group add et /group delete permettent aussi d'en ajouter ou d'en retirer sans modifier ce fichier.
    activeGroups: [],

    // Messages privés :
    //   true  = tout le monde peut utiliser le bot en privé
    //   false = seulement les admins et les personnes de privateUsers
    privateChats: false,

    // Personnes autorisées à utiliser le bot en privé (numéros sans "+" ni espaces).
    // Les admins sont toujours autorisés, inutile de les ajouter ici.
    privateUsers: [
        // '33698765432',
    ],

    // Connexion à WhatsApp :
    //   'QRCODE' = scanner un QR code (console ou panel admin)
    //   'CODE'   = « Se connecter avec un numéro de téléphone » : le bot affiche un code à 8 caractères
    //              (console et panel) à taper dans WhatsApp. Remplis botNumber avec le numéro du compte du bot.
    connectionMode: 'QRCODE',
    botNumber: '', // numéro du compte du bot, au format international sans "+" ni espaces (ex. '33612345678')

    // Chemin de ffmpeg (nécessaire pour /sticker sur une vidéo ou un gif)
    ffmpegPath: 'ffmpeg',

    // Admins : numéros au format international, sans "+" ni espaces.
    // Ils ont toutes les permissions et ne sont soumis ni aux cooldowns ni à l'anti contenu interdit.
    admins: [
        '33612345678',
    ],

    // Délais "humains" avant chaque message du bot (en millisecondes)
    humanDelay: {
        wait: [1500, 2500],   // 1. attente
        typing: [1000, 3000], // 2. "en train d'écrire..."
    },

    // Protections contre le ban WhatsApp
    antiBan: {
        maxMessagesPerMinute: 20, // messages max envoyés par le bot par minute, tous groupes confondus (0 = pas de limite)
        directAdd: false,         // false = /unban et le panel envoient le lien d'invitation en privé ; true = ajout direct dans le groupe (plus risqué)
        markAsRead: true,         // marque la discussion comme lue avant de répondre à une commande
    },

    // Anti contenu interdit : mots ou phrases (majuscules et accents ignorés)
    forbiddenWords: [
        'motinterdit',
        'une phrase interdite',
    ],

    // Cooldowns des commandes, en secondes : temps d'attente entre deux utilisations d'une commande par un même membre.
    //   - une ligne par commande : nom ou alias, avec ou sans "/" (ex. ia: 20, '/sticker': 5)
    //   - 0 = pas de cooldown ; default = commandes non listées ici
    //   - les owners (admins de config.js et compte du bot) n'ont jamais de cooldown
    //   - un cooldown donné à un membre avec /cooldown (ou dans le panel) passe avant celui-ci
    //   - pris en compte avec /bot reload, sans redémarrer
    cooldowns: {
        default: 3,
        ia: 20,
        card: 15,
        dl: 30,
        export: 60,
        status: 10,
        report: 60,
    },

    // IA (Gemini) : clé à créer sur https://aistudio.google.com/apikey
    gemini: {
        apiKey: '',
        model: 'gemini-flash-latest',
        systemPrompt: 'Tu es un bot WhatsApp. Réponds en français, de façon concise.',
    },

    // Serveur Minecraft
    minecraft: {
        defaultServer: 'play.example.com',
        notifIntervalSeconds: 60, // /notif mc : vérifie les serveurs suivis toutes les X secondes (30 min)
        rcon: {
            host: '127.0.0.1',
            port: 25575,
            password: '',
        },
    },

    // /dl : types de fichiers autorisés et tailles
    // allowedExtensions vide ([]) = tous les types de fichiers sont autorisés
    download: {
        allowedExtensions: [],
        maxSizeMB: 50,          // /dl <lien> : taille max envoyée en un seul fichier (60 max)
        partSizeMB: 40,         // /dl <lien> multiple : taille de chaque partie (60 max : au-delà, WhatsApp Web plante)
        maxMultipleSizeMB: 2000,  // /dl <lien> multiple : taille max du fichier complet
        partDelaySeconds: [15, 30], // /dl <lien> multiple : pause entre deux parties, en secondes (anti-ban)
        maxPartsPerHour: 60,      // /dl <lien> multiple : parties max envoyées par heure, tous /dl confondus (0 = pas de limite)
    },

    // /export : nombre de messages exportés si aucun nombre n'est donné
    exportDefaultLimit: 500,
};
