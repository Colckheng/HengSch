import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export type VoiceEngine = 'whisper' | 'sensevoice';

export interface VoiceModelStatus {
  engine: VoiceEngine;
  state: 'ready' | 'missing' | 'downloading' | 'error';
  /** 0..1，downloading 时有效 */
  progress: number;
  /** 当前引擎的运行组件是否就位 */
  exeReady: boolean;
  error?: string;
}

export interface VoiceServiceDeps {
  /** 打包：process.resourcesPath/whisper；dev：仓库 resources/whisper */
  bundledDir: string;
  /** %APPDATA%/hengsch/whisper（模型下载目标） */
  userDataDir: string;
  senseVoiceDir?: string;
  readEngine?: () => unknown;
  writeEngine?: (engine: VoiceEngine) => void;
  push: (channel: string, payload: unknown) => void;
}

/** small 只有 q5_1/q8_0/fp16，设计的 q5_0 不存在（§12 开放项实测后固化） */
const MODEL_FILE = 'ggml-small-q5_1.bin';
const MODEL_URL = 'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin';
const MODEL_SHA256 = 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb';
const MODEL_SIZE = 190085487;
const EXE_FILE = 'whisper-cli.exe';
const SENSEVOICE_RUNTIME = ['sherpa-onnx-offline.exe', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll'];
const SENSEVOICE_MODEL = { name: 'model.int8.onnx', size: 239233841, sha: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51' };
const SENSEVOICE_TOKENS = { name: 'tokens.txt', size: 315894, sha: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc' };
const MAX_VOICE_BYTES = 10 * 1024 * 1024;
/** 设计「音频×3 封顶 30s」漏算 190MB 模型加载，补 10s 下限 */
const MIN_TIMEOUT_S = 10;
const MAX_TIMEOUT_S = 30;
const PROGRESS_CHANNEL = 'ai:voice-model:progress';
const TRANSCRIBE_CHANNEL = 'ai:voice-transcribe-progress';
/** whisper 默认仅 4 线程；逻辑核一半（本机 8）实测 11s 夹具 8s→5s */
const WHISPER_THREADS = Math.max(4, Math.floor(os.cpus().length / 2));

let deps: VoiceServiceDeps | null = null;
let downloadActive = false;
let downloadProgress = 0;
let downloadError: string | null = null;
const verified = new Map<string, boolean>();

export function initVoiceService(next: VoiceServiceDeps): void {
  deps = next;
  downloadActive = false;
  downloadProgress = 0;
  downloadError = null;
  verified.clear();
}

function requireDeps(): VoiceServiceDeps {
  if (!deps) throw new Error('语音服务未初始化');
  return deps;
}

function exePath(d: VoiceServiceDeps): string {
  return path.join(d.bundledDir, EXE_FILE);
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** 全量 sha 校验，按 路径+mtime+size 记忆，一会话只算一次 */
async function verifyModel(file: string, size = MODEL_SIZE, sha = MODEL_SHA256): Promise<boolean> {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return false;
  }
  if (!stat.isFile() || stat.size !== size) return false;
  const key = `${file}|${stat.size}|${stat.mtimeMs}`;
  const cached = verified.get(key);
  if (cached !== undefined) return cached;
  const ok = (await sha256File(file)) === sha;
  verified.set(key, ok);
  return ok;
}

async function resolveModel(d: VoiceServiceDeps): Promise<{ file: string; valid: boolean } | null> {
  const candidates = [path.join(d.bundledDir, MODEL_FILE), path.join(d.userDataDir, MODEL_FILE)];
  let corrupt = false;
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    if (await verifyModel(file)) return { file, valid: true };
    corrupt = true;
  }
  return corrupt ? { file: candidates[0], valid: false } : null;
}

function selectedEngine(d: VoiceServiceDeps): VoiceEngine {
  return d.readEngine?.() === 'sensevoice' ? 'sensevoice' : 'whisper';
}

async function getSenseVoiceStatus(d: VoiceServiceDeps): Promise<VoiceModelStatus> {
  const directory = d.senseVoiceDir;
  const engine = 'sensevoice';
  const exeReady = !!directory && SENSEVOICE_RUNTIME.every(name => fs.existsSync(path.join(directory, name)));
  const assets = [SENSEVOICE_MODEL, SENSEVOICE_TOKENS];
  if (!directory || !assets.every(asset => fs.existsSync(path.join(directory, asset.name)))) {
    return { engine, exeReady, state: 'missing', progress: 0 };
  }
  const valid = await Promise.all(assets.map(asset => verifyModel(path.join(directory, asset.name), asset.size, asset.sha)));
  return valid.every(Boolean)
    ? { engine, exeReady, state: 'ready', progress: 1 }
    : { engine, exeReady, state: 'error', progress: 0, error: 'SenseVoice 模型校验失败' };
}

export async function setVoiceEngine(engine: unknown): Promise<VoiceModelStatus> {
  if (engine !== 'whisper' && engine !== 'sensevoice') throw new Error('未知语音引擎');
  const d = requireDeps();
  const status = await getVoiceModelStatus(engine);
  d.writeEngine?.(engine);
  d.push(PROGRESS_CHANNEL, status);
  return status;
}

export async function getVoiceModelStatus(engine = selectedEngine(requireDeps())): Promise<VoiceModelStatus> {
  const d = requireDeps();
  if (engine === 'sensevoice') return getSenseVoiceStatus(d);
  const exeReady = fs.existsSync(exePath(d));
  if (downloadActive) return { engine, state: 'downloading', progress: downloadProgress, exeReady };
  const model = await resolveModel(d);
  if (model?.valid) return { engine, state: 'ready', progress: 1, exeReady };
  if (model && !model.valid) return { engine, state: 'error', progress: 0, exeReady, error: '模型校验失败' };
  if (downloadError) return { engine, state: 'error', progress: 0, exeReady, error: downloadError };
  return { engine, state: 'missing', progress: 0, exeReady };
}

function emitStatus(): void {
  const d = deps;
  if (!d || selectedEngine(d) !== 'whisper') return;
  void getVoiceModelStatus('whisper').then(status => {
    if (deps === d && selectedEngine(d) === 'whisper') d.push(PROGRESS_CHANNEL, status);
  }).catch(error => console.error('Voice model status failed', error));
}

export async function startVoiceModelDownload(): Promise<VoiceModelStatus> {
  const d = requireDeps();
  if (selectedEngine(d) !== 'whisper') throw new Error('SenseVoice 模型随安装包提供');
  if (downloadActive) return getVoiceModelStatus('whisper');
  downloadActive = true;
  downloadProgress = 0;
  downloadError = null;
  emitStatus();
  const tmp = path.join(d.userDataDir, `${MODEL_FILE}.download`);
  try {
    fs.mkdirSync(d.userDataDir, { recursive: true });
    const response = await fetch(MODEL_URL, { redirect: 'follow' });
    if (!response.ok || !response.body) throw new Error(`下载失败 HTTP ${response.status}`);
    const total = Number(response.headers.get('content-length')) > 0 ? Number(response.headers.get('content-length')) : MODEL_SIZE;
    let received = 0;
    let lastEmit = 0;
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        downloadProgress = Math.min(received / total, 1);
        const now = Date.now();
        if (now - lastEmit > 200) {
          lastEmit = now;
          emitStatus();
        }
        callback(null, chunk);
      }
    });
    await pipeline(
      Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>),
      progress,
      fs.createWriteStream(tmp)
    );
    downloadProgress = received / total;
    emitStatus();
    const digest = await sha256File(tmp);
    if (digest !== MODEL_SHA256) throw new Error('模型校验失败');
    fs.renameSync(tmp, path.join(d.userDataDir, MODEL_FILE));
    verified.clear();
  } catch (error) {
    downloadError = error instanceof Error ? error.message : '下载失败';
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* 清理失败不阻断 */
    }
  } finally {
    downloadActive = false;
    emitStatus();
  }
  return getVoiceModelStatus('whisper');
}

