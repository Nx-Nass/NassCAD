'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const readline = require('node:readline');

// Each invocation owns a temporary project. Cancellation never affects another job.
class OpenSCADNative {
  constructor({ executable, assets, tempDirectory = os.tmpdir() }) {
    this.executable = executable;
    this.assets = assets;
    this.tempDirectory = tempDirectory;
    this.generation = 0;
    this.chain = Promise.resolve();
    this.active = null;
    this.archives = new Map();
  }

  library(name) {
    if (!['MCAD', 'BOSL', 'BOSL2', 'NopSCADlib'].includes(name)) throw Error('Unknown OpenSCAD library');
    if (this.archives.has(name)) return this.archives.get(name);
    const bytes = fs.readFileSync(path.join(this.assets, 'openscad-lib-' + name + '.zip'));
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && bytes.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw Error('Invalid library archive');
    const count = bytes.readUInt16LE(end + 10), files = [];
    let offset = bytes.readUInt32LE(end + 16);
    for (let i = 0; i < count; i++) {
      if (bytes.readUInt32LE(offset) !== 0x02014b50) throw Error('Invalid ZIP directory');
      const method = bytes.readUInt16LE(offset + 10), length = bytes.readUInt32LE(offset + 20);
      const nameLength = bytes.readUInt16LE(offset + 28), extra = bytes.readUInt16LE(offset + 30), comment = bytes.readUInt16LE(offset + 32);
      const local = bytes.readUInt32LE(offset + 42);
      const file = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
      offset += 46 + nameLength + extra + comment;
      if (file.endsWith('/')) continue;
      if (method !== 0 && method !== 8) throw Error('Unsupported ZIP compression');
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const data = bytes.subarray(start, start + length);
      files.push({ file, data: method === 8 ? zlib.inflateRawSync(data) : data });
    }
    this.archives.set(name, files);
    return files;
  }

  run(job, onLine = () => {}) {
    const generation = this.generation;
    const task = this.chain.then(() => this.execute(job, onLine, generation));
    this.chain = task.catch(() => {});
    return task;
  }

  async stop() {
    this.generation++;
    if (this.active) this.active.kill();
    await this.chain;
  }

  async execute(job, onLine, generation) {
    const started = Date.now();
    const stopped = () => generation !== this.generation;
    if (stopped()) return { id: job.id, done: true, error: 'stopped' };
    let folder;
    try {
      folder = await fs.promises.mkdtemp(path.join(this.tempDirectory, 'nasscad-openscad-'));
      const target = relative => {
        if (typeof relative !== 'string' || relative.includes('\0') || relative.includes(':') || relative.includes('\\')) throw Error('Invalid project path');
        const result = path.resolve(folder, relative);
        if (!result.startsWith(folder + path.sep)) throw Error('Project path escapes its directory');
        return result;
      };
      const virtual = value => {
        if (!value.startsWith('/work/')) throw Error('Invalid OpenSCAD work path');
        return target(value.slice(1));
      };
      const write = async (file, data) => {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file, data);
      };
      const portable = folder.replace(/\\/g, '/');
      for (const file of job.files || []) {
        let data = file.data;
        if (/\.csg$/i.test(file.path)) data = Buffer.from(data).toString('utf8').replaceAll('/work/', portable + '/work/');
        await write(virtual(file.path), data);
      }
      for (const lib of job.libs || []) {
        for (const entry of this.library(lib)) await write(target('libraries/' + lib + '/' + entry.file), entry.data);
      }
      await fs.promises.mkdir(target('work'), { recursive: true });
      const args = job.args.map(arg => {
        if (typeof arg !== 'string') throw Error('Invalid OpenSCAD argument');
        return arg.startsWith('/work/') ? virtual(arg) : arg;
      });
      for (const output of job.outputs || []) virtual(output);
      if (stopped()) return { id: job.id, done: true, error: 'stopped' };
      const fontPaths = [path.join(path.dirname(this.executable), 'fonts'), ...(job.files || []).filter(f => /\.(ttf|otf|ttc)$/i.test(f.path)).map(f => path.dirname(virtual(f.path)))];
      const rc = await new Promise((resolve, reject) => {
        const child = spawn(this.executable, args, {
          cwd: folder, windowsHide: true,
          env: { ...process.env, OPENSCADPATH: target('libraries'), OPENSCAD_FONT_PATH: [...new Set(fontPaths)].join(path.delimiter) },
          stdio: ['ignore', 'pipe', 'pipe']
        });
        this.active = child;
        for (const [stream, err] of [[child.stdout, false], [child.stderr, true]]) {
          const lines = readline.createInterface({ input: stream });
          lines.on('line', line => {
            if (!stopped()) onLine(line.replaceAll(folder, '').replaceAll(portable, ''), err);
          });
        }
        child.once('error', reject);
        child.once('close', code => { if (this.active === child) this.active = null; resolve(code); });
      });
      if (stopped()) return { id: job.id, done: true, error: 'stopped' };
      const outputs = {};
      if (rc === 0) for (const output of job.outputs || []) {
        try {
          let data = await fs.promises.readFile(virtual(output));
          if (/\.csg$/i.test(output)) data = Buffer.from(data.toString('utf8').replaceAll(portable, '').replaceAll(folder, ''));
          outputs[output] = new Uint8Array(data);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      return { id: job.id, done: true, rc, outputs, ms: Date.now() - started };
    } catch (error) {
      return { id: job.id, done: true, error: stopped() ? 'stopped' : error.message };
    } finally {
      if (folder) await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}
module.exports = { OpenSCADNative };
