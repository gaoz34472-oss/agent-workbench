import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function writeJSON(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, file);
}
export function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw new Error(`无法读取数据文件 ${path.basename(file)}，请保留文件并检查备份。`); }
}
export class Store {
  constructor(root) { this.root = root; fs.mkdirSync(root, { recursive: true }); }
  file(kind, id) {
    if (!['projects', 'runs','experiments'].includes(kind) || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('记录编号无效');
    return path.join(this.root, kind, `${id}.json`);
  }
  get(kind, id) { return readJSON(this.file(kind, id), null); }
  put(kind, record) { writeJSON(this.file(kind, record.id), record); return record; }
  list(kind) {
    const dir = path.join(this.root, kind);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(n => n.endsWith('.json')).map(n => this.get(kind, n.slice(0, -5))).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}
