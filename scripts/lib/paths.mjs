import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const projectRoot = path.resolve(__dirname, '../..');
export const configDir = path.join(projectRoot, 'config');
export const outputRoot = path.join(projectRoot, 'output');
export function outputDirForDate(runDate) { return path.join(outputRoot, runDate); }
export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }
export function readJson(relPath) { const p= path.isAbsolute(relPath) ? relPath : path.join(projectRoot, relPath); return JSON.parse(fs.readFileSync(p, 'utf8')); }
export function writeJson(relPath, data) { const p= path.isAbsolute(relPath) ? relPath : path.join(projectRoot, relPath); ensureDir(path.dirname(p)); fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n', 'utf8'); return p; }
