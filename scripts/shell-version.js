// Huella de los archivos que el teléfono guarda (public/sw.js). `npm run shell` la escribe tras cambiar public/.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const SW = path.join(PUBLIC, 'sw.js');
const read = file => fs.readFileSync(path.join(PUBLIC, file === '/' ? 'index.html' : file), 'utf8').replace(/\r\n/g, '\n');

function shellInfo() {
  const source = fs.readFileSync(SW, 'utf8');
  const files = [...source.match(/SHELL_FILES = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const hash = crypto.createHash('sha256');
  files.forEach(file => hash.update(file).update(read(file)));
  return { files, written: source.match(/SHELL_VERSION = '([^']*)'/)[1], expected: hash.digest('hex').slice(0, 12) };
}

if (require.main === module) {
  const { expected } = shellInfo();
  fs.writeFileSync(SW, fs.readFileSync(SW, 'utf8').replace(/SHELL_VERSION = '[^']*'/, `SHELL_VERSION = '${expected}'`));
  console.log(`Versión de la app: ${expected}`);
}

module.exports = { shellInfo };
