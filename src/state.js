// État du bot partagé avec le panel admin
module.exports = {
    status: 'starting', // starting | qr | ready | disconnected
    qr: null,
    readyAt: null,
    startedAt: Date.now(),
};
