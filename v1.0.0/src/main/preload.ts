import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    setAlwaysOnTop: (flag: boolean) => ipcRenderer.invoke('window:setAlwaysOnTop', flag),
    getAlwaysOnTop: () => ipcRenderer.invoke('window:getAlwaysOnTop'),
    getBounds: () => ipcRenderer.invoke('window:getBounds'),
    setCompactMode: (isCompact: boolean) => ipcRenderer.invoke('window:setCompactMode', isCompact),
    getAutoHideEnabled: () => ipcRenderer.invoke('window:autoHide:getEnabled'),
    setAutoHideEnabled: (enabled: boolean) => ipcRenderer.invoke('window:autoHide:setEnabled', enabled),
    userActivity: () => ipcRenderer.invoke('window:userActivity')
  },
  store: {
    get: (key: string) => ipcRenderer.invoke('store:get', key),
    set: (key: string, value: unknown) => ipcRenderer.invoke('store:set', key, value),
    delete: (key: string) => ipcRenderer.invoke('store:delete', key)
  },
  autoStart: {
    set: (enable: boolean) => ipcRenderer.invoke('auto-start:set', enable),
    get: () => ipcRenderer.invoke('auto-start:get')
  },
  sync: {
    deviceInfo: () => ipcRenderer.invoke('sync:deviceInfo'),
    getConfig: () => ipcRenderer.invoke('sync:getConfig'),
    getStatus: () => ipcRenderer.invoke('sync:getStatus'),
    configure: (cfg: unknown) => ipcRenderer.invoke('sync:configure', cfg),
    test: (cfg: unknown) => ipcRenderer.invoke('sync:test', cfg),
    run: (local?: unknown) => ipcRenderer.invoke('sync:run', local),
    onStatus: (cb: (payload: unknown) => void) => {
      const handler = (_: unknown, payload: unknown) => cb(payload);
      ipcRenderer.on('sync:status', handler);
      return () => ipcRenderer.removeListener('sync:status', handler);
    },
    onMerged: (cb: (payload: unknown) => void) => {
      const handler = (_: unknown, payload: unknown) => cb(payload);
      ipcRenderer.on('sync:merged', handler);
      return () => ipcRenderer.removeListener('sync:merged', handler);
    }
  },
  monitor: {
    configure: (entries: unknown[]) => ipcRenderer.invoke('monitor:configure', entries),
    listProcesses: () => ipcRenderer.invoke('monitor:listProcesses'),
    getProgress: () => ipcRenderer.invoke('monitor:getProgress'),
    setJournalEnabled: (enabled: boolean) => ipcRenderer.invoke('monitor:setJournalEnabled', enabled),
    getJournalEnabled: () => ipcRenderer.invoke('monitor:getJournalEnabled'),
    onProgress: (cb: (payload: unknown) => void) => {
      const handler = (_: unknown, payload: unknown) => cb(payload);
      ipcRenderer.on('monitor:progress', handler);
      return () => ipcRenderer.removeListener('monitor:progress', handler);
    },
    onCompleted: (cb: (payload: unknown) => void) => {
      const handler = (_: unknown, payload: unknown) => cb(payload);
      ipcRenderer.on('monitor:completed', handler);
      return () => ipcRenderer.removeListener('monitor:completed', handler);
    },
    onAskResolved: (cb: (payload: unknown) => void) => {
      const handler = (_: unknown, payload: unknown) => cb(payload);
      ipcRenderer.on('monitor:ask-resolved', handler);
      return () => ipcRenderer.removeListener('monitor:ask-resolved', handler);
    }
  },
  reminder: {
    preview: () => ipcRenderer.invoke('reminder:preview'),
    list: () => ipcRenderer.invoke('reminder:list'),
    act: (command: { todoId: string; remindAt: number; action: 'complete' | 'snooze' | 'dismiss'; snoozeAt?: number }) =>
      ipcRenderer.invoke('reminder:act', command)
  },
  ai: {
    chat: (messages: unknown) => ipcRenderer.invoke('ai:chat', messages),
    stop: () => ipcRenderer.invoke('ai:stop'),
    commit: (id: string, patch?: unknown) => ipcRenderer.invoke('ai:commit', id, patch),
    commitBatch: (commit: string[], reject: string[]) => ipcRenderer.invoke('ai:commit-batch', { commit, reject }),
    reject: (id: string) => ipcRenderer.invoke('ai:reject', id),
    queueList: () => ipcRenderer.invoke('ai:queue:list'),
    queueTouch: (id: string) => ipcRenderer.invoke('ai:queue:touch', id),
    settingsGet: () => ipcRenderer.invoke('ai:settings:get'),
    settingsSet: (patch: unknown) => ipcRenderer.invoke('ai:settings:set', patch),
    settingsTest: (key?: string) => ipcRenderer.invoke('ai:settings:test', key),
    voice: (data: ArrayBuffer | Uint8Array) => ipcRenderer.invoke('ai:voice', data),
    voiceModelStatus: () => ipcRenderer.invoke('ai:voice-model:get'),
    voiceModelSelect: (engine: unknown) => ipcRenderer.invoke('ai:voice-model:select', engine),
    voiceModelDownload: () => ipcRenderer.invoke('ai:voice-model:download'),
    drawerStatus: (open: boolean) => ipcRenderer.invoke('ai:drawer:status', open),
    monitorAnswer: (todoId: string, answer: 'complete' | 'keep') => ipcRenderer.invoke('ai:monitor-answer', { todoId, answer }),
    onVoiceModel: (cb: (payload: unknown) => void) => {
      const handler = (_: unknown, payload: unknown) => cb(payload);
      ipcRenderer.on('ai:voice-model:progress', handler);
      return () => ipcRenderer.removeListener('ai:voice-model:progress', handler);
    },
    onVoiceTranscribeProgress: (cb: (payload: { phase: 'load' | 'decode' | 'progress' | 'done'; percent?: number }) => void) => {
      const handler = (_: unknown, payload: { phase: 'load' | 'decode' | 'progress' | 'done'; percent?: number }) => cb(payload);
      ipcRenderer.on('ai:voice-transcribe-progress', handler);
      return () => ipcRenderer.removeListener('ai:voice-transcribe-progress', handler);
    },
    onMonitorAsk: (cb: (payload: { todoId: string; title: string; message: string; reason: string }) => void) => {
      const handler = (_: unknown, payload: { todoId: string; title: string; message: string; reason: string }) => cb(payload);
      ipcRenderer.on('ai:monitor-ask', handler);
      return () => ipcRenderer.removeListener('ai:monitor-ask', handler);
    },
    onMonitorVerdict: (cb: (payload: { todoId: string; title: string; verdict: 'complete' | 'ask' | 'keep'; reason: string; trigger: 'threshold' | 'exit' }) => void) => {
      const handler = (_: unknown, payload: { todoId: string; title: string; verdict: 'complete' | 'ask' | 'keep'; reason: string; trigger: 'threshold' | 'exit' }) => cb(payload);
      ipcRenderer.on('ai:monitor-verdict', handler);
      return () => ipcRenderer.removeListener('ai:monitor-verdict', handler);
    },
    onChunk: (cb: (payload: { delta: string }) => void) => {
      const handler = (_: unknown, payload: { delta: string }) => cb(payload);
      ipcRenderer.on('ai:chunk', handler);
      return () => ipcRenderer.removeListener('ai:chunk', handler);
    }
  },
  sou: {
    open: (projectId: string) => ipcRenderer.invoke('sou:open', projectId),
    purge: (projectId: string) => ipcRenderer.invoke('sou:purge-project', projectId),
    unread: (projectId: string) => ipcRenderer.invoke('sou:unread', projectId)
  },
  projects: {
    onUpdated: (cb: (payload: unknown) => void) => {
      const handler = (_event: unknown, payload: unknown) => cb(payload);
      ipcRenderer.on('projects:updated', handler);
      return () => ipcRenderer.removeListener('projects:updated', handler);
    },
    onOpen: (cb: (projectId: string) => void) => {
      const handler = (_event: unknown, projectId: string) => cb(projectId);
      ipcRenderer.on('projects:open', handler);
      return () => ipcRenderer.removeListener('projects:open', handler);
    }
  }
});
