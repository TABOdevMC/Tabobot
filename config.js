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

    // Navigateur utilisé par WhatsApp Web (Edge, déjà installé sur Windows)
    browserPath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',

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

    // Anti contenu interdit : mots ou phrases (majuscules et accents ignorés)
    forbiddenWords: [
        'motinterdit',
        'une phrase interdite',
    ],

    // Cooldowns par défaut, en secondes (modifiables par utilisateur avec /cooldown)
    cooldowns: {
        default: 3,
        ia: 20,
        card: 15,
        dl: 30,
        export: 60,
        status: 10,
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
        maxMultipleSizeMB: 20000, // /dl <lien> multiple : taille max du fichier complet
    },

    // /export : nombre de messages exportés si aucun nombre n'est donné
    exportDefaultLimit: 500,
};