function wavSeconds(data: Buffer): number {
  if (data.length < 44 || data.toString('ascii', 0, 4) !== 'RIFF') return 0;
  const byteRate = data.readUInt32LE(28);
  const dataSize = data.readUInt32LE(40);
  if (byteRate > 0 && dataSize > 0) return dataSize / byteRate;
  if (byteRate > 0) return (data.length - 44) / byteRate;
  return 0;
}

function runWhisper(exe: string, model: string, wav: string, timeoutMs: number): Promise<{ text: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['-m', model, '-f', wav, '-l', 'auto', '-np', '-nt', '-pp', '-t', String(WHISPER_THREADS)], {
      cwd: path.dirname(exe),
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    let parseBuf = '';
    let settled = false;
    let lastPhase = '';
    let lastPercent = -1;
    let lastEmitAt = 0;
    // -pp 的 progress 有 >100 的已知 bug（实测 272%），钳到 99；阶段按出现顺序取最高
    const emitProgress = () => {
      const re = /progress\s*=\s*(\d+)%/g;
      let match: RegExpExecArray | null;
      let raw: number | null = null;
      while ((match = re.exec(parseBuf)) !== null) raw = Number(match[1]);
      const percent = raw === null ? null : Math.min(99, Math.max(0, raw));
      const phase = percent !== null ? 'progress' : parseBuf.includes('read_audio_data') ? 'decode' : parseBuf.includes('load_backend') ? 'load' : '';
      if (!phase || (phase === lastPhase && percent === lastPercent)) return;
      const now = Date.now();
      if (phase === 'progress' && now - lastEmitAt < 150) return;
      lastPhase = phase;
      lastPercent = percent ?? -1;
      lastEmitAt = now;
      deps?.push(TRANSCRIBE_CHANNEL, percent !== null ? { phase, percent } : { phase });
    };
    const settle = (error?: Error, text?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      deps?.push(TRANSCRIBE_CHANNEL, { phase: 'done' });
      if (error) reject(error);
      else resolve({ text: text ?? '' });
    };
    const timer = setTimeout(() => {
      child.kill();
      settle(new Error('识别超时'));
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 1_000_000) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (stderr.length < 8192) stderr += text;
      if (parseBuf.length < 65536) parseBuf += text;
      emitProgress();
    });
    child.on('error', (error) => settle(error));
    child.on('close', (code) => {
      if (code === 0) {
        settle(undefined, stdout.trim());
        return;
      }
      const tail = stderr.split(/\r?\n/).filter((line) => line.trim()).slice(-3).join(' | ');
      settle(new Error(tail || `whisper 退出码 ${code}`));
    });
  });
}

