import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('souAPI', {
  close: () => ipcRenderer.invoke('sou:close'),
  getProjectId: () => new URLSearchParams(window.location.search).get('projectId') ?? '',
  getContext: () => ipcRenderer.invoke('sou:context'),
  getProjects: () => ipcRenderer.invoke('sou:projects'),
  getSession: (projectId: string) => ipcRenderer.invoke('sou:session:get', projectId),
  saveSession: (projectId: string, session: unknown) => ipcRenderer.invoke('sou:session:save', projectId, session),
  chat: (payload: unknown) => ipcRenderer.invoke('sou:chat', payload),
  applyProposal: (payload: unknown) => ipcRenderer.invoke('sou:proposal:apply', payload),
  undoProposal: (undoId: string) => ipcRenderer.invoke('sou:proposal:undo', undoId),
  viewProject: (projectId: string) => ipcRenderer.invoke('sou:view-project', projectId),
  stop: (requestId: string) => ipcRenderer.invoke('sou:stop', requestId),
  onProject: (cb: (projectId: string) => void) => {
    const handler = (_event: unknown, projectId: string) => cb(projectId);
    ipcRenderer.on('sou:project', handler);
    return () => ipcRenderer.removeListener('sou:project', handler);
  },
  onProjectsUpdated: (cb: (payload: unknown) => void) => {
    const handler = (_event: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on('sou:projects-updated', handler);
    return () => ipcRenderer.removeListener('sou:projects-updated', handler);
  },
  onChunk: (cb: (payload: { delta: string }) => void) => {
    const handler = (_event: unknown, payload: { delta: string }) => cb(payload);
    ipcRenderer.on('sou:chunk', handler);
    return () => ipcRenderer.removeListener('sou:chunk', handler);
  },
  onDone: (cb: (payload: unknown) => void) => {
    const handler = (_event: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on('sou:done', handler);
    return () => ipcRenderer.removeListener('sou:done', handler);
  }
});
