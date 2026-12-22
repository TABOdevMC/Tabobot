// Un média (image, vidéo, fichier…) : même forme que MessageMedia de whatsapp-web.js
// data = contenu en base64
class MessageMedia {
    constructor(mimetype, data, filename = null, filesize = null) {
        this.mimetype = mimetype;
        this.data = data;
        this.filename = filename;
        this.filesize = filesize;
    }

    static fromBuffer(buffer, mimetype, filename = null) {
        return new MessageMedia(mimetype, Buffer.from(buffer).toString('base64'), filename, buffer.length);
    }

    toBuffer() {
        return Buffer.from(this.data, 'base64');
    }
}

module.exports = { MessageMedia };
