// Exposição mínima para a página saber que está dentro do Electron, e em qual dos dois apps.
const { contextBridge } = require("electron");
contextBridge.exposeInMainWorld("caPlanner", { isDesktop: true, isConnect: process.argv.includes("--ca-planner-connect") });
