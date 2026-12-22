const net = require('net');

// Client RCON minimal (protocole Source RCON utilisé par Minecraft)
function packet(id, type, body) {
    const payload = Buffer.from(body, 'utf8');
    const buf = Buffer.alloc(14 + payload.length);
    buf.writeInt32LE(10 + payload.length, 0);
    buf.writeInt32LE(id, 4);
    buf.writeInt32LE(type, 8);
    payload.copy(buf, 12);
    return buf; // les 2 derniers octets restent à 0
}

function rcon({ host, port, password }, command, timeout = 5000) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(port, host);
        let buffer = Buffer.alloc(0);
        let authed = false;
        let output = '';
        let endTimer = null;

        const done = (err, res) => {
            clearTimeout(timer);
            clearTimeout(endTimer);
            socket.destroy();
            err ? reject(err) : resolve(res);
        };
        const timer = setTimeout(() => (authed ? done(null, output) : done(new Error('Délai dépassé'))), timeout);

        socket.on('connect', () => socket.write(packet(1, 3, password)));
        socket.on('error', (e) => done(e));
        socket.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 4) {
                const len = buffer.readInt32LE(0);
                if (buffer.length < 4 + len) break;
                const id = buffer.readInt32LE(4);
                const type = buffer.readInt32LE(8);
                const body = buffer.toString('utf8', 12, 4 + len - 2);
                buffer = buffer.subarray(4 + len);

                if (!authed) {
                    if (type !== 2) continue;
                    if (id === -1) return done(new Error('Mot de passe RCON incorrect'));
                    authed = true;
                    socket.write(packet(2, 2, command));
                } else {
                    output += body;
                    // Les longues réponses arrivent en plusieurs paquets : on attend un court instant
                    clearTimeout(endTimer);
                    endTimer = setTimeout(() => done(null, output), 250);
                }
            }
        });
    });
}

module.exports = { rcon };
