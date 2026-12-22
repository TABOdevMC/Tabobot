// État du bot partagé avec le panel admin
module.exports = {
    status: 'starting', // starting | qr | code | ready | disconnected
    qr: null,
    pairingCode: null, // code de connexion (connectionMode: 'CODE')
    readyAt: null,
    startedAt: Date.now(),
};
