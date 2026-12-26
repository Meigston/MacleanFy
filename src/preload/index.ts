import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CHANNELS, type MacleanFyApi, type Unsubscribe } from '../shared/api';

function subscribe<T>(channel: string, listener: (payload: T) => void): Unsubscribe {
  const handler = (_event: IpcRendererEvent, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

// A interface só enxerga estas funções — nunca o ipcRenderer em si.
const api: MacleanFyApi = {
  system: {
    info: () => ipcRenderer.invoke(CHANNELS.systemInfo),
    whatsNew: () => ipcRenderer.invoke(CHANNELS.whatsNew),
    openFullDiskAccessSettings: () => ipcRenderer.invoke(CHANNELS.openFullDiskAccess),
    openExternal: (url) => ipcRenderer.invoke(CHANNELS.openExternal, url),
    reveal: (path) => ipcRenderer.invoke(CHANNELS.reveal, path),
    copyPixCode: (option) => ipcRenderer.invoke(CHANNELS.copyPixCode, option),
    agents: () => ipcRenderer.invoke(CHANNELS.agentsInfo),
    copyAgentCommand: () => ipcRenderer.invoke(CHANNELS.agentsCopy),
  },
  history: {
    get: () => ipcRenderer.invoke(CHANNELS.historyGet),
  },
  scan: {
    run: (categoryIds) => ipcRenderer.invoke(CHANNELS.scanRun, categoryIds),
    onProgress: (listener) => subscribe(CHANNELS.scanProgress, listener),
  },
  clean: {
    run: (selection, options) => ipcRenderer.invoke(CHANNELS.cleanRun, selection, options),
    onProgress: (listener) => subscribe(CHANNELS.cleanProgress, listener),
  },
  apps: {
    list: () => ipcRenderer.invoke(CHANNELS.appsList),
    onProgress: (listener) => subscribe(CHANNELS.appsProgress, listener),
    uninstall: (appPaths, options) => ipcRenderer.invoke(CHANNELS.appsUninstall, appPaths, options),
  },
  performance: {
    sample: () => ipcRenderer.invoke(CHANNELS.performanceSample),
    memory: () => ipcRenderer.invoke(CHANNELS.performanceMemory),
    end: (request) => ipcRenderer.invoke(CHANNELS.performanceEnd, request),
    openActivityMonitor: () => ipcRenderer.invoke(CHANNELS.openActivityMonitor),
  },
  disk: {
    list: (path, options) => ipcRenderer.invoke(CHANNELS.diskList, path, options),
    onProgress: (listener) => subscribe(CHANNELS.diskProgress, listener),
    trash: (path) => ipcRenderer.invoke(CHANNELS.diskTrash, path),
    whole: (options) => ipcRenderer.invoke(CHANNELS.diskWhole, options),
    onWholeProgress: (listener) => subscribe(CHANNELS.diskWholeProgress, listener),
  },
  ai: {
    scan: () => ipcRenderer.invoke(CHANNELS.aiScan),
    onProgress: (listener) => subscribe(CHANNELS.aiProgress, listener),
    remove: (ids) => ipcRenderer.invoke(CHANNELS.aiRemove, ids),
  },
  startup: {
    list: () => ipcRenderer.invoke(CHANNELS.startupList),
    setEnabled: (id, on) => ipcRenderer.invoke(CHANNELS.startupSetEnabled, id, on),
    loginApps: (ask) => ipcRenderer.invoke(CHANNELS.loginApps, ask === true),
    setLoginApp: (path, on) => ipcRenderer.invoke(CHANNELS.loginAppSet, path, on),
    openSettings: () => ipcRenderer.invoke(CHANNELS.openLoginItems),
    openAutomationSettings: () => ipcRenderer.invoke(CHANNELS.openAutomation),
  },
  maintenance: {
    info: () => ipcRenderer.invoke(CHANNELS.maintenanceInfo),
    run: (task) => ipcRenderer.invoke(CHANNELS.maintenanceRun, task),
    setNoDsStore: (on) => ipcRenderer.invoke(CHANNELS.maintenanceNoDsStore, on),
  },
  updates: {
    state: () => ipcRenderer.invoke(CHANNELS.updateState),
    check: () => ipcRenderer.invoke(CHANNELS.updateCheck),
    download: () => ipcRenderer.invoke(CHANNELS.updateDownload),
    install: () => ipcRenderer.invoke(CHANNELS.updateInstall),
    onChange: (listener) => subscribe(CHANNELS.updateChanged, listener),
  },
};

contextBridge.exposeInMainWorld('macleanfy', api);