function runSenseVoice(directory: string, wav: string, timeoutMs: number, push: VoiceServiceDeps['push']): Promise<{ text: string }> {
  push(TRANSCRIBE_CHANNEL, { phase: 'load' });
  return new Promise((resolve, reject) => {
    const child = execFile(path.join(directory, SENSEVOICE_RUNTIME[0]), [
      `--sense-voice-model=${path.join(directory, SENSEVOICE_MODEL.name)}`,
      `--tokens=${path.join(directory, SENSEVOICE_TOKENS.name)}`,
      '--sense-voice-language=auto', '--sense-voice-use-itn=1', `--num-threads=${WHISPER_THREADS}`,
      '--provider=cpu', '--debug=0', wav
    ], { cwd: directory, windowsHide: true, timeout: timeoutMs, encoding: 'utf8' }, (error, stdout, stderr) => {
      push(TRANSCRIBE_CHANNEL, { phase: 'done' });
      if (error) {
        reject(new Error(error.killed ? '识别超时' : 'SenseVoice 识别失败'));
        return;
      }
      for (const line of `${stdout}\n${stderr}`.split(/\r?\n/)) {
        if (!line.trimStart().startsWith('{')) continue;
        try {
          const result = JSON.parse(line);
          if (typeof result.text === 'string') {
            resolve({ text: result.text.trim() });
            return;
          }
        } catch {
          continue;
        }
      }
      reject(new Error('SenseVoice 未返回有效识别结果'));
    });
    const onDecode = (chunk: Buffer) => {
      if (!chunk.toString('utf8').includes('recognizer created')) return;
      child.stderr?.off('data', onDecode);
      push(TRANSCRIBE_CHANNEL, { phase: 'decode' });
    };
    child.stderr?.on('data', onDecode);
  });
}

export async function transcribe(data: Buffer): Promise<{ text: string }> {
  const d = requireDeps();
  if (data.length < 44 || data.length > MAX_VOICE_BYTES) throw new Error('录音数据无效');
  const engine = selectedEngine(d);
  let model: string | undefined;
  if (engine === 'sensevoice') {
    const status = await getSenseVoiceStatus(d);
    if (!status.exeReady) throw new Error('SenseVoice 组件缺失');
    if (status.state !== 'ready') throw new Error(status.error ?? 'SenseVoice 模型缺失');
  } else {
    if (!fs.existsSync(exePath(d))) throw new Error('语音组件未安装');
    const resolved = await resolveModel(d);
    if (!resolved?.valid) throw new Error('语音模型未下载');
    model = resolved.file;
  }
  const wav = path.join(os.tmpdir(), `hengsch-voice-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.wav`);
  fs.writeFileSync(wav, data);
  try {
    const seconds = wavSeconds(data);
    const timeoutMs = Math.ceil(Math.min(Math.max(seconds * 3, MIN_TIMEOUT_S), MAX_TIMEOUT_S) * 1000);
    return model
      ? await runWhisper(exePath(d), model, wav, timeoutMs)
      : await runSenseVoice(d.senseVoiceDir!, wav, timeoutMs, d.push);
  } finally {
    fs.rmSync(wav, { force: true });
  }
}
