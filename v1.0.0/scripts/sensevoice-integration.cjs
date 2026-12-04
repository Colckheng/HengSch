const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { parseArgs } = require('node:util');

const { values } = parseArgs({ args: process.argv.slice(2), options: {
  manifest: { type: 'string' }, 'audio-dir': { type: 'string' }, report: { type: 'string' }, rounds: { type: 'string', default: '3' }
} });
assert.ok(values.manifest && values.report, '--manifest and --report are required');
const manifest = path.resolve(values.manifest);
const samples = JSON.parse(fs.readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
const rounds = Number(values.rounds);
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 10);
assert.ok(samples.length > 0);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hengsch-sensevoice-test-'));
const config = path.join(directory, 'config.json');
const report = { rounds, cpu: os.cpus()[0].model, checks: [], samples: [] };
const save = () => fs.writeFileSync(path.resolve(values.report), JSON.stringify(report, null, 2) + '\n');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
app.setPath('userData', directory);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
process.env.HENG_SCH_BUILT = '1';
globalThis.fetch = async () => { throw new Error('Network disabled in voice acceptance'); };
fs.writeFileSync(config, JSON.stringify({ todos: [], groups: [], deviceId: 'sensevoice-test' }));

async function until(probe) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const result = await probe();
    if (result) return result;
    await wait(60);
  }
  throw new Error('Voice acceptance condition timed out');
}

const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');
function edits(reference, actual) {
  const expected = [...normalize(reference)];
  let previous = expected.map((_, index) => index + 1);
  previous.unshift(0);
  for (const [index, char] of [...normalize(actual)].entries()) {
    const next = [index + 1];
    for (const [offset, expectedChar] of expected.entries()) {
      next.push(Math.min(next[offset] + 1, previous[offset + 1] + 1, previous[offset] + Number(char !== expectedChar)));
    }
    previous = next;
  }
  return { edits: previous[expected.length], characters: expected.length };
}

require(path.resolve(__dirname, '../dist/main/index.js'));
app.whenReady().then(async () => {
  const win = await until(() => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html')));
  const evaluate = script => win.webContents.executeJavaScript(script, true);
  const check = name => { report.checks.push(name); save(); console.log(name); };
  await until(() => evaluate("!!document.querySelector('.foot-ai')"));
  assert.equal(await evaluate('window.electronAPI.ai.voiceModelStatus().then(status => status.engine)'), 'whisper');
  check('Empty profile defaults to Whisper');
  await evaluate("document.querySelector('.foot-ai').click()");
  await until(() => evaluate(`(() => {
    const button = document.querySelector('button[aria-label="AI 设置"]');
    if (!button) return false;
    button.click();
    return true;
  })()`));
  const select = async (label, engine) => {
    await until(() => evaluate("!!document.querySelector('#voice-engine:not(:disabled)')"));
    await evaluate("document.querySelector('#voice-engine').click()");
    await evaluate(`[...document.querySelectorAll('[role="option"]')].find(button => button.textContent.includes(${JSON.stringify(label)})).click()`);
    await until(() => evaluate(`document.querySelector('#voice-engine:not(:disabled)')?.textContent.includes(${JSON.stringify(label)})`));
    const status = await evaluate('window.electronAPI.ai.voiceModelStatus()');
    assert.deepEqual([status.engine, status.state, status.exeReady], [engine, 'ready', true]);
    assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).voiceEngine, engine);
  };
  await select('SenseVoice', 'sensevoice');
  check('Settings selects ready SenseVoice and persists the choice');
  assert.match(await evaluate("document.querySelector('.sync-modal details')?.textContent"), /SenseVoiceSmall.*Alibaba Group.*FunASR/s);
  await evaluate(`window.electronAPI.ai.voiceModelDownload().then(() => false, error => error.message.includes('随安装包提供'))`)
    .then(value => assert.equal(value, true));
  check('Attribution is visible; SenseVoice does not use the Whisper downloader');
  await select('Whisper', 'whisper');
  check('Settings switches back to ready Whisper and persists the choice');
  assert.equal(await evaluate("window.electronAPI.ai.voiceModelSelect('invalid').then(() => false, () => true)"), true);
  check('IPC rejects invalid engine selection');
  for (const sample of samples) {
    const wav = fs.readFileSync(path.resolve(values['audio-dir'] ?? path.dirname(manifest), sample.file));
    const row = { ...sample, sha256: createHash('sha256').update(wav).digest('hex'), runs: [] };
    if (sample.sha256) assert.equal(row.sha256, sample.sha256);
    report.samples.push(row);
    for (let round = 0; round <= rounds; round++) {
      const engines = round % 2 === 0 ? ['whisper', 'sensevoice'] : ['sensevoice', 'whisper'];
      for (const engine of engines) {
        await evaluate(`window.electronAPI.ai.voiceModelSelect(${JSON.stringify(engine)})`);
        const script = `window.electronAPI.ai.voice(Uint8Array.from(atob(${JSON.stringify(wav.toString('base64'))}), char => char.charCodeAt(0)))`;
        const started = performance.now();
        const { text } = await evaluate(script);
        assert.ok(text, `${sample.id}: ${engine} returned empty text`);
        row.runs.push({ engine, round, wallMs: Math.round(performance.now() - started), text, ...edits(sample.reference, text) });
        save();
        console.log(JSON.stringify(row.runs.at(-1)));
      }
    }
  }
  await evaluate("window.electronAPI.ai.voiceModelSelect('whisper')");
  check('Both engines transcribe through the desktop IPC; test profile returned to Whisper');
  app.exit(0);
}).catch(error => {
  report.failure = error.message;
  save();
  console.error(error);
  app.exit(1);
});
