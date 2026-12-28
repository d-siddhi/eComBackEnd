const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const ApiError = require('../utils/ApiError');

const DIR = path.join(__dirname, '..', 'uploads');

/** The type is taken from the file content, never from the name or header the browser sends. */
function imageType(b) {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

module.exports = {
  async uploadImages(req, res) {
    if (!req.files?.length) throw ApiError.badRequest('Attach images in a form field named "images"', 'UPLOAD_ERROR');
    const types = req.files.map((f) => imageType(f.buffer));
    if (types.includes(null)) throw ApiError.badRequest('Only JPG, PNG and WebP images are allowed', 'UPLOAD_ERROR');
    const urls = await Promise.all(req.files.map(async (f, i) => {
      const name = `${crypto.randomUUID()}.${types[i]}`;
      await fs.writeFile(path.join(DIR, name), f.buffer);
      return `/uploads/${name}`;
    }));
    res.status(201).json({ success: true, data: { urls } });
  },
};
