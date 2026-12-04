const base = require('./electron-builder.json');

module.exports = {
  ...base,
  directories: { ...base.directories, output: 'release/sensevoice-local' },
  win: { ...base.win, signAndEditExecutable: false },
  extraResources: [
    ...base.extraResources,
    {
      from: 'resources/sensevoice',
      to: 'sensevoice',
      filter: ['sherpa-onnx-offline.exe', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll', 'model.int8.onnx', 'tokens.txt', 'licenses/*.txt']
    }
  ]
};
